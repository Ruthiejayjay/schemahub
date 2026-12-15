import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { createClient, type Client as WsClient } from 'graphql-ws';
import {
  createServer,
  type IncomingHttpHeaders,
  type Server as HttpServer,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module';
import { decryptAesGcm } from '../../common/crypto/crypto.util';
import { DomainErrorHttpFilter } from '../../common/errors/domain-http.filter';
import {
  verifyWebhookSignature,
  WEBHOOK_HEADER_DELIVERY,
  WEBHOOK_HEADER_EVENT,
  WEBHOOK_HEADER_SIGNATURE,
  WEBHOOK_HEADER_TIMESTAMP,
} from '../../common/security/webhook-signature.util';
import { WebhookProcessorService } from '../../modules/webhooks/webhook-processor.service';
import { WebhookWorkerService } from '../../modules/webhooks/webhook-worker.service';
import { PrismaService } from '../../prisma/prisma.service';

const runDbTests = process.env.RUN_INTEGRATION_TESTS === 'true';

const TEST_WEBHOOK_ENCRYPTION_KEY =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

interface GraphQLResponse<T> {
  status: number;
  data?: T;
  errors?: Array<{
    message: string;
    extensions?: {
      code?: string;
      details?: Record<string, unknown>;
    };
  }>;
}

interface CapturedRequest {
  path: string;
  method: string;
  headers: IncomingHttpHeaders;
  rawBody: string;
  body: Record<string, unknown>;
}

async function waitFor<T>(
  check: () =>
    | T
    | null
    | undefined
    | false
    | Promise<T | null | undefined | false>,
  timeoutMs = 10_000,
  intervalMs = 50,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (err) {
      lastError = err;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  if (lastError) throw lastError;
  throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

describe.skipIf(!runDbTests)(
  'Webhooks, SSRF, Circuit Breaker & Real-Time Subscriptions — Integration Suite',
  () => {
    let app: INestApplication;
    let prisma: PrismaService;
    let workerService: WebhookWorkerService;
    let processorService: WebhookProcessorService;
    let baseUrl: string;
    let wsUrl: string;

    // Local test webhook receiver
    let sinkServer: HttpServer;
    let sinkBaseUrl: string;
    const receivedRequests: CapturedRequest[] = [];
    let flakyAttemptsRemaining = 2;
    let replayTargetShouldFail = true;

    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const createdUserIds: string[] = [];
    const createdOrgIds: string[] = [];

    const wsImpl = (globalThis as unknown as { WebSocket: unknown }).WebSocket;

    async function gql<T>(
      query: string,
      variables?: Record<string, unknown>,
      accessToken?: string,
    ): Promise<GraphQLResponse<T>> {
      const res = await fetch(`${baseUrl}/graphql`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify({ query, variables }),
      });
      const json = (await res.json()) as {
        data?: T;
        errors?: GraphQLResponse<T>['errors'];
      };
      return { status: res.status, data: json.data, errors: json.errors };
    }

    async function registerUser(label: string) {
      const res = await gql<{
        register: {
          accessToken: string;
          user: { id: string; email: string; name: string };
        };
      }>(
        `
          mutation Register($input: RegisterInput!) {
            register(input: $input) {
              accessToken
              user { id email name }
            }
          }
        `,
        {
          input: {
            email: `${label}-${suffix}@m4.schemahub.dev`,
            name: `${label} User`,
            password: 'password123',
          },
        },
      );
      expect(res.errors).toBeUndefined();
      const payload = res.data!.register;
      createdUserIds.push(payload.user.id);
      return payload;
    }

    function createGqlWsClient(accessToken?: string): WsClient {
      return createClient({
        url: wsUrl,
        webSocketImpl: wsImpl,
        retryAttempts: 0,
        connectionParams: accessToken
          ? { authorization: `Bearer ${accessToken}` }
          : {},
      });
    }

    async function openSubscription<T>(
      accessToken: string,
      query: string,
      variables: Record<string, unknown>,
    ): Promise<{
      events: T[];
      errors: unknown[];
      close: () => Promise<void>;
    }> {
      const client = createGqlWsClient(accessToken);
      const events: T[] = [];
      const errors: unknown[] = [];

      const connectedPromise = new Promise<void>((resolve, reject) => {
        client.on('connected', () => resolve());
        client.on('error', (err) => reject(err));
      });

      const unsubscribe = client.subscribe<T>(
        { query, variables },
        {
          next: (msg) => {
            if (msg.data) events.push(msg.data);
            if (msg.errors) errors.push(...msg.errors);
          },
          error: (err) => {
            errors.push(err);
          },
          complete: () => undefined,
        },
      );

      await connectedPromise;
      // Allow server-side Redis SUBSCRIBE to finish attaching
      await sleep(150);

      return {
        events,
        errors,
        close: async () => {
          unsubscribe();
          await client.dispose();
        },
      };
    }

    beforeAll(async () => {
      // 1. Start local webhook receiver server
      sinkServer = createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
          const rawBody = Buffer.concat(chunks).toString('utf8');
          let body: Record<string, unknown> = {};
          try {
            body = JSON.parse(rawBody) as Record<string, unknown>;
          } catch {
            // ignore non-JSON
          }
          const path = req.url ?? '/';
          receivedRequests.push({
            path,
            method: req.method ?? 'POST',
            headers: req.headers,
            rawBody,
            body,
          });

          if (path.endsWith('/ok')) {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ received: true }));
            return;
          }

          if (path.endsWith('/flaky')) {
            if (flakyAttemptsRemaining > 0) {
              flakyAttemptsRemaining -= 1;
              res.writeHead(500, { 'content-type': 'text/plain' });
              res.end('temporary upstream failure');
              return;
            }
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ recovered: true }));
            return;
          }

          if (path.endsWith('/fail')) {
            if (replayTargetShouldFail) {
              res.writeHead(502, { 'content-type': 'text/plain' });
              res.end('bad gateway');
              return;
            }
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ replayedOk: true }));
            return;
          }

          if (path.endsWith('/redirect')) {
            res.writeHead(302, { location: `${sinkBaseUrl}/api/v1/simulator/webhook-sink/ok` });
            res.end('redirecting');
            return;
          }

          res.writeHead(200, { 'content-type': 'text/plain' });
          res.end('ok');
        });
      });

      await new Promise<void>((resolve) => {
        sinkServer.listen(0, '127.0.0.1', () => resolve());
      });
      const sinkAddr = sinkServer.address() as AddressInfo;
      sinkBaseUrl = `http://127.0.0.1:${sinkAddr.port}`;

      // 2. Configure environment before bootstrapping NestJS
      process.env.JWT_ACCESS_SECRET ??=
        'integration_test_jwt_secret_minimum_32_chars';
      process.env.WEBHOOK_ENCRYPTION_KEY = TEST_WEBHOOK_ENCRYPTION_KEY;
      process.env.ENABLE_SIMULATOR = 'true';
      process.env.SIMULATOR_INTERNAL_BASE_URL = sinkBaseUrl;
      process.env.WEBHOOK_ALLOW_PRIVATE_IPS = 'false';
      process.env.WEBHOOK_ALLOW_HTTP = 'true';
      process.env.WEBHOOK_RETRY_BASE_DELAY_MS = '50';
      process.env.ENABLE_EMBEDDED_WEBHOOK_WORKER = 'false';

      // 3. Boot NestJS API + explicitly start BullMQ webhook worker
      const moduleRef = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();

      const nestApp = moduleRef.createNestApplication<NestExpressApplication>();
      nestApp.useBodyParser('json', { limit: '3mb' });
      nestApp.use(cookieParser());
      nestApp.useGlobalFilters(new DomainErrorHttpFilter());
      await nestApp.listen(0, '127.0.0.1');
      app = nestApp;

      const addr = app.getHttpServer().address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      wsUrl = `ws://127.0.0.1:${addr.port}/graphql`;
      prisma = app.get(PrismaService);
      workerService = app.get(WebhookWorkerService);
      processorService = app.get(WebhookProcessorService);

      await workerService.start();
    }, 30_000);

    afterAll(async () => {
      if (workerService) {
        await workerService.stop();
      }
      if (prisma) {
        if (createdOrgIds.length > 0) {
          await prisma.organization.deleteMany({
            where: { id: { in: createdOrgIds } },
          });
        }
        if (createdUserIds.length > 0) {
          await prisma.user.deleteMany({
            where: { id: { in: createdUserIds } },
          });
        }
      }
      if (app) {
        await app.close();
      }
      if (sinkServer) {
        await new Promise<void>((resolve) => sinkServer.close(() => resolve()));
      }
    }, 30_000);

    const SDL_V1 = `
      type Query {
        account(id: ID!): Account
      }
      type Account {
        id: ID!
        email: String!
      }
    `;

    const SDL_V2_SAFE = `
      type Query {
        account(id: ID!): Account
      }
      type Account {
        id: ID!
        email: String!
        displayName: String
      }
    `;

    const SDL_V3_BREAKING = `
      type Query {
        account(id: ID!): Account
      }
      type Account {
        id: ID!
        displayName: String
      }
    `;

    const SDL_V4_SAFE = `
      type Query {
        account(id: ID!): Account
      }
      type Account {
        id: ID!
        displayName: String
        avatarUrl: String
      }
    `;

    it(
      'verifies webhook CRUD/RBAC, HMAC delivery, SSRF blocking, retries, replay, circuit breaker, and graphql-ws subscriptions',
      async () => {
        // ------------------------------------------------------------------
        // 0. Setup Org, Roles (OWNER, MEMBER, VIEWER, OUTSIDER) & Project
        // ------------------------------------------------------------------
        const owner = await registerUser('owner');
        const member = await registerUser('member');
        const viewer = await registerUser('viewer');
        const outsider = await registerUser('outsider');

        const orgRes = await gql<{
          createOrganization: { id: string; slug: string };
        }>(
          `
            mutation CreateOrg($input: CreateOrganizationInput!) {
              createOrganization(input: $input) { id slug }
            }
          `,
          { input: { name: `M4 Org ${suffix}` } },
          owner.accessToken,
        );
        expect(orgRes.errors).toBeUndefined();
        const orgId = orgRes.data!.createOrganization.id;
        createdOrgIds.push(orgId);

        for (const [email, role] of [
          [member.user.email, 'MEMBER'],
          [viewer.user.email, 'VIEWER'],
        ] as const) {
          const addRes = await gql(
            `
              mutation AddMember($orgId: ID!, $input: AddOrganizationMemberInput!) {
                addOrganizationMember(organizationId: $orgId, input: $input) {
                  id role
                }
              }
            `,
            { orgId, input: { email, role } },
            owner.accessToken,
          );
          expect(addRes.errors).toBeUndefined();
        }

        const projRes = await gql<{
          createProject: { id: string; slug: string };
        }>(
          `
            mutation CreateProject($orgId: ID!, $input: CreateProjectInput!) {
              createProject(organizationId: $orgId, input: $input) { id slug }
            }
          `,
          {
            orgId,
            input: { name: 'Payments Graph', slug: `payments-${suffix}` },
          },
          owner.accessToken,
        );
        expect(projRes.errors).toBeUndefined();
        const projectId = projRes.data!.createProject.id;

        // ------------------------------------------------------------------
        // 1. Webhook CRUD, Secret Encryption at Rest & RBAC
        // ------------------------------------------------------------------
        const memberDenied = await gql(
          `
            mutation CreateEp($projectId: ID!, $input: CreateWebhookEndpointInput!) {
              createWebhookEndpoint(projectId: $projectId, input: $input) {
                signingSecret
              }
            }
          `,
          {
            projectId,
            input: {
              name: 'Denied Endpoint',
              url: `${sinkBaseUrl}/api/v1/simulator/webhook-sink/ok`,
              subscribedEvents: ['SCHEMA_PUBLISHED'],
            },
          },
          member.accessToken,
        );
        expect(memberDenied.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');

        const okEpRes = await gql<{
          createWebhookEndpoint: {
            signingSecret: string;
            endpoint: { id: string; name: string; isActive: boolean; subscribedEvents: string[] };
          };
        }>(
          `
            mutation CreateEp($projectId: ID!, $input: CreateWebhookEndpointInput!) {
              createWebhookEndpoint(projectId: $projectId, input: $input) {
                signingSecret
                endpoint { id name isActive subscribedEvents }
              }
            }
          `,
          {
            projectId,
            input: {
              name: 'Primary Consumer',
              url: `${sinkBaseUrl}/api/v1/simulator/webhook-sink/ok`,
              subscribedEvents: [
                'SCHEMA_PUBLISHED',
                'PROPOSAL_OPENED',
                'PROPOSAL_MERGED',
              ],
            },
          },
          owner.accessToken,
        );
        expect(okEpRes.errors).toBeUndefined();
        const okEndpointId = okEpRes.data!.createWebhookEndpoint.endpoint.id;
        let activeSigningSecret = okEpRes.data!.createWebhookEndpoint.signingSecret;
        expect(activeSigningSecret).toMatch(/^whsec_[0-9a-f]{48}$/);

        // Confirm secret is encrypted at rest in Postgres
        const dbEp = await prisma.webhookEndpoint.findUniqueOrThrow({
          where: { id: okEndpointId },
        });
        expect(dbEp.signingSecretEncrypted).not.toBe(activeSigningSecret);
        expect(
          decryptAesGcm(dbEp.signingSecretEncrypted, TEST_WEBHOOK_ENCRYPTION_KEY),
        ).toBe(activeSigningSecret);

        // Rotate secret as OWNER
        const rotateRes = await gql<{
          rotateWebhookSecret: { signingSecret: string; endpoint: { id: string } };
        }>(
          `
            mutation Rotate($endpointId: ID!) {
              rotateWebhookSecret(endpointId: $endpointId) {
                signingSecret
                endpoint { id }
              }
            }
          `,
          { endpointId: okEndpointId },
          owner.accessToken,
        );
        expect(rotateRes.errors).toBeUndefined();
        expect(rotateRes.data!.rotateWebhookSecret.signingSecret).not.toBe(
          activeSigningSecret,
        );
        activeSigningSecret = rotateRes.data!.rotateWebhookSecret.signingSecret;

        // VIEWER can list endpoints without secrets
        const listRes = await gql<{
          webhookEndpoints: Array<{ id: string; name: string; subscribedEvents: string[] }>;
        }>(
          `
            query ListEps($projectId: ID!) {
              webhookEndpoints(projectId: $projectId) {
                id name subscribedEvents
              }
            }
          `,
          { projectId },
          viewer.accessToken,
        );
        expect(listRes.errors).toBeUndefined();
        expect(listRes.data!.webhookEndpoints).toHaveLength(1);

        // ------------------------------------------------------------------
        // 2. Real-Time GraphQL Subscriptions Auth + Signed Delivery Happy Path
        // ------------------------------------------------------------------
        // 2a. Unauthenticated WS connection must be rejected
        const unauthClient = createGqlWsClient();
        await expect(
          new Promise<void>((resolve, reject) => {
            unauthClient.subscribe(
              {
                query: `subscription ($projectId: ID!) { schemaPublished(projectId: $projectId) { id } }`,
                variables: { projectId },
              },
              {
                next: () => resolve(),
                error: (err) => reject(err),
                complete: () => resolve(),
              },
            );
          }),
        ).rejects.toBeTruthy();
        await unauthClient.dispose();

        // 2b. Authenticated non-member must receive FORBIDDEN on subscription
        const outsiderSub = await openSubscription<{
          schemaPublished: { id: string };
        }>(
          outsider.accessToken,
          `subscription ($projectId: ID!) { schemaPublished(projectId: $projectId) { id } }`,
          { projectId },
        );
        await waitFor(() => (outsiderSub.errors.length > 0 ? true : false), 3000);
        await outsiderSub.close();

        // 2c. Open authenticated subscriptions as VIEWER
        const schemaSub = await openSubscription<{
          schemaPublished: { id: string; versionNumber: number };
        }>(
          viewer.accessToken,
          `
            subscription OnSchema($projectId: ID!) {
              schemaPublished(projectId: $projectId) {
                id
                versionNumber
              }
            }
          `,
          { projectId },
        );

        const deliverySub = await openSubscription<{
          webhookDeliveryUpdated: {
            id: string;
            status: string;
            attemptCount: number;
            attempts: Array<{ attemptNumber: number; httpStatus: number | null }>;
          };
        }>(
          viewer.accessToken,
          `
            subscription OnDelivery($projectId: ID!) {
              webhookDeliveryUpdated(projectId: $projectId) {
                id
                status
                attemptCount
                attempts { attemptNumber httpStatus }
              }
            }
          `,
          { projectId },
        );

        const proposalSub = await openSubscription<{
          proposalUpdated: { id: string; proposalNumber: number; status: string };
        }>(
          viewer.accessToken,
          `
            subscription OnProposal($projectId: ID!) {
              proposalUpdated(projectId: $projectId) {
                id
                proposalNumber
                status
              }
            }
          `,
          { projectId },
        );

        // Publish v1 -> triggers schemaPublished + signed schema.published webhook
        const pubV1 = await gql<{
          publishSchema: { id: string; versionNumber: number };
        }>(
          `
            mutation Pub($projectId: ID!, $input: PublishSchemaInput!) {
              publishSchema(projectId: $projectId, input: $input) {
                id versionNumber
              }
            }
          `,
          { projectId, input: { sdl: SDL_V1, commitMessage: 'Initial v1' } },
          owner.accessToken,
        );
        expect(pubV1.errors).toBeUndefined();
        expect(pubV1.data!.publishSchema.versionNumber).toBe(1);

        // Verify real-time schemaPublished event arrived
        await waitFor(() =>
          schemaSub.events.find((e) => e.schemaPublished.versionNumber === 1),
        );

        // Verify signed HTTP webhook delivery arrived at local receiver
        const deliveredReq = await waitFor(() =>
          receivedRequests.find(
            (r) =>
              r.path.endsWith('/ok') &&
              r.headers[WEBHOOK_HEADER_EVENT.toLowerCase()] === 'schema.published',
          ),
        );
        const deliveryIdHeader = String(
          deliveredReq.headers[WEBHOOK_HEADER_DELIVERY.toLowerCase()],
        );
        const sigHeader = String(
          deliveredReq.headers[WEBHOOK_HEADER_SIGNATURE.toLowerCase()],
        );
        const tsHeader = String(
          deliveredReq.headers[WEBHOOK_HEADER_TIMESTAMP.toLowerCase()],
        );
        expect(tsHeader).toMatch(/^\d+$/);
        expect(
          verifyWebhookSignature(
            deliveredReq.rawBody,
            sigHeader,
            activeSigningSecret,
          ),
        ).toBe(true);

        // Verify live webhookDeliveryUpdated received SUCCEEDED with fresh attempts (not stale empty cache)
        const succeededEvent = await waitFor(() =>
          deliverySub.events.find(
            (e) =>
              e.webhookDeliveryUpdated.id === deliveryIdHeader &&
              e.webhookDeliveryUpdated.status === 'SUCCEEDED',
          ),
        );
        expect(succeededEvent.webhookDeliveryUpdated.attemptCount).toBe(1);
        expect(succeededEvent.webhookDeliveryUpdated.attempts).toHaveLength(1);
        expect(succeededEvent.webhookDeliveryUpdated.attempts[0].httpStatus).toBe(200);

        // Rolled-back no-op publish must NOT dispatch a new webhook
        const beforeNoOpCount = await prisma.webhookDelivery.count({
          where: { projectId },
        });
        const noOpRes = await gql(
          `
            mutation Pub($projectId: ID!, $input: PublishSchemaInput!) {
              publishSchema(projectId: $projectId, input: $input) { id }
            }
          `,
          { projectId, input: { sdl: SDL_V1 } },
          owner.accessToken,
        );
        expect(noOpRes.errors?.[0]?.extensions?.code).toBe('NO_CHANGES_DETECTED');
        await sleep(150);
        expect(
          await prisma.webhookDelivery.count({ where: { projectId } }),
        ).toBe(beforeNoOpCount);

        // Proposal lifecycle -> triggers proposalUpdated (OPEN -> MERGED) + schemaPublished v2
        const createPropRes = await gql<{
          createProposal: { id: string; proposalNumber: number; status: string };
        }>(
          `
            mutation CreateProp($projectId: ID!, $input: CreateProposalInput!) {
              createProposal(projectId: $projectId, input: $input) {
                id proposalNumber status
              }
            }
          `,
          {
            projectId,
            input: {
              title: 'Add displayName',
              candidateSdl: SDL_V2_SAFE,
            },
          },
          member.accessToken,
        );
        expect(createPropRes.errors).toBeUndefined();
        const proposalId = createPropRes.data!.createProposal.id;

        await waitFor(() =>
          proposalSub.events.find(
            (e) =>
              e.proposalUpdated.id === proposalId &&
              e.proposalUpdated.status === 'OPEN',
          ),
        );

        const mergePropRes = await gql<{
          mergeProposal: { proposal: { status: string }; version: { versionNumber: number } };
        }>(
          `
            mutation MergeProp($proposalId: ID!) {
              mergeProposal(proposalId: $proposalId) {
                proposal { status }
                version { versionNumber }
              }
            }
          `,
          { proposalId },
          owner.accessToken,
        );
        expect(mergePropRes.errors).toBeUndefined();

        await waitFor(() =>
          proposalSub.events.find(
            (e) =>
              e.proposalUpdated.id === proposalId &&
              e.proposalUpdated.status === 'MERGED',
          ),
        );
        await waitFor(() =>
          schemaSub.events.find((e) => e.schemaPublished.versionNumber === 2),
        );

        await schemaSub.close();
        await deliverySub.close();
        await proposalSub.close();

        // Disable primary endpoint so remaining tests isolate specific endpoints
        await gql(
          `
            mutation Disable($endpointId: ID!) {
              updateWebhookEndpoint(endpointId: $endpointId, input: { isActive: false }) {
                id isActive
              }
            }
          `,
          { endpointId: okEndpointId },
          owner.accessToken,
        );

        // ------------------------------------------------------------------
        // 3. SSRF Protection & Redirect Blocking
        // ------------------------------------------------------------------
        const ssrfEpRes = await gql<{
          createWebhookEndpoint: { endpoint: { id: string } };
        }>(
          `
            mutation CreateEp($projectId: ID!, $input: CreateWebhookEndpointInput!) {
              createWebhookEndpoint(projectId: $projectId, input: $input) {
                endpoint { id }
              }
            }
          `,
          {
            projectId,
            input: {
              name: 'SSRF Metadata Target',
              url: `${sinkBaseUrl}/not-simulator-ssrf`,
              subscribedEvents: ['SCHEMA_PUBLISHED'],
            },
          },
          owner.accessToken,
        );
        expect(ssrfEpRes.errors).toBeUndefined();
        const ssrfEndpointId = ssrfEpRes.data!.createWebhookEndpoint.endpoint.id;

        const redirectEpRes = await gql<{
          createWebhookEndpoint: { endpoint: { id: string } };
        }>(
          `
            mutation CreateEp($projectId: ID!, $input: CreateWebhookEndpointInput!) {
              createWebhookEndpoint(projectId: $projectId, input: $input) {
                endpoint { id }
              }
            }
          `,
          {
            projectId,
            input: {
              name: 'Redirect Target',
              url: `${sinkBaseUrl}/api/v1/simulator/webhook-sink/redirect`,
              subscribedEvents: ['SCHEMA_PUBLISHED'],
            },
          },
          owner.accessToken,
        );
        expect(redirectEpRes.errors).toBeUndefined();
        const redirectEndpointId =
          redirectEpRes.data!.createWebhookEndpoint.endpoint.id;

        // Publish v3 (breaking override as OWNER)
        const pubV3 = await gql(
          `
            mutation Pub($projectId: ID!, $input: PublishSchemaInput!) {
              publishSchema(projectId: $projectId, input: $input) { id versionNumber }
            }
          `,
          {
            projectId,
            input: { sdl: SDL_V3_BREAKING, overrideBreaking: true },
          },
          owner.accessToken,
        );
        expect(pubV3.errors).toBeUndefined();

        const ssrfDelivery = await waitFor(async () => {
          const d = await prisma.webhookDelivery.findFirst({
            where: { webhookEndpointId: ssrfEndpointId },
            include: { attempts: true },
          });
          return d?.status === 'FAILED_PERMANENT' ? d : null;
        });
        expect(ssrfDelivery.attemptCount).toBe(1);
        expect(ssrfDelivery.attempts).toHaveLength(1);
        expect(ssrfDelivery.attempts[0].errorCode).toBe('SSRF_BLOCKED');
        // Zero HTTP requests ever reached /not-simulator-ssrf
        expect(
          receivedRequests.filter((r) => r.path.includes('not-simulator-ssrf')),
        ).toHaveLength(0);

        const redirectDelivery = await waitFor(async () => {
          const d = await prisma.webhookDelivery.findFirst({
            where: { webhookEndpointId: redirectEndpointId },
            include: { attempts: true },
          });
          return d?.status === 'FAILED_PERMANENT' ? d : null;
        });
        expect(redirectDelivery.attempts[0].errorCode).toBe(
          'REDIRECT_NOT_ALLOWED',
        );

        // Disable SSRF and redirect endpoints
        for (const epId of [ssrfEndpointId, redirectEndpointId]) {
          await gql(
            `
              mutation Disable($endpointId: ID!) {
                updateWebhookEndpoint(endpointId: $endpointId, input: { isActive: false }) { id }
              }
            `,
            { endpointId: epId },
            owner.accessToken,
          );
        }

        // ------------------------------------------------------------------
        // 4. Retries (Flaky -> SUCCEEDED), Dead-Letter (5x -> FAILED_PERMANENT) & Replay
        // ------------------------------------------------------------------
        const flakyEpRes = await gql<{
          createWebhookEndpoint: { endpoint: { id: string } };
        }>(
          `
            mutation CreateEp($projectId: ID!, $input: CreateWebhookEndpointInput!) {
              createWebhookEndpoint(projectId: $projectId, input: $input) {
                endpoint { id }
              }
            }
          `,
          {
            projectId,
            input: {
              name: 'Flaky Consumer',
              url: `${sinkBaseUrl}/api/v1/simulator/webhook-sink/flaky`,
              subscribedEvents: ['SCHEMA_PUBLISHED'],
            },
          },
          owner.accessToken,
        );
        const flakyEndpointId = flakyEpRes.data!.createWebhookEndpoint.endpoint.id;

        const failEpRes = await gql<{
          createWebhookEndpoint: { endpoint: { id: string } };
        }>(
          `
            mutation CreateEp($projectId: ID!, $input: CreateWebhookEndpointInput!) {
              createWebhookEndpoint(projectId: $projectId, input: $input) {
                endpoint { id }
              }
            }
          `,
          {
            projectId,
            input: {
              name: 'Dead-Letter Consumer',
              url: `${sinkBaseUrl}/api/v1/simulator/webhook-sink/fail`,
              subscribedEvents: ['SCHEMA_PUBLISHED'],
            },
          },
          owner.accessToken,
        );
        const failEndpointId = failEpRes.data!.createWebhookEndpoint.endpoint.id;

        const pubV4 = await gql(
          `
            mutation Pub($projectId: ID!, $input: PublishSchemaInput!) {
              publishSchema(projectId: $projectId, input: $input) { id versionNumber }
            }
          `,
          { projectId, input: { sdl: SDL_V4_SAFE } },
          owner.accessToken,
        );
        expect(pubV4.errors).toBeUndefined();

        // Flaky endpoint fails 2x then succeeds on attempt 3
        const flakyDelivery = await waitFor(async () => {
          const d = await prisma.webhookDelivery.findFirst({
            where: { webhookEndpointId: flakyEndpointId },
            include: { attempts: { orderBy: { attemptNumber: 'asc' } } },
          });
          return d?.status === 'SUCCEEDED' ? d : null;
        });
        expect(flakyDelivery.attemptCount).toBe(3);
        expect(flakyDelivery.attempts.map((a) => a.httpStatus)).toEqual([
          500, 500, 200,
        ]);

        // Always-failing endpoint exhausts 5 attempts -> FAILED_PERMANENT
        const deadDelivery = await waitFor(async () => {
          const d = await prisma.webhookDelivery.findFirst({
            where: { webhookEndpointId: failEndpointId },
            include: { attempts: { orderBy: { attemptNumber: 'asc' } } },
          });
          return d?.status === 'FAILED_PERMANENT' ? d : null;
        });
        expect(deadDelivery.attemptCount).toBe(5);
        expect(deadDelivery.attempts).toHaveLength(5);

        // MEMBER cannot replay
        const memberReplayDenied = await gql(
          `
            mutation Replay($deliveryId: ID!) {
              replayWebhookDelivery(deliveryId: $deliveryId) { id }
            }
          `,
          { deliveryId: deadDelivery.id },
          member.accessToken,
        );
        expect(memberReplayDenied.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');

        // Fix receiver and trigger manual replay as OWNER
        replayTargetShouldFail = false;
        const replayRes = await gql<{
          replayWebhookDelivery: { id: string; status: string };
        }>(
          `
            mutation Replay($deliveryId: ID!) {
              replayWebhookDelivery(deliveryId: $deliveryId) {
                id status
              }
            }
          `,
          { deliveryId: deadDelivery.id },
          owner.accessToken,
        );
        expect(replayRes.errors).toBeUndefined();
        const replayedId = replayRes.data!.replayWebhookDelivery.id;
        expect(replayedId).not.toBe(deadDelivery.id);

        const replayedDelivery = await waitFor(async () => {
          const d = await prisma.webhookDelivery.findUnique({
            where: { id: replayedId },
          });
          return d?.status === 'SUCCEEDED' ? d : null;
        });
        expect(replayedDelivery.attemptCount).toBe(1);

        // Consecutive failures reset to 0 after successful replay
        const recoveredEp = await prisma.webhookEndpoint.findUniqueOrThrow({
          where: { id: failEndpointId },
        });
        expect(recoveredEp.consecutiveFailures).toBe(0);

        // ------------------------------------------------------------------
        // 5. Circuit Breaker (10 consecutive permanent failures -> auto-disable)
        // ------------------------------------------------------------------
        const cbEpRes = await gql<{
          createWebhookEndpoint: { endpoint: { id: string } };
        }>(
          `
            mutation CreateEp($projectId: ID!, $input: CreateWebhookEndpointInput!) {
              createWebhookEndpoint(projectId: $projectId, input: $input) {
                endpoint { id }
              }
            }
          `,
          {
            projectId,
            input: {
              name: 'Circuit Breaker Target',
              url: 'https://169.254.169.254/latest/meta-data',
              subscribedEvents: ['SCHEMA_PUBLISHED'],
            },
          },
          owner.accessToken,
        );
        const cbEndpointId = cbEpRes.data!.createWebhookEndpoint.endpoint.id;

        for (let i = 1; i <= 10; i++) {
          const delivery = await prisma.webhookDelivery.create({
            data: {
              webhookEndpointId: cbEndpointId,
              projectId,
              eventType: 'schema.published',
              payload: { iteration: i },
              status: 'PENDING',
            },
          });
          await expect(
            processorService.processDelivery(delivery.id, 1, 5),
          ).rejects.toThrow();
        }

        const trippedEp = await prisma.webhookEndpoint.findUniqueOrThrow({
          where: { id: cbEndpointId },
        });
        expect(trippedEp.isActive).toBe(false);
        expect(trippedEp.consecutiveFailures).toBe(10);
        expect(trippedEp.disabledReason).toBe('CONSECUTIVE_FAILURES');

        const autoDisableAudit = await prisma.auditLog.findFirst({
          where: {
            projectId,
            resourceId: cbEndpointId,
            action: 'webhook.endpoint_auto_disabled',
          },
        });
        expect(autoDisableAudit).not.toBeNull();

        // Re-enabling endpoint resets consecutiveFailures and disabledReason
        const reenableRes = await gql<{
          updateWebhookEndpoint: {
            isActive: boolean;
            consecutiveFailures: number;
            disabledReason: string | null;
          };
        }>(
          `
            mutation Reenable($endpointId: ID!) {
              updateWebhookEndpoint(endpointId: $endpointId, input: { isActive: true }) {
                isActive
                consecutiveFailures
                disabledReason
              }
            }
          `,
          { endpointId: cbEndpointId },
          owner.accessToken,
        );
        expect(reenableRes.errors).toBeUndefined();
        expect(reenableRes.data!.updateWebhookEndpoint).toEqual({
          isActive: true,
          consecutiveFailures: 0,
          disabledReason: null,
        });

        // Verify cursor-paginated webhookDeliveries query works cleanly
        const deliveriesPage = await gql<{
          webhookDeliveries: {
            edges: Array<{
              cursor: string;
              node: { id: string; status: string; endpoint: { name: string } | null };
            }>;
            pageInfo: { hasNextPage: boolean; endCursor: string | null };
          };
        }>(
          `
            query Deliveries($projectId: ID!, $first: Int) {
              webhookDeliveries(projectId: $projectId, first: $first) {
                edges {
                  cursor
                  node {
                    id
                    status
                    endpoint { name }
                  }
                }
                pageInfo { hasNextPage endCursor }
              }
            }
          `,
          { projectId, first: 3 },
          viewer.accessToken,
        );
        expect(deliveriesPage.errors).toBeUndefined();
        expect(deliveriesPage.data!.webhookDeliveries.edges).toHaveLength(3);
        expect(deliveriesPage.data!.webhookDeliveries.pageInfo.hasNextPage).toBe(
          true,
        );
      },
      30_000,
    );
  },
);