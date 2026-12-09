import {
  buildASTSchema,
  GraphQLEnumType,
  GraphQLInputObjectType,
  GraphQLInterfaceType,
  GraphQLNamedType,
  GraphQLObjectType,
  GraphQLSchema,
  GraphQLType,
  GraphQLUnionType,
  isEnumType,
  isInputObjectType,
  isInterfaceType,
  isIntrospectionType,
  isListType,
  isNonNullType,
  isObjectType,
  isScalarType,
  isSpecifiedScalarType,
  isUnionType,
  parse,
} from 'graphql';
import type { SchemaChangeRecord } from '../../types';

/**
 * Covariant check (Output positions: Object/Interface field return types).
 * Safe if every value produced by `newType` is a valid value of `oldType`.
 * Examples:
 *  - String -> String!        => SAFE (narrowed)
 *  - String! -> String        => BREAKING (widened)
 *  - [String] -> [String!]!   => SAFE (both list & item narrowed)
 *  - [String!] -> [String]    => BREAKING (inner item widened)
 */
export function isOutputTypeChangeSafe(
  oldType: GraphQLType,
  newType: GraphQLType,
): boolean {
  if (isNonNullType(oldType)) {
    return (
      isNonNullType(newType) &&
      isOutputTypeChangeSafe(oldType.ofType, newType.ofType)
    );
  }
  // oldType is nullable; if newType became NonNull, unwrap and verify inner compatibility
  if (isNonNullType(newType)) {
    return isOutputTypeChangeSafe(oldType, newType.ofType);
  }
  if (isListType(oldType) && isListType(newType)) {
    return isOutputTypeChangeSafe(oldType.ofType, newType.ofType);
  }
  if (isListType(oldType) || isListType(newType)) {
    return false;
  }
  return oldType.name === newType.name;
}

/**
 * Contravariant check (Input positions: Field args & InputObject fields).
 * Exact dual of covariance: safe if every value valid for `oldType` is still valid for `newType`.
 * Examples:
 *  - String! -> String        => SAFE (widened)
 *  - String -> String!        => BREAKING (narrowed)
 *  - [String!] -> [String]    => SAFE
 *  - [String] -> [String!]    => BREAKING
 */
export function isInputTypeChangeSafe(
  oldType: GraphQLType,
  newType: GraphQLType,
): boolean {
  return isOutputTypeChangeSafe(newType, oldType);
}

function getTypeKind(type: GraphQLNamedType): string {
  if (isObjectType(type)) return 'OBJECT';
  if (isInterfaceType(type)) return 'INTERFACE';
  if (isInputObjectType(type)) return 'INPUT_OBJECT';
  if (isEnumType(type)) return 'ENUM';
  if (isUnionType(type)) return 'UNION';
  if (isScalarType(type)) return 'SCALAR';
  return 'UNKNOWN';
}

function getUserDefinedTypes(schema: GraphQLSchema): Map<string, GraphQLNamedType> {
  const map = new Map<string, GraphQLNamedType>();
  for (const [name, type] of Object.entries(schema.getTypeMap())) {
    if (isIntrospectionType(type) || isSpecifiedScalarType(type)) continue;
    map.set(name, type);
  }
  return map;
}

function normalizeDescription(desc: string | null | undefined): string {
  return (desc ?? '').trim();
}

function defaultValuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  return JSON.stringify(a) === JSON.stringify(b);
}

export function diffGraphQLSchemas(
  oldSdl: string | null,
  newSdl: string,
): SchemaChangeRecord[] {
  const newSchema = buildASTSchema(parse(newSdl));
  const newTypes = getUserDefinedTypes(newSchema);

  // Initial v1 publish: every defined type is a safe addition
  if (!oldSdl || oldSdl.trim() === '') {
    const initialChanges: SchemaChangeRecord[] = [];
    for (const [typeName, type] of newTypes) {
      initialChanges.push({
        criticality: 'SAFE',
        code: 'TYPE_ADDED',
        path: typeName,
        message: `Added ${getTypeKind(type).toLowerCase()} type ${typeName}.`,
        meta: { kind: getTypeKind(type) },
      });
    }
    return initialChanges;
  }

  const oldSchema = buildASTSchema(parse(oldSdl));
  const oldTypes = getUserDefinedTypes(oldSchema);
  const changes: SchemaChangeRecord[] = [];

  // 1. Removed types & modified existing types
  for (const [typeName, oldType] of oldTypes) {
    const newType = newTypes.get(typeName);
    if (!newType) {
      changes.push({
        criticality: 'BREAKING',
        code: 'TYPE_REMOVED',
        path: typeName,
        message: `Type ${typeName} was removed.`,
        meta: { oldKind: getTypeKind(oldType) },
      });
      continue;
    }

    const oldKind = getTypeKind(oldType);
    const newKind = getTypeKind(newType);
    if (oldKind !== newKind) {
      changes.push({
        criticality: 'BREAKING',
        code: 'TYPE_KIND_CHANGED',
        path: typeName,
        message: `Type ${typeName} changed kind from ${oldKind} to ${newKind}.`,
        meta: { oldKind, newKind },
      });
      continue;
    }

    if (normalizeDescription(oldType.description) !== normalizeDescription(newType.description)) {
      changes.push({
        criticality: 'SAFE',
        code: 'DESCRIPTION_CHANGED',
        path: typeName,
        message: `Description on ${typeName} was updated.`,
        meta: { oldDescription: oldType.description ?? null, newDescription: newType.description ?? null },
      });
    }

    if (
      (isObjectType(oldType) && isObjectType(newType)) ||
      (isInterfaceType(oldType) && isInterfaceType(newType))
    ) {
      diffObjectOrInterface(oldType, newType, changes);
    } else if (isInputObjectType(oldType) && isInputObjectType(newType)) {
      diffInputObject(oldType, newType, changes);
    } else if (isEnumType(oldType) && isEnumType(newType)) {
      diffEnum(oldType, newType, changes);
    } else if (isUnionType(oldType) && isUnionType(newType)) {
      diffUnion(oldType, newType, changes);
    }
  }

  // 2. Newly added types
  for (const [typeName, newType] of newTypes) {
    if (!oldTypes.has(typeName)) {
      changes.push({
        criticality: 'SAFE',
        code: 'TYPE_ADDED',
        path: typeName,
        message: `Added ${getTypeKind(newType).toLowerCase()} type ${typeName}.`,
        meta: { kind: getTypeKind(newType) },
      });
    }
  }

  return changes;
}

function diffObjectOrInterface(
  oldType: GraphQLObjectType | GraphQLInterfaceType,
  newType: GraphQLObjectType | GraphQLInterfaceType,
  changes: SchemaChangeRecord[],
): void {
  const typeName = oldType.name;

  // Implemented interfaces
  const oldIfaces = new Set(oldType.getInterfaces().map((i) => i.name));
  const newIfaces = new Set(newType.getInterfaces().map((i) => i.name));

  for (const iface of oldIfaces) {
    if (!newIfaces.has(iface)) {
      changes.push({
        criticality: 'BREAKING',
        code: 'INTERFACE_IMPLEMENTATION_REMOVED',
        path: `${typeName}`,
        message: `${typeName} no longer implements interface ${iface}.`,
        meta: { interface: iface },
      });
    }
  }
  for (const iface of newIfaces) {
    if (!oldIfaces.has(iface)) {
      changes.push({
        criticality: 'SAFE',
        code: 'INTERFACE_IMPLEMENTATION_ADDED',
        path: `${typeName}`,
        message: `${typeName} now implements interface ${iface}.`,
        meta: { interface: iface },
      });
    }
  }

  const oldFields = oldType.getFields();
  const newFields = newType.getFields();

  // Removed or modified fields
  for (const [fieldName, oldField] of Object.entries(oldFields)) {
    const path = `${typeName}.${fieldName}`;
    const newField = newFields[fieldName];
    if (!newField) {
      changes.push({
        criticality: 'BREAKING',
        code: 'FIELD_REMOVED',
        path,
        message: `Field ${path} was removed.`,
        meta: { oldType: oldField.type.toString() },
      });
      continue;
    }

    // Covariant output type check
    if (oldField.type.toString() !== newField.type.toString()) {
      const safe = isOutputTypeChangeSafe(oldField.type, newField.type);
      changes.push({
        criticality: safe ? 'SAFE' : 'BREAKING',
        code: 'FIELD_TYPE_CHANGED',
        path,
        message: safe
          ? `Output field ${path} safely narrowed from ${oldField.type} to ${newField.type}.`
          : `Output field ${path} changed incompatibly from ${oldField.type} to ${newField.type}.`,
        meta: { oldType: oldField.type.toString(), newType: newField.type.toString() },
      });
    }

    // Deprecation changes
    const wasDeprecated = oldField.deprecationReason != null;
    const isDeprecated = newField.deprecationReason != null;
    if (!wasDeprecated && isDeprecated) {
      changes.push({
        criticality: 'DANGEROUS',
        code: 'FIELD_DEPRECATED',
        path,
        message: `Field ${path} was marked @deprecated (${newField.deprecationReason}).`,
        meta: { reason: newField.deprecationReason },
      });
    } else if (wasDeprecated && !isDeprecated) {
      changes.push({
        criticality: 'SAFE',
        code: 'FIELD_DEPRECATION_REMOVED',
        path,
        message: `Deprecation was removed from field ${path}.`,
        meta: {},
      });
    }

    if (normalizeDescription(oldField.description) !== normalizeDescription(newField.description)) {
      changes.push({
        criticality: 'SAFE',
        code: 'DESCRIPTION_CHANGED',
        path,
        message: `Description on field ${path} was updated.`,
        meta: {},
      });
    }

    // Field arguments (contravariant)
    const oldArgs = new Map(oldField.args.map((a) => [a.name, a]));
    const newArgs = new Map(newField.args.map((a) => [a.name, a]));

    for (const [argName, oldArg] of oldArgs) {
      const argPath = `${path}.${argName}`;
      const newArg = newArgs.get(argName);
      if (!newArg) {
        changes.push({
          criticality: 'BREAKING',
          code: 'FIELD_ARGUMENT_REMOVED',
          path: argPath,
          message: `Argument ${argName} was removed from ${path}.`,
          meta: { oldType: oldArg.type.toString() },
        });
        continue;
      }

      if (oldArg.type.toString() !== newArg.type.toString()) {
        const safe = isInputTypeChangeSafe(oldArg.type, newArg.type);
        changes.push({
          criticality: safe ? 'SAFE' : 'BREAKING',
          code: 'FIELD_ARGUMENT_TYPE_CHANGED',
          path: argPath,
          message: safe
            ? `Argument ${argPath} safely widened from ${oldArg.type} to ${newArg.type}.`
            : `Argument ${argPath} changed incompatibly from ${oldArg.type} to ${newArg.type}.`,
          meta: { oldType: oldArg.type.toString(), newType: newArg.type.toString() },
        });
      }

      if (!defaultValuesEqual(oldArg.defaultValue, newArg.defaultValue)) {
        changes.push({
          criticality: 'DANGEROUS',
          code: 'FIELD_ARGUMENT_DEFAULT_CHANGED',
          path: argPath,
          message: `Default value for argument ${argPath} changed from ${JSON.stringify(oldArg.defaultValue)} to ${JSON.stringify(newArg.defaultValue)}.`,
          meta: { oldDefault: oldArg.defaultValue ?? null, newDefault: newArg.defaultValue ?? null },
        });
      }
    }

    for (const [argName, newArg] of newArgs) {
      if (!oldArgs.has(argName)) {
        const argPath = `${path}.${argName}`;
        const isRequiredWithoutDefault =
          isNonNullType(newArg.type) && newArg.defaultValue === undefined;
        changes.push({
          criticality: isRequiredWithoutDefault ? 'BREAKING' : 'SAFE',
          code: isRequiredWithoutDefault
            ? 'FIELD_ARGUMENT_ADDED_REQUIRED'
            : 'FIELD_ARGUMENT_ADDED_OPTIONAL',
          path: argPath,
          message: isRequiredWithoutDefault
            ? `Required argument ${argName}: ${newArg.type} added to ${path} without a default value.`
            : `Optional argument ${argName}: ${newArg.type} added to ${path}.`,
          meta: { newType: newArg.type.toString(), defaultValue: newArg.defaultValue ?? null },
        });
      }
    }
  }

  // Added fields
  for (const [fieldName, newField] of Object.entries(newFields)) {
    if (!oldFields[fieldName]) {
      changes.push({
        criticality: 'SAFE',
        code: 'FIELD_ADDED',
        path: `${typeName}.${fieldName}`,
        message: `Field ${typeName}.${fieldName}: ${newField.type} was added.`,
        meta: { newType: newField.type.toString() },
      });
    }
  }
}

function diffInputObject(
  oldType: GraphQLInputObjectType,
  newType: GraphQLInputObjectType,
  changes: SchemaChangeRecord[],
): void {
  const typeName = oldType.name;
  const oldFields = oldType.getFields();
  const newFields = newType.getFields();

  for (const [fieldName, oldField] of Object.entries(oldFields)) {
    const path = `${typeName}.${fieldName}`;
    const newField = newFields[fieldName];
    if (!newField) {
      changes.push({
        criticality: 'BREAKING',
        code: 'INPUT_FIELD_REMOVED',
        path,
        message: `Input field ${path} was removed.`,
        meta: { oldType: oldField.type.toString() },
      });
      continue;
    }

    if (oldField.type.toString() !== newField.type.toString()) {
      const safe = isInputTypeChangeSafe(oldField.type, newField.type);
      changes.push({
        criticality: safe ? 'SAFE' : 'BREAKING',
        code: 'INPUT_FIELD_TYPE_CHANGED',
        path,
        message: safe
          ? `Input field ${path} safely widened from ${oldField.type} to ${newField.type}.`
          : `Input field ${path} narrowed incompatibly from ${oldField.type} to ${newField.type}.`,
        meta: { oldType: oldField.type.toString(), newType: newField.type.toString() },
      });
    }

    if (!defaultValuesEqual(oldField.defaultValue, newField.defaultValue)) {
      changes.push({
        criticality: 'DANGEROUS',
        code: 'INPUT_FIELD_DEFAULT_CHANGED',
        path,
        message: `Default value for input field ${path} changed from ${JSON.stringify(oldField.defaultValue)} to ${JSON.stringify(newField.defaultValue)}.`,
        meta: { oldDefault: oldField.defaultValue ?? null, newDefault: newField.defaultValue ?? null },
      });
    }
  }

  for (const [fieldName, newField] of Object.entries(newFields)) {
    if (!oldFields[fieldName]) {
      const path = `${typeName}.${fieldName}`;
      const isRequiredWithoutDefault =
        isNonNullType(newField.type) && newField.defaultValue === undefined;
      changes.push({
        criticality: isRequiredWithoutDefault ? 'BREAKING' : 'SAFE',
        code: isRequiredWithoutDefault
          ? 'INPUT_FIELD_ADDED_REQUIRED'
          : 'INPUT_FIELD_ADDED_OPTIONAL',
        path,
        message: isRequiredWithoutDefault
          ? `Required input field ${path}: ${newField.type} was added without a default value.`
          : `Optional input field ${path}: ${newField.type} was added.`,
        meta: { newType: newField.type.toString(), defaultValue: newField.defaultValue ?? null },
      });
    }
  }
}

function diffEnum(
  oldType: GraphQLEnumType,
  newType: GraphQLEnumType,
  changes: SchemaChangeRecord[],
): void {
  const oldVals = new Map(oldType.getValues().map((v) => [v.name, v]));
  const newVals = new Map(newType.getValues().map((v) => [v.name, v]));

  for (const [valName] of oldVals) {
    if (!newVals.has(valName)) {
      changes.push({
        criticality: 'BREAKING',
        code: 'ENUM_VALUE_REMOVED',
        path: `${oldType.name}.${valName}`,
        message: `Enum value ${valName} was removed from ${oldType.name}.`,
        meta: { value: valName },
      });
    }
  }

  for (const [valName] of newVals) {
    if (!oldVals.has(valName)) {
      changes.push({
        criticality: 'DANGEROUS',
        code: 'ENUM_VALUE_ADDED',
        path: `${oldType.name}.${valName}`,
        message: `Enum value ${valName} was added to ${oldType.name} (check exhaustive switches in clients).`,
        meta: { value: valName },
      });
    }
  }
}

function diffUnion(
  oldType: GraphQLUnionType,
  newType: GraphQLUnionType,
  changes: SchemaChangeRecord[],
): void {
  const oldMembers = new Set(oldType.getTypes().map((t) => t.name));
  const newMembers = new Set(newType.getTypes().map((t) => t.name));

  for (const member of oldMembers) {
    if (!newMembers.has(member)) {
      changes.push({
        criticality: 'BREAKING',
        code: 'UNION_MEMBER_REMOVED',
        path: `${oldType.name}.${member}`,
        message: `Member type ${member} was removed from union ${oldType.name}.`,
        meta: { member },
      });
    }
  }

  for (const member of newMembers) {
    if (!oldMembers.has(member)) {
      changes.push({
        criticality: 'DANGEROUS',
        code: 'UNION_MEMBER_ADDED',
        path: `${oldType.name}.${member}`,
        message: `Member type ${member} was added to union ${oldType.name} (clients without fallback fragments may miss it).`,
        meta: { member },
      });
    }
  }
}