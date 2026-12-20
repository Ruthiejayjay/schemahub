export type OrgRole = "OWNER" | "ADMIN" | "MEMBER" | "VIEWER";

const ROLE_RANK: Record<OrgRole, number> = {
  VIEWER: 1,
  MEMBER: 2,
  ADMIN: 3,
  OWNER: 4,
};

export interface GovernancePolicy {
  requireApprovalForBreaking: boolean;
  requireApprovalForDangerous: boolean;
}

export interface ChangeCounts {
  breaking: number;
  dangerous: number;
  safe: number;
}

export function hasMinRole(
  role: OrgRole | null | undefined,
  minRole: OrgRole,
): boolean {
  if (!role) return false;
  return ROLE_RANK[role] >= ROLE_RANK[minRole];
}

export function canManageOrg(role: OrgRole | null | undefined): boolean {
  return role === "OWNER";
}

export function canManageMembers(role: OrgRole | null | undefined): boolean {
  return hasMinRole(role, "ADMIN");
}

export function canManageProjects(role: OrgRole | null | undefined): boolean {
  return hasMinRole(role, "ADMIN");
}

export function canApproveProposals(role: OrgRole | null | undefined): boolean {
  return hasMinRole(role, "ADMIN");
}

export function canManageWebhooks(role: OrgRole | null | undefined): boolean {
  return hasMinRole(role, "ADMIN");
}

export function canManageApiKeys(role: OrgRole | null | undefined): boolean {
  return hasMinRole(role, "ADMIN");
}

export function canAuthorSchemas(role: OrgRole | null | undefined): boolean {
  return hasMinRole(role, "MEMBER");
}

export function canPublishDirectly(
  role: OrgRole | null | undefined,
  counts: ChangeCounts,
  policy: GovernancePolicy,
): { allowed: boolean; reason?: string } {
  if (!canAuthorSchemas(role)) {
    return { allowed: false, reason: "VIEWER role has read-only access." };
  }

  const totalChanges = counts.breaking + counts.dangerous + counts.safe;
  if (totalChanges === 0) {
    return {
      allowed: false,
      reason: "No schema changes detected against active head.",
    };
  }

  if (counts.breaking > 0 && policy.requireApprovalForBreaking) {
    return {
      allowed: false,
      reason: "Breaking changes require Admin or Owner approval via Proposal.",
    };
  }

  if (counts.dangerous > 0 && policy.requireApprovalForDangerous) {
    return {
      allowed: false,
      reason: "Dangerous changes require Admin or Owner approval via Proposal.",
    };
  }

  return { allowed: true };
}
