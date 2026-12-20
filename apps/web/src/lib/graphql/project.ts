import type { LintConfig } from '@schemahub/schema-engine';
import type { OrgRole } from '@/components/lib/rbac';

export interface ProjectEditorData {
  project: {
    id: string;
    organizationId: string;
    name: string;
    slug: string;
    schemaFormat: 'GRAPHQL_SDL' | 'OPENAPI_3';
    description: string | null;
    targetEndpointUrl: string | null;
    currentVersionId: string | null;
    latestVersionNumber: number;
    organization: {
      id: string;
      name: string;
      slug: string;
      myRole: OrgRole | null;
    };
    governancePolicy: {
      requireApprovalForBreaking: boolean;
      requireApprovalForDangerous: boolean;
      lintRules: Required<LintConfig>;
    };
    currentVersion: {
      id: string;
      versionNumber: number;
      sdl: string;
      sdlHash: string;
      commitMessage: string | null;
      createdAt: string;
    } | null;
  };
}

export interface SchemaPublishedEvent {
  schemaPublished: {
    id: string;
    versionNumber: number;
    sdlHash: string;
    commitMessage: string | null;
    createdAt: string;
  };
}

export const PROJECT_EDITOR_QUERY = /* GraphQL */ `
  query ProjectEditor($orgSlug: String!, $projectSlug: String!) {
    project(orgSlug: $orgSlug, projectSlug: $projectSlug) {
      id
      organizationId
      name
      slug
      schemaFormat
      description
      targetEndpointUrl
      currentVersionId
      latestVersionNumber
      organization {
        id
        name
        slug
        myRole
      }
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
      currentVersion {
        id
        versionNumber
        sdl
        sdlHash
        commitMessage
        createdAt
      }
    }
  }
`;

export const CREATE_PROPOSAL_MUTATION = /* GraphQL */ `
  mutation CreateProposal($projectId: ID!, $input: CreateProposalInput!) {
    createProposal(projectId: $projectId, input: $input) {
      id
      proposalNumber
      title
      status
      breakingCount
      dangerousCount
      safeCount
    }
  }
`;

export const SCHEMA_PUBLISHED_SUBSCRIPTION = /* GraphQL */ `
  subscription SchemaPublished($projectId: ID!) {
    schemaPublished(projectId: $projectId) {
      id
      versionNumber
      sdlHash
      commitMessage
      createdAt
    }
  }
`;