'use client';

import {
  getSchemaAdapter,
  type ChangeCriticality,
  type LintDiagnostic,
  type SchemaChangeRecord,
  type ValidationErrorDetail,
} from '@schemahub/schema-engine';
import {
  AlertTriangle,
  CheckCircle2,
  GitPullRequest,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
} from 'lucide-react';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useSubscription } from 'urql';
import { RequireAuth } from '@/components/auth/RequireAuth';
import {
  SchemaMonacoEditor,
  type EditorLocation,
} from '@/components/editor/SchemaMonacoEditor';
import { cn } from '@/components/lib/cn';
import { shortHash } from '@/components/lib/format';
import {
  canApproveProposals,
  canAuthorSchemas,
  canPublishDirectly,
} from '@/components/lib/rbac';
import { AppShell } from '@/components/shell/AppShell';
import {
  AstChangeRow,
  Button,
  EmptyState,
  FieldLabel,
  Input,
  Modal,
  Skeleton,
  StatusTag,
  Textarea,
  Toggle,
} from '@/components/ui';
import { extractGraphQLErrorMessage } from '@/lib/graphql/auth';
import { PUBLISH_SCHEMA_MUTATION } from '@/lib/graphql/org';
import {
  CREATE_PROPOSAL_MUTATION,
  PROJECT_EDITOR_QUERY,
  SCHEMA_PUBLISHED_SUBSCRIPTION,
  type ProjectEditorData,
  type SchemaPublishedEvent,
} from '@/lib/graphql/project';

const EMPTY_STARTER_SDL = `"""
Root GraphQL Query type.
"""
type Query {
  health: String!
}
`;

type FilterTab = 'ALL' | ChangeCriticality;

export default function ProjectEditorPage() {
  const params = useParams<{ orgSlug: string; projectSlug: string }>();
  return (
    <RequireAuth>
      <ProjectEditorContent
        orgSlug={params.orgSlug}
        projectSlug={params.projectSlug}
      />
    </RequireAuth>
  );
}

function ProjectEditorContent({
  orgSlug,
  projectSlug,
}: {
  orgSlug: string;
  projectSlug: string;
}) {
  const router = useRouter();

  const [{ data, fetching, error }, reexecute] = useQuery<ProjectEditorData>({
    query: PROJECT_EDITOR_QUERY,
    variables: { orgSlug, projectSlug },
    requestPolicy: 'cache-and-network',
  });

  const project = data?.project;
  const myRole = project?.organization.myRole;
  const baseSdl = project?.currentVersion?.sdl ?? null;

  const [draftSdl, setDraftSdl] = useState('');
  const [debouncedSdl, setDebouncedSdl] = useState('');
  const [loadedVersionKey, setLoadedVersionKey] = useState<string | null>(null);
  const [staleHeadNotice, setStaleHeadNotice] = useState<number | null>(null);

  const [filterTab, setFilterTab] = useState<FilterTab>('ALL');
  const [jumpTo, setJumpTo] = useState<EditorLocation | null>(null);

  // Publish modal state
  const [publishOpen, setPublishOpen] = useState(false);
  const [commitMessage, setCommitMessage] = useState('');
  const [gitSha, setGitSha] = useState('');
  const [overrideBreaking, setOverrideBreaking] = useState(false);

  // Proposal modal state
  const [proposalOpen, setProposalOpen] = useState(false);
  const [proposalTitle, setProposalTitle] = useState('');
  const [proposalDesc, setProposalDesc] = useState('');

  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const [{ fetching: publishing }, publishSchema] = useMutation(
    PUBLISH_SCHEMA_MUTATION,
  );
  const [{ fetching: creatingProposal }, createProposal] = useMutation(
    CREATE_PROPOSAL_MUTATION,
  );

  // Live subscription: notify if another teammate publishes a newer version
  const [subResult] = useSubscription<SchemaPublishedEvent>({
    query: SCHEMA_PUBLISHED_SUBSCRIPTION,
    variables: { projectId: project?.id ?? '' },
    pause: !project?.id,
  });

  useEffect(() => {
    const published = subResult.data?.schemaPublished;
    if (!published || !project) return;
    if (published.versionNumber > project.latestVersionNumber) {
      setStaleHeadNotice(published.versionNumber);
    }
  }, [project, subResult.data]);

  // Seed editor once project head loads (without clobbering user edits)
  useEffect(() => {
    if (!project) return;
    const key = `${project.id}:${project.currentVersion?.id ?? 'empty'}`;
    if (loadedVersionKey === null) {
      const initial = project.currentVersion?.sdl ?? EMPTY_STARTER_SDL;
      setDraftSdl(initial);
      setDebouncedSdl(initial);
      setLoadedVersionKey(key);
    }
  }, [loadedVersionKey, project]);

  // Debounce AST analysis by 180ms while typing
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSdl(draftSdl), 180);
    return () => clearTimeout(timer);
  }, [draftSdl]);

  // Client-side AST validation, linting, and 18-rule diff via @schemahub/schema-engine
  const analysis = useMemo(() => {
    const empty = {
      valid: true,
      validationErrors: [] as ValidationErrorDetail[],
      lintDiagnostics: [] as LintDiagnostic[],
      lintErrors: [] as LintDiagnostic[],
      lintWarnings: [] as LintDiagnostic[],
      changes: [] as SchemaChangeRecord[],
      counts: { breaking: 0, dangerous: 0, safe: 0 },
    };

    if (!debouncedSdl.trim()) return empty;

    const adapter = getSchemaAdapter('GRAPHQL_SDL');
    const validation = adapter.validate(debouncedSdl);
    if (!validation.valid) {
      return {
        ...empty,
        valid: false,
        validationErrors: validation.errors,
      };
    }

    const lintDiagnostics = adapter.lint(
      debouncedSdl,
      project?.governancePolicy.lintRules,
    );
    const lintErrors = lintDiagnostics.filter((d) => d.severity === 'ERROR');
    const lintWarnings = lintDiagnostics.filter((d) => d.severity === 'WARNING');

    const changes = adapter.diff(baseSdl, debouncedSdl);
    const counts = {
      breaking: changes.filter((c) => c.criticality === 'BREAKING').length,
      dangerous: changes.filter((c) => c.criticality === 'DANGEROUS').length,
      safe: changes.filter((c) => c.criticality === 'SAFE').length,
    };

    return {
      valid: true,
      validationErrors: [],
      lintDiagnostics,
      lintErrors,
      lintWarnings,
      changes,
      counts,
    };
  }, [baseSdl, debouncedSdl, project?.governancePolicy.lintRules]);

  const policy = project?.governancePolicy ?? {
    requireApprovalForBreaking: true,
    requireApprovalForDangerous: false,
  };

  const publishCheck = useMemo(() => {
    if (!analysis.valid) {
      return { allowed: false, reason: 'Fix GraphQL syntax errors before publishing.' };
    }
    if (analysis.lintErrors.length > 0) {
      return {
        allowed: false,
        reason: `Resolve ${analysis.lintErrors.length} lint error(s) before publishing.`,
      };
    }
    return canPublishDirectly(myRole, analysis.counts, policy);
  }, [analysis, myRole, policy]);

  const isAdminOrOwner = canApproveProposals(myRole);
  const canAuthor = canAuthorSchemas(myRole);
  const hasAnyChanges = analysis.changes.length > 0;
  const canOpenProposal =
    canAuthor &&
    analysis.valid &&
    analysis.lintErrors.length === 0 &&
    hasAnyChanges;

  const filteredChanges = useMemo(() => {
    if (filterTab === 'ALL') return analysis.changes;
    return analysis.changes.filter((c) => c.criticality === filterTab);
  }, [analysis.changes, filterTab]);

  function handleResetToHead() {
    const next = project?.currentVersion?.sdl ?? EMPTY_STARTER_SDL;
    setDraftSdl(next);
    setDebouncedSdl(next);
    setActionError(null);
    setActionSuccess(null);
  }

  function handleReloadLatestHead() {
    setStaleHeadNotice(null);
    setLoadedVersionKey(null);
    reexecute({ requestPolicy: 'network-only' });
  }

  async function handlePublish(e: FormEvent) {
    e.preventDefault();
    if (!project) return;
    setActionError(null);
    setActionSuccess(null);

    const res = await publishSchema({
      projectId: project.id,
      input: {
        sdl: draftSdl,
        commitMessage: commitMessage.trim() || undefined,
        gitSha: gitSha.trim() || undefined,
        overrideBreaking: overrideBreaking || undefined,
      },
    });

    if (res.error) {
      setActionError(
        extractGraphQLErrorMessage(res.error, 'Failed to publish schema version.'),
      );
      return;
    }

    const versionNumber = res.data?.publishSchema?.versionNumber;
    setPublishOpen(false);
    setCommitMessage('');
    setGitSha('');
    setOverrideBreaking(false);
    setStaleHeadNotice(null);
    setLoadedVersionKey(null);
    setActionSuccess(
      versionNumber ? `Published version v${versionNumber} to registry.` : 'Published new version.',
    );
    reexecute({ requestPolicy: 'network-only' });
  }

  async function handleCreateProposal(e: FormEvent) {
    e.preventDefault();
    if (!project) return;
    setActionError(null);

    const res = await createProposal({
      projectId: project.id,
      input: {
        title: proposalTitle.trim(),
        description: proposalDesc.trim() || undefined,
        candidateSdl: draftSdl,
      },
    });

    if (res.error) {
      setActionError(
        extractGraphQLErrorMessage(res.error, 'Failed to create schema proposal.'),
      );
      return;
    }

    setProposalOpen(false);
    router.push(`/orgs/${orgSlug}/projects/${projectSlug}/proposals`);
  }

  return (
    <AppShell
      orgSlug={orgSlug}
      orgName={project?.organization.name}
      project={
        project
          ? {
              slug: project.slug,
              name: project.name,
              schemaFormat: project.schemaFormat,
              latestVersionNumber: project.latestVersionNumber,
              sdlHash: project.currentVersion?.sdlHash,
              requireApprovalForBreaking:
                project.governancePolicy.requireApprovalForBreaking,
            }
          : { slug: projectSlug, name: projectSlug }
      }
    >
      <div className="flex h-[calc(100vh-56px)] flex-col">
        {/* Top status notifications */}
        {(error || actionError) && (
          <div className="border-b border-breaking/30 bg-breaking-bg px-4 py-2 text-xs text-breaking">
            {actionError ?? extractGraphQLErrorMessage(error)}
          </div>
        )}

        {actionSuccess && (
          <div className="flex items-center justify-between border-b border-safe/30 bg-safe-bg px-4 py-2 text-xs text-safe">
            <span>{actionSuccess}</span>
            <button
              type="button"
              onClick={() => setActionSuccess(null)}
              className="font-mono text-[10px] underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {staleHeadNotice !== null && (
          <div className="flex items-center justify-between border-b border-dangerous/30 bg-dangerous-bg px-4 py-2 text-xs text-dangerous">
            <span>
              Head advanced to v{staleHeadNotice} while you were editing. Reload
              latest head before publishing to avoid conflicts.
            </span>
            <Button
              variant="secondary"
              size="sm"
              onClick={handleReloadLatestHead}
            >
              <RefreshCw className="h-3 w-3" />
              Reload v{staleHeadNotice}
            </Button>
          </div>
        )}

        {/* Main Split Workspace */}
        {fetching && !project ? (
          <div className="p-6 space-y-3">
            <Skeleton className="h-8 w-64" />
            <Skeleton className="h-[60vh] w-full" />
          </div>
        ) : (
          <div className="grid flex-1 min-h-0 lg:grid-cols-12">
            {/* Left Pane: Monaco SDL Editor + Lint Footer */}
            <section className="lg:col-span-7 flex flex-col min-h-0 border-r border-border">
              {/* Editor Toolbar */}
              <div className="flex items-center justify-between border-b border-border bg-sidebar px-4 py-2">
                <div className="flex items-center gap-2.5">
                  <span className="font-mono text-xs font-medium text-foreground">
                    schema.graphql
                  </span>
                  <span className="font-mono text-[10px] text-muted">
                    base:{' '}
                    {project?.currentVersion
                      ? `v${project.currentVersion.versionNumber} (${shortHash(project.currentVersion.sdlHash)})`
                      : 'none'}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  {!analysis.valid ? (
                    <StatusTag variant="breaking">
                      {analysis.validationErrors.length} syntax error
                    </StatusTag>
                  ) : analysis.lintErrors.length > 0 ? (
                    <StatusTag variant="breaking">
                      {analysis.lintErrors.length} lint error
                    </StatusTag>
                  ) : analysis.lintWarnings.length > 0 ? (
                    <StatusTag variant="dangerous">
                      {analysis.lintWarnings.length} lint warn
                    </StatusTag>
                  ) : (
                    <StatusTag variant="safe">valid sdl</StatusTag>
                  )}

                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleResetToHead}
                    disabled={!hasAnyChanges && analysis.valid}
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset
                  </Button>
                </div>
              </div>

              {/* Monaco Editor */}
              <div className="flex-1 min-h-[340px] bg-code">
                <SchemaMonacoEditor
                  value={draftSdl}
                  onChange={setDraftSdl}
                  readOnly={!canAuthor}
                  validationErrors={analysis.validationErrors}
                  lintDiagnostics={analysis.lintDiagnostics}
                  jumpTo={jumpTo}
                />
              </div>

              {/* Lint & Validation Footer Bar */}
              <div className="border-t border-border bg-card max-h-40 overflow-y-auto">
                <div className="flex items-center justify-between border-b border-border-subtle bg-sidebar/70 px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider text-muted">
                  <span>
                    Diagnostics ({analysis.validationErrors.length + analysis.lintDiagnostics.length})
                  </span>
                  <span>Click any issue to jump to line</span>
                </div>

                {analysis.validationErrors.length === 0 &&
                analysis.lintDiagnostics.length === 0 ? (
                  <div className="px-3 py-2 font-mono text-[11px] text-safe">
                    No syntax or lint issues detected.
                  </div>
                ) : (
                  <div className="divide-y divide-border-subtle">
                    {analysis.validationErrors.map((err, idx) => (
                      <button
                        key={`syntax-${idx}`}
                        type="button"
                        onClick={() =>
                          setJumpTo({
                            line: err.line ?? 1,
                            column: err.column ?? 1,
                            nonce: Date.now(),
                          })
                        }
                        className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-xs hover:bg-subtle cursor-pointer"
                      >
                        <StatusTag variant="breaking">SYNTAX</StatusTag>
                        <span className="font-mono text-[11px] text-muted">
                          {err.line ?? 1}:{err.column ?? 1}
                        </span>
                        <span className="truncate text-foreground">
                          {err.message}
                        </span>
                      </button>
                    ))}
                    {analysis.lintDiagnostics.map((diag, idx) => (
                      <button
                        key={`lint-${diag.rule}-${diag.line}-${idx}`}
                        type="button"
                        onClick={() =>
                          setJumpTo({
                            line: diag.line,
                            column: diag.column,
                            nonce: Date.now(),
                          })
                        }
                        className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-xs hover:bg-subtle cursor-pointer"
                      >
                        <StatusTag
                          variant={
                            diag.severity === 'ERROR' ? 'breaking' : 'dangerous'
                          }
                        >
                          {diag.severity}
                        </StatusTag>
                        <span className="font-mono text-[11px] text-muted">
                          {diag.line}:{diag.column}
                        </span>
                        <span className="truncate text-foreground">
                          {diag.message}
                        </span>
                        <span className="ml-auto font-mono text-[10px] text-muted shrink-0">
                          {diag.rule}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* Right Pane: Policy Gate + AST Change Inspector */}
            <aside className="lg:col-span-5 flex flex-col min-h-0 bg-canvas">
              {/* Policy Gate Header & Summary */}
              <div className="border-b border-border bg-card p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
                      AST Breaking-Change Gate
                    </div>
                    <h2 className="text-[14px] font-semibold text-foreground">
                      Policy Evaluation
                    </h2>
                  </div>
                  {analysis.counts.breaking > 0 ? (
                    <StatusTag variant="breaking">
                      {analysis.counts.breaking} breaking
                    </StatusTag>
                  ) : analysis.counts.dangerous > 0 ? (
                    <StatusTag variant="dangerous">
                      {analysis.counts.dangerous} dangerous
                    </StatusTag>
                  ) : hasAnyChanges ? (
                    <StatusTag variant="safe">safe to publish</StatusTag>
                  ) : (
                    <StatusTag variant="neutral">no diff</StatusTag>
                  )}
                </div>

                {/* Counts Strip */}
                <div className="grid grid-cols-3 rounded-[4px] border border-border divide-x divide-border bg-sidebar/40 text-center">
                  <div className="py-2">
                    <div className="font-mono text-base font-semibold text-breaking">
                      {analysis.counts.breaking}
                    </div>
                    <div className="font-mono text-[10px] uppercase text-muted">
                      Breaking
                    </div>
                  </div>
                  <div className="py-2">
                    <div className="font-mono text-base font-semibold text-dangerous">
                      {analysis.counts.dangerous}
                    </div>
                    <div className="font-mono text-[10px] uppercase text-muted">
                      Dangerous
                    </div>
                  </div>
                  <div className="py-2">
                    <div className="font-mono text-base font-semibold text-safe">
                      {analysis.counts.safe}
                    </div>
                    <div className="font-mono text-[10px] uppercase text-muted">
                      Safe
                    </div>
                  </div>
                </div>

                {/* Gate Explanation */}
                <div
                  className={cn(
                    'flex items-start gap-2 rounded-[4px] border px-3 py-2 text-xs',
                    publishCheck.allowed
                      ? 'border-safe/30 bg-safe-bg text-safe'
                      : analysis.counts.breaking > 0 || !analysis.valid
                        ? 'border-breaking/30 bg-breaking-bg text-breaking'
                        : 'border-border bg-subtle text-secondary',
                  )}
                >
                  {publishCheck.allowed ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                  ) : analysis.counts.breaking > 0 ? (
                    <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  )}
                  <span>
                    {publishCheck.allowed
                      ? 'All checks passed. Changes satisfy project governance policy for direct publish.'
                      : publishCheck.reason}
                  </span>
                </div>

                {/* Action Buttons */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    variant="primary"
                    disabled={
                      !(
                        publishCheck.allowed ||
                        (isAdminOrOwner &&
                          canOpenProposal &&
                          (analysis.counts.breaking > 0 ||
                            analysis.counts.dangerous > 0))
                      )
                    }
                    onClick={() => {
                      setActionError(null);
                      setOverrideBreaking(
                        !publishCheck.allowed && isAdminOrOwner,
                      );
                      setPublishOpen(true);
                    }}
                  >
                    <Send className="h-3.5 w-3.5" />
                    {!publishCheck.allowed && isAdminOrOwner && canOpenProposal
                      ? 'Override & Publish'
                      : 'Publish Version'}
                  </Button>

                  <Button
                    variant="secondary"
                    disabled={!canOpenProposal}
                    onClick={() => {
                      setActionError(null);
                      setProposalTitle(
                        analysis.counts.breaking > 0
                          ? `Breaking schema update (${analysis.counts.breaking} breaking)`
                          : 'Proposed schema update',
                      );
                      setProposalOpen(true);
                    }}
                  >
                    <GitPullRequest className="h-3.5 w-3.5" />
                    Open Proposal
                  </Button>
                </div>
              </div>

              {/* Filter Tabs */}
              <div className="flex items-center gap-1 border-b border-border bg-sidebar px-3 py-1.5">
                {(
                  [
                    { key: 'ALL', label: `All (${analysis.changes.length})` },
                    {
                      key: 'BREAKING',
                      label: `Breaking (${analysis.counts.breaking})`,
                    },
                    {
                      key: 'DANGEROUS',
                      label: `Dangerous (${analysis.counts.dangerous})`,
                    },
                    { key: 'SAFE', label: `Safe (${analysis.counts.safe})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setFilterTab(tab.key)}
                    className={cn(
                      'rounded-[3px] px-2 py-1 font-mono text-[11px] transition-colors cursor-pointer',
                      filterTab === tab.key
                        ? 'bg-card text-foreground border border-border font-medium'
                        : 'text-secondary hover:text-foreground',
                    )}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* AST Change Rows */}
              <div className="flex-1 overflow-y-auto bg-card">
                {filteredChanges.length === 0 ? (
                  <EmptyState
                    title={
                      hasAnyChanges
                        ? `No ${filterTab.toLowerCase()} changes`
                        : 'No schema changes yet'
                    }
                    description={
                      hasAnyChanges
                        ? 'Switch filter tabs to inspect other categorized AST changes.'
                        : 'Edit the GraphQL SDL on the left to see real-time 18-rule AST diff classification.'
                    }
                  />
                ) : (
                  filteredChanges.map((change, idx) => (
                    <AstChangeRow
                      key={`${change.code}-${change.path}-${idx}`}
                      change={change}
                    />
                  ))
                )}
              </div>
            </aside>
          </div>
        )}
      </div>

      {/* Publish Version Modal */}
      <Modal
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        eyebrow="Immutable Snapshot"
        title={`Publish v${(project?.latestVersionNumber ?? 0) + 1}`}
        description="Commits an immutable schema version and dispatches schema.published webhooks."
      >
        <form onSubmit={handlePublish} className="space-y-4">
          <div>
            <FieldLabel htmlFor="publish-msg">Commit Message</FieldLabel>
            <Input
              id="publish-msg"
              placeholder="Add Customer.nickname optional field"
              value={commitMessage}
              onChange={(e) => setCommitMessage(e.target.value)}
            />
          </div>
          <div>
            <FieldLabel htmlFor="publish-sha">Git SHA (optional)</FieldLabel>
            <Input
              id="publish-sha"
              className="font-mono"
              placeholder="a1b2c3d"
              value={gitSha}
              onChange={(e) => setGitSha(e.target.value)}
            />
          </div>

          {!publishCheck.allowed && isAdminOrOwner && (
            <div className="rounded-[4px] border border-breaking/30 bg-breaking-bg p-3">
              <Toggle
                checked={overrideBreaking}
                onChange={setOverrideBreaking}
                label="Admin Override: publish despite policy gate"
                description="Audited in the immutable organization audit log."
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setPublishOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              loading={publishing}
              disabled={!publishCheck.allowed && !overrideBreaking}
            >
              Publish Version
            </Button>
          </div>
        </form>
      </Modal>

      {/* Open Proposal Modal */}
      <Modal
        open={proposalOpen}
        onClose={() => setProposalOpen(false)}
        eyebrow="Change Approval Workflow"
        title="Open Schema Proposal"
        description="Pins this candidate SDL to the current head version for Admin/Owner review."
      >
        <form onSubmit={handleCreateProposal} className="space-y-4">
          <div>
            <FieldLabel htmlFor="proposal-title">Proposal Title</FieldLabel>
            <Input
              id="proposal-title"
              required
              minLength={3}
              value={proposalTitle}
              onChange={(e) => setProposalTitle(e.target.value)}
            />
          </div>
          <div>
            <FieldLabel htmlFor="proposal-desc">
              Description &amp; Migration Notes
            </FieldLabel>
            <Textarea
              id="proposal-desc"
              placeholder="Explain why these schema changes are needed and how clients should migrate."
              value={proposalDesc}
              onChange={(e) => setProposalDesc(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setProposalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              loading={creatingProposal}
            >
              Submit Proposal
            </Button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}