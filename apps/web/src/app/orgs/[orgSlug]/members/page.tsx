"use client";

import { Check, Minus, Trash2, UserPlus } from "lucide-react";
import { useParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useMutation, useQuery } from "urql";
import { useAuth } from "@/components/auth/AuthProvider";
import { RequireAuth } from "@/components/auth/RequireAuth";
import { formatTimestamp, shortHash } from "@/components/lib/format";
import { canManageOrg, type OrgRole } from "@/components/lib/rbac";
import { AppShell } from "@/components/shell/AppShell";
import {
  Button,
  FieldLabel,
  Input,
  Modal,
  Panel,
  PanelHeader,
  Select,
  Skeleton,
  StatusTag,
} from "@/components/ui";
import { extractGraphQLErrorMessage } from "@/lib/graphql/auth";
import {
  ADD_ORG_MEMBER_MUTATION,
  ORGANIZATION_MEMBERS_QUERY,
  REMOVE_ORG_MEMBER_MUTATION,
  UPDATE_ORG_MEMBER_ROLE_MUTATION,
  type AuditLogItem,
  type OrgMembersData,
} from "@/lib/graphql/org";

const RBAC_MATRIX: Array<{
  capability: string;
  OWNER: boolean;
  ADMIN: boolean;
  MEMBER: boolean;
  VIEWER: boolean;
}> = [
  {
    capability: "Manage org settings & member roles",
    OWNER: true,
    ADMIN: false,
    MEMBER: false,
    VIEWER: false,
  },
  {
    capability: "Manage projects, webhooks, API keys & approve breaking PRs",
    OWNER: true,
    ADMIN: true,
    MEMBER: false,
    VIEWER: false,
  },
  {
    capability: "Edit SDL, open proposals, comment & publish safe changes",
    OWNER: true,
    ADMIN: true,
    MEMBER: true,
    VIEWER: false,
  },
  {
    capability: "Browse schema versions, diffs, proposals & API docs",
    OWNER: true,
    ADMIN: true,
    MEMBER: true,
    VIEWER: true,
  },
];

export default function OrgMembersPage() {
  const params = useParams<{ orgSlug: string }>();
  return (
    <RequireAuth>
      <OrgMembersContent orgSlug={params.orgSlug} />
    </RequireAuth>
  );
}

function OrgMembersContent({ orgSlug }: { orgSlug: string }) {
  const { user } = useAuth();
  const [cursor, setCursor] = useState<string | null>(null);
  const [extraLogs, setExtraLogs] = useState<AuditLogItem[]>([]);

  const [{ data, fetching, error }, reexecute] = useQuery<OrgMembersData>({
    query: ORGANIZATION_MEMBERS_QUERY,
    variables: { slug: orgSlug, after: cursor },
    requestPolicy: "cache-and-network",
  });

  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<OrgRole>("MEMBER");
  const [actionError, setActionError] = useState<string | null>(null);

  const [{ fetching: adding }, addMember] = useMutation(
    ADD_ORG_MEMBER_MUTATION,
  );
  const [, updateRole] = useMutation(UPDATE_ORG_MEMBER_ROLE_MUTATION);
  const [, removeMember] = useMutation(REMOVE_ORG_MEMBER_MUTATION);

  const org = data?.organization;
  const isOwner = canManageOrg(org?.myRole);
  const members = org?.members ?? [];

  const pageLogs = org?.auditLogs.edges.map((e) => e.node) ?? [];
  const allLogs = cursor ? [...extraLogs, ...pageLogs] : pageLogs;
  const pageInfo = org?.auditLogs.pageInfo;

  async function handleAddMember(e: FormEvent) {
    e.preventDefault();
    if (!org) return;
    setActionError(null);

    const res = await addMember({
      organizationId: org.id,
      input: { email: inviteEmail.trim(), role: inviteRole },
    });

    if (res.error) {
      setActionError(
        extractGraphQLErrorMessage(res.error, "Could not add member."),
      );
      return;
    }

    setInviteEmail("");
    setInviteRole("MEMBER");
    setInviteOpen(false);
    reexecute({ requestPolicy: "network-only" });
  }

  async function handleRoleChange(userId: string, role: OrgRole) {
    if (!org) return;
    setActionError(null);
    const res = await updateRole({
      organizationId: org.id,
      userId,
      role,
    });
    if (res.error) {
      setActionError(
        extractGraphQLErrorMessage(res.error, "Could not update role."),
      );
      return;
    }
    reexecute({ requestPolicy: "network-only" });
  }

  async function handleRemove(userId: string) {
    if (!org) return;
    setActionError(null);
    const res = await removeMember({ organizationId: org.id, userId });
    if (res.error) {
      setActionError(
        extractGraphQLErrorMessage(res.error, "Could not remove member."),
      );
      return;
    }
    reexecute({ requestPolicy: "network-only" });
  }

  return (
    <AppShell orgSlug={orgSlug} orgName={org?.name}>
      <div className="mx-auto max-w-6xl p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
              Access Control &amp; Compliance
            </div>
            <h1 className="text-[20px] font-semibold tracking-tight mt-0.5">
              Team, RBAC &amp; Audit Log
            </h1>
          </div>

          {isOwner && (
            <Button variant="primary" onClick={() => setInviteOpen(true)}>
              <UserPlus className="h-3.5 w-3.5" />
              Add Member
            </Button>
          )}
        </div>

        {(error || actionError) && (
          <div className="rounded-[4px] border border-breaking/30 bg-breaking-bg px-3 py-2 text-xs text-breaking">
            {actionError ?? extractGraphQLErrorMessage(error)}
          </div>
        )}

        {/* Member Roster */}
        <Panel>
          <PanelHeader
            eyebrow="Roster"
            title={`Organization Members (${members.length})`}
            subtitle={
              isOwner
                ? "Owners can add registered users and adjust organization roles."
                : "Contact an organization Owner to add members or change roles."
            }
          />
          {fetching && !org ? (
            <div className="p-4 space-y-2">
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border bg-sidebar/60 font-mono text-[10px] uppercase tracking-wider text-muted">
                    <th className="px-4 py-2.5 font-semibold">User</th>
                    <th className="px-4 py-2.5 font-semibold">Role</th>
                    <th className="px-4 py-2.5 font-semibold">Joined</th>
                    <th className="px-4 py-2.5 font-semibold text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle text-xs">
                  {members.map((member) => {
                    const isSelf = member.userId === user?.id;
                    return (
                      <tr key={member.id} className="hover:bg-subtle/50">
                        <td className="px-4 py-3">
                          <div className="font-medium text-foreground">
                            {member.user.name}{" "}
                            {isSelf && (
                              <span className="font-mono text-[10px] text-muted">
                                (you)
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[11px] text-muted">
                            {member.user.email}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          {isOwner && !isSelf ? (
                            <Select
                              aria-label={`Role for ${member.user.name}`}
                              value={member.role}
                              onChange={(e) =>
                                handleRoleChange(
                                  member.userId,
                                  e.target.value as OrgRole,
                                )
                              }
                              className="w-32 font-mono text-xs"
                            >
                              <option value="OWNER">OWNER</option>
                              <option value="ADMIN">ADMIN</option>
                              <option value="MEMBER">MEMBER</option>
                              <option value="VIEWER">VIEWER</option>
                            </Select>
                          ) : (
                            <StatusTag
                              variant={
                                member.role === "OWNER"
                                  ? "brand"
                                  : member.role === "ADMIN"
                                    ? "safe"
                                    : "neutral"
                              }
                            >
                              {member.role}
                            </StatusTag>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-muted">
                          {formatTimestamp(member.createdAt)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {isOwner && !isSelf && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleRemove(member.userId)}
                              className="text-breaking hover:text-breaking"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Remove
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        {/* Compact RBAC Capability Matrix */}
        <Panel>
          <PanelHeader
            eyebrow="Authorization Policy"
            title="RBAC Capability Matrix"
            muted
          />
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-border font-mono text-[10px] uppercase tracking-wider text-muted">
                  <th className="px-4 py-2.5 font-semibold">Capability</th>
                  <th className="px-4 py-2.5 font-semibold text-center">
                    OWNER
                  </th>
                  <th className="px-4 py-2.5 font-semibold text-center">
                    ADMIN
                  </th>
                  <th className="px-4 py-2.5 font-semibold text-center">
                    MEMBER
                  </th>
                  <th className="px-4 py-2.5 font-semibold text-center">
                    VIEWER
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {RBAC_MATRIX.map((row) => (
                  <tr key={row.capability}>
                    <td className="px-4 py-2.5 text-secondary">
                      {row.capability}
                    </td>
                    {(["OWNER", "ADMIN", "MEMBER", "VIEWER"] as const).map(
                      (role) => (
                        <td key={role} className="px-4 py-2.5 text-center">
                          {row[role] ? (
                            <Check className="mx-auto h-3.5 w-3.5 text-safe" />
                          ) : (
                            <Minus className="mx-auto h-3.5 w-3.5 text-muted/60" />
                          )}
                        </td>
                      ),
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>

        {/* Append-Only Immutable Audit Log */}
        <Panel>
          <PanelHeader
            eyebrow="Append-Only Trail"
            title="Immutable Audit Log"
          />
          <div className="divide-y divide-border-subtle">
            {allLogs.map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <StatusTag variant="neutral">{log.action}</StatusTag>
                  <span className="font-medium text-foreground">
                    {log.actorUser?.name ?? "CI API Key"}
                  </span>
                  <span className="font-mono text-[11px] text-muted">
                    {log.resourceType} · {shortHash(log.resourceId)}
                  </span>
                </div>
                <span className="font-mono text-[11px] text-muted">
                  {formatTimestamp(log.createdAt)}
                </span>
              </div>
            ))}
          </div>
          {pageInfo?.hasNextPage && pageInfo.endCursor && (
            <div className="border-t border-border p-3 text-center">
              <Button
                variant="secondary"
                size="sm"
                loading={fetching}
                onClick={() => {
                  setExtraLogs(allLogs);
                  setCursor(pageInfo.endCursor);
                }}
              >
                Load Older Audit Entries
              </Button>
            </div>
          )}
        </Panel>
      </div>

      {/* Add Member Modal */}
      <Modal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        eyebrow="Organization Roster"
        title="Add Organization Member"
        description="Add an existing SchemaHub user account by email."
      >
        <form onSubmit={handleAddMember} className="space-y-4">
          <div>
            <FieldLabel htmlFor="invite-email">User Email</FieldLabel>
            <Input
              id="invite-email"
              type="email"
              required
              placeholder="teammate@company.dev"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
            />
          </div>
          <div>
            <FieldLabel htmlFor="invite-role">Role</FieldLabel>
            <Select
              id="invite-role"
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as OrgRole)}
              className="font-mono"
            >
              <option value="ADMIN">ADMIN</option>
              <option value="MEMBER">MEMBER</option>
              <option value="VIEWER">VIEWER</option>
              <option value="OWNER">OWNER</option>
            </Select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setInviteOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={adding}>
              Add Member
            </Button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}
