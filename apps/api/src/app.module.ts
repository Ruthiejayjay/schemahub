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
import { PrismaModule } from "./prisma/prisma.module";
import { RedisModule } from "./redis/redis.module";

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
        transport:
          process.env.NODE_ENV !== "production"
            ? { target: "pino-pretty", options: { singleLine: true } }
            : undefined,
      },
    }),
    PrismaModule,
    RedisModule,
    GraphqlSupportModule,
    GraphQLModule.forRootAsync<ApolloDriverConfig>({
      driver: ApolloDriver,
      inject: [DataLoaderFactory],
      useFactory: (dataLoaderFactory: DataLoaderFactory) => ({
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
          "graphql-ws": true,
        },
        context: ({
          req,
          res,
          extra,
        }: {
          req: Request & { user?: AuthUser };
          res: Response;
          extra?: { user?: AuthUser };
        }) => ({
          req,
          res,
          loaders: dataLoaderFactory.createLoaders(),
          user: extra?.user,
        }),
      }),
    }),
  ],
  controllers: [HealthController],
  providers: [SystemResolver],
})
export class AppModule {}
