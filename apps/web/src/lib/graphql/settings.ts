export type ApiKeyScope = 'SCHEMA_READ' | 'SCHEMA_CHECK' | 'SCHEMA_PUBLISH';

export const API_KEY_SCOPE_OPTIONS: Array<{
  value: ApiKeyScope;
  label: string;
  description: string;
}> = [
  {
    value: 'SCHEMA_READ',
    label: 'schema:read',
    description: 'Read active and historical schema versions via API.',
  },
  {
    value: 'SCHEMA_CHECK',
    label: 'schema:check',
    description: 'Run non-mutating breaking-change and lint checks in CI.',
  },
  {
    value: 'SCHEMA_PUBLISH',
    label: 'schema:publish',
    description: 'Publish new schema versions directly from CD pipelines.',
  },
];

export function formatApiKeyScope(scope: string): string {
  const match = API_KEY_SCOPE_OPTIONS.find((opt) => opt.value === scope);
  return match ? match.label : scope;
}

export interface ProjectApiKeyItem {
  id: string;
  projectId: string;
  name: string;
  keyPrefix: string;
  scopes: ApiKeyScope[];
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  createdBy: {
    id: string;
    name: string;
  } | null;
}

export const UPDATE_PROJECT_MUTATION = /* GraphQL */ `
  mutation UpdateProject($projectId: ID!, $input: UpdateProjectInput!) {
    updateProject(projectId: $projectId, input: $input) {
      id
      name
      description
      targetEndpointUrl
      governancePolicy {
        requireApprovalForBreaking
        requireApprovalForDangerous
        lintRules {
          typeNamesPascalCase
          fieldNamesCamelCase
          enumValuesScreamingSnake
          inputTypeSuffix
          requireDeprecationReason
          requireDescriptions
        }
      }
    }
  }
`;

export const PROJECT_API_KEYS_QUERY = /* GraphQL */ `
  query ProjectApiKeys($projectId: ID!, $includeRevoked: Boolean) {
    projectApiKeys(projectId: $projectId, includeRevoked: $includeRevoked) {
      id
      projectId
      name
      keyPrefix
      scopes
      lastUsedAt
      expiresAt
      revokedAt
      createdAt
      createdBy {
        id
        name
      }
    }
  }
`;

export const CREATE_API_KEY_MUTATION = /* GraphQL */ `
  mutation CreateApiKey($projectId: ID!, $input: CreateApiKeyInput!) {
    createApiKey(projectId: $projectId, input: $input) {
      plainTextKey
      apiKey {
        id
        name
        keyPrefix
        scopes
        createdAt
      }
    }
  }
`;

export const REVOKE_API_KEY_MUTATION = /* GraphQL */ `
  mutation RevokeApiKey($apiKeyId: ID!) {
    revokeApiKey(apiKeyId: $apiKeyId) {
      id
      revokedAt
    }
  }
`;
