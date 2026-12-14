import { ApolloServerPluginLandingPageLocalDefault } from "@apollo/server/plugin/landingPage/default";
import { ApolloDriver, ApolloDriverConfig } from "@nestjs/apollo";
import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { GraphQLModule } from "@nestjs/graphql";
import type { Request, Response } from "express";
import { LoggerModule } from "nestjs-pino";
import { join } from "node:path";
import type { AuthUser } from "./common/auth/auth.types";
import {
  createComplexityPlugin,
  MAX_QUERY_COMPLEXITY,
} from "./graphql/complexity.plugin";
import { DataLoaderFactory } from "./graphql/dataloaders.factory";
import {
  createDepthLimitRule,
  MAX_QUERY_DEPTH,
} from "./graphql/depth-limit.rule";
import { registerGraphQLEnums } from "./graphql/enums";
import { formatGraphQLError } from "./graphql/format-error";
import { GraphqlSupportModule } from "./graphql/graphql-support.module";
import { SystemResolver } from "./graphql/system.resolver";
import { HealthController } from "./health/health.controller";
import { AuditModule } from "./modules/audit/audit.module";
import { AuthModule } from "./modules/auth/auth.module";
import { OrganizationsModule } from "./modules/organizations/organizations.module";
import { AuthService } from "./modules/auth/auth.service";
import { ApiKeysModule } from "./modules/api-keys/api-keys.module";
import { ProjectsModule } from "./modules/projects/projects.module";
import { PrismaModule } from "./prisma/prisma.module";
import { RedisModule } from "./redis/redis.module";
import { RegistryModule } from "./modules/registry/registry.module";
import { ProposalsModule } from "./modules/proposals/proposals.module";
import { DomainError } from "./common/errors/domain.error";
import { WebhooksModule } from "./modules/webhooks/webhooks.module";

registerGraphQLEnums();

const enableSandbox =
  process.env.NODE_ENV !== "production" ||
  process.env.ENABLE_GRAPHQL_SANDBOX === "true";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [".env", "../../.env"],
    }),
    LoggerModule.forRoot({
      pinoHttp: {
        level:
          process.env.NODE_ENV === "test"
            ? "silent"
            : (process.env.LOG_LEVEL ?? "info"),
        redact: [
          "req.headers.authorization",
          "req.headers.cookie",
          'res.headers["set-cookie"]',
        ],
        transport:
          process.env.NODE_ENV !== "production" &&
          process.env.NODE_ENV !== "test"
            ? { target: "pino-pretty", options: { singleLine: true } }
            : undefined,
      },
    }),
    PrismaModule,
    RedisModule,
    GraphqlSupportModule,
    AuthModule,
    AuditModule,
    OrganizationsModule,
    ApiKeysModule,
    ProjectsModule,
    RegistryModule,
    ProposalsModule,
    WebhooksModule,
    GraphQLModule.forRootAsync<ApolloDriverConfig>({
      driver: ApolloDriver,
      imports: [GraphqlSupportModule, AuthModule],
      inject: [DataLoaderFactory, AuthService],
      useFactory: (
        dataLoaderFactory: DataLoaderFactory,
        authService: AuthService,
      ) => ({
        autoSchemaFile:
          process.env.NODE_ENV === "production"
            ? true
            : join(process.cwd(), "src/schema.gql"),
        sortSchema: true,
        playground: false,
        introspection: enableSandbox,
        validationRules: [createDepthLimitRule(MAX_QUERY_DEPTH)],
        formatError: formatGraphQLError,
        plugins: [
          ...(enableSandbox
            ? [ApolloServerPluginLandingPageLocalDefault()]
            : []),
          createComplexityPlugin(MAX_QUERY_COMPLEXITY),
        ],
        subscriptions: {
          "graphql-ws": {
            onConnect: async (ctx) => {
              const params = ctx.connectionParams as
                | Record<string, unknown>
                | undefined;
              const rawAuth = (params?.authorization ??
                params?.Authorization) as string | undefined;
              const token = authService.extractBearerToken(rawAuth);
              if (!token) {
                throw new DomainError(
                  "UNAUTHENTICATED",
                  "WebSocket authentication required",
                );
              }
              const user = await authService.verifyAccessToken(token);
              (ctx.extra as Record<string, unknown>).user = user;
            },
          },
        },
        context: ({
          req,
          res,
          extra,
          connectionParams,
        }: {
          req: Request & { user?: AuthUser };
          res: Response;
          extra?: { user?: AuthUser };
          connectionParams?: Record<string, unknown>;
        }) => ({
          req,
          res,
          loaders: dataLoaderFactory.createLoaders(),
          user: extra?.user,
          connectionParams,
        }),
      }),
    }),
  ],
  controllers: [HealthController],
  providers: [SystemResolver],
})
export class AppModule {}
