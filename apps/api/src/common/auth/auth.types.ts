import { OrgRole } from '@prisma/client';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  tokenVersion: number;
}

export type ApiKeyScope = 'schema:read' | 'schema:check' | 'schema:publish';

export const ALL_API_KEY_SCOPES: readonly ApiKeyScope[] = [
  'schema:read',
  'schema:check',
  'schema:publish',
] as const;

export interface ApiKeyPrincipal {
  id: string;
  projectId: string;
  organizationId: string;
  name: string;
  keyPrefix: string;
  scopes: ApiKeyScope[];
}

export const ORG_ROLE_RANK: Record<OrgRole, number> = {
  VIEWER: 1,
  MEMBER: 2,
  ADMIN: 3,
  OWNER: 4,
};

export function hasRequiredOrgRole(
  actualRole: OrgRole | null | undefined,
  requiredRole: OrgRole,
): boolean {
  if (!actualRole) return false;
  return ORG_ROLE_RANK[actualRole] >= ORG_ROLE_RANK[requiredRole];
}
