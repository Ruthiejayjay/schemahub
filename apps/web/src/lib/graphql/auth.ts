import { OrgRole } from "@/components/lib/rbac";
import { CombinedError } from "urql";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export interface AuthPayload {
  accessToken: string;
  expiresInSeconds: number;
  user: AuthUser;
}

export interface OrgSummary {
  id: string;
  name: string;
  slug: string;
  myRole: OrgRole | null;
  memberCount: number;
  projectCount: number;
}

export const LOGIN_MUTATION = /* GraphQL */ `
  mutation Login($input: LoginInput!) {
    login(input: $input) {
      accessToken
      expiresInSeconds
      user {
        id
        email
        name
        createdAt
        updatedAt
      }
    }
  }
`;

export const REGISTER_MUTATION = /* GraphQL */ `
  mutation Register($input: RegisterInput!) {
    register(input: $input) {
      accessToken
      expiresInSeconds
      user {
        id
        email
        name
        createdAt
        updatedAt
      }
    }
  }
`;

export const REFRESH_SESSION_MUTATION = /* GraphQL */ `
  mutation RefreshSession {
    refreshSession {
      accessToken
      expiresInSeconds
      user {
        id
        email
        name
        createdAt
        updatedAt
      }
    }
  }
`;

export const LOGOUT_MUTATION = /* GraphQL */ `
  mutation Logout {
    logout
  }
`;

export const MY_ORGANIZATIONS_QUERY = /* GraphQL */ `
  query MyOrganizations {
    myOrganizations {
      id
      name
      slug
      myRole
      memberCount
      projectCount
    }
  }
`;

export function getGraphQlErrorCode(
  error: CombinedError | undefined,
): string | null {
  const code = error?.graphQLErrors?.[0]?.extensions?.code;
  return typeof code === "string" ? code : null;
}

export function extractGraphQLErrorMessage(
  error: CombinedError | Error | null | undefined,
  fallback = "Something went wrong. Please try again.",
): string {
  if (!error) return fallback;
  if ("graphQLErrors" in error && error.graphQLErrors.length > 0) {
    return error.graphQLErrors[0].message || fallback;
  }
  if ("networkError" in error && error.networkError) {
    return "Unable to reach the SchemaHub API. Confirm the server is running.";
  }
  return error.message || fallback;
}
