'use client';

import {
  getSchemaAdapter,
  type DocField,
  type DocTypeNode,
} from '@schemahub/schema-engine';
import { BookOpen, Play, Search, Sparkles } from 'lucide-react';
import { useParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { useQuery } from 'urql';
import { RequireAuth } from '@/components/auth/RequireAuth';
import { cn } from '@/components/lib/cn';
import { AppShell } from '@/components/shell/AppShell';
import {
  Button,
  EmptyState,
  FieldLabel,
  Input,
  Select,
  Skeleton,
  StatusTag,
  Textarea,
} from '@/components/ui';
import {
  runLiveGraphQL,
  runMockGraphQL,
  type SandboxExecutionResult,
} from '@/lib/graphql/mock-executor';
import { PROJECT_EDITOR_QUERY, type ProjectEditorData } from '@/lib/graphql/project';
import {
  SCHEMA_VERSIONS_LIST_QUERY,
  SCHEMA_VERSION_BY_NUMBER_QUERY,
  type SchemaVersionListItem,
} from '@/lib/graphql/proposals';

function unwrapNamedType(typeStr: string): string {
  return typeStr.replace(/[[\]!]/g, '');
}

function buildSampleOperation(
  rootKind: 'query' | 'mutation',
  field: DocField,
  allTypes: Map<string, DocTypeNode>,
): string {
  const args = field.args?.length
    ? `(${field.args
        .map((a) => {
          const named = unwrapNamedType(a.type);
          if (named === 'Int' || named === 'Float') return `${a.name}: 100`;
          if (named === 'Boolean') return `${a.name}: true`;
          return `${a.name}: "sample"`;
        })
        .join(', ')})`
    : '';

  const returnNode = allTypes.get(unwrapNamedType(field.type));
  const selection =
    returnNode?.fields && returnNode.fields.length > 0
      ? ` {\n    ${returnNode.fields
          .filter((f) => {
            const sub = allTypes.get(unwrapNamedType(f.type));
            return !sub || sub.kind === 'SCALAR' || sub.kind === 'ENUM';
          })
          .slice(0, 6)
          .map((f) => f.name)
          .join('\n    ')}\n  }`
      : '';

  return `${rootKind} Sample_${field.name} {\n  ${field.name}${args}${selection}\n}`;
}

export default function ProjectDocsPage() {
  const params = useParams<{ orgSlug: string; projectSlug: string }>();
  return (
    <RequireAuth>
      <ProjectDocsContent
        orgSlug={params.orgSlug}
        projectSlug={params.projectSlug}
      />
    </RequireAuth>
  );
}

function ProjectDocsContent({
  orgSlug,
  projectSlug,
}: {
  orgSlug: string;
  projectSlug: string;
}) {
  const [{ data: projectData, fetching: loadingProject }] =
    useQuery<ProjectEditorData>({
      query: PROJECT_EDITOR_QUERY,
      variables: { orgSlug, projectSlug },
      requestPolicy: 'cache-and-network',
    });
  const project = projectData?.project;

  const [{ data: versionsData }] = useQuery<{
    schemaVersions: { edges: Array<{ node: SchemaVersionListItem }> };
  }>({
    query: SCHEMA_VERSIONS_LIST_QUERY,
    variables: { projectId: project?.id ?? '', first: 25 },
    pause: !project?.id,
  });
  const versions = versionsData?.schemaVersions.edges.map((e) => e.node) ?? [];

  const [selectedVersionNum, setSelectedVersionNum] = useState<number | null>(
    null,
  );
  const [search, setSearch] = useState('');
  const [selectedTypeName, setSelectedTypeName] = useState<string | null>(null);

  // Sandbox state
  const [sandboxMode, setSandboxMode] = useState<'mock' | 'live'>('mock');
  const [endpointUrl, setEndpointUrl] = useState('');
  const [queryText, setQueryText] = useState('');
  const [variablesText, setVariablesText] = useState('{}');
  const [headersText, setHeadersText] = useState('{}');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<SandboxExecutionResult | null>(null);

  useEffect(() => {
    if (project?.targetEndpointUrl && !endpointUrl) {
      setEndpointUrl(project.targetEndpointUrl);
    }
  }, [endpointUrl, project?.targetEndpointUrl]);

  const effectiveVersionNum =
    selectedVersionNum ?? project?.latestVersionNumber ?? null;

  const [{ data: versionData }] = useQuery<{
    schemaVersion: { id: string; versionNumber: number; sdl: string; sdlHash: string };
  }>({
    query: SCHEMA_VERSION_BY_NUMBER_QUERY,
    variables: {
      projectId: project?.id ?? '',
      versionNumber: effectiveVersionNum ?? 1,
    },
    pause:
      !project?.id ||
      effectiveVersionNum === null ||
      effectiveVersionNum === project?.currentVersion?.versionNumber,
  });

  const activeSdl =
    effectiveVersionNum === project?.currentVersion?.versionNumber
      ? project?.currentVersion?.sdl ?? ''
      : versionData?.schemaVersion?.sdl ?? project?.currentVersion?.sdl ?? '';

  const docTree = useMemo(() => {
    if (!activeSdl.trim()) return null;
    try {
      return getSchemaAdapter('GRAPHQL_SDL').introspect(activeSdl);
    } catch {
      return null;
    }
  }, [activeSdl]);

  const typeMap = useMemo(() => {
    const map = new Map<string, DocTypeNode>();
    for (const t of docTree?.types ?? []) {
      map.set(t.name, t);
    }
    return map;
  }, [docTree]);

  // Select Query (or first type) on load
  useEffect(() => {
    if (!docTree || docTree.types.length === 0) return;
    if (!selectedTypeName || !typeMap.has(selectedTypeName)) {
      setSelectedTypeName(docTree.queryType ?? docTree.types[0].name);
    }
  }, [docTree, selectedTypeName, typeMap]);

  // Seed default sandbox query once docTree is ready
  useEffect(() => {
    if (!docTree || queryText) return;
    const queryRoot = docTree.queryType ? typeMap.get(docTree.queryType) : null;
    const firstField = queryRoot?.fields?.[0];
    if (firstField) {
      setQueryText(buildSampleOperation('query', firstField, typeMap));
    }
  }, [docTree, queryText, typeMap]);

  const groupedTypes = useMemo(() => {
    const q = search.trim().toLowerCase();
    const roots = new Set(
      [docTree?.queryType, docTree?.mutationType, docTree?.subscriptionType].filter(
        Boolean,
      ),
    );
    const filtered = (docTree?.types ?? []).filter(
      (t) =>
        !q ||
        t.name.toLowerCase().includes(q) ||
        t.fields?.some((f) => f.name.toLowerCase().includes(q)),
    );

    return [
      {
        label: 'Root Operations',
        items: filtered.filter((t) => roots.has(t.name)),
      },
      {
        label: 'Object Types',
        items: filtered.filter(
          (t) => t.kind === 'OBJECT' && !roots.has(t.name),
        ),
      },
      {
        label: 'Input Types',
        items: filtered.filter((t) => t.kind === 'INPUT_OBJECT'),
      },
      { label: 'Enums', items: filtered.filter((t) => t.kind === 'ENUM') },
      {
        label: 'Interfaces & Unions',
        items: filtered.filter(
          (t) => t.kind === 'INTERFACE' || t.kind === 'UNION',
        ),
      },
      { label: 'Scalars', items: filtered.filter((t) => t.kind === 'SCALAR') },
    ].filter((g) => g.items.length > 0);
  }, [docTree, search]);

  const selectedType = selectedTypeName ? typeMap.get(selectedTypeName) : null;

  async function handleExecute() {
    if (!queryText.trim()) return;
    setRunning(true);
    try {
      const res =
        sandboxMode === 'mock'
          ? await runMockGraphQL(activeSdl, queryText, variablesText)
          : await runLiveGraphQL(
              endpointUrl.trim(),
              queryText,
              variablesText,
              headersText,
            );
      setResult(res);
    } finally {
      setRunning(false);
    }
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
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-5 py-2.5">
          <div className="flex items-center gap-3">
            <h1 className="text-[15px] font-semibold">
              Docs Explorer &amp; Query Sandbox
            </h1>
            {effectiveVersionNum ? (
              <StatusTag variant="safe">v{effectiveVersionNum}</StatusTag>
            ) : null}
          </div>

          {versions.length > 0 && effectiveVersionNum !== null && (
            <div className="flex items-center gap-2">
              <span className="font-mono text-[11px] text-muted">Version:</span>
              <Select
                aria-label="Documentation version"
                value={String(effectiveVersionNum)}
                onChange={(e) => setSelectedVersionNum(Number(e.target.value))}
                className="w-32 font-mono text-xs"
              >
                {versions.map((v) => (
                  <option key={v.id} value={v.versionNumber}>
                    v{v.versionNumber}
                    {v.versionNumber === project?.latestVersionNumber
                      ? ' (live)'
                      : ''}
                  </option>
                ))}
              </Select>
            </div>
          )}
        </div>

        {loadingProject && !project ? (
          <div className="p-6 space-y-3">
            <Skeleton className="h-8 w-56" />
            <Skeleton className="h-[65vh] w-full" />
          </div>
        ) : !docTree ? (
          <EmptyState
            icon={<BookOpen className="h-4 w-4" />}
            title="No published schema to document"
            description="Publish at least one schema version in the Editor to auto-generate interactive GraphQL documentation."
          />
        ) : (
          <div className="grid flex-1 min-h-0 lg:grid-cols-12">
            {/* Column 1: Type Tree */}
            <aside className="lg:col-span-3 flex flex-col min-h-0 border-r border-border bg-sidebar">
              <div className="border-b border-border p-3">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted" />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter types or fields..."
                    className="pl-8 text-xs"
                  />
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-2 space-y-4">
                {groupedTypes.map((group) => (
                  <div key={group.label}>
                    <div className="px-2 pb-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
                      {group.label} ({group.items.length})
                    </div>
                    <div className="space-y-0.5">
                      {group.items.map((t) => {
                        const active = t.name === selectedTypeName;
                        return (
                          <button
                            key={t.name}
                            type="button"
                            onClick={() => setSelectedTypeName(t.name)}
                            className={cn(
                              'flex w-full items-center justify-between px-2.5 py-1.5 font-mono text-xs text-left border-l-2 transition-colors cursor-pointer',
                              active
                                ? 'border-brand bg-card text-foreground font-semibold'
                                : 'border-transparent text-secondary hover:bg-subtle hover:text-foreground',
                            )}
                          >
                            <span className="truncate">{t.name}</span>
                            <span className="text-[10px] text-muted">
                              {t.fields?.length ?? t.enumValues?.length ?? ''}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </aside>

            {/* Column 2: Type Documentation Table */}
            <section className="lg:col-span-5 overflow-y-auto border-r border-border bg-card p-5 space-y-5">
              {selectedType && (
                <>
                  <div className="border-b border-border pb-4 space-y-2">
                    <div className="flex items-center gap-2">
                      <StatusTag variant="brand">{selectedType.kind}</StatusTag>
                      <h2 className="font-mono text-lg font-semibold text-foreground">
                        {selectedType.name}
                      </h2>
                    </div>
                    {selectedType.description && (
                      <p className="text-xs leading-relaxed text-secondary">
                        {selectedType.description}
                      </p>
                    )}
                    {selectedType.interfaces &&
                      selectedType.interfaces.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                          <span>Implements:</span>
                          {selectedType.interfaces.map((iface) => (
                            <button
                              key={iface}
                              type="button"
                              onClick={() => setSelectedTypeName(iface)}
                              className="font-mono text-brand hover:underline cursor-pointer"
                            >
                              {iface}
                            </button>
                          ))}
                        </div>
                      )}
                  </div>

                  {/* Fields */}
                  {selectedType.fields && selectedType.fields.length > 0 && (
                    <div className="space-y-2">
                      <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
                        Fields ({selectedType.fields.length})
                      </div>
                      <div className="divide-y divide-border-subtle border border-border rounded-[4px]">
                        {selectedType.fields.map((field) => {
                          const targetName = unwrapNamedType(field.type);
                          const isRootOp =
                            selectedType.name === docTree.queryType ||
                            selectedType.name === docTree.mutationType;
                          return (
                            <div
                              key={field.name}
                              className="p-3 space-y-1.5 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="font-mono">
                                  <span className="font-semibold text-foreground">
                                    {field.name}
                                  </span>
                                  {field.args && field.args.length > 0 && (
                                    <span className="text-muted">
                                      (
                                      {field.args.map((a, i) => (
                                        <span key={a.name}>
                                          {i > 0 && ', '}
                                          {a.name}:{' '}
                                          <button
                                            type="button"
                                            onClick={() => {
                                              const n = unwrapNamedType(a.type);
                                              if (typeMap.has(n))
                                                setSelectedTypeName(n);
                                            }}
                                            className="text-brand hover:underline cursor-pointer"
                                          >
                                            {a.type}
                                          </button>
                                        </span>
                                      ))}
                                      )
                                    </span>
                                  )}
                                  <span className="text-muted">: </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (typeMap.has(targetName)) {
                                        setSelectedTypeName(targetName);
                                      }
                                    }}
                                    className="text-brand hover:underline cursor-pointer"
                                  >
                                    {field.type}
                                  </button>
                                </div>

                                {isRootOp && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setQueryText(
                                        buildSampleOperation(
                                          selectedType.name ===
                                            docTree.mutationType
                                            ? 'mutation'
                                            : 'query',
                                          field,
                                          typeMap,
                                        ),
                                      )
                                    }
                                    className="inline-flex items-center gap-1 font-mono text-[10px] text-secondary hover:text-brand cursor-pointer"
                                  >
                                    <Sparkles className="h-3 w-3" />
                                    Try
                                  </button>
                                )}
                              </div>

                              {field.isDeprecated && (
                                <div className="flex items-center gap-2 rounded-[3px] bg-dangerous-bg px-2 py-1 text-[11px] text-dangerous">
                                  <StatusTag variant="dangerous">
                                    DEPRECATED
                                  </StatusTag>
                                  <span>
                                    {field.deprecationReason ??
                                      'No reason provided.'}
                                  </span>
                                </div>
                              )}

                              {field.description && (
                                <p className="text-secondary leading-relaxed">
                                  {field.description}
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Enum Values */}
                  {selectedType.enumValues &&
                    selectedType.enumValues.length > 0 && (
                      <div className="space-y-2">
                        <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
                          Enum Values ({selectedType.enumValues.length})
                        </div>
                        <div className="divide-y divide-border-subtle border border-border rounded-[4px]">
                          {selectedType.enumValues.map((ev) => (
                            <div
                              key={ev.name}
                              className="flex items-center justify-between px-3 py-2 text-xs"
                            >
                              <span className="font-mono font-semibold text-foreground">
                                {ev.name}
                              </span>
                              {ev.isDeprecated && (
                                <StatusTag variant="dangerous">
                                  DEPRECATED
                                </StatusTag>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                  {/* Union Possible Types */}
                  {selectedType.possibleTypes &&
                    selectedType.possibleTypes.length > 0 && (
                      <div className="space-y-2">
                        <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
                          Possible Types
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {selectedType.possibleTypes.map((pt) => (
                            <button
                              key={pt}
                              type="button"
                              onClick={() => setSelectedTypeName(pt)}
                              className="rounded-[3px] border border-border bg-subtle px-2 py-1 font-mono text-xs text-brand hover:border-brand cursor-pointer"
                            >
                              {pt}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                </>
              )}
            </section>

            {/* Column 3: Interactive Query Sandbox */}
            <section className="lg:col-span-4 flex flex-col min-h-0 bg-canvas">
              <div className="border-b border-border bg-sidebar p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="grid grid-cols-2 rounded-[4px] border border-border bg-card p-0.5 text-[11px] font-mono">
                    <button
                      type="button"
                      onClick={() => setSandboxMode('mock')}
                      className={cn(
                        'rounded-[3px] px-2.5 py-1 cursor-pointer',
                        sandboxMode === 'mock'
                          ? 'bg-action-primary-bg text-action-primary-fg font-semibold'
                          : 'text-secondary',
                      )}
                    >
                      Mock Responder
                    </button>
                    <button
                      type="button"
                      onClick={() => setSandboxMode('live')}
                      className={cn(
                        'rounded-[3px] px-2.5 py-1 cursor-pointer',
                        sandboxMode === 'live'
                          ? 'bg-action-primary-bg text-action-primary-fg font-semibold'
                          : 'text-secondary',
                      )}
                    >
                      Live Endpoint
                    </button>
                  </div>

                  <Button
                    variant="primary"
                    size="sm"
                    loading={running}
                    disabled={
                      !queryText.trim() ||
                      (sandboxMode === 'live' && !endpointUrl.trim())
                    }
                    onClick={handleExecute}
                  >
                    <Play className="h-3 w-3" />
                    Run
                  </Button>
                </div>

                {sandboxMode === 'live' && (
                  <Input
                    value={endpointUrl}
                    onChange={(e) => setEndpointUrl(e.target.value)}
                    placeholder="https://api.example.com/graphql"
                    className="font-mono text-xs"
                  />
                )}
              </div>

              <div className="flex-1 overflow-y-auto p-3 space-y-3">
                <div>
                  <FieldLabel htmlFor="sandbox-query">GraphQL Operation</FieldLabel>
                  <Textarea
                    id="sandbox-query"
                    rows={9}
                    spellCheck={false}
                    value={queryText}
                    onChange={(e) => setQueryText(e.target.value)}
                    className="font-mono text-xs bg-code"
                  />
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  <div>
                    <FieldLabel htmlFor="sandbox-vars">Variables (JSON)</FieldLabel>
                    <Textarea
                      id="sandbox-vars"
                      rows={3}
                      spellCheck={false}
                      value={variablesText}
                      onChange={(e) => setVariablesText(e.target.value)}
                      className="min-h-[60px] font-mono text-xs bg-code"
                    />
                  </div>
                  {sandboxMode === 'live' && (
                    <div>
                      <FieldLabel htmlFor="sandbox-headers">
                        Headers (JSON)
                      </FieldLabel>
                      <Textarea
                        id="sandbox-headers"
                        rows={3}
                        spellCheck={false}
                        value={headersText}
                        onChange={(e) => setHeadersText(e.target.value)}
                        className="min-h-[60px] font-mono text-xs bg-code"
                      />
                    </div>
                  )}
                </div>

                {/* Response Panel */}
                <div className="rounded-[6px] border border-border bg-code overflow-hidden">
                  <div className="flex items-center justify-between border-b border-border bg-sidebar px-3 py-1.5 font-mono text-[10px]">
                    <span className="uppercase tracking-wider text-muted">
                      Response
                    </span>
                    {result && (
                      <div className="flex items-center gap-2">
                        <StatusTag
                          variant={result.isError ? 'breaking' : 'safe'}
                        >
                          {result.status}
                        </StatusTag>
                        <span className="text-muted">{result.durationMs}ms</span>
                      </div>
                    )}
                  </div>
                  <pre className="max-h-72 overflow-auto p-3 font-mono text-[11px] leading-relaxed text-foreground">
                    {result
                      ? result.body
                      : '// Click Run to execute against the built-in SDL mock responder or a live GraphQL endpoint.'}
                  </pre>
                </div>
              </div>
            </section>
          </div>
        )}
      </div>
    </AppShell>
  );
}