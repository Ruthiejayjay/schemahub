export type WebhookEventType =
  | 'SCHEMA_PUBLISHED'
  | 'SCHEMA_BREAKING_DETECTED'
  | 'PROPOSAL_OPENED'
  | 'PROPOSAL_UPDATED'
  | 'PROPOSAL_MERGED'
  | 'PROPOSAL_REJECTED';

export type DeliveryStatus =
  | 'PENDING'
  | 'RETRYING'
  | 'SUCCEEDED'
  | 'FAILED_PERMANENT';

export const WEBHOOK_EVENT_OPTIONS: Array<{
  value: WebhookEventType;
  label: string;
  description: string;
}> = [
  {
    value: 'SCHEMA_PUBLISHED',
    label: 'schema.published',
    description: 'Triggered when a new immutable schema version is published.',
  },
  {
    value: 'SCHEMA_BREAKING_DETECTED',
    label: 'schema.breaking_detected',
    description: 'Triggered when a check or proposal detects breaking AST changes.',
  },
  {
    value: 'PROPOSAL_OPENED',
    label: 'proposal.opened',
    description: 'Triggered when a schema change proposal is opened.',
  },
  {
    value: 'PROPOSAL_UPDATED',
    label: 'proposal.updated',
    description: 'Triggered when a proposal is reviewed or rebased.',
  },
  {
    value: 'PROPOSAL_MERGED',
    label: 'proposal.merged',
    description: 'Triggered when an approved proposal is merged and published.',
  },
  {
    value: 'PROPOSAL_REJECTED',
    label: 'proposal.rejected',
    description: 'Triggered when a reviewer rejects a schema proposal.',
  },
];

export function formatWebhookEventLabel(event: string): string {
  const match = WEBHOOK_EVENT_OPTIONS.find((opt) => opt.value === event);
  return match ? match.label : event;
}

export interface WebhookEndpointItem {
  id: string;
  projectId: string;
  name: string;
  url: string;
  isActive: boolean;
  consecutiveFailures: number;
  disabledReason: string | null;
  subscribedEvents: WebhookEventType[];
  createdAt: string;
  updatedAt: string;
}

export interface WebhookDeliveryListItem {
  id: string;
  webhookEndpointId: string;
  eventType: string;
  status: DeliveryStatus;
  attemptCount: number;
  nextRetryAt: string | null;
  completedAt: string | null;
  createdAt: string;
  endpoint: {
    id: string;
    name: string;
    url: string;
  } | null;
}

export interface WebhookDeliveryAttemptItem {
  id: string;
  attemptNumber: number;
  httpStatus: number | null;
  durationMs: number;
  responseBodyPreview: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export interface WebhookDeliveryDetail extends WebhookDeliveryListItem {
  payload: Record<string, unknown>;
  attempts: WebhookDeliveryAttemptItem[];
}

export const WEBHOOK_ENDPOINTS_QUERY = /* GraphQL */ `
  query WebhookEndpoints($projectId: ID!) {
    webhookEndpoints(projectId: $projectId) {
      id
      projectId
      name
      url
      isActive
      consecutiveFailures
      disabledReason
      subscribedEvents
      createdAt
      updatedAt
    }
  }
`;

export const WEBHOOK_DELIVERIES_QUERY = /* GraphQL */ `
  query WebhookDeliveries(
    $projectId: ID!
    $endpointId: ID
    $status: DeliveryStatus
    $first: Int
  ) {
    webhookDeliveries(
      projectId: $projectId
      endpointId: $endpointId
      status: $status
      first: $first
    ) {
      edges {
        cursor
        node {
          id
          webhookEndpointId
          eventType
          status
          attemptCount
          nextRetryAt
          completedAt
          createdAt
          endpoint {
            id
            name
            url
          }
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

export const WEBHOOK_DELIVERY_DETAIL_QUERY = /* GraphQL */ `
  query WebhookDeliveryDetail($deliveryId: ID!) {
    webhookDelivery(deliveryId: $deliveryId) {
      id
      webhookEndpointId
      eventType
      payload
      status
      attemptCount
      nextRetryAt
      completedAt
      createdAt
      endpoint {
        id
        name
        url
      }
      attempts {
        id
        attemptNumber
        httpStatus
        durationMs
        responseBodyPreview
        errorCode
        errorMessage
        createdAt
      }
    }
  }
`;

export const CREATE_WEBHOOK_ENDPOINT_MUTATION = /* GraphQL */ `
  mutation CreateWebhookEndpoint(
    $projectId: ID!
    $input: CreateWebhookEndpointInput!
  ) {
    createWebhookEndpoint(projectId: $projectId, input: $input) {
      signingSecret
      endpoint {
        id
        name
        url
        isActive
        subscribedEvents
      }
    }
  }
`;

export const UPDATE_WEBHOOK_ENDPOINT_MUTATION = /* GraphQL */ `
  mutation UpdateWebhookEndpoint(
    $endpointId: ID!
    $input: UpdateWebhookEndpointInput!
  ) {
    updateWebhookEndpoint(endpointId: $endpointId, input: $input) {
      id
      name
      url
      isActive
      consecutiveFailures
      disabledReason
      subscribedEvents
    }
  }
`;

export const ROTATE_WEBHOOK_SECRET_MUTATION = /* GraphQL */ `
  mutation RotateWebhookSecret($endpointId: ID!) {
    rotateWebhookSecret(endpointId: $endpointId) {
      signingSecret
      endpoint {
        id
        name
      }
    }
  }
`;

export const DELETE_WEBHOOK_ENDPOINT_MUTATION = /* GraphQL */ `
  mutation DeleteWebhookEndpoint($endpointId: ID!) {
    deleteWebhookEndpoint(endpointId: $endpointId)
  }
`;

export const REPLAY_WEBHOOK_DELIVERY_MUTATION = /* GraphQL */ `
  mutation ReplayWebhookDelivery($deliveryId: ID!) {
    replayWebhookDelivery(deliveryId: $deliveryId) {
      id
      status
      attemptCount
      nextRetryAt
    }
  }
`;

export const WEBHOOK_DELIVERY_UPDATED_SUBSCRIPTION = /* GraphQL */ `
  subscription WebhookDeliveryUpdated($projectId: ID!) {
    webhookDeliveryUpdated(projectId: $projectId) {
      id
      status
      attemptCount
      nextRetryAt
      completedAt
    }
  }
`;
