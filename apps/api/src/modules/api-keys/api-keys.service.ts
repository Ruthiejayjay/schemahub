import { Injectable } from '@nestjs/common';
import { ApiKey, OrgRole } from '@prisma/client';
import { z } from 'zod';
import {
  ALL_API_KEY_SCOPES,
  type ApiKeyPrincipal,
  type ApiKeyScope,
} from '../../common/auth/auth.types';
import { generateApiKey, sha256Hex } from '../../common/crypto/crypto.util';
import { DomainError } from '../../common/errors/domain.error';
import { assertUuid, parseWithZod } from '../../common/validation/zod.util';
import type { DataLoaders } from '../../graphql/dataloaders.factory';
import { ApiKeyScopeEnum } from '../../graphql/enums';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthorizationService } from '../auth/authorization.service';
import { CreateApiKeyInput } from './api-keys.models';

const createApiKeySchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'API key name must be at least 2 characters')
    .max(120, 'API key name must be 120 characters or fewer'),
  scopes: z
    .array(z.nativeEnum(ApiKeyScopeEnum))
    .min(1, 'Select at least one API key scope')
    .transform((arr) => [...new Set(arr)]),
  expiresAt: z
    .date()
    .refine((d) => d.getTime() > Date.now(), 'Expiry date must be in the future')
    .nullable()
    .optional(),
});

export function normalizeApiKeyScopes(raw: unknown): ApiKeyScopeEnum[] {
  if (!Array.isArray(raw)) return [];
  const validSet = new Set<string>(ALL_API_KEY_SCOPES);
  return raw.filter(
    (s): s is ApiKeyScopeEnum => typeof s === 'string' && validSet.has(s),
  );
}

@Injectable()
export class ApiKeysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly authorizationService: AuthorizationService,
  ) {}

  async listByProject(
    projectId: string,
    includeRevoked = false,
  ): Promise<ApiKey[]> {
    assertUuid(projectId, 'projectId');
    return this.prisma.apiKey.findMany({
      where: {
        projectId,
        ...(includeRevoked ? {} : { revokedAt: null }),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  async create(
    actorUserId: string,
    projectId: string,
    input: CreateApiKeyInput,
  ): Promise<{ apiKey: ApiKey; plainTextKey: string }> {
    assertUuid(projectId, 'projectId');
    const parsed = parseWithZod(createApiKeySchema, {
      name: input.name,
      scopes: input.scopes,
      expiresAt: input.expiresAt ?? null,
    });

    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, organizationId: true },
    });
    if (!project) {
      throw new DomainError('NOT_FOUND', 'Project not found');
    }

    const { plainTextKey, keyPrefix, keyHash } = generateApiKey();

    const apiKey = await this.prisma.$transaction(async (tx) => {
      const created = await tx.apiKey.create({
        data: {
          projectId: project.id,
          createdById: actorUserId,
          name: parsed.name,
          keyPrefix,
          keyHash,
          scopes: parsed.scopes,
          expiresAt: parsed.expiresAt ?? null,
        },
      });

      await this.auditService.record(
        {
          organizationId: project.organizationId,
          projectId: project.id,
          actorUserId,
          action: 'api_key.created',
          resourceType: 'API_KEY',
          resourceId: created.id,
          metadata: {
            name: created.name,
            keyPrefix: created.keyPrefix,
            scopes: parsed.scopes,
          },
        },
        tx,
      );

      return created;
    });

    return { apiKey, plainTextKey };
  }

  async revoke(
    actorUserId: string,
    apiKeyId: string,
    loaders?: DataLoaders,
  ): Promise<ApiKey> {
    assertUuid(apiKeyId, 'apiKeyId');
    const existing = await this.prisma.apiKey.findUnique({
      where: { id: apiKeyId },
      include: { project: { select: { organizationId: true } } },
    });
    if (!existing) {
      throw new DomainError('NOT_FOUND', 'API key not found');
    }

    await this.authorizationService.requireOrgRole(
      actorUserId,
      existing.project.organizationId,
      OrgRole.ADMIN,
      loaders,
    );

    if (existing.revokedAt) {
      return existing;
    }

    return this.prisma.$transaction(async (tx) => {
      const revoked = await tx.apiKey.update({
        where: { id: existing.id },
        data: { revokedAt: new Date() },
      });

      await this.auditService.record(
        {
          organizationId: existing.project.organizationId,
          projectId: existing.projectId,
          actorUserId,
          action: 'api_key.revoked',
          resourceType: 'API_KEY',
          resourceId: revoked.id,
          metadata: { name: revoked.name, keyPrefix: revoked.keyPrefix },
        },
        tx,
      );

      return revoked;
    });
  }

  async authenticate(
    rawKey: string,
    requiredScopes: ApiKeyScope[] = [],
  ): Promise<ApiKeyPrincipal> {
    if (!rawKey.startsWith('sh_live_')) {
      throw new DomainError('UNAUTHENTICATED', 'Invalid API key');
    }

    const record = await this.prisma.apiKey.findUnique({
      where: { keyHash: sha256Hex(rawKey) },
      include: { project: { select: { organizationId: true } } },
    });

    if (!record) {
      throw new DomainError('UNAUTHENTICATED', 'Invalid API key');
    }
    if (record.revokedAt !== null) {
      throw new DomainError('UNAUTHENTICATED', 'API key has been revoked');
    }
    if (record.expiresAt && record.expiresAt <= new Date()) {
      throw new DomainError('UNAUTHENTICATED', 'API key has expired');
    }

    const scopes = normalizeApiKeyScopes(record.scopes) as ApiKeyScope[];
    for (const needed of requiredScopes) {
      if (!scopes.includes(needed)) {
        throw new DomainError(
          'FORBIDDEN',
          `API key is missing required scope "${needed}"`,
          { requiredScope: needed },
        );
      }
    }

    await this.prisma.apiKey.update({
      where: { id: record.id },
      data: { lastUsedAt: new Date() },
    });

    return {
      id: record.id,
      projectId: record.projectId,
      organizationId: record.project.organizationId,
      name: record.name,
      keyPrefix: record.keyPrefix,
      scopes,
    };
  }
}
