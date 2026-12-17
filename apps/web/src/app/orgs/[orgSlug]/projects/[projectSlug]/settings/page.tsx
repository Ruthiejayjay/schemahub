'use client';

import type { LintConfig } from '@schemahub/schema-engine';
import {
  Check,
  Copy,
  FlaskConical,
  KeyRound,
  Plus,
  Save,
  Terminal,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery } from 'urql';
import { RequireAuth } from '@/components/auth/RequireAuth';
import { formatRelativeTime, formatTimestamp } from '@/components/lib/format';
import { canManageApiKeys, canManageProjects } from '@/components/lib/rbac';
import { AppShell } from '@/components/shell/AppShell';
import {
  Button,
  EmptyState,
  FieldLabel,
  Input,
  Modal,
  Panel,
  PanelBody,
  PanelHeader,
  Skeleton,
  StatusTag,
  Toggle,
} from '@/components/ui';
import { extractGraphQLErrorMessage } from '@/lib/graphql/auth';
import {
  PROJECT_EDITOR_QUERY,
  type ProjectEditorData,
} from '@/lib/graphql/project';
import {
  API_KEY_SCOPE_OPTIONS,
  CREATE_API_KEY_MUTATION,
  PROJECT_API_KEYS_QUERY,
  REVOKE_API_KEY_MUTATION,
  UPDATE_PROJECT_MUTATION,
  formatApiKeyScope,
  type ApiKeyScope,
  type ProjectApiKeyItem,
} from '@/lib/graphql/settings';
import { API_URL } from '@/lib/urql';

const LINT_RULE_META: Array<{
  key: keyof Required<LintConfig>;
  code: string;
  label: string;
  description: string;
}> = [
  {
    key: 'typeNamesPascalCase',
    code: 'TYPE_NAMES_PASCAL_CASE',
    label: 'Require PascalCase type names',
    description: 'Flags object, input, enum, interface, and union names not in PascalCase.',
  },
  {
    key: 'fieldNamesCamelCase',
    code: 'FIELD_NAMES_CAMEL_CASE',
    label: 'Require camelCase field names',
    description: 'Enforces camelCase naming across object, interface, and input fields.',
  },
  {
    key: 'enumValuesScreamingSnake',
    code: 'ENUM_VALUES_SCREAMING_SNAKE',
    label: 'Require SCREAMING_SNAKE enum values',
    description: 'Warns when enum values are not uppercase snake case.',
  },
  {
    key: 'inputTypeSuffix',
    code: 'INPUT_TYPE_SUFFIX',
    label: 'Require Input suffix on input types',
    description: 'Warns when GraphQL input types do not end with Input.',
  },
  {
    key: 'requireDeprecationReason',
    code: 'REQUIRE_DEPRECATION_REASON',
    label: 'Require non-empty @deprecated reasons',
    description: 'Errors whenever @deprecated is used without an explicit migration reason.',
  },
  {
    key: 'requireDescriptions',
    code: 'REQUIRE_DESCRIPTIONS',
    label: 'Require docstrings on public types & root fields',
    description: 'Encourages self-documenting schemas for the Docs Explorer.',
  },
];

export default function ProjectSettingsPage() {
  const params = useParams<{ orgSlug: string; projectSlug: string }>();
  return (
    <RequireAuth>
      <ProjectSettingsContent
        orgSlug={params.orgSlug}
        projectSlug={params.projectSlug}
      />
    </RequireAuth>
  );
}

function ProjectSettingsContent({
  orgSlug,
  projectSlug,
}: {
  orgSlug: string;
  projectSlug: string;
}) {
  const [{ data: projectData, fetching: loadingProject }, reexecuteProject] =
    useQuery<ProjectEditorData>({
      query: PROJECT_EDITOR_QUERY,
      variables: { orgSlug, projectSlug },
      requestPolicy: 'cache-and-network',
    });

  const project = projectData?.project;
  const myRole = project?.organization.myRole;
  const isAdmin = canManageProjects(myRole);
  const canViewKeys = canManageApiKeys(myRole);

  // Project & policy form state
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [targetEndpointUrl, setTargetEndpointUrl] = useState('');
  const [requireBreaking, setRequireBreaking] = useState(true);
  const [requireDangerous, setRequireDangerous] = useState(false);
  const [lintRules, setLintRules] = useState<Required<LintConfig>>({
    typeNamesPascalCase: true,
    fieldNamesCamelCase: true,
    enumValuesScreamingSnake: true,
    inputTypeSuffix: true,
    requireDeprecationReason: true,
    requireDescriptions: false,
  });

  // Sync form from loaded project
  useEffect(() => {
    if (!project) return;
    setName(project.name);
    setDescription(project.description ?? '');
    setTargetEndpointUrl(project.targetEndpointUrl ?? '');
    setRequireBreaking(project.governancePolicy.requireApprovalForBreaking);
    setRequireDangerous(project.governancePolicy.requireApprovalForDangerous);
    setLintRules(project.governancePolicy.lintRules);
  }, [project]);

  // API keys state
  const [includeRevoked, setIncludeRevoked] = useState(false);
  const [createKeyOpen, setCreateKeyOpen] = useState(false);
  const [keyName, setKeyName] = useState('');
  const [keyScopes, setKeyScopes] = useState<ApiKeyScope[]>([
    'SCHEMA_READ',
    'SCHEMA_CHECK',
  ]);
  const [revealedKey, setRevealedKey] = useState<{
    name: string;
    plainTextKey: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedCurl, setCopiedCurl] = useState(false);

  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const [{ data: keysData, fetching: loadingKeys }, reexecuteKeys] = useQuery<{
    projectApiKeys: ProjectApiKeyItem[];
  }>({
    query: PROJECT_API_KEYS_QUERY,
    variables: { projectId: project?.id ?? '', includeRevoked },
    pause: !project?.id || !canViewKeys,
    requestPolicy: 'cache-and-network',
  });

  const apiKeys = keysData?.projectApiKeys ?? [];

  const [{ fetching: savingPolicy }, updateProject] = useMutation(
    UPDATE_PROJECT_MUTATION,
  );
  const [{ fetching: creatingKey }, createApiKey] = useMutation(
    CREATE_API_KEY_MUTATION,
  );
  const [, revokeApiKey] = useMutation(REVOKE_API_KEY_MUTATION);

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    if (!project) return;
    setActionError(null);
    setActionSuccess(null);

    const res = await updateProject({
      projectId: project.id,
      input: {
        name: name.trim(),
        description: description.trim() || null,
        targetEndpointUrl: targetEndpointUrl.trim() || null,
        governancePolicy: {
          requireApprovalForBreaking: requireBreaking,
          requireApprovalForDangerous: requireDangerous,
          lintRules,
        },
      },
    });

    if (res.error) {
      setActionError(
        extractGraphQLErrorMessage(res.error, 'Could not save project settings.'),
      );
      return;
    }

    setActionSuccess('Saved project governance policy and lint configuration.');
    reexecuteProject({ requestPolicy: 'network-only' });
  }

  function toggleScope(scope: ApiKeyScope) {
    setKeyScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    );
  }

  async function handleCreateApiKey(e: FormEvent) {
    e.preventDefault();
    if (!project) return;
    setActionError(null);

    if (keyScopes.length === 0) {
      setActionError('Select at least one API key scope.');
      return;
    }

    const res = await createApiKey({
      projectId: project.id,
      input: {
        name: keyName.trim(),
        scopes: keyScopes,
      },
    });

    if (res.error || !res.data?.createApiKey) {
      setActionError(
        extractGraphQLErrorMessage(res.error, 'Could not create API key.'),
      );
      return;
    }

    setRevealedKey({
      name: res.data.createApiKey.apiKey.name,
      plainTextKey: res.data.createApiKey.plainTextKey,
    });
    setCopiedKey(false);
    setKeyName('');
    setCreateKeyOpen(false);
    reexecuteKeys({ requestPolicy: 'network-only' });
  }

  async function handleRevokeKey(apiKeyId: string, label: string) {
    setActionError(null);
    const res = await revokeApiKey({ apiKeyId });
    if (res.error) {
      setActionError(extractGraphQLErrorMessage(res.error));
      return;
    }
    setActionSuccess(`Revoked CI API key "${label}".`);
    reexecuteKeys({ requestPolicy: 'network-only' });
  }

  const curlSnippet = `curl -sS -X POST "${API_URL}/api/v1/projects/${projectSlug}/checks" \\
  -H "Authorization: Bearer \${SCHEMAHUB_API_KEY}" \\
  -H "Content-Type: application/json" \\
  -d '{"sdl":"type Query { health: String! }"}'`;

  async function handleCopyCurl() {
    await navigator.clipboard.writeText(curlSnippet);
    setCopiedCurl(true);
    setTimeout(() => setCopiedCurl(false), 2000);
  }

  async function handleCopyKey() {
    if (!revealedKey) return;
    await navigator.clipboard.writeText(revealedKey.plainTextKey);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 2000);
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
      <div className="mx-auto max-w-6xl p-6 space-y-6">
        <div>
          <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
            Governance &amp; Automation
          </div>
          <h1 className="text-[20px] font-semibold tracking-tight mt-0.5">
            Policy, CI Keys &amp; Simulator
          </h1>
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

        {/* One-time API Key Reveal Banner */}
        {revealedKey && (
          <div className="rounded-[6px] border border-brand/40 bg-brand-soft p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                <KeyRound className="h-4 w-4 text-brand" />
                <span>
                  CI API Key &ldquo;{revealedKey.name}&rdquo; (shown once)
                </span>
              </div>
              <button
                type="button"
                onClick={() => setRevealedKey(null)}
                className="font-mono text-[10px] text-secondary hover:text-foreground cursor-pointer"
              >
                Dismiss
              </button>
            </div>
            <p className="text-xs text-secondary">
              Copy this token into your CI secrets manager now. Only its SHA-256
              hash is stored in PostgreSQL.
            </p>
            <div className="flex items-center gap-2">
              <code className="flex-1 overflow-x-auto rounded-[4px] border border-border bg-code px-3 py-2 font-mono text-xs text-foreground">
                {revealedKey.plainTextKey}
              </code>
              <Button variant="secondary" size="sm" onClick={handleCopyKey}>
                {copiedKey ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-safe" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copy
                  </>
                )}
              </Button>
            </div>
          </div>
        )}

        {loadingProject && !project ? (
          <div className="space-y-4">
            <Skeleton className="h-44 w-full" />
            <Skeleton className="h-44 w-full" />
          </div>
        ) : (
          <>
            {/* Governance Policy & Lint Rules */}
            <form onSubmit={handleSaveSettings}>
              <Panel>
                <PanelHeader
                  eyebrow="Project Configuration"
                  title="Governance Gate & Lint Rules"
                  subtitle={
                    isAdmin
                      ? 'Changes apply immediately to browser editor checks, proposals, and CI pre-merge runs.'
                      : 'Read-only view. Admin or Owner role is required to modify project policies.'
                  }
                  actions={
                    isAdmin ? (
                      <Button
                        type="submit"
                        variant="primary"
                        size="sm"
                        loading={savingPolicy}
                      >
                        <Save className="h-3.5 w-3.5" />
                        Save Policy
                      </Button>
                    ) : (
                      <StatusTag variant="neutral">READ ONLY</StatusTag>
                    )
                  }
                />

                <PanelBody className="space-y-6">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <FieldLabel htmlFor="set-name">Project Name</FieldLabel>
                      <Input
                        id="set-name"
                        required
                        disabled={!isAdmin}
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                      />
                    </div>
                    <div>
                      <FieldLabel htmlFor="set-endpoint">
                        Live GraphQL Sandbox URL (optional)
                      </FieldLabel>
                      <Input
                        id="set-endpoint"
                        type="url"
                        disabled={!isAdmin}
                        className="font-mono text-xs"
                        placeholder="https://api.example.com/graphql"
                        value={targetEndpointUrl}
                        onChange={(e) => setTargetEndpointUrl(e.target.value)}
                      />
                    </div>
                  </div>

                  <div>
                    <FieldLabel htmlFor="set-desc">Description</FieldLabel>
                    <Input
                      id="set-desc"
                      disabled={!isAdmin}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                    />
                  </div>

                  {/* Breaking/Dangerous Gate Toggles */}
                  <div className="space-y-2">
                    <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
                      Approval Gates
                    </div>
                    <div className="rounded-[4px] border border-border bg-sidebar/40 p-3.5 space-y-3.5">
                      <Toggle
                        checked={requireBreaking}
                        onChange={setRequireBreaking}
                        disabled={!isAdmin}
                        label="Require Admin approval for BREAKING changes"
                        description="Blocks non-admin publishes and fails CI checks when breaking AST changes are detected."
                      />
                      <div className="border-t border-border-subtle pt-3.5">
                        <Toggle
                          checked={requireDangerous}
                          onChange={setRequireDangerous}
                          disabled={!isAdmin}
                          label="Require Admin approval for DANGEROUS changes"
                          description="Also gates new enum values, default value mutations, and newly deprecated fields."
                        />
                      </div>
                    </div>
                  </div>

                  {/* 6 Built-in Lint Rules */}
                  <div className="space-y-2">
                    <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
                      Built-In Schema Lint Rules (6)
                    </div>
                    <div className="rounded-[4px] border border-border divide-y divide-border-subtle">
                      {LINT_RULE_META.map((rule) => (
                        <div key={rule.key} className="px-3.5 py-3">
                          <Toggle
                            checked={lintRules[rule.key]}
                            disabled={!isAdmin}
                            onChange={(checked) =>
                              setLintRules((prev) => ({
                                ...prev,
                                [rule.key]: checked,
                              }))
                            }
                            label={`${rule.label} (${rule.code})`}
                            description={rule.description}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                </PanelBody>
              </Panel>
            </form>

            {/* Scoped CI API Keys */}
            <Panel>
              <PanelHeader
                eyebrow="Programmatic CI/CD Access"
                title="Scoped API Keys"
                subtitle="SHA-256 hashed tokens (sh_live_...) scoped to schema:read, schema:check, or schema:publish."
                actions={
                  canViewKeys ? (
                    <div className="flex items-center gap-3">
                      <label className="flex items-center gap-1.5 font-mono text-[11px] text-secondary cursor-pointer">
                        <input
                          type="checkbox"
                          checked={includeRevoked}
                          onChange={(e) => setIncludeRevoked(e.target.checked)}
                          className="accent-[var(--brand-primary)]"
                        />
                        Show revoked
                      </label>
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => setCreateKeyOpen(true)}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Create API Key
                      </Button>
                    </div>
                  ) : undefined
                }
              />

              {!canViewKeys ? (
                <EmptyState
                  icon={<KeyRound className="h-4 w-4" />}
                  title="Admin access required"
                  description="Only organization Admins and Owners can inspect, issue, or revoke CI API keys."
                />
              ) : loadingKeys && apiKeys.length === 0 ? (
                <div className="p-4 space-y-2">
                  <Skeleton className="h-10 w-full" />
                </div>
              ) : apiKeys.length === 0 ? (
                <EmptyState
                  icon={<KeyRound className="h-4 w-4" />}
                  title="No CI API keys issued"
                  description="Create a scoped API key to run automated breaking-change checks in GitHub Actions or CI."
                  action={
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => setCreateKeyOpen(true)}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Create API Key
                    </Button>
                  }
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-border bg-sidebar/60 font-mono text-[10px] uppercase tracking-wider text-muted">
                        <th className="px-4 py-2.5 font-semibold">Key</th>
                        <th className="px-4 py-2.5 font-semibold">Scopes</th>
                        <th className="px-4 py-2.5 font-semibold">Last Used</th>
                        <th className="px-4 py-2.5 font-semibold">Created</th>
                        <th className="px-4 py-2.5 font-semibold text-right">
                          Action
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border-subtle">
                      {apiKeys.map((key) => {
                        const isRevoked = Boolean(key.revokedAt);
                        return (
                          <tr key={key.id} className="hover:bg-subtle/50">
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-2">
                                <span className="font-medium text-foreground">
                                  {key.name}
                                </span>
                                {isRevoked && (
                                  <StatusTag variant="breaking">REVOKED</StatusTag>
                                )}
                              </div>
                              <div className="font-mono text-[11px] text-muted">
                                {key.keyPrefix}...
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap gap-1">
                                {key.scopes.map((sc) => (
                                  <StatusTag key={sc} variant="neutral">
                                    {formatApiKeyScope(sc)}
                                  </StatusTag>
                                ))}
                              </div>
                            </td>
                            <td className="px-4 py-3 font-mono text-[11px] text-muted">
                              {key.lastUsedAt
                                ? formatRelativeTime(key.lastUsedAt)
                                : 'Never'}
                            </td>
                            <td className="px-4 py-3 font-mono text-[11px] text-muted">
                              {formatTimestamp(key.createdAt)}
                            </td>
                            <td className="px-4 py-3 text-right">
                              {!isRevoked && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => handleRevokeKey(key.id, key.name)}
                                  className="text-breaking hover:text-breaking"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  Revoke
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

            {/* CI Pre-Merge Check Snippet */}
            <Panel>
              <PanelHeader
                eyebrow="CI/CD Integration"
                title="Pre-Merge Breaking-Change Check Snippet"
                subtitle="Returns HTTP 200 with structured breaking/dangerous/safe diagnostics without mutating registry state."
                actions={
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={handleCopyCurl}
                  >
                    {copiedCurl ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-safe" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy curl
                      </>
                    )}
                  </Button>
                }
              />
              <div className="bg-code p-4 rounded-b-[5px]">
                <div className="mb-2 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-muted">
                  <Terminal className="h-3 w-3" />
                  POST /api/v1/projects/{projectSlug}/checks
                </div>
                <pre className="overflow-x-auto font-mono text-xs leading-relaxed text-foreground">
                  {curlSnippet}
                </pre>
              </div>
            </Panel>

            {/* Reliability & Diff Simulator Slot (activated in Milestone 6) */}
            <Panel>
              <PanelHeader
                eyebrow="Demo & Chaos Harness"
                title="Reliability & Diff Simulator"
                subtitle="One-click breaking PR, stale rebase, and flaky webhook chaos scenarios are wired in Milestone 6."
                muted
                actions={<StatusTag variant="brand">Milestone 6</StatusTag>}
              />
              <PanelBody className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-start gap-3 max-w-xl">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] border border-border bg-subtle text-brand">
                    <FlaskConical className="h-4 w-4" />
                  </div>
                  <p className="text-xs leading-relaxed text-secondary">
                    While the automated chaos receiver is added in Day 10, you can
                    already test breaking-change proposals in the Schema Editor
                    and inspect SSRF blocking or exponential retries in the
                    Webhooks console.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Link
                    href={`/orgs/${orgSlug}/projects/${projectSlug}/editor`}
                  >
                    <Button variant="secondary" size="sm">
                      Open Editor
                    </Button>
                  </Link>
                  <Link
                    href={`/orgs/${orgSlug}/projects/${projectSlug}/webhooks`}
                  >
                    <Button variant="secondary" size="sm">
                      Open Webhooks
                    </Button>
                  </Link>
                </div>
              </PanelBody>
            </Panel>
          </>
        )}
      </div>

      {/* Create CI API Key Modal */}
      <Modal
        open={createKeyOpen}
        onClose={() => setCreateKeyOpen(false)}
        eyebrow="CI Credentials"
        title="Create Scoped API Key"
        description="The raw sh_live_... token is displayed once upon creation."
      >
        <form onSubmit={handleCreateApiKey} className="space-y-4">
          <div>
            <FieldLabel htmlFor="key-name">Key Label</FieldLabel>
            <Input
              id="key-name"
              required
              placeholder="GitHub Actions PR Gate"
              value={keyName}
              onChange={(e) => setKeyName(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <FieldLabel>Permission Scopes</FieldLabel>
            <div className="rounded-[4px] border border-border divide-y divide-border-subtle">
              {API_KEY_SCOPE_OPTIONS.map((opt) => {
                const checked = keyScopes.includes(opt.value);
                return (
                  <label
                    key={opt.value}
                    className="flex items-start gap-2.5 px-3 py-2 text-xs cursor-pointer hover:bg-subtle/50"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleScope(opt.value)}
                      className="mt-0.5 accent-[var(--brand-primary)]"
                    />
                    <div>
                      <div className="font-mono font-medium text-foreground">
                        {opt.label}
                      </div>
                      <div className="text-[11px] text-secondary">
                        {opt.description}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setCreateKeyOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={creatingKey}>
              Generate Key
            </Button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}
