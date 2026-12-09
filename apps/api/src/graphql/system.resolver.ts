import { Field, ObjectType, Query, Resolver } from '@nestjs/graphql';
import { listSupportedFormats } from '@schemahub/schema-engine';

@ObjectType()
export class ServerInfo {
  @Field()
  service: string;

  @Field()
  version: string;

  @Field(() => [String])
  supportedFormats: string[];
}

@Resolver()
export class SystemResolver {
  @Query(() => ServerInfo)
  serverInfo(): ServerInfo {
    return {
      service: 'SchemaHub API',
      version: '0.1.0',
      supportedFormats: listSupportedFormats(),
    };
  }
}
