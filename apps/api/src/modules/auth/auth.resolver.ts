import { UseGuards } from "@nestjs/common";
import { Args, Context, Mutation, Query, Resolver } from "@nestjs/graphql";
import type { AuthUser } from "../../common/auth/auth.types";
import { CurrentUser } from "../../common/auth/current-user.decorator";
import { DomainError } from "../../common/errors/domain.error";
import type { GqlContext } from "../../graphql/gql-context.type";
import { PrismaService } from "../../prisma/prisma.service";
import { REFRESH_COOKIE_NAME } from "./auth.constants";
import {
  AuthPayload,
  LoginInput,
  RegisterInput,
  UserModel,
} from "./auth.models";
import { AuthService } from "./auth.service";
import { GqlAuthGuard } from "./gql-auth.guard";

@Resolver(() => UserModel)
export class AuthResolver {
  constructor(
    private readonly authService: AuthService,
    private readonly prisma: PrismaService,
  ) {}

  @Mutation(() => AuthPayload)
  async register(
    @Args("input") input: RegisterInput,
    @Context() ctx: GqlContext,
  ): Promise<AuthPayload> {
    const session = await this.authService.register(input);
    this.authService.setRefreshCookie(ctx.res, session.rawRefreshToken);
    return {
      accessToken: session.accessToken,
      expiresInSeconds: session.expiresInSeconds,
      user: session.user,
    };
  }

  @Mutation(() => AuthPayload)
  async login(
    @Args("input") input: LoginInput,
    @Context() ctx: GqlContext,
  ): Promise<AuthPayload> {
    const session = await this.authService.login(input);
    this.authService.setRefreshCookie(ctx.res, session.rawRefreshToken);
    return {
      accessToken: session.accessToken,
      expiresInSeconds: session.expiresInSeconds,
      user: session.user,
    };
  }

  @Mutation(() => AuthPayload)
  async refreshSession(@Context() ctx: GqlContext): Promise<AuthPayload> {
    const rawCookie = ctx.req?.cookies?.[REFRESH_COOKIE_NAME] as
      | string
      | undefined;

    try {
      const session = await this.authService.refreshSession(rawCookie);
      this.authService.setRefreshCookie(ctx.res, session.rawRefreshToken);
      return {
        accessToken: session.accessToken,
        expiresInSeconds: session.expiresInSeconds,
        user: session.user,
      };
    } catch (err) {
      this.authService.clearRefreshCookie(ctx.res);
      throw err;
    }
  }

  @Mutation(() => Boolean)
  async logout(@Context() ctx: GqlContext): Promise<boolean> {
    const rawCookie = ctx.req?.cookies?.[REFRESH_COOKIE_NAME] as
      | string
      | undefined;
    await this.authService.logout(rawCookie);
    this.authService.clearRefreshCookie(ctx.res);
    return true;
  }

  @UseGuards(GqlAuthGuard)
  @Mutation(() => Boolean)
  async logoutAll(
    @CurrentUser() user: AuthUser,
    @Context() ctx: GqlContext,
  ): Promise<boolean> {
    await this.authService.logoutAll(user.id);
    this.authService.clearRefreshCookie(ctx.res);
    return true;
  }

  @UseGuards(GqlAuthGuard)
  @Query(() => UserModel)
  async me(
    @CurrentUser() user: AuthUser,
    @Context() ctx: GqlContext,
  ): Promise<UserModel> {
    const record = ctx.loaders
      ? await ctx.loaders.userById.load(user.id)
      : await this.prisma.user.findUnique({ where: { id: user.id } });
    if (!record) {
      throw new DomainError("UNAUTHENTICATED", "User account not found");
    }
    return record;
  }
}
