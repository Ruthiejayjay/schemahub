import {
  CanActivate,
  ExecutionContext,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ApiKeyPrincipal, ApiKeyScope } from '../../common/auth/auth.types';
import { DomainError } from '../../common/errors/domain.error';
import { AuthService } from '../auth/auth.service';
import { ApiKeysService } from './api-keys.service';

export const REQUIRE_API_KEY_SCOPES = 'schemahub:require_api_key_scopes';

export const RequireApiKeyScopes = (...scopes: ApiKeyScope[]) =>
  SetMetadata(REQUIRE_API_KEY_SCOPES, scopes);

@Injectable()
export class ApiKeyAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly authService: AuthService,
    private readonly apiKeysService: ApiKeysService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<{
      headers?: { authorization?: string | string[] };
      apiKey?: ApiKeyPrincipal;
    }>();

    const rawKey = this.authService.extractBearerToken(
      req?.headers?.authorization,
    );
    if (!rawKey) {
      throw new DomainError('UNAUTHENTICATED', 'Missing API key');
    }

    const requiredScopes =
      this.reflector.getAllAndOverride<ApiKeyScope[]>(REQUIRE_API_KEY_SCOPES, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];

    req.apiKey = await this.apiKeysService.authenticate(rawKey, requiredScopes);
    return true;
  }
}