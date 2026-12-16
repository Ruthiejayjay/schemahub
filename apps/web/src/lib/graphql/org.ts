import type { OrgRole } from '@/components/lib/rbac';

export interface ProjectSummary {
  id: string;
  organizationId: string;
  name: string;
  slug: string;
  schemaFormat: 'GRAPHQL_SDL' | 'OPENAPI_3';
  description: string | null;
  targetEndpointUrl: string | null;
  currentVersionId: string | null;
  latestVersionNumber: number;
  createdAt: string;
  updatedAt: string;
  governancePolicy: {
    requireApprovalForBreaking: boolean;
    requireApprovalForDangerous: boolean;
  };
  currentVersion: {
    id: string;
    versionNumber: number;
    sdlHash: string;
    createdAt: string;
  } | null;
  proposals: {
    edges: Array<{
      node: {
        id: string;
      };
    }>;
  };
}

export interface AuditLogItem {
  id: string;
  action: string;
  resourceType: string;
  resourceId: string;
  metadata: Record<string, unknown>;
  createdAt: string;
  actorUser: {
    id: string;
    name: string;
    email: string;
  } | null;
}

export interface OrgMemberItem {
  id: string;
  organizationId: string;
  userId: string;
  role: OrgRole;
  createdAt: string;
  user: {
    id: string;
    name: string;
    email: string;
  };
}

export interface OrgDashboardData {
  organization: {
    id: string;
    name: string;
    slug: string;
    myRole: OrgRole | null;
    memberCount: number;
    projectCount: number;
    projects: ProjectSummary[];
    auditLogs: {
      edges: Array<{ cursor: string; node: AuditLogItem }>;
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  };
}

export interface OrgMembersData {
  organization: {
    id: string;
    name: string;
    slug: string;
    myRole: OrgRole | null;
    members: OrgMemberItem[];
    auditLogs: {
      edges: Array<{ cursor: string; node: AuditLogItem }>;
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  };
}

export const ORGANIZATION_DASHBOARD_QUERY = /* GraphQL */ `
  query OrganizationDashboard($slug: String!) {
    organization(slug: $slug) {
      id
      name
      slug
      myRole
      memberCount
      projectCount
      projects {
        id
        name
        slug
        schemaFormat
        latestVersionNumber
        currentVersion {
          id
          versionNumber
          sdlHash
        }
        proposals(status: OPEN, first: 5) {
          edges {
            node {
              id
            }
          }
        }
      }
      auditLogs(first: 10) {
        edges {
          node {
            id
            action
            resourceType
            resourceId
            createdAt
            actorUser {
              id
              name
            }
          }
        }
      }
    }
  }
`;

export const ORGANIZATION_MEMBERS_QUERY = /* GraphQL */ `
  query OrganizationMembers($slug: String!, $after: String) {
    organization(slug: $slug) {
      id
      name
      slug
      myRole
      members {
        id
        organizationId
        userId
        role
        createdAt
        user {
          id
          name
          email
        }
      }
      auditLogs(first: 20, after: $after) {
        edges {
          cursor
          node {
            id
            action
            resourceType
            resourceId
            metadata
            createdAt
            actorUser {
              id
              name
              email
            }
          }
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
  }
`;

export const CREATE_ORGANIZATION_MUTATION = /* GraphQL */ `
  mutation CreateOrganization($input: CreateOrganizationInput!) {
    createOrganization(input: $input) {
      id
      name
      slug
    }
  }
`;

export const CREATE_PROJECT_MUTATION = /* GraphQL */ `
  mutation CreateProject($organizationId: ID!, $input: CreateProjectInput!) {
    createProject(organizationId: $organizationId, input: $input) {
      id
      name
      slug
      schemaFormat
      latestVersionNumber
    }
  }
`;

export const PUBLISH_SCHEMA_MUTATION = /* GraphQL */ `
  mutation PublishSchema($projectId: ID!, $input: PublishSchemaInput!) {
    publishSchema(projectId: $projectId, input: $input) {
      id
      versionNumber
      sdlHash
    }
  }
`;

export const ADD_ORG_MEMBER_MUTATION = /* GraphQL */ `
  mutation AddOrganizationMember(
    $organizationId: ID!
    $input: AddOrganizationMemberInput!
  ) {
    addOrganizationMember(organizationId: $organizationId, input: $input) {
      id
      userId
      role
    }
  }
`;

export const UPDATE_ORG_MEMBER_ROLE_MUTATION = /* GraphQL */ `
  mutation UpdateOrganizationMemberRole(
    $organizationId: ID!
    $userId: ID!
    $role: OrgRole!
  ) {
    updateOrganizationMemberRole(
      organizationId: $organizationId
      userId: $userId
      role: $role
    ) {
      id
      userId
      role
    }
  }
`;

export const REMOVE_ORG_MEMBER_MUTATION = /* GraphQL */ `
  mutation RemoveOrganizationMember($organizationId: ID!, $userId: ID!) {
    removeOrganizationMember(organizationId: $organizationId, userId: $userId)
  }
`;

export function toSlug(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}