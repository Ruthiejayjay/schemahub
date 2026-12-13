export const PUBSUB_CHANNELS = {
  schemaPublished: (projectId: string) =>
    `schemahub:project:${projectId}:schemaPublished`,
  proposalUpdated: (projectId: string) =>
    `schemahub:project:${projectId}:proposalUpdated`,
  webhookDeliveryUpdated: (projectId: string) =>
    `schemahub:project:${projectId}:webhookDeliveryUpdated`,
} as const;