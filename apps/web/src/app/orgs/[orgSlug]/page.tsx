'use client';

import { ArrowUpRight, FolderGit2, Plus } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from 'urql';
import { RequireAuth } from '@/components/auth/RequireAuth';
import { formatRelativeTime, shortHash } from '@/components/lib/format';
import { canManageProjects } from '@/components/lib/rbac';
import { AppShell } from '@/components/shell/AppShell';
import {
  Button,
  EmptyState,
  FieldLabel,
  Input,
  Modal,
  Panel,
  PanelHeader,
  Skeleton,
  StatusTag,
  Toggle,
} from '@/components/ui';
import { extractGraphQLErrorMessage } from '@/lib/graphql/auth';
import {
  CREATE_PROJECT_MUTATION,
  ORGANIZATION_DASHBOARD_QUERY,
  toSlug,
  type OrgDashboardData,
} from '@/lib/graphql/org';

export default function OrgDashboardPage() {
  const params = useParams<{ orgSlug: string }>();
  return (
    <RequireAuth>
      <OrgDashboardContent orgSlug={params.orgSlug} />
    </RequireAuth>
  );
}

function OrgDashboardContent({ orgSlug }: { orgSlug: string }) {
  const [{ data, fetching, error }, reexecute] = useQuery<OrgDashboardData>({
    query: ORGANIZATION_DASHBOARD_QUERY,
    variables: { slug: orgSlug },
    requestPolicy: 'cache-and-network',
  });

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [requireBreaking, setRequireBreaking] = useState(true);
  const [requireDangerous, setRequireDangerous] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [{ fetching: creating }, createProject] = useMutation(
    CREATE_PROJECT_MUTATION,
  );

  const org = data?.organization;
  const projects = org?.projects ?? [];
  const auditLogs = org?.auditLogs.edges.map((e) => e.node) ?? [];

  const totalVersions = projects.reduce(
    (sum, p) => sum + p.latestVersionNumber,
    0,
  );
  const totalOpenProposals = projects.reduce(
    (sum, p) => sum + p.proposals.edges.length,
    0,
  );

  async function handleCreateProject(e: FormEvent) {
    e.preventDefault();
    if (!org) return;
    setFormError(null);

    const res = await createProject({
      organizationId: org.id,
      input: {
        name: name.trim(),
        slug: slug.trim() || undefined,
        schemaFormat: 'GRAPHQL_SDL',
        description: description.trim() || undefined,
        governancePolicy: {
          requireApprovalForBreaking: requireBreaking,
          requireApprovalForDangerous: requireDangerous,
        },
      },
    });

    if (res.error) {
      setFormError(
        extractGraphQLErrorMessage(res.error, 'Could not create graph project.'),
      );
      return;
    }

    setName('');
    setSlug('');
    setDescription('');
    setCreateOpen(false);
    reexecute({ requestPolicy: 'network-only' });
  }

  return (
    <AppShell orgSlug={orgSlug} orgName={org?.name}>
      <div className="mx-auto max-w-6xl p-6 space-y-6">
        {/* Page Header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
              Organization Overview
            </div>
            <div className="flex items-center gap-2.5 mt-0.5">
              <h1 className="text-[20px] font-semibold tracking-tight">
                {org?.name ?? orgSlug}
              </h1>
              {org?.myRole && <StatusTag variant="brand">{org.myRole}</StatusTag>}
            </div>
          </div>

          {canManageProjects(org?.myRole) && (
            <Button variant="primary" onClick={() => setCreateOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              New Graph Project
            </Button>
          )}
        </div>

        {error && (
          <div className="rounded-[4px] border border-breaking/30 bg-breaking-bg px-3 py-2 text-xs text-breaking">
            {extractGraphQLErrorMessage(error)}
          </div>
        )}

        {/* Hairline KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 rounded-[6px] border border-border bg-card divide-y lg:divide-y-0 lg:divide-x divide-border">
          {[
            { label: 'Active Graphs', value: org?.projectCount ?? 0 },
            { label: 'Open Proposals', value: totalOpenProposals },
            { label: 'Published Versions', value: totalVersions },
            { label: 'Team Members', value: org?.memberCount ?? 0 },
          ].map((kpi) => (
            <div key={kpi.label} className="px-4 py-3.5">
              <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
                {kpi.label}
              </div>
              <div className="mt-1 font-mono text-2xl font-semibold text-foreground">
                {fetching && !org ? <Skeleton className="h-7 w-12" /> : kpi.value}
              </div>
            </div>
          ))}
        </div>

        {/* Graph Projects Table */}
        <Panel>
          <PanelHeader
            eyebrow="Schema Registries"
            title="Graph Projects"
            subtitle="Select a graph to edit SDL, review proposals, explore docs, or inspect webhook deliveries."
          />

          {fetching && !org ? (
            <div className="p-4 space-y-2.5">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : projects.length === 0 ? (
            <EmptyState
              icon={<FolderGit2 className="h-4 w-4" />}
              title="No graph projects yet"
              description="Create your first GraphQL project to start versioning schemas and gating breaking changes."
              action={
                canManageProjects(org?.myRole) ? (
                  <Button variant="primary" onClick={() => setCreateOpen(true)}>
                    <Plus className="h-3.5 w-3.5" />
                    New Graph Project
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border bg-sidebar/60 font-mono text-[10px] uppercase tracking-wider text-muted">
                    <th className="px-4 py-2.5 font-semibold">Graph</th>
                    <th className="px-4 py-2.5 font-semibold">Active Version</th>
                    <th className="px-4 py-2.5 font-semibold">Canonical Hash</th>
                    <th className="px-4 py-2.5 font-semibold">Open Proposals</th>
                    <th className="px-4 py-2.5 font-semibold text-right">
                      Workspace
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle text-xs">
                  {projects.map((project) => {
                    const base = `/orgs/${orgSlug}/projects/${project.slug}`;
                    const openCount = project.proposals.edges.length;
                    return (
                      <tr
                        key={project.id}
                        className="hover:bg-subtle/60 transition-colors"
                      >
                        <td className="px-4 py-3">
                          <Link
                            href={`${base}/editor`}
                            className="font-medium text-foreground hover:text-brand"
                          >
                            {project.name}
                          </Link>
                          <div className="font-mono text-[11px] text-muted">
                            {project.slug} · {project.schemaFormat}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          {project.latestVersionNumber > 0 ? (
                            <StatusTag variant="safe" dot>
                              v{project.latestVersionNumber} live
                            </StatusTag>
                          ) : (
                            <StatusTag variant="neutral">unpublished</StatusTag>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-secondary">
                          {shortHash(project.currentVersion?.sdlHash)}
                        </td>
                        <td className="px-4 py-3">
                          {openCount > 0 ? (
                            <StatusTag variant="dangerous">
                              {openCount} open
                            </StatusTag>
                          ) : (
                            <span className="font-mono text-muted">0</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-3 font-mono text-[11px]">
                            <Link
                              href={`${base}/editor`}
                              className="text-brand hover:underline inline-flex items-center gap-0.5"
                            >
                              Editor
                              <ArrowUpRight className="h-3 w-3" />
                            </Link>
                            <Link
                              href={`${base}/proposals`}
                              className="text-secondary hover:text-foreground"
                            >
                              Proposals
                            </Link>
                            <Link
                              href={`${base}/docs`}
                              className="text-secondary hover:text-foreground"
                            >
                              Docs
                            </Link>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        {/* Organization Activity Feed */}
        <Panel>
          <PanelHeader
            eyebrow="Immutable Ledger"
            title="Recent Organization Activity"
            actions={
              <Link
                href={`/orgs/${orgSlug}/members`}
                className="font-mono text-[11px] text-brand hover:underline"
              >
                Full audit log
              </Link>
            }
          />
          {auditLogs.length === 0 ? (
            <EmptyState
              title="No activity recorded yet"
              description="Project creations, schema publishes, and proposal reviews appear here."
            />
          ) : (
            <div className="divide-y divide-border-subtle">
              {auditLogs.map((log) => (
                <div
                  key={log.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <StatusTag variant="neutral">{log.action}</StatusTag>
                    <span className="font-medium text-foreground">
                      {log.actorUser?.name ?? 'CI API Key'}
                    </span>
                    <span className="font-mono text-[11px] text-muted truncate">
                      {log.resourceType} · {shortHash(log.resourceId)}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-muted">
                    {formatRelativeTime(log.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>

      {/* Create Graph Project Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        eyebrow="New Registry"
        title="Create Graph Project"
        description="Configure a GraphQL SDL registry and breaking-change policy."
      >
        <form onSubmit={handleCreateProject} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <FieldLabel htmlFor="modal-proj-name">Graph Name</FieldLabel>
              <Input
                id="modal-proj-name"
                required
                placeholder="Identity Graph"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setSlug(toSlug(e.target.value));
                }}
              />
            </div>
            <div>
              <FieldLabel htmlFor="modal-proj-slug">Slug</FieldLabel>
              <Input
                id="modal-proj-slug"
                required
                className="font-mono"
                placeholder="identity-graph"
                value={slug}
                onChange={(e) => setSlug(toSlug(e.target.value))}
              />
            </div>
          </div>

          <div>
            <FieldLabel htmlFor="modal-proj-desc">Description</FieldLabel>
            <Input
              id="modal-proj-desc"
              placeholder="Optional description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div className="rounded-[4px] border border-border bg-sidebar/50 p-3 space-y-3">
            <Toggle
              checked={requireBreaking}
              onChange={setRequireBreaking}
              label="Gate BREAKING changes behind approval"
            />
            <Toggle
              checked={requireDangerous}
              onChange={setRequireDangerous}
              label="Gate DANGEROUS changes behind approval"
            />
          </div>

          {formError && (
            <div className="rounded-[4px] border border-breaking/30 bg-breaking-bg px-3 py-2 text-xs text-breaking">
              {formError}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setCreateOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={creating}>
              Create Project
            </Button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}