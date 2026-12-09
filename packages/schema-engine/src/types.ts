export type SchemaFormat = 'GRAPHQL_SDL' | 'OPENAPI_3';

export type ChangeCriticality = 'BREAKING' | 'DANGEROUS' | 'SAFE';

export type SchemaChangeCode =
  | 'TYPE_REMOVED'
  | 'TYPE_ADDED'
  | 'TYPE_KIND_CHANGED'
  | 'FIELD_REMOVED'
  | 'FIELD_ADDED'
  | 'FIELD_TYPE_CHANGED'
  | 'FIELD_DEPRECATED'
  | 'FIELD_DEPRECATION_REMOVED'
  | 'FIELD_ARGUMENT_REMOVED'
  | 'FIELD_ARGUMENT_ADDED_REQUIRED'
  | 'FIELD_ARGUMENT_ADDED_OPTIONAL'
  | 'FIELD_ARGUMENT_TYPE_CHANGED'
  | 'FIELD_ARGUMENT_DEFAULT_CHANGED'
  | 'INPUT_FIELD_REMOVED'
  | 'INPUT_FIELD_ADDED_REQUIRED'
  | 'INPUT_FIELD_ADDED_OPTIONAL'
  | 'INPUT_FIELD_TYPE_CHANGED'
  | 'INPUT_FIELD_DEFAULT_CHANGED'
  | 'ENUM_VALUE_REMOVED'
  | 'ENUM_VALUE_ADDED'
  | 'UNION_MEMBER_REMOVED'
  | 'UNION_MEMBER_ADDED'
  | 'INTERFACE_IMPLEMENTATION_REMOVED'
  | 'INTERFACE_IMPLEMENTATION_ADDED'
  | 'DESCRIPTION_CHANGED';

export interface SchemaChangeRecord {
  criticality: ChangeCriticality;
  code: SchemaChangeCode;
  path: string;
  message: string;
  meta: Record<string, unknown>;
}

export type LintRuleCode =
  | 'TYPE_NAMES_PASCAL_CASE'
  | 'FIELD_NAMES_CAMEL_CASE'
  | 'ENUM_VALUES_SCREAMING_SNAKE'
  | 'INPUT_TYPE_SUFFIX'
  | 'REQUIRE_DEPRECATION_REASON'
  | 'REQUIRE_DESCRIPTIONS';

export type LintSeverity = 'ERROR' | 'WARNING';

export interface LintDiagnostic {
  rule: LintRuleCode;
  severity: LintSeverity;
  message: string;
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
}

export interface LintConfig {
  typeNamesPascalCase?: boolean;
  fieldNamesCamelCase?: boolean;
  enumValuesScreamingSnake?: boolean;
  inputTypeSuffix?: boolean;
  requireDeprecationReason?: boolean;
  requireDescriptions?: boolean;
}

export interface ValidationErrorDetail {
  message: string;
  line?: number;
  column?: number;
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationErrorDetail[];
}

export interface CanonicalResult {
  canonicalContent: string;
  sha256: string;
}

export interface DocField {
  name: string;
  type: string;
  description?: string;
  isDeprecated: boolean;
  deprecationReason?: string;
  args?: Array<{
    name: string;
    type: string;
    defaultValue?: string;
    description?: string;
  }>;
}

export interface DocTypeNode {
  name: string;
  kind: 'OBJECT' | 'INPUT_OBJECT' | 'ENUM' | 'INTERFACE' | 'UNION' | 'SCALAR';
  description?: string;
  fields?: DocField[];
  enumValues?: Array<{
    name: string;
    description?: string;
    isDeprecated: boolean;
    deprecationReason?: string;
  }>;
  possibleTypes?: string[];
  interfaces?: string[];
}

export interface DocTree {
  format: SchemaFormat;
  queryType?: string;
  mutationType?: string;
  subscriptionType?: string;
  types: DocTypeNode[];
}

export interface SchemaAdapter {
  readonly format: SchemaFormat;
  validate(rawContent: string): ValidationResult;
  canonicalize(rawContent: string): Promise<CanonicalResult>;
  lint(rawContent: string, config?: LintConfig): LintDiagnostic[];
  diff(oldContent: string | null, newContent: string): SchemaChangeRecord[];
  introspect(rawContent: string): DocTree;
}
