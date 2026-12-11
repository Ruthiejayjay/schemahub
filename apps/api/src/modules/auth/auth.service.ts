import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { User } from '@prisma/client';
import type { Response } from 'express';
import jwt from 'jsonwebtoken';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';
import type { AuthUser } from '../../common/auth/auth.types';
import {
  generateSecureToken,
  hashPassword,
  sha256Hex,
  verifyPassword,
} from '../../common/crypto/crypto.util';
import { DomainError } from '../../common/errors/domain.error';
import { parseWithZod } from '../../common/validation/zod.util';
import type { DataLoaders } from '../../graphql/dataloaders.factory';
import { PrismaService } from '../../prisma/prisma.service';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_COOKIE_NAME,
  REFRESH_TOKEN_TTL_MS,
} from './auth.constants';
import { LoginInput, RegisterInput } from './auth.models';

interface AccessTokenClaims {
  sub: string;
  email: string;
  tokenVersion: number;
  type: 'access';
}

export interface IssuedSession {
  accessToken: string;
  expiresInSeconds: number;
  rawRefreshToken: string;
  user: User;
}

const registerSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email('Please provide a valid email address')
    .max(255),
  name: z
    .string()
    .trim()
    .min(1, 'Name is required')
    .max(120, 'Name must be 120 characters or fewer'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password must be 128 characters or fewer'),
});

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Invalid email or password'),
  password: z.string().min(1, 'Password is required').max(128),
});

@Injectable()
export class AuthService {
  private readonly accessSecret: string;
  private readonly isProd: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {
    this.isProd = this.configService.get<string>('NODE_ENV') === 'production';
    const configuredSecret = this.configService.get<string>('JWT_ACCESS_SECRET');
    if (this.isProd && (!configuredSecret || configuredSecret.length < 32)) {
      throw new Error(
        'JWT_ACCESS_SECRET must be configured with at least 32 characters in production',
      );
    }
    this.accessSecret =
      configuredSecret ?? 'dev_fallback_access_secret_do_not_use_in_production';
  }

  async register(input: RegisterInput): Promise<IssuedSession> {
    const parsed = parseWithZod(registerSchema, input);

    const existing = await this.prisma.user.findUnique({
      where: { email: parsed.email },
      select: { id: true },
    });
    if (existing) {
      throw new DomainError(
        'CONFLICT',
        'An account with this email already exists',
      );
    }

    const passwordHash = await hashPassword(parsed.password);
    const user = await this.prisma.user.create({
      data: {
        email: parsed.email,
        name: parsed.name,
        passwordHash,
      },
    });

    return this.createSessionForUser(user);
  }

  async login(input: LoginInput): Promise<IssuedSession> {
    const parsed = parseWithZod(loginSchema, input);

    const user = await this.prisma.user.findUnique({
      where: { email: parsed.email },
    });
    if (!user) {
      throw new DomainError('UNAUTHENTICATED', 'Invalid email or password');
    }

    const valid = await verifyPassword(user.passwordHash, parsed.password);
    if (!valid) {
      throw new DomainError('UNAUTHENTICATED', 'Invalid email or password');
    }

    return this.createSessionForUser(user);
  }

  async refreshSession(rawRefreshToken?: string): Promise<IssuedSession> {
    if (!rawRefreshToken) {
      throw new DomainError('UNAUTHENTICATED', 'Missing refresh token');
    }

    const tokenHash = sha256Hex(rawRefreshToken);
    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!existing) {
      throw new DomainError('UNAUTHENTICATED', 'Invalid refresh token');
    }

    const now = new Date();

    // Reuse detection: replaying a revoked token revokes the entire token family
    if (existing.revokedAt !== null) {
      await this.prisma.refreshToken.updateMany({
        where: { familyId: existing.familyId, revokedAt: null },
        data: { revokedAt: now },
      });
      throw new DomainError(
        'UNAUTHENTICATED',
        'Refresh token reuse detected; session family revoked',
      );
    }

    if (existing.expiresAt <= now) {
      await this.prisma.refreshToken.update({
        where: { id: existing.id },
        data: { revokedAt: now },
      });
      throw new DomainError('UNAUTHENTICATED', 'Refresh token expired');
    }

    const newRawToken = generateSecureToken(32);
    const newTokenHash = sha256Hex(newRawToken);
    const newExpiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);

    await this.prisma.$transaction(async (tx) => {
      // Atomic compare-and-swap guards against concurrent refresh races
      const updated = await tx.refreshToken.updateMany({
        where: { id: existing.id, revokedAt: null },
        data: { revokedAt: now },
      });

      if (updated.count === 0) {
        await tx.refreshToken.updateMany({
          where: { familyId: existing.familyId, revokedAt: null },
          data: { revokedAt: now },
        });
        throw new DomainError(
          'UNAUTHENTICATED',
          'Refresh token reuse detected; session family revoked',
        );
      }

      await tx.refreshToken.create({
        data: {
          userId: existing.userId,
          familyId: existing.familyId,
          tokenHash: newTokenHash,
          expiresAt: newExpiresAt,
        },
      });
    });

    return {
      accessToken: this.signAccessToken(existing.user),
      expiresInSeconds: ACCESS_TOKEN_TTL_SECONDS,
      rawRefreshToken: newRawToken,
      user: existing.user,
    };
  }

  async logout(rawRefreshToken?: string): Promise<boolean> {
    if (!rawRefreshToken) return true;

    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256Hex(rawRefreshToken) },
      select: { familyId: true },
    });

    if (existing) {
      await this.prisma.refreshToken.updateMany({
        where: { familyId: existing.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    return true;
  }

  async logoutAll(userId: string): Promise<boolean> {
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: { tokenVersion: { increment: 1 } },
      }),
      this.prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      }),
    ]);
    return true;
  }

  async verifyAccessToken(
    token: string,
    loaders?: DataLoaders,
  ): Promise<AuthUser> {
    let payload: AccessTokenClaims;
    try {
      const decoded = jwt.verify(token, this.accessSecret);
      if (
        typeof decoded !== 'object' ||
        decoded === null ||
        decoded.type !== 'access' ||
        typeof decoded.sub !== 'string' ||
        typeof decoded.tokenVersion !== 'number'
      ) {
        throw new Error('Malformed token claims');
      }
      payload = decoded as AccessTokenClaims;
    } catch {
      throw new DomainError('UNAUTHENTICATED', 'Invalid or expired access token');
    }

    const user = loaders
      ? await loaders.userById.load(payload.sub)
      : await this.prisma.user.findUnique({ where: { id: payload.sub } });

    if (!user || user.tokenVersion !== payload.tokenVersion) {
      throw new DomainError('UNAUTHENTICATED', 'Session has been invalidated');
    }

    return {
      id: user.id,
      email: user.email,
      name: user.name,
      tokenVersion: user.tokenVersion,
    };
  }

  extractBearerToken(authHeader?: string | string[]): string | null {
    const raw = Array.isArray(authHeader) ? authHeader[0] : authHeader;
    if (!raw || typeof raw !== 'string') return null;
    const [scheme, token] = raw.trim().split(/\s+/);
    if (!scheme || scheme.toLowerCase() !== 'bearer' || !token) return null;
    return token;
  }

  setRefreshCookie(res: Response | undefined, rawToken: string): void {
    if (!res || typeof res.cookie !== 'function') return;
    res.cookie(REFRESH_COOKIE_NAME, rawToken, {
      httpOnly: true,
      secure: this.isProd,
      sameSite: 'lax',
      path: '/',
      maxAge: REFRESH_TOKEN_TTL_MS,
    });
  }

  clearRefreshCookie(res: Response | undefined): void {
    if (!res || typeof res.clearCookie !== 'function') return;
    res.clearCookie(REFRESH_COOKIE_NAME, {
      httpOnly: true,
      secure: this.isProd,
      sameSite: 'lax',
      path: '/',
    });
  }

  private async createSessionForUser(user: User): Promise<IssuedSession> {
    const rawRefreshToken = generateSecureToken(32);
    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        familyId: uuidv7(),
        tokenHash: sha256Hex(rawRefreshToken),
        expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
      },
    });

    return {
      accessToken: this.signAccessToken(user),
      expiresInSeconds: ACCESS_TOKEN_TTL_SECONDS,
      rawRefreshToken,
      user,
    };
  }

  private signAccessToken(user: User): string {
    const claims: AccessTokenClaims = {
      sub: user.id,
      email: user.email,
      tokenVersion: user.tokenVersion,
      type: 'access',
    };
    return jwt.sign(claims, this.accessSecret, {
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    });
  }
}
