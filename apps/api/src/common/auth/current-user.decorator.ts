import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { GqlExecutionContext } from '@nestjs/graphql';
import type { ApiKeyPrincipal, AuthUser } from './auth.types';

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser | undefined => {
    if (ctx.getType<'graphql' | 'http'>() === 'graphql') {
      const gqlCtx = GqlExecutionContext.create(ctx).getContext<{
        user?: AuthUser;
        req?: { user?: AuthUser };
      }>();
      return gqlCtx.user ?? gqlCtx.req?.user;
    }
    const req = ctx.switchToHttp().getRequest<{ user?: AuthUser }>();
    return req?.user;
  },
);

export const CurrentApiKey = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): ApiKeyPrincipal | undefined => {
    const req = ctx.switchToHttp().getRequest<{ apiKey?: ApiKeyPrincipal }>();
    return req?.apiKey;
  },
);
