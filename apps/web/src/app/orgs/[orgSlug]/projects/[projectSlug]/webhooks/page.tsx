'use client';

import {
  Check,
  Copy,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
  Webhook,
} from 'lucide-react';
import { useParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useSubscription } from 'urql';
import { RequireAuth } from '@/components/auth/RequireAuth';
import { cn } from '@/components/lib/cn';
import { formatRelativeTime, formatTimestamp } from '@/components/lib/format';
import { canManageWebhooks } from '@/components/lib/rbac';
import { AppShell } from '@/components/shell/AppShell';
import {
  Button,
  EmptyState,
  FieldLabel,
  Input,
  Modal,
  Panel,
  PanelHeader,
  Select,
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
  CREATE_WEBHOOK_ENDPOINT_MUTATION,
  DELETE_WEBHOOK_ENDPOINT_MUTATION,
  REPLAY_WEBHOOK_DELIVERY_MUTATION,
  ROTATE_WEBHOOK_SECRET_MUTATION,
  UPDATE_WEBHOOK_ENDPOINT_MUTATION,
  WEBHOOK_DELIVERIES_QUERY,
  WEBHOOK_DELIVERY_DETAIL_QUERY,
  WEBHOOK_DELIVERY_UPDATED_SUBSCRIPTION,
  WEBHOOK_ENDPOINTS_QUERY,
  WEBHOOK_EVENT_OPTIONS,
  formatWebhookEventLabel,
  type DeliveryStatus,
  type WebhookDeliveryDetail,
  type WebhookDeliveryListItem,
  type WebhookEndpointItem,
  type WebhookEventType,
} from '@/lib/graphql/webhooks';

type DeliveryStatusFilter = 'ALL' | DeliveryStatus;

function deliveryStatusVariant(status: DeliveryStatus) {
  switch (status) {
    case 'SUCCEEDED':
      return 'safe' as const;
    case 'FAILED_PERMANENT':
      return 'breaking' as const;
    case 'RETRYING':
      return 'dangerous' as const;
    default:
      return 'neutral' as const;
  }
}

export default function ProjectWebhooksPage() {
  const params = useParams<{ orgSlug: string; projectSlug: string }>();
  return (
    <RequireAuth>
      <ProjectWebhooksContent
        orgSlug={params.orgSlug}
        projectSlug={params.projectSlug}
      />
    </RequireAuth>
  );
}

function ProjectWebhooksContent({
  orgSlug,
  projectSlug,
}: {
  orgSlug: string;
  projectSlug: string;
}) {
  const [statusFilter, setStatusFilter] = useState<DeliveryStatusFilter>('ALL');
  const [endpointFilter, setEndpointFilter] = useState<string>('ALL');
  const [selectedDeliveryId, setSelectedDeliveryId] = useState<string | null>(
    null,
  );

  // Create endpoint modal
  const [createOpen, setCreateOpen] = useState(false);
  const [epName, setEpName] = useState('');
  const [epUrl, setEpUrl] = useState('');
  const [epEvents, setEpEvents] = useState<WebhookEventType[]>([
    'SCHEMA_PUBLISHED',
    'SCHEMA_BREAKING_DETECTED',
  ]);

  // One-time secret reveal banner
  const [revealedSecret, setRevealedSecret] = useState<{
    endpointName: string;
    secret: string;
  } | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);

  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const [{ data: projectData }] = useQuery<ProjectEditorData>({
    query: PROJECT_EDITOR_QUERY,
    variables: { orgSlug, projectSlug },
    requestPolicy: 'cache-and-network',
  });
  const project = projectData?.project;
  const isAdmin = canManageWebhooks(project?.organization.myRole);

  const [{ data: endpointsData, fetching: loadingEndpoints }, reexecuteEndpoints] =
    useQuery<{ webhookEndpoints: WebhookEndpointItem[] }>({
      query: WEBHOOK_ENDPOINTS_QUERY,
      variables: { projectId: project?.id ?? '' },
      pause: !project?.id,
      requestPolicy: 'cache-and-network',
    });

  const endpoints = endpointsData?.webhookEndpoints ?? [];

  const [
    { data: deliveriesData, fetching: loadingDeliveries },
    reexecuteDeliveries,
  ] = useQuery<{
    webhookDeliveries: { edges: Array<{ node: WebhookDeliveryListItem }> };
  }>({
    query: WEBHOOK_DELIVERIES_QUERY,
    variables: {
      projectId: project?.id ?? '',
      endpointId: endpointFilter === 'ALL' ? null : endpointFilter,
      status: statusFilter === 'ALL' ? null : statusFilter,
      first: 25,
    },
    pause: !project?.id,
    requestPolicy: 'cache-and-network',
  });

  const deliveries =
    deliveriesData?.webhookDeliveries.edges.map((e) => e.node) ?? [];

  useEffect(() => {
    if (deliveries.length === 0) {
      setSelectedDeliveryId(null);
      return;
    }
    if (
      !selectedDeliveryId ||
      !deliveries.some((d) => d.id === selectedDeliveryId)
    ) {
      setSelectedDeliveryId(deliveries[0].id);
    }
  }, [deliveries, selectedDeliveryId]);

  const [{ data: detailData, fetching: loadingDetail }, reexecuteDetail] =
    useQuery<{ webhookDelivery: WebhookDeliveryDetail }>({
      query: WEBHOOK_DELIVERY_DETAIL_QUERY,
      variables: { deliveryId: selectedDeliveryId ?? '' },
      pause: !selectedDeliveryId,
      requestPolicy: 'cache-and-network',
    });

  const detail = detailData?.webhookDelivery;

  // Live updates via graphql-ws
  const [subResult] = useSubscription({
    query: WEBHOOK_DELIVERY_UPDATED_SUBSCRIPTION,
    variables: { projectId: project?.id ?? '' },
    pause: !project?.id,
  });

  useEffect(() => {
    if (!subResult.data) return;
    reexecuteDeliveries({ requestPolicy: 'network-only' });
    reexecuteEndpoints({ requestPolicy: 'network-only' });
    if (selectedDeliveryId) {
      reexecuteDetail({ requestPolicy: 'network-only' });
    }
  }, [
    reexecuteDeliveries,
    reexecuteDetail,
    reexecuteEndpoints,
    selectedDeliveryId,
    subResult.data,
  ]);

  const [{ fetching: creating }, createEndpoint] = useMutation(
    CREATE_WEBHOOK_ENDPOINT_MUTATION,
  );
  const [, updateEndpoint] = useMutation(UPDATE_WEBHOOK_ENDPOINT_MUTATION);
  const [, rotateSecret] = useMutation(ROTATE_WEBHOOK_SECRET_MUTATION);
  const [, deleteEndpoint] = useMutation(DELETE_WEBHOOK_ENDPOINT_MUTATION);
  const [{ fetching: replaying }, replayDelivery] = useMutation(
    REPLAY_WEBHOOK_DELIVERY_MUTATION,
  );

  function toggleEventSelection(event: WebhookEventType) {
    setEpEvents((prev) =>
      prev.includes(event) ? prev.filter((e) => e !== event) : [...prev, event],
    );
  }

  async function handleCreateEndpoint(e: FormEvent) {
    e.preventDefault();
    if (!project) return;
    setActionError(null);
    setActionSuccess(null);

    if (epEvents.length === 0) {
      setActionError('Select at least one webhook event.');
      return;
    }

    const res = await createEndpoint({
      projectId: project.id,
      input: {
        name: epName.trim(),
        url: epUrl.trim(),
        subscribedEvents: epEvents,
      },
    });

    if (res.error || !res.data?.createWebhookEndpoint) {
      setActionError(
        extractGraphQLErrorMessage(res.error, 'Could not register webhook endpoint.'),
      );
      return;
    }

    const { endpoint, signingSecret } = res.data.createWebhookEndpoint;
    setRevealedSecret({ endpointName: endpoint.name, secret: signingSecret });
    setCopiedSecret(false);
    setEpName('');
    setEpUrl('');
    setCreateOpen(false);
    reexecuteEndpoints({ requestPolicy: 'network-only' });
  }

  async function handleToggleActive(ep: WebhookEndpointItem) {
    setActionError(null);
    const res = await updateEndpoint({
      endpointId: ep.id,
      input: { isActive: !ep.isActive },
    });
    if (res.error) {
      setActionError(extractGraphQLErrorMessage(res.error));
      return;
    }
    reexecuteEndpoints({ requestPolicy: 'network-only' });
  }

  async function handleRotateSecret(ep: WebhookEndpointItem) {
    setActionError(null);
    const res = await rotateSecret({ endpointId: ep.id });
    if (res.error || !res.data?.rotateWebhookSecret) {
      setActionError(extractGraphQLErrorMessage(res.error));
      return;
    }
    setRevealedSecret({
      endpointName: ep.name,
      secret: res.data.rotateWebhookSecret.signingSecret,
    });
    setCopiedSecret(false);
  }

  async function handleDeleteEndpoint(ep: WebhookEndpointItem) {
    setActionError(null);
    const res = await deleteEndpoint({ endpointId: ep.id });
    if (res.error) {
      setActionError(extractGraphQLErrorMessage(res.error));
      return;
    }
    setActionSuccess(`Deleted webhook endpoint "${ep.name}".`);
    reexecuteEndpoints({ requestPolicy: 'network-only' });
    reexecuteDeliveries({ requestPolicy: 'network-only' });
  }

  async function handleReplay(deliveryId: string) {
    setActionError(null);
    setActionSuccess(null);
    const res = await replayDelivery({ deliveryId });
    if (res.error) {
      setActionError(extractGraphQLErrorMessage(res.error));
      return;
    }
    setActionSuccess('Re-queued delivery for immediate retry.');
    reexecuteDeliveries({ requestPolicy: 'network-only' });
    reexecuteDetail({ requestPolicy: 'network-only' });
  }

  async function handleCopySecret() {
    if (!revealedSecret) return;
    await navigator.clipboard.writeText(revealedSecret.secret);
    setCopiedSecret(true);
    setTimeout(() => setCopiedSecret(false), 2000);
  }

  const activeCount = endpoints.filter((e) => e.isActive).length;
  const openCircuitCount = endpoints.filter(
    (e) => !e.isActive && Boolean(e.disabledReason),
  ).length;
  const succeededCount = deliveries.filter((d) => d.status === 'SUCCEEDED').length;
  const retryingOrFailedCount = deliveries.filter(
    (d) => d.status === 'RETRYING' || d.status === 'FAILED_PERMANENT',
  ).length;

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
              HMAC-SHA256 Signed Delivery Engine
            </div>
            <h1 className="text-[20px] font-semibold tracking-tight mt-0.5">
              Signed Webhooks &amp; Delivery Console
            </h1>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                reexecuteEndpoints({ requestPolicy: 'network-only' });
                reexecuteDeliveries({ requestPolicy: 'network-only' });
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </Button>
            {isAdmin && (
              <Button variant="primary" onClick={() => setCreateOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                Add Endpoint
              </Button>
            )}
          </div>
        </div>

        {/* One-time Signing Secret Banner */}
        {revealedSecret && (
          <div className="rounded-[6px] border border-brand/40 bg-brand-soft p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                <KeyRound className="h-4 w-4 text-brand" />
                <span>
                  Signing secret for &ldquo;{revealedSecret.endpointName}&rdquo;
                  (shown once)
                </span>
              </div>
              <button
                type="button"
                onClick={() => setRevealedSecret(null)}
                className="font-mono text-[10px] text-secondary hover:text-foreground cursor-pointer"
              >
                Dismiss
              </button>
            </div>
            <p className="text-xs text-secondary">
              Store this secret now to verify the{' '}
              <code className="font-mono text-foreground">
                X-SchemaHub-Signature-256
              </code>{' '}
              header. It is encrypted at rest and cannot be revealed again.
            </p>
            <div className="flex items-center gap-2">
              <code className="flex-1 overflow-x-auto rounded-[4px] border border-border bg-code px-3 py-2 font-mono text-xs text-foreground">
                {revealedSecret.secret}
              </code>
              <Button variant="secondary" size="sm" onClick={handleCopySecret}>
                {copiedSecret ? (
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

        {/* Health & Circuit-Breaker Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 rounded-[6px] border border-border bg-card divide-y lg:divide-y-0 lg:divide-x divide-border">
          <div className="px-4 py-3">
            <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
              Active Endpoints
            </div>
            <div className="mt-1 font-mono text-xl font-semibold text-foreground">
              {activeCount} / {endpoints.length}
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
              Circuit Breaker Open
            </div>
            <div
              className={cn(
                'mt-1 font-mono text-xl font-semibold',
                openCircuitCount > 0 ? 'text-breaking' : 'text-foreground',
              )}
            >
              {openCircuitCount}
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
              Recent Succeeded
            </div>
            <div className="mt-1 font-mono text-xl font-semibold text-safe">
              {succeededCount} / {deliveries.length}
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
              Retrying / Dead-Letter
            </div>
            <div
              className={cn(
                'mt-1 font-mono text-xl font-semibold',
                retryingOrFailedCount > 0 ? 'text-dangerous' : 'text-foreground',
              )}
            >
              {retryingOrFailedCount}
            </div>
          </div>
        </div>

        {/* Registered Endpoints */}
        <Panel>
          <PanelHeader
            eyebrow="Subscriptions"
            title={`Registered Webhook Endpoints (${endpoints.length})`}
            subtitle="All outbound calls enforce DNS/IP SSRF validation and 5-attempt exponential backoff."
          />

          {loadingEndpoints && endpoints.length === 0 ? (
            <div className="p-4 space-y-2">
              <Skeleton className="h-12 w-full" />
            </div>
          ) : endpoints.length === 0 ? (
            <EmptyState
              icon={<Webhook className="h-4 w-4" />}
              title="No webhook endpoints configured"
              description="Register an HTTPS endpoint to receive signed schema.published and proposal events."
              action={
                isAdmin ? (
                  <Button variant="primary" onClick={() => setCreateOpen(true)}>
                    <Plus className="h-3.5 w-3.5" />
                    Add Endpoint
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="divide-y divide-border-subtle">
              {endpoints.map((ep) => {
                const circuitOpen = !ep.isActive && Boolean(ep.disabledReason);
                return (
                  <div
                    key={ep.id}
                    className="flex flex-wrap items-center justify-between gap-4 px-4 py-3 text-xs"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-foreground">
                          {ep.name}
                        </span>
                        {circuitOpen ? (
                          <StatusTag variant="breaking">CIRCUIT OPEN</StatusTag>
                        ) : ep.isActive ? (
                          <StatusTag variant="safe" dot>
                            ACTIVE
                          </StatusTag>
                        ) : (
                          <StatusTag variant="neutral">PAUSED</StatusTag>
                        )}
                        {ep.consecutiveFailures > 0 && (
                          <StatusTag variant="dangerous">
                            {ep.consecutiveFailures} consecutive failures
                          </StatusTag>
                        )}
                      </div>
                      <div className="font-mono text-[11px] text-secondary truncate">
                        {ep.url}
                      </div>
                      {ep.disabledReason && (
                        <div className="flex items-center gap-1.5 text-[11px] text-breaking">
                          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                          <span>{ep.disabledReason}</span>
                        </div>
                      )}
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {ep.subscribedEvents.map((ev) => (
                          <StatusTag key={ev} variant="neutral">
                            {formatWebhookEventLabel(ev)}
                          </StatusTag>
                        ))}
                      </div>
                    </div>

                    {isAdmin && (
                      <div className="flex items-center gap-2 shrink-0">
                        <Toggle
                          checked={ep.isActive}
                          onChange={() => handleToggleActive(ep)}
                        />
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => handleRotateSecret(ep)}
                        >
                          <KeyRound className="h-3 w-3" />
                          Rotate Secret
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleDeleteEndpoint(ep)}
                          className="text-breaking hover:text-breaking"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Panel>

        {/* Live Delivery Log: Master-Detail */}
        <div className="grid gap-5 lg:grid-cols-12 items-start">
          {/* Delivery Stream */}
          <Panel className="lg:col-span-5">
            <div className="border-b border-border bg-sidebar p-3 space-y-2 rounded-t-[5px]">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
                  Live Delivery Stream
                </span>
                <StatusTag variant="safe" dot>
                  LIVE WS
                </StatusTag>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Select
                  aria-label="Filter by status"
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(e.target.value as DeliveryStatusFilter)
                  }
                  className="font-mono text-[11px]"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="SUCCEEDED">SUCCEEDED</option>
                  <option value="RETRYING">RETRYING</option>
                  <option value="PENDING">PENDING</option>
                  <option value="FAILED_PERMANENT">FAILED_PERMANENT</option>
                </Select>
                <Select
                  aria-label="Filter by endpoint"
                  value={endpointFilter}
                  onChange={(e) => setEndpointFilter(e.target.value)}
                  className="font-mono text-[11px]"
                >
                  <option value="ALL">All Endpoints</option>
                  {endpoints.map((ep) => (
                    <option key={ep.id} value={ep.id}>
                      {ep.name}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            {loadingDeliveries && deliveries.length === 0 ? (
              <div className="p-4 space-y-2">
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
              </div>
            ) : deliveries.length === 0 ? (
              <EmptyState
                title="No deliveries yet"
                description="Publish a schema version or open a proposal to dispatch signed webhook deliveries."
              />
            ) : (
              <div className="divide-y divide-border-subtle max-h-[540px] overflow-y-auto">
                {deliveries.map((d) => {
                  const active = d.id === selectedDeliveryId;
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => setSelectedDeliveryId(d.id)}
                      className={cn(
                        'w-full text-left px-3.5 py-3 border-l-2 transition-colors cursor-pointer',
                        active
                          ? 'border-brand bg-subtle/80'
                          : 'border-transparent hover:bg-subtle/50',
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-medium text-foreground">
                          {d.eventType}
                        </span>
                        <StatusTag variant={deliveryStatusVariant(d.status)}>
                          {d.status}
                        </StatusTag>
                      </div>
                      <div className="mt-1 truncate font-mono text-[11px] text-secondary">
                        {d.endpoint?.name ?? 'Deleted endpoint'} ·{' '}
                        {d.endpoint?.url ?? ''}
                      </div>
                      <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-muted">
                        <span>
                          {d.attemptCount}{' '}
                          {d.attemptCount === 1 ? 'attempt' : 'attempts'}
                        </span>
                        <span>{formatRelativeTime(d.createdAt)}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </Panel>

          {/* Delivery Inspector */}
          <div className="lg:col-span-7 space-y-5">
            {!selectedDeliveryId ? (
              <Panel>
                <EmptyState
                  title="Select a delivery to inspect"
                  description="Inspect attempt timelines, HTTP response previews, SSRF blocks, and replay dead-lettered deliveries."
                />
              </Panel>
            ) : loadingDetail && !detail ? (
              <Panel className="p-5 space-y-3">
                <Skeleton className="h-6 w-52" />
                <Skeleton className="h-44 w-full" />
              </Panel>
            ) : detail ? (
              <>
                <Panel>
                  <PanelHeader
                    eyebrow={`Delivery ${detail.id.slice(0, 8)}`}
                    title={detail.eventType}
                    subtitle={`${detail.endpoint?.url ?? 'Endpoint removed'} · ${formatTimestamp(detail.createdAt)}`}
                    actions={
                      <div className="flex items-center gap-2">
                        <StatusTag variant={deliveryStatusVariant(detail.status)}>
                          {detail.status}
                        </StatusTag>
                        {isAdmin && (
                          <Button
                            variant="secondary"
                            size="sm"
                            loading={replaying}
                            onClick={() => handleReplay(detail.id)}
                          >
                            <RotateCcw className="h-3 w-3" />
                            Replay Delivery
                          </Button>
                        )}
                      </div>
                    }
                  />

                  <div className="p-4 space-y-3 text-xs">
                    <div className="rounded-[4px] border border-border bg-code px-3 py-2 font-mono text-[11px] space-y-1 text-secondary">
                      <div>
                        <span className="text-muted">X-SchemaHub-Event: </span>
                        <span className="text-foreground">{detail.eventType}</span>
                      </div>
                      <div>
                        <span className="text-muted">
                          X-SchemaHub-Delivery:{' '}
                        </span>
                        <span className="text-foreground">{detail.id}</span>
                      </div>
                      <div>
                        <span className="text-muted">
                          X-SchemaHub-Signature-256:{' '}
                        </span>
                        <span className="text-foreground">
                          sha256=&lt;hmac-sha256(timestamp.rawBody)&gt;
                        </span>
                      </div>
                    </div>

                    {detail.nextRetryAt && detail.status === 'RETRYING' && (
                      <div className="rounded-[4px] border border-dangerous/30 bg-dangerous-bg px-3 py-2 font-mono text-[11px] text-dangerous">
                        Next retry scheduled at {formatTimestamp(detail.nextRetryAt)}
                      </div>
                    )}
                  </div>
                </Panel>

                {/* Attempt History */}
                <Panel>
                  <PanelHeader
                    eyebrow="Execution Timeline"
                    title={`Delivery Attempts (${detail.attempts.length})`}
                    muted
                  />
                  {detail.attempts.length === 0 ? (
                    <div className="px-4 py-4 text-xs text-muted">
                      Queued in BullMQ worker, awaiting first attempt.
                    </div>
                  ) : (
                    <div className="divide-y divide-border-subtle">
                      {detail.attempts.map((att) => {
                        const isSsrf = att.errorCode
                          ?.toUpperCase()
                          .includes('SSRF');
                        const ok =
                          att.httpStatus !== null &&
                          att.httpStatus >= 200 &&
                          att.httpStatus < 300;
                        return (
                          <div key={att.id} className="px-4 py-3 space-y-1.5 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="font-mono font-semibold text-foreground">
                                  Attempt #{att.attemptNumber}
                                </span>
                                {isSsrf ? (
                                  <StatusTag variant="breaking">
                                    SSRF_BLOCKED
                                  </StatusTag>
                                ) : att.httpStatus !== null ? (
                                  <StatusTag variant={ok ? 'safe' : 'breaking'}>
                                    HTTP {att.httpStatus}
                                  </StatusTag>
                                ) : (
                                  <StatusTag variant="breaking">
                                    {att.errorCode ?? 'NETWORK_ERROR'}
                                  </StatusTag>
                                )}
                                <span className="font-mono text-[10px] text-muted">
                                  {att.durationMs}ms
                                </span>
                              </div>
                              <span className="font-mono text-[10px] text-muted">
                                {formatTimestamp(att.createdAt)}
                              </span>
                            </div>

                            {att.errorMessage && (
                              <div className="font-mono text-[11px] text-breaking">
                                {att.errorMessage}
                              </div>
                            )}

                            {att.responseBodyPreview && (
                              <pre className="max-h-28 overflow-auto rounded-[4px] border border-border-subtle bg-code p-2 font-mono text-[11px] text-secondary">
                                {att.responseBodyPreview}
                              </pre>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </Panel>

                {/* Payload Viewer */}
                <Panel>
                  <PanelHeader
                    eyebrow="Event Envelope"
                    title="Signed JSON Payload"
                  />
                  <pre className="max-h-72 overflow-auto bg-code p-4 font-mono text-[11px] leading-relaxed text-foreground rounded-b-[5px]">
                    {JSON.stringify(detail.payload, null, 2)}
                  </pre>
                </Panel>
              </>
            ) : null}
          </div>
        </div>
      </div>

      {/* Add Webhook Endpoint Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        eyebrow="Outbound Webhooks"
        title="Register Webhook Endpoint"
        description="A random HMAC-SHA256 signing secret will be generated and displayed once."
      >
        <form onSubmit={handleCreateEndpoint} className="space-y-4">
          <div>
            <FieldLabel htmlFor="wh-name">Endpoint Name</FieldLabel>
            <Input
              id="wh-name"
              required
              placeholder="CI Notification Receiver"
              value={epName}
              onChange={(e) => setEpName(e.target.value)}
            />
          </div>
          <div>
            <FieldLabel htmlFor="wh-url">Target URL</FieldLabel>
            <Input
              id="wh-url"
              type="url"
              required
              className="font-mono text-xs"
              placeholder="https://hooks.example.com/schemahub"
              value={epUrl}
              onChange={(e) => setEpUrl(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <FieldLabel>Subscribed Events</FieldLabel>
            <div className="rounded-[4px] border border-border divide-y divide-border-subtle">
              {WEBHOOK_EVENT_OPTIONS.map((opt) => {
                const checked = epEvents.includes(opt.value);
                return (
                  <label
                    key={opt.value}
                    className="flex items-start gap-2.5 px-3 py-2 text-xs cursor-pointer hover:bg-subtle/50"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleEventSelection(opt.value)}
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
              onClick={() => setCreateOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={creating}>
              Register Endpoint
            </Button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}
