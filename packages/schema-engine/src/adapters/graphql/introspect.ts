import {
  buildASTSchema,
  isEnumType,
  isInputObjectType,
  isInterfaceType,
  isIntrospectionType,
  isObjectType,
  isScalarType,
  isSpecifiedScalarType,
  isUnionType,
  parse,
} from 'graphql';
import type { DocField, DocTree, DocTypeNode } from '../../types';

const ROOT_ORDER: Record<string, number> = {
  Query: 0,
  Mutation: 1,
  Subscription: 2,
};

function formatDefaultValue(val: unknown): string | undefined {
  if (val === undefined) return undefined;
  return JSON.stringify(val);
}

export function introspectGraphQLSchema(rawSdl: string): DocTree {
  const schema = buildASTSchema(parse(rawSdl));
  const queryType = schema.getQueryType()?.name;
  const mutationType = schema.getMutationType()?.name;
  const subscriptionType = schema.getSubscriptionType()?.name;

  const types: DocTypeNode[] = [];

  for (const [name, type] of Object.entries(schema.getTypeMap())) {
    if (isIntrospectionType(type) || isSpecifiedScalarType(type)) continue;

    if (isObjectType(type) || isInterfaceType(type)) {
      const fields: DocField[] = Object.values(type.getFields()).map((f) => ({
        name: f.name,
        type: f.type.toString(),
        description: f.description ?? undefined,
        isDeprecated: f.deprecationReason != null,
        deprecationReason: f.deprecationReason ?? undefined,
        args: f.args.map((a) => ({
          name: a.name,
          type: a.type.toString(),
          defaultValue: formatDefaultValue(a.defaultValue),
          description: a.description ?? undefined,
        })),
      }));

      types.push({
        name,
        kind: isObjectType(type) ? 'OBJECT' : 'INTERFACE',
        description: type.description ?? undefined,
        interfaces: type.getInterfaces().map((i) => i.name),
        fields,
      });
    } else if (isInputObjectType(type)) {
      const fields: DocField[] = Object.values(type.getFields()).map((f) => ({
        name: f.name,
        type: f.type.toString(),
        description: f.description ?? undefined,
        isDeprecated: f.deprecationReason != null,
        deprecationReason: f.deprecationReason ?? undefined,
      }));

      types.push({
        name,
        kind: 'INPUT_OBJECT',
        description: type.description ?? undefined,
        fields,
      });
    } else if (isEnumType(type)) {
      types.push({
        name,
        kind: 'ENUM',
        description: type.description ?? undefined,
        enumValues: type.getValues().map((v) => ({
          name: v.name,
          description: v.description ?? undefined,
          isDeprecated: v.deprecationReason != null,
          deprecationReason: v.deprecationReason ?? undefined,
        })),
      });
    } else if (isUnionType(type)) {
      types.push({
        name,
        kind: 'UNION',
        description: type.description ?? undefined,
        possibleTypes: type.getTypes().map((t) => t.name),
      });
    } else if (isScalarType(type)) {
      types.push({
        name,
        kind: 'SCALAR',
        description: type.description ?? undefined,
      });
    }
  }

  types.sort((a, b) => {
    const rankA = ROOT_ORDER[a.name] ?? 99;
    const rankB = ROOT_ORDER[b.name] ?? 99;
    if (rankA !== rankB) return rankA - rankB;
    return a.name.localeCompare(b.name);
  });

  return {
    format: 'GRAPHQL_SDL',
    queryType,
    mutationType,
    subscriptionType,
    types,
  };
}
