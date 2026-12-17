"use client";

import { History } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useQuery } from "urql";
import { RequireAuth } from "@/components/auth/RequireAuth";
import { SchemaMonacoDiffEditor } from "@/components/editor/SchemaMonacoDiffEditor";
import { cn } from "@/components/lib/cn";
import { formatTimestamp, shortHash } from "@/components/lib/format";
import { AppShell } from "@/components/shell/AppShell";
import {
  AstChangeRow,
  Button,
  EmptyState,
  Panel,
  PanelHeader,
  Select,
  Skeleton,
  StatusTag,
} from "@/components/ui";
import {
  PROJECT_EDITOR_QUERY,
  type ProjectEditorData,
} from "@/lib/graphql/project";
import {
  DIFF_SCHEMA_VERSIONS_QUERY,
  SCHEMA_VERSIONS_LIST_QUERY,
  type SchemaDiffData,
  type SchemaVersionListItem,
} from "@/lib/graphql/proposals";

export default function ProjectVersionsPage() {
  const params = useParams<{ orgSlug: string; projectSlug: string }>();
  return (
    <RequireAuth>
      <ProjectVersionsContent
        orgSlug={params.orgSlug}
        projectSlug={params.projectSlug}
      />
    </RequireAuth>
  );
}

function ProjectVersionsContent({
  orgSlug,
  projectSlug,
}: {
  orgSlug: string;
  projectSlug: string;
}) {
  const [fromVer, setFromVer] = useState<number | null>(null);
  const [toVer, setToVer] = useState<number | null>(null);

  const [{ data: projectData }] = useQuery<ProjectEditorData>({
    query: PROJECT_EDITOR_QUERY,
    variables: { orgSlug, projectSlug },
    requestPolicy: "cache-and-network",
  });
  const project = projectData?.project;

  const [{ data: versionsData, fetching: loadingVersions }] = useQuery<{
    schemaVersions: { edges: Array<{ node: SchemaVersionListItem }> };
  }>({
    query: SCHEMA_VERSIONS_LIST_QUERY,
    variables: { projectId: project?.id ?? "", first: 25 },
    pause: !project?.id,
    requestPolicy: "cache-and-network",
  });

  const versions = versionsData?.schemaVersions.edges.map((e) => e.node) ?? [];

  // Default compare range to (latest - 1) -> latest
  useEffect(() => {
    if (versions.length === 0 || toVer !== null) return;
    setToVer(versions[0].versionNumber);
    setFromVer(versions.length > 1 ? versions[1].versionNumber : null);
  }, [toVer, versions]);

  const [{ data: diffData, fetching: loadingDiff }] = useQuery<SchemaDiffData>({
    query: DIFF_SCHEMA_VERSIONS_QUERY,
    variables: {
      projectId: project?.id ?? "",
      fromVersionNumber: fromVer,
      toVersionNumber: toVer ?? 1,
    },
    pause: !project?.id || toVer === null,
  });

  const diff = diffData?.diffSchemaVersions;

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
              Append-Only Schema Ledger
            </div>
            <h1 className="text-[20px] font-semibold tracking-tight mt-0.5">
              Immutable Versions &amp; Diff
            </h1>
          </div>

          {versions.length > 0 && toVer !== null && (
            <div className="flex items-center gap-2">
              <span className="font-mono text-[11px] text-muted">Compare:</span>
              <Select
                aria-label="From version"
                value={fromVer === null ? "" : String(fromVer)}
                onChange={(e) =>
                  setFromVer(e.target.value ? Number(e.target.value) : null)
                }
                className="w-28 font-mono text-xs"
              >
                <option value="">Empty</option>
                {versions.map((v) => (
                  <option key={v.id} value={v.versionNumber}>
                    v{v.versionNumber}
                  </option>
                ))}
              </Select>
              <span className="font-mono text-xs text-muted">-&gt;</span>
              <Select
                aria-label="To version"
                value={String(toVer)}
                onChange={(e) => setToVer(Number(e.target.value))}
                className="w-28 font-mono text-xs"
              >
                {versions.map((v) => (
                  <option key={v.id} value={v.versionNumber}>
                    v{v.versionNumber}
                  </option>
                ))}
              </Select>
            </div>
          )}
        </div>

        <div className="grid gap-5 lg:grid-cols-12 items-start">
          {/* Version Ledger */}
          <Panel className="lg:col-span-4">
            <PanelHeader
              eyebrow="History"
              title={`Published Snapshots (${versions.length})`}
              muted
            />
            {loadingVersions && versions.length === 0 ? (
              <div className="p-4 space-y-2">
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
              </div>
            ) : versions.length === 0 ? (
              <EmptyState
                icon={<History className="h-4 w-4" />}
                title="No published versions yet"
                description="Publish your first schema from the Editor to start the immutable version ledger."
                action={
                  <Link
                    href={`/orgs/${orgSlug}/projects/${projectSlug}/editor`}
                  >
                    <Button variant="primary" size="sm">
                      Go to Editor
                    </Button>
                  </Link>
                }
              />
            ) : (
              <div className="divide-y divide-border-subtle">
                {versions.map((v, idx) => {
                  const isLive =
                    v.versionNumber === project?.latestVersionNumber;
                  const isSelected = v.versionNumber === toVer;
                  const prevVersion = versions[idx + 1]?.versionNumber ?? null;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => {
                        setToVer(v.versionNumber);
                        setFromVer(prevVersion);
                      }}
                      className={cn(
                        "w-full text-left px-3.5 py-3 transition-colors border-l-2 cursor-pointer",
                        isSelected
                          ? "border-brand bg-subtle/80"
                          : "border-transparent hover:bg-subtle/50",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-foreground">
                            v{v.versionNumber}
                          </span>
                          {isLive && (
                            <StatusTag variant="safe" dot>
                              LIVE
                            </StatusTag>
                          )}
                        </div>
                        <span className="font-mono text-[10px] text-muted">
                          {shortHash(v.sdlHash)}
                        </span>
                      </div>
                      <div className="mt-1 truncate text-xs text-secondary">
                        {v.commitMessage ?? "Published schema snapshot"}
                      </div>
                      <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-muted">
                        <span>
                          {v.publishedByUser?.name ??
                            v.publishedByApiKeyName ??
                            "System"}
                        </span>
                        <span>
                          {v.breakingCount}B · {v.dangerousCount}D ·{" "}
                          {v.safeCount}S
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono text-[10px] text-muted">
                        {formatTimestamp(v.createdAt)}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </Panel>

          {/* Diff Pane */}
          <div className="lg:col-span-8 space-y-5">
            {loadingDiff && !diff ? (
              <Panel className="p-5 space-y-3">
                <Skeleton className="h-6 w-52" />
                <Skeleton className="h-80 w-full" />
              </Panel>
            ) : diff ? (
              <>
                <Panel>
                  <PanelHeader
                    eyebrow="Side-by-Side SDL Diff"
                    title={`${diff.fromVersionNumber ? `v${diff.fromVersionNumber}` : "Initial"} -> v${diff.toVersionNumber}`}
                    actions={
                      <div className="flex items-center gap-1.5">
                        <StatusTag variant="breaking">
                          {diff.summary.breaking} breaking
                        </StatusTag>
                        <StatusTag variant="dangerous">
                          {diff.summary.dangerous} dangerous
                        </StatusTag>
                        <StatusTag variant="safe">
                          {diff.summary.safe} safe
                        </StatusTag>
                      </div>
                    }
                  />
                  <div className="overflow-hidden rounded-b-[5px]">
                    <SchemaMonacoDiffEditor
                      original={diff.fromSdl ?? ""}
                      modified={diff.toSdl}
                      height="400px"
                    />
                  </div>
                </Panel>

                <Panel>
                  <PanelHeader
                    eyebrow="AST Changelog"
                    title={`Changes in Range (${diff.changes.length})`}
                    muted
                  />
                  {diff.changes.length === 0 ? (
                    <EmptyState
                      title="No AST differences"
                      description="The two selected versions have identical canonical GraphQL ASTs."
                    />
                  ) : (
                    diff.changes.map((c, idx) => (
                      <AstChangeRow
                        key={`${c.code}-${c.path}-${idx}`}
                        change={c}
                      />
                    ))
                  )}
                </Panel>
              </>
            ) : (
              <Panel>
                <EmptyState
                  title="Select versions to compare"
                  description="Pick any version on the left or choose a compare range above."
                />
              </Panel>
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
