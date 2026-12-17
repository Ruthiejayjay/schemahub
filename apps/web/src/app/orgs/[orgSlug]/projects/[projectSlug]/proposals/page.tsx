"use client";

import {
  AlertTriangle,
  CheckCircle2,
  GitMerge,
  GitPullRequest,
  MessageSquare,
  RefreshCw,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useSubscription } from "urql";
import { RequireAuth } from "@/components/auth/RequireAuth";
import { SchemaMonacoDiffEditor } from "@/components/editor/SchemaMonacoDiffEditor";
import { cn } from "@/components/lib/cn";
import { formatRelativeTime, shortHash } from "@/components/lib/format";
import { canApproveProposals, canAuthorSchemas } from "@/components/lib/rbac";
import { AppShell } from "@/components/shell/AppShell";
import {
  AstChangeRow,
  Button,
  EmptyState,
  FieldLabel,
  Panel,
  PanelHeader,
  Skeleton,
  StatusTag,
  Textarea,
} from "@/components/ui";
import { extractGraphQLErrorMessage } from "@/lib/graphql/auth";
import {
  PROJECT_EDITOR_QUERY,
  type ProjectEditorData,
} from "@/lib/graphql/project";
import {
  CLOSE_PROPOSAL_MUTATION,
  MERGE_PROPOSAL_MUTATION,
  PROPOSALS_LIST_QUERY,
  PROPOSAL_DETAIL_QUERY,
  PROPOSAL_UPDATED_SUBSCRIPTION,
  REBASE_PROPOSAL_MUTATION,
  REVIEW_PROPOSAL_MUTATION,
  type ProposalDetail,
  type ProposalListItem,
  type ProposalStatus,
  type ReviewDecision,
} from "@/lib/graphql/proposals";

type StatusFilter = "ALL" | ProposalStatus;

function statusVariant(status: ProposalStatus) {
  switch (status) {
    case "MERGED":
    case "APPROVED":
      return "safe" as const;
    case "REJECTED":
      return "breaking" as const;
    case "OPEN":
      return "brand" as const;
    default:
      return "neutral" as const;
  }
}

export default function ProjectProposalsPage() {
  const params = useParams<{ orgSlug: string; projectSlug: string }>();
  return (
    <RequireAuth>
      <ProjectProposalsContent
        orgSlug={params.orgSlug}
        projectSlug={params.projectSlug}
      />
    </RequireAuth>
  );
}

function ProjectProposalsContent({
  orgSlug,
  projectSlug,
}: {
  orgSlug: string;
  projectSlug: string;
}) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reviewBody, setReviewBody] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const [{ data: projectData }, reexecuteProject] = useQuery<ProjectEditorData>(
    {
      query: PROJECT_EDITOR_QUERY,
      variables: { orgSlug, projectSlug },
      requestPolicy: "cache-and-network",
    },
  );
  const project = projectData?.project;
  const myRole = project?.organization.myRole;
  const isAdmin = canApproveProposals(myRole);
  const canAuthor = canAuthorSchemas(myRole);

  const [{ data: listData, fetching: loadingList }, reexecuteList] = useQuery<{
    proposals: { edges: Array<{ node: ProposalListItem }> };
  }>({
    query: PROPOSALS_LIST_QUERY,
    variables: {
      projectId: project?.id ?? "",
      status: statusFilter === "ALL" ? null : statusFilter,
      first: 20,
    },
    pause: !project?.id,
    requestPolicy: "cache-and-network",
  });

  const proposals = listData?.proposals.edges.map((e) => e.node) ?? [];

  // Select first proposal automatically when list loads
  useEffect(() => {
    if (!proposals.length) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !proposals.some((p) => p.id === selectedId)) {
      setSelectedId(proposals[0].id);
    }
  }, [proposals, selectedId]);

  const [{ data: detailData, fetching: loadingDetail }, reexecuteDetail] =
    useQuery<{ proposalById: ProposalDetail }>({
      query: PROPOSAL_DETAIL_QUERY,
      variables: { proposalId: selectedId ?? "" },
      pause: !selectedId,
      requestPolicy: "cache-and-network",
    });

  const detail = detailData?.proposalById;

  // Live updates over graphql-ws
  const [subResult] = useSubscription({
    query: PROPOSAL_UPDATED_SUBSCRIPTION,
    variables: { projectId: project?.id ?? "" },
    pause: !project?.id,
  });

  useEffect(() => {
    if (!subResult.data) return;
    reexecuteList({ requestPolicy: "network-only" });
    if (selectedId) {
      reexecuteDetail({ requestPolicy: "network-only" });
    }
  }, [reexecuteDetail, reexecuteList, selectedId, subResult.data]);

  const [{ fetching: reviewing }, reviewProposal] = useMutation(
    REVIEW_PROPOSAL_MUTATION,
  );
  const [{ fetching: rebasing }, rebaseProposal] = useMutation(
    REBASE_PROPOSAL_MUTATION,
  );
  const [{ fetching: merging }, mergeProposal] = useMutation(
    MERGE_PROPOSAL_MUTATION,
  );
  const [{ fetching: closing }, closeProposal] = useMutation(
    CLOSE_PROPOSAL_MUTATION,
  );

  function refreshAll() {
    reexecuteList({ requestPolicy: "network-only" });
    reexecuteDetail({ requestPolicy: "network-only" });
    reexecuteProject({ requestPolicy: "network-only" });
  }

  async function handleReview(decision: ReviewDecision, e?: FormEvent) {
    e?.preventDefault();
    if (!detail) return;
    setActionError(null);
    setActionSuccess(null);

    const res = await reviewProposal({
      proposalId: detail.id,
      input: {
        decision,
        body: reviewBody.trim() || undefined,
      },
    });
    if (res.error) {
      setActionError(extractGraphQLErrorMessage(res.error));
      return;
    }
    setReviewBody("");
    setActionSuccess(
      `Recorded ${decision.toLowerCase().replace("_", " ")} review.`,
    );
    refreshAll();
  }

  async function handleRebase() {
    if (!detail) return;
    setActionError(null);
    setActionSuccess(null);

    const res = await rebaseProposal({
      proposalId: detail.id,
      input: {},
    });
    if (res.error) {
      setActionError(extractGraphQLErrorMessage(res.error));
      return;
    }
    setActionSuccess("Rebased proposal against latest schema head.");
    refreshAll();
  }

  async function handleMerge() {
    if (!detail) return;
    setActionError(null);
    setActionSuccess(null);

    const res = await mergeProposal({
      proposalId: detail.id,
      input: {
        comment: reviewBody.trim() || undefined,
        commitMessage: `Merge proposal #${detail.proposalNumber}: ${detail.title}`,
      },
    });
    if (res.error) {
      setActionError(extractGraphQLErrorMessage(res.error));
      return;
    }
    const ver = res.data?.mergeProposal?.version?.versionNumber;
    setReviewBody("");
    setActionSuccess(
      ver
        ? `Approved and published v${ver}.`
        : "Proposal merged and published.",
    );
    refreshAll();
  }

  async function handleClose() {
    if (!detail) return;
    setActionError(null);
    const res = await closeProposal({ proposalId: detail.id });
    if (res.error) {
      setActionError(extractGraphQLErrorMessage(res.error));
      return;
    }
    setActionSuccess(`Closed proposal #${detail.proposalNumber}.`);
    refreshAll();
  }

  const isTerminal =
    detail?.status === "MERGED" ||
    detail?.status === "REJECTED" ||
    detail?.status === "CLOSED";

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
      <div className="mx-auto max-w-7xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
              Change Approval Queue
            </div>
            <h1 className="text-[20px] font-semibold tracking-tight mt-0.5">
              Schema Proposals
            </h1>
          </div>

          <Link href={`/orgs/${orgSlug}/projects/${projectSlug}/editor`}>
            <Button variant="primary">Open Editor to Propose</Button>
          </Link>
        </div>

        {actionError && (
          <div className="rounded-[4px] border border-breaking/30 bg-breaking-bg px-3 py-2 text-xs text-breaking">
            {actionError}
          </div>
        )}
        {actionSuccess && (
          <div className="rounded-[4px] border border-safe/30 bg-safe-bg px-3 py-2 text-xs text-safe">
            {actionSuccess}
          </div>
        )}

        <div className="grid gap-5 lg:grid-cols-12 items-start">
          {/* Master List */}
          <Panel className="lg:col-span-4">
            <div className="flex flex-wrap gap-1 border-b border-border bg-sidebar p-2 rounded-t-[5px]">
              {(["ALL", "OPEN", "APPROVED", "MERGED", "REJECTED"] as const).map(
                (st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={cn(
                      "rounded-[3px] px-2 py-1 font-mono text-[10px] uppercase cursor-pointer",
                      statusFilter === st
                        ? "bg-card text-foreground border border-border font-semibold"
                        : "text-secondary hover:text-foreground",
                    )}
                  >
                    {st}
                  </button>
                ),
              )}
            </div>

            {loadingList && proposals.length === 0 ? (
              <div className="p-4 space-y-2">
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
              </div>
            ) : proposals.length === 0 ? (
              <EmptyState
                icon={<GitPullRequest className="h-4 w-4" />}
                title="No proposals found"
                description="Open a proposal from the Schema Editor when making breaking or reviewable changes."
              />
            ) : (
              <div className="divide-y divide-border-subtle">
                {proposals.map((p) => {
                  const active = p.id === selectedId;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setSelectedId(p.id);
                        setActionError(null);
                        setActionSuccess(null);
                      }}
                      className={cn(
                        "w-full text-left px-3.5 py-3 transition-colors border-l-2 cursor-pointer",
                        active
                          ? "border-brand bg-subtle/80"
                          : "border-transparent hover:bg-subtle/50",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] font-semibold text-muted">
                          #{p.proposalNumber}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {p.isStale && p.status !== "MERGED" && (
                            <StatusTag variant="dangerous">STALE</StatusTag>
                          )}
                          <StatusTag variant={statusVariant(p.status)}>
                            {p.status}
                          </StatusTag>
                        </div>
                      </div>
                      <div className="mt-1 truncate text-[13px] font-medium text-foreground">
                        {p.title}
                      </div>
                      <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-muted">
                        <span>
                          {p.breakingCount}B · {p.dangerousCount}D ·{" "}
                          {p.safeCount}S
                        </span>
                        <span>{formatRelativeTime(p.createdAt)}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </Panel>

          {/* Detail Pane */}
          <div className="lg:col-span-8 space-y-5">
            {!selectedId ? (
              <Panel>
                <EmptyState
                  title="Select a proposal"
                  description="Inspect AST breaking changes, side-by-side SDL diffs, staleness status, and reviewer notes."
                />
              </Panel>
            ) : loadingDetail && !detail ? (
              <Panel className="p-5 space-y-3">
                <Skeleton className="h-6 w-64" />
                <Skeleton className="h-64 w-full" />
              </Panel>
            ) : detail ? (
              <>
                <Panel>
                  <PanelHeader
                    eyebrow={`Proposal #${detail.proposalNumber} · Base ${detail.baseVersion ? `v${detail.baseVersion.versionNumber}` : "none"}`}
                    title={detail.title}
                    subtitle={`Opened by ${detail.author?.name ?? "Unknown"} · ${formatRelativeTime(detail.createdAt)} · hash ${shortHash(detail.candidateSdlHash)}`}
                    actions={
                      <div className="flex items-center gap-1.5">
                        {detail.isStale && !isTerminal && (
                          <StatusTag variant="dangerous">STALE HEAD</StatusTag>
                        )}
                        <StatusTag variant={statusVariant(detail.status)}>
                          {detail.status}
                        </StatusTag>
                      </div>
                    }
                  />

                  <div className="p-4 space-y-4">
                    {detail.description && (
                      <p className="text-xs leading-relaxed text-secondary">
                        {detail.description}
                      </p>
                    )}

                    {/* Staleness Guard Banner */}
                    {detail.isStale && !isTerminal && (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[4px] border border-dangerous/30 bg-dangerous-bg px-3.5 py-2.5 text-xs text-dangerous">
                        <div className="flex items-center gap-2">
                          <AlertTriangle className="h-4 w-4 shrink-0" />
                          <span>
                            Head has advanced past base v
                            {detail.baseVersion?.versionNumber ?? 0}. Rebase and
                            re-check against latest before merging.
                          </span>
                        </div>
                        {canAuthor && (
                          <Button
                            variant="secondary"
                            size="sm"
                            loading={rebasing}
                            onClick={handleRebase}
                          >
                            <RefreshCw className="h-3 w-3" />
                            Rebase against Latest
                          </Button>
                        )}
                      </div>
                    )}

                    {/* Admin / Review Actions */}
                    {!isTerminal && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {isAdmin && (
                          <>
                            <Button
                              variant="primary"
                              loading={merging}
                              disabled={detail.isStale}
                              onClick={handleMerge}
                            >
                              <GitMerge className="h-3.5 w-3.5" />
                              Approve &amp; Publish
                            </Button>
                            {detail.status === "OPEN" && (
                              <Button
                                variant="secondary"
                                loading={reviewing}
                                onClick={() => handleReview("APPROVED")}
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Mark Approved
                              </Button>
                            )}
                            <Button
                              variant="danger"
                              loading={reviewing}
                              onClick={() => handleReview("REJECTED")}
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              Reject
                            </Button>
                          </>
                        )}
                        {canAuthor && (
                          <Button
                            variant="ghost"
                            loading={closing}
                            onClick={handleClose}
                          >
                            Close
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                </Panel>

                {/* AST Impact Table */}
                <Panel>
                  <PanelHeader
                    eyebrow="AST Impact Summary"
                    title={`${detail.changes.length} Categorized Changes`}
                    muted
                    actions={
                      <div className="flex items-center gap-1.5">
                        <StatusTag variant="breaking">
                          {detail.breakingCount} breaking
                        </StatusTag>
                        <StatusTag variant="dangerous">
                          {detail.dangerousCount} dangerous
                        </StatusTag>
                        <StatusTag variant="safe">
                          {detail.safeCount} safe
                        </StatusTag>
                      </div>
                    }
                  />
                  <div>
                    {detail.changes.map((c) => (
                      <AstChangeRow key={c.id} change={c} />
                    ))}
                  </div>
                </Panel>

                {/* Side-by-Side SDL Diff */}
                <Panel>
                  <PanelHeader
                    eyebrow="SDL Comparison"
                    title={`v${detail.baseVersion?.versionNumber ?? 0} -> Proposal #${detail.proposalNumber}`}
                  />
                  <div className="overflow-hidden rounded-b-[5px]">
                    <SchemaMonacoDiffEditor
                      original={detail.baseVersion?.sdl ?? ""}
                      modified={detail.candidateSdl}
                      height="360px"
                    />
                  </div>
                </Panel>

                {/* Review Comments */}
                <Panel>
                  <PanelHeader
                    eyebrow="Review Trail"
                    title={`Comments & Decisions (${detail.reviews.length})`}
                  />
                  <div className="divide-y divide-border-subtle">
                    {detail.reviews.length === 0 ? (
                      <div className="px-4 py-4 text-xs text-muted">
                        No review notes yet.
                      </div>
                    ) : (
                      detail.reviews.map((rev) => (
                        <div key={rev.id} className="px-4 py-3 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-medium text-foreground">
                                {rev.reviewer?.name ?? "Reviewer"}
                              </span>
                              <StatusTag
                                variant={
                                  rev.decision === "APPROVED"
                                    ? "safe"
                                    : rev.decision === "REJECTED"
                                      ? "breaking"
                                      : "neutral"
                                }
                              >
                                {rev.decision}
                              </StatusTag>
                            </div>
                            <span className="font-mono text-[10px] text-muted">
                              {formatRelativeTime(rev.createdAt)}
                            </span>
                          </div>
                          {rev.body && (
                            <p className="text-xs text-secondary">{rev.body}</p>
                          )}
                        </div>
                      ))
                    )}
                  </div>

                  {canAuthor && !isTerminal && (
                    <form
                      onSubmit={(e) => handleReview("COMMENTED", e)}
                      className="border-t border-border p-4 space-y-3"
                    >
                      <FieldLabel htmlFor="review-note">
                        Add Review Comment or Override Justification
                      </FieldLabel>
                      <Textarea
                        id="review-note"
                        placeholder="Add migration context or approval rationale..."
                        value={reviewBody}
                        onChange={(e) => setReviewBody(e.target.value)}
                      />
                      <div className="flex justify-end">
                        <Button
                          type="submit"
                          variant="secondary"
                          loading={reviewing}
                          disabled={!reviewBody.trim()}
                        >
                          <MessageSquare className="h-3.5 w-3.5" />
                          Post Comment
                        </Button>
                      </div>
                    </form>
                  )}
                </Panel>
              </>
            ) : null}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
