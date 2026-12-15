import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module';
import { DomainErrorHttpFilter } from '../../common/errors/domain-http.filter';
import { PrismaService } from '../../prisma/prisma.service';

const runDbTests = process.env.RUN_INTEGRATION_TESTS === 'true';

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

describe.skipIf(!runDbTests)(
  'Registry, Proposals, Concurrency & CI API — Integration Suite',
  () => {
    let app: INestApplication;
    let prisma: PrismaService;
    let baseUrl: string;

    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const createdUserIds: string[] = [];
    const createdOrgIds: string[] = [];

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

    async function rest<T>(
      path: string,
      opts: {
        method?: string;
        apiKey?: string;
        body?: unknown;
      } = {},
    ): Promise<{ status: number; body: T }> {
      const res = await fetch(`${baseUrl}${path}`, {
        method: opts.method ?? 'GET',
        headers: {
          ...(opts.body !== undefined
            ? { 'content-type': 'application/json' }
            : {}),
          ...(opts.apiKey ? { authorization: `Bearer ${opts.apiKey}` } : {}),
        },
        ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
      });
      const body = (await res.json()) as T;
      return { status: res.status, body };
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
            email: `${label}-${suffix}@m3.schemahub.dev`,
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

    beforeAll(async () => {
      process.env.JWT_ACCESS_SECRET ??=
        'integration_test_jwt_secret_minimum_32_chars';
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
      prisma = app.get(PrismaService);
    });

    afterAll(async () => {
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
    });

    const SDL_V1 = `
      type Query {
        user(id: ID!): User
      }
      type User {
        id: ID!
        email: String!
        name: String!
      }
    `;

    const SDL_V1_REFORMATTED = `
      type User {
        name: String!
        id: ID!
        email: String!
      }

      type Query {
        user(id: ID!): User
      }
    `;

    const SDL_V2_SAFE = `
      type Query {
        user(id: ID!): User
      }
      type User {
        id: ID!
        email: String!
        name: String!
        nickname: String
      }
    `;

    const SDL_V3_SAFE = `
      type Query {
        user(id: ID!): User
      }
      type User {
        id: ID!
        email: String!
        name: String!
        nickname: String
        avatarUrl: String
      }
    `;

    const SDL_BREAKING_REMOVE_EMAIL = `
      type Query {
        user(id: ID!): User
      }
      type User {
        id: ID!
        name: String!
        nickname: String
      }
    `;

    const SDL_REBASED_REMOVE_EMAIL = `
      type Query {
        user(id: ID!): User
      }
      type User {
        id: ID!
        name: String!
        nickname: String
        avatarUrl: String
      }
    `;

    it('runs full GraphQL registry publishing, idempotency, breaking gate, proposals, staleness, and CI REST API', async () => {
      const owner = await registerUser('owner');
      const member = await registerUser('member');
      const viewer = await registerUser('viewer');

      // 1. Create org, add member & viewer, create project
      const orgRes = await gql<{
        createOrganization: { id: string; slug: string };
      }>(
        `
          mutation CreateOrg($input: CreateOrganizationInput!) {
            createOrganization(input: $input) { id slug }
          }
        `,
        { input: { name: `M3 Org ${suffix}` } },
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
              addOrganizationMember(organizationId: $orgId, input: $input) { id role }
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
          mutation CreateProj($orgId: ID!, $input: CreateProjectInput!) {
            createProject(organizationId: $orgId, input: $input) { id slug }
          }
        `,
        {
          orgId,
          input: { name: 'Core Graph', slug: 'core-graph' },
        },
        owner.accessToken,
      );
      expect(projRes.errors).toBeUndefined();
      const projectId = projRes.data!.createProject.id;
      const projectSlug = projRes.data!.createProject.slug;

      // 2. RBAC: VIEWER cannot checkSchema or publishSchema
      const viewerCheck = await gql(
        `
          query Check($projectId: ID!, $input: CheckSchemaInput!) {
            checkSchema(projectId: $projectId, input: $input) { passed }
          }
        `,
        { projectId, input: { sdl: SDL_V1 } },
        viewer.accessToken,
      );
      expect(viewerCheck.errors?.[0].extensions?.code).toBe('FORBIDDEN');

      const viewerPublish = await gql(
        `
          mutation Pub($projectId: ID!, $input: PublishSchemaInput!) {
            publishSchema(projectId: $projectId, input: $input) { id }
          }
        `,
        { projectId, input: { sdl: SDL_V1 } },
        viewer.accessToken,
      );
      expect(viewerPublish.errors?.[0].extensions?.code).toBe('FORBIDDEN');

      // 3. Invalid SDL check returns valid: false without mutating
      const badCheck = await gql<{
        checkSchema: {
          passed: boolean;
          valid: boolean;
          validationErrors: Array<{ message: string }>;
        };
      }>(
        `
          query Check($projectId: ID!, $input: CheckSchemaInput!) {
            checkSchema(projectId: $projectId, input: $input) {
              passed
              valid
              validationErrors { message }
            }
          }
        `,
        { projectId, input: { sdl: 'type Query { broken: UnknownType }' } },
        member.accessToken,
      );
      expect(badCheck.errors).toBeUndefined();
      expect(badCheck.data!.checkSchema.valid).toBe(false);
      expect(badCheck.data!.checkSchema.passed).toBe(false);
      expect(badCheck.data!.checkSchema.validationErrors.length).toBeGreaterThan(
        0,
      );

      // 4. MEMBER publishes v1 -> succeeds, docTree introspected, changes persisted
      const v1Res = await gql<{
        publishSchema: {
          id: string;
          versionNumber: number;
          sdlHash: string;
          summary: { breaking: number; dangerous: number; safe: number };
          changes: Array<{ code: string; criticality: string }>;
          docTree: { queryType: string; types: unknown[] };
          publishedByUser: { id: string } | null;
        };
      }>(
        `
          mutation Pub($projectId: ID!, $input: PublishSchemaInput!) {
            publishSchema(projectId: $projectId, input: $input) {
              id
              versionNumber
              sdlHash
              summary { breaking dangerous safe }
              changes { code criticality }
              docTree
              publishedByUser { id }
            }
          }
        `,
        {
          projectId,
          input: { sdl: SDL_V1, commitMessage: 'Initial schema' },
        },
        member.accessToken,
      );
      expect(v1Res.errors).toBeUndefined();
      expect(v1Res.data!.publishSchema.versionNumber).toBe(1);
      expect(v1Res.data!.publishSchema.summary.breaking).toBe(0);
      expect(v1Res.data!.publishSchema.summary.safe).toBeGreaterThan(0);
      expect(v1Res.data!.publishSchema.docTree.queryType).toBe('Query');
      expect(v1Res.data!.publishSchema.publishedByUser?.id).toBe(member.user.id);

      // 5. Identical reformatted/reordered SDL -> NO_CHANGES_DETECTED
      const noopRes = await gql(
        `
          mutation Pub($projectId: ID!, $input: PublishSchemaInput!) {
            publishSchema(projectId: $projectId, input: $input) { id }
          }
        `,
        { projectId, input: { sdl: SDL_V1_REFORMATTED } },
        member.accessToken,
      );
      expect(noopRes.errors?.[0].extensions?.code).toBe('NO_CHANGES_DETECTED');

      // 6. MEMBER publishes safe v2
      const v2Res = await gql<{
        publishSchema: { id: string; versionNumber: number; safeCount: number };
      }>(
        `
          mutation Pub($projectId: ID!, $input: PublishSchemaInput!) {
            publishSchema(projectId: $projectId, input: $input) {
              id
              versionNumber
              safeCount
            }
          }
        `,
        { projectId, input: { sdl: SDL_V2_SAFE, commitMessage: 'Add nickname' } },
        member.accessToken,
      );
      expect(v2Res.errors).toBeUndefined();
      expect(v2Res.data!.publishSchema.versionNumber).toBe(2);
      expect(v2Res.data!.publishSchema.safeCount).toBe(1);

      // 7. Breaking direct publish blocked for MEMBER (even with overrideBreaking)
      const breakingBlocked = await gql(
        `
          mutation Pub($projectId: ID!, $input: PublishSchemaInput!) {
            publishSchema(projectId: $projectId, input: $input) { id }
          }
        `,
        { projectId, input: { sdl: SDL_BREAKING_REMOVE_EMAIL } },
        member.accessToken,
      );
      expect(breakingBlocked.errors?.[0].extensions?.code).toBe(
        'BREAKING_CHANGE_REQUIRES_APPROVAL',
      );

      const memberOverrideDenied = await gql(
        `
          mutation Pub($projectId: ID!, $input: PublishSchemaInput!) {
            publishSchema(projectId: $projectId, input: $input) { id }
          }
        `,
        {
          projectId,
          input: { sdl: SDL_BREAKING_REMOVE_EMAIL, overrideBreaking: true },
        },
        member.accessToken,
      );
      expect(memberOverrideDenied.errors?.[0].extensions?.code).toBe(
        'FORBIDDEN',
      );

      // 8. VIEWER can read versions & diff v1 -> v2
      const diffRes = await gql<{
        diffSchemaVersions: {
          fromVersionNumber: number;
          toVersionNumber: number;
          summary: { breaking: number; dangerous: number; safe: number };
          changes: Array<{ code: string; path: string }>;
        };
      }>(
        `
          query Diff($projectId: ID!) {
            diffSchemaVersions(
              projectId: $projectId
              fromVersionNumber: 1
              toVersionNumber: 2
            ) {
              fromVersionNumber
              toVersionNumber
              summary { breaking dangerous safe }
              changes { code path }
            }
          }
        `,
        { projectId },
        viewer.accessToken,
      );
      expect(diffRes.errors).toBeUndefined();
      expect(diffRes.data!.diffSchemaVersions.summary.safe).toBe(1);
      expect(diffRes.data!.diffSchemaVersions.changes[0].code).toBe(
        'FIELD_ADDED',
      );

      // 9. Proposals workflow: VIEWER denied, MEMBER opens breaking proposal #1
      const viewerProposalDenied = await gql(
        `
          mutation CreateProp($projectId: ID!, $input: CreateProposalInput!) {
            createProposal(projectId: $projectId, input: $input) { id }
          }
        `,
        {
          projectId,
          input: {
            title: 'Remove email field',
            candidateSdl: SDL_BREAKING_REMOVE_EMAIL,
          },
        },
        viewer.accessToken,
      );
      expect(viewerProposalDenied.errors?.[0].extensions?.code).toBe(
        'FORBIDDEN',
      );

      const propRes = await gql<{
        createProposal: {
          id: string;
          proposalNumber: number;
          status: string;
          breakingCount: number;
          isStale: boolean;
          changes: Array<{ code: string; proposalId: string; schemaVersionId: string | null }>;
        };
      }>(
        `
          mutation CreateProp($projectId: ID!, $input: CreateProposalInput!) {
            createProposal(projectId: $projectId, input: $input) {
              id
              proposalNumber
              status
              breakingCount
              isStale
              changes { code proposalId schemaVersionId }
            }
          }
        `,
        {
          projectId,
          input: {
            title: 'Remove legacy email field',
            description: 'Clients migrated to userId',
            candidateSdl: SDL_BREAKING_REMOVE_EMAIL,
          },
        },
        member.accessToken,
      );
      expect(propRes.errors).toBeUndefined();
      const proposalId = propRes.data!.createProposal.id;
      expect(propRes.data!.createProposal.proposalNumber).toBe(1);
      expect(propRes.data!.createProposal.status).toBe('OPEN');
      expect(propRes.data!.createProposal.breakingCount).toBe(1);
      expect(propRes.data!.createProposal.isStale).toBe(false);
      expect(propRes.data!.createProposal.changes[0].schemaVersionId).toBeNull();
      expect(propRes.data!.createProposal.changes[0].proposalId).toBe(
        proposalId,
      );

      // MEMBER can comment, cannot APPROVE, cannot merge OPEN breaking proposal
      const memberComment = await gql(
        `
          mutation Rev($proposalId: ID!, $input: ReviewProposalInput!) {
            reviewProposal(proposalId: $proposalId, input: $input) {
              review { decision body }
              proposal { status }
            }
          }
        `,
        {
          proposalId,
          input: { decision: 'COMMENTED', body: 'Ready for admin review' },
        },
        member.accessToken,
      );
      expect(memberComment.errors).toBeUndefined();

      const memberApproveDenied = await gql(
        `
          mutation Rev($proposalId: ID!, $input: ReviewProposalInput!) {
            reviewProposal(proposalId: $proposalId, input: $input) {
              proposal { status }
            }
          }
        `,
        { proposalId, input: { decision: 'APPROVED' } },
        member.accessToken,
      );
      expect(memberApproveDenied.errors?.[0].extensions?.code).toBe(
        'FORBIDDEN',
      );

      const memberMergeDenied = await gql(
        `
          mutation Merge($proposalId: ID!) {
            mergeProposal(proposalId: $proposalId) {
              proposal { status }
            }
          }
        `,
        { proposalId },
        member.accessToken,
      );
      expect(memberMergeDenied.errors?.[0].extensions?.code).toBe('FORBIDDEN');

      // 10. Advance head to v3 -> Proposal #1 becomes STALE -> merge blocked with PROPOSAL_STALE
      const v3Res = await gql<{ publishSchema: { id: string; versionNumber: number } }>(
        `
          mutation Pub($projectId: ID!, $input: PublishSchemaInput!) {
            publishSchema(projectId: $projectId, input: $input) { id versionNumber }
          }
        `,
        { projectId, input: { sdl: SDL_V3_SAFE } },
        member.accessToken,
      );
      expect(v3Res.errors).toBeUndefined();
      expect(v3Res.data!.publishSchema.versionNumber).toBe(3);

      const staleCheck = await gql<{ proposalById: { isStale: boolean } }>(
        `
          query Prop($proposalId: ID!) {
            proposalById(proposalId: $proposalId) { isStale }
          }
        `,
        { proposalId },
        owner.accessToken,
      );
      expect(staleCheck.data!.proposalById.isStale).toBe(true);

      // Approving a stale proposal is also blocked with PROPOSAL_STALE
      const staleApprove = await gql(
        `
          mutation Rev($proposalId: ID!, $input: ReviewProposalInput!) {
            reviewProposal(proposalId: $proposalId, input: $input) {
              proposal { status }
            }
          }
        `,
        { proposalId, input: { decision: 'APPROVED' } },
        owner.accessToken,
      );
      expect(staleApprove.errors?.[0].extensions?.code).toBe('PROPOSAL_STALE');

      const staleMerge = await gql(
        `
          mutation Merge($proposalId: ID!) {
            mergeProposal(proposalId: $proposalId) {
              proposal { status }
            }
          }
        `,
        { proposalId },
        owner.accessToken,
      );
      expect(staleMerge.errors?.[0].extensions?.code).toBe('PROPOSAL_STALE');

      // 11. Author rebases against v3 -> isStale becomes false -> OWNER approves -> rebase resets APPROVED to OPEN -> OWNER approves & merges as v4
      const rebasedRes = await gql<{
        rebaseProposal: {
          status: string;
          isStale: boolean;
          baseVersionId: string;
          breakingCount: number;
        };
      }>(
        `
          mutation Rebase($proposalId: ID!, $input: RebaseProposalInput) {
            rebaseProposal(proposalId: $proposalId, input: $input) {
              status
              isStale
              baseVersionId
              breakingCount
            }
          }
        `,
        {
          proposalId,
          input: { candidateSdl: SDL_REBASED_REMOVE_EMAIL },
        },
        member.accessToken,
      );
      expect(rebasedRes.errors).toBeUndefined();
      expect(rebasedRes.data!.rebaseProposal.isStale).toBe(false);
      expect(rebasedRes.data!.rebaseProposal.baseVersionId).toBe(
        v3Res.data!.publishSchema.id,
      );
      expect(rebasedRes.data!.rebaseProposal.breakingCount).toBe(1);

      const approveRes = await gql<{
        reviewProposal: { proposal: { status: string } };
      }>(
        `
          mutation Rev($proposalId: ID!, $input: ReviewProposalInput!) {
            reviewProposal(proposalId: $proposalId, input: $input) {
              proposal { status }
            }
          }
        `,
        {
          proposalId,
          input: { decision: 'APPROVED', body: 'Looks good after rebase' },
        },
        owner.accessToken,
      );
      expect(approveRes.errors).toBeUndefined();
      expect(approveRes.data!.reviewProposal.proposal.status).toBe('APPROVED');

      // CHANGES_REQUESTED reverts APPROVED back to OPEN
      const changesReqRes = await gql<{
        reviewProposal: { proposal: { status: string } };
      }>(
        `
          mutation Rev($proposalId: ID!, $input: ReviewProposalInput!) {
            reviewProposal(proposalId: $proposalId, input: $input) {
              proposal { status }
            }
          }
        `,
        {
          proposalId,
          input: {
            decision: 'CHANGES_REQUESTED',
            body: 'Please also keep bio field',
          },
        },
        owner.accessToken,
      );
      expect(changesReqRes.errors).toBeUndefined();
      expect(changesReqRes.data!.reviewProposal.proposal.status).toBe('OPEN');

      // Re-approve to verify rebase SDL change resets APPROVED -> OPEN
      const reApproveRes = await gql<{
        reviewProposal: { proposal: { status: string } };
      }>(
        `
          mutation Rev($proposalId: ID!, $input: ReviewProposalInput!) {
            reviewProposal(proposalId: $proposalId, input: $input) {
              proposal { status }
            }
          }
        `,
        {
          proposalId,
          input: { decision: 'APPROVED', body: 'Re-approved' },
        },
        owner.accessToken,
      );
      expect(reApproveRes.errors).toBeUndefined();
      expect(reApproveRes.data!.reviewProposal.proposal.status).toBe('APPROVED');

      // Modifying SDL via rebase after approval resets status back to OPEN
      const resetRes = await gql<{ rebaseProposal: { status: string } }>(
        `
          mutation Rebase($proposalId: ID!, $input: RebaseProposalInput) {
            rebaseProposal(proposalId: $proposalId, input: $input) { status }
          }
        `,
        {
          proposalId,
          input: {
            candidateSdl: `${SDL_REBASED_REMOVE_EMAIL}\n# minor doc tweak\n`,
          },
        },
        member.accessToken,
      );
      // Canonical hash is identical with just a comment, so test an actual SDL change
      expect(resetRes.errors).toBeUndefined();
      expect(resetRes.data!.rebaseProposal.status).toBe('APPROVED');

      const resetActualChange = await gql<{ rebaseProposal: { status: string } }>(
        `
          mutation Rebase($proposalId: ID!, $input: RebaseProposalInput) {
            rebaseProposal(proposalId: $proposalId, input: $input) { status }
          }
        `,
        {
          proposalId,
          input: {
            candidateSdl: `
              type Query {
                user(id: ID!): User
              }
              type User {
                id: ID!
                name: String!
                nickname: String
                avatarUrl: String
                bio: String
              }
            `,
          },
        },
        member.accessToken,
      );
      expect(resetActualChange.errors).toBeUndefined();
      expect(resetActualChange.data!.rebaseProposal.status).toBe('OPEN');

      // OWNER approves & publishes atomically via mergeProposal
      const mergeRes = await gql<{
        mergeProposal: {
          proposal: { status: string; mergedVersionId: string };
          version: { id: string; versionNumber: number; breakingCount: number };
        };
      }>(
        `
          mutation Merge($proposalId: ID!, $input: MergeProposalInput) {
            mergeProposal(proposalId: $proposalId, input: $input) {
              proposal { status mergedVersionId }
              version { id versionNumber breakingCount }
            }
          }
        `,
        {
          proposalId,
          input: { comment: 'Approved breaking removal for Q4' },
        },
        owner.accessToken,
      );
      expect(mergeRes.errors).toBeUndefined();
      expect(mergeRes.data!.mergeProposal.proposal.status).toBe('MERGED');
      expect(mergeRes.data!.mergeProposal.version.versionNumber).toBe(4);
      expect(mergeRes.data!.mergeProposal.proposal.mergedVersionId).toBe(
        mergeRes.data!.mergeProposal.version.id,
      );

      // Merging an already-MERGED proposal fails with CONFLICT
      const doubleMerge = await gql(
        `
          mutation Merge($proposalId: ID!) {
            mergeProposal(proposalId: $proposalId) { proposal { id } }
          }
        `,
        { proposalId },
        owner.accessToken,
      );
      expect(doubleMerge.errors?.[0].extensions?.code).toBe('CONFLICT');

      // 12. CI REST API (/checks, /versions, /versions/latest, /versions/:num)
      const checkOnlyKeyRes = await gql<{
        createApiKey: { plainTextKey: string };
      }>(
        `
          mutation Key($projectId: ID!, $input: CreateApiKeyInput!) {
            createApiKey(projectId: $projectId, input: $input) { plainTextKey }
          }
        `,
        {
          projectId,
          input: { name: 'PR Check Key', scopes: ['SCHEMA_CHECK'] },
        },
        owner.accessToken,
      );
      const fullCiKeyRes = await gql<{
        createApiKey: { plainTextKey: string };
      }>(
        `
          mutation Key($projectId: ID!, $input: CreateApiKeyInput!) {
            createApiKey(projectId: $projectId, input: $input) { plainTextKey }
          }
        `,
        {
          projectId,
          input: {
            name: 'GitHub Actions Deploy',
            scopes: ['SCHEMA_READ', 'SCHEMA_CHECK', 'SCHEMA_PUBLISH'],
          },
        },
        owner.accessToken,
      );

      const checkOnlyKey = checkOnlyKeyRes.data!.createApiKey.plainTextKey;
      const fullCiKey = fullCiKeyRes.data!.createApiKey.plainTextKey;

      // POST /checks with lint ERROR (snake_case field) -> HTTP 200, passed: false, lintErrors populated
      const lintErrorSdl = `
        type Query {
          user(id: ID!): User
        }
        type User {
          id: ID!
          name: String!
          nickname: String
          avatarUrl: String
          bio: String
          bad_snake_field: String
        }
      `;
      const ciLintCheck = await rest<{
        passed: boolean;
        valid: boolean;
        lintErrors: Array<{ rule: string; severity: string }>;
      }>(`/api/v1/projects/${projectSlug}/checks`, {
        method: 'POST',
        apiKey: checkOnlyKey,
        body: { sdl: lintErrorSdl },
      });
      expect(ciLintCheck.status).toBe(200);
      expect(ciLintCheck.body.valid).toBe(true);
      expect(ciLintCheck.body.passed).toBe(false);
      expect(ciLintCheck.body.lintErrors[0].rule).toBe(
        'FIELD_NAMES_CAMEL_CASE',
      );

      // CI publish of schema with lint ERROR is blocked consistently with 400 BAD_USER_INPUT
      const ciLintPublish = await rest<{
        error: { code: string; details?: { reason?: string } };
      }>(`/api/v1/projects/${projectSlug}/versions`, {
        method: 'POST',
        apiKey: fullCiKey,
        body: { sdl: lintErrorSdl },
      });
      expect(ciLintPublish.status).toBe(400);
      expect(ciLintPublish.body.error.code).toBe('BAD_USER_INPUT');
      expect(ciLintPublish.body.error.details?.reason).toBe('LINT_ERRORS');

      // POST /checks with breaking change -> HTTP 200, passed: false
      const ciBreakingCheck = await rest<{
        passed: boolean;
        requiresApproval: boolean;
        summary: { breaking: number; dangerous: number; safe: number };
      }>(`/api/v1/projects/${projectSlug}/checks`, {
        method: 'POST',
        apiKey: checkOnlyKey,
        body: {
          sdl: `
            type Query { user(id: ID!): User }
            type User { id: ID! }
          `,
        },
      });
      expect(ciBreakingCheck.status).toBe(200);
      expect(ciBreakingCheck.body.passed).toBe(false);
      expect(ciBreakingCheck.body.requiresApproval).toBe(true);
      expect(ciBreakingCheck.body.summary.breaking).toBeGreaterThan(0);

      // Wrong project slug with valid key -> 403 FORBIDDEN
      const wrongSlugRes = await rest<{ error: { code: string } }>(
        '/api/v1/projects/some-other-project/checks',
        {
          method: 'POST',
          apiKey: checkOnlyKey,
          body: { sdl: SDL_V1 },
        },
      );
      expect(wrongSlugRes.status).toBe(403);
      expect(wrongSlugRes.body.error.code).toBe('FORBIDDEN');

      // Missing schema:publish scope -> 403 FORBIDDEN
      const missingScopeRes = await rest<{ error: { code: string } }>(
        `/api/v1/projects/${projectSlug}/versions`,
        {
          method: 'POST',
          apiKey: checkOnlyKey,
          body: { sdl: SDL_V1 },
        },
      );
      expect(missingScopeRes.status).toBe(403);
      expect(missingScopeRes.body.error.code).toBe('FORBIDDEN');

      // CI publish of breaking schema blocked with 403 BREAKING_CHANGE_REQUIRES_APPROVAL
      const ciBreakingPublish = await rest<{ error: { code: string } }>(
        `/api/v1/projects/${projectSlug}/versions`,
        {
          method: 'POST',
          apiKey: fullCiKey,
          body: {
            sdl: `
              type Query { user(id: ID!): User }
              type User { id: ID! }
            `,
          },
        },
      );
      expect(ciBreakingPublish.status).toBe(403);
      expect(ciBreakingPublish.body.error.code).toBe(
        'BREAKING_CHANGE_REQUIRES_APPROVAL',
      );

      // CI publish of safe schema -> HTTP 201, version 5, attributed to API key
      const ciSafeSdl = `
        type Query {
          user(id: ID!): User
        }
        type User {
          id: ID!
          name: String!
          nickname: String
          avatarUrl: String
          bio: String
          locale: String
        }
      `;
      const ciSafePublish = await rest<{
        version: { versionNumber: number; gitSha: string };
      }>(`/api/v1/projects/${projectSlug}/versions`, {
        method: 'POST',
        apiKey: fullCiKey,
        body: {
          sdl: ciSafeSdl,
          commitMessage: 'CI deploy: add locale',
          gitSha: 'deadbeef1234',
        },
      });
      expect(ciSafePublish.status).toBe(201);
      expect(ciSafePublish.body.version.versionNumber).toBe(5);
      expect(ciSafePublish.body.version.gitSha).toBe('deadbeef1234');

      // GET /versions/latest, GET /versions/:versionNumber & GET /versions?first=2
      const latestRest = await rest<{
        version: { versionNumber: number; sdl: string };
        changes: Array<{ code: string; proposalId?: unknown }>;
      }>(`/api/v1/projects/${projectSlug}/versions/latest`, {
        apiKey: fullCiKey,
      });
      expect(latestRest.status).toBe(200);
      expect(latestRest.body.version.versionNumber).toBe(5);
      expect(latestRest.body.changes[0].code).toBe('FIELD_ADDED');
      expect(latestRest.body.changes[0]).not.toHaveProperty('proposalId');

      const byNumRest = await rest<{
        version: { versionNumber: number; sdl: string };
        changes: Array<{ code: string }>;
      }>(`/api/v1/projects/${projectSlug}/versions/2`, {
        apiKey: fullCiKey,
      });
      expect(byNumRest.status).toBe(200);
      expect(byNumRest.body.version.versionNumber).toBe(2);
      expect(byNumRest.body.changes[0].code).toBe('FIELD_ADDED');

      const invalidNumRest = await rest<{ error: { code: string } }>(
        `/api/v1/projects/${projectSlug}/versions/0`,
        { apiKey: fullCiKey },
      );
      expect(invalidNumRest.status).toBe(400);
      expect(invalidNumRest.body.error.code).toBe('BAD_USER_INPUT');

      const listRest = await rest<{
        versions: Array<{ versionNumber: number }>;
        pageInfo: { hasNextPage: boolean; endCursor?: string };
      }>(`/api/v1/projects/${projectSlug}/versions?first=2`, {
        apiKey: fullCiKey,
      });
      expect(listRest.status).toBe(200);
      expect(listRest.body.versions).toHaveLength(2);
      expect(listRest.body.pageInfo.hasNextPage).toBe(true);

      // Verify GraphQL resolves publishedByApiKeyName cleanly for CI-published v5
      const v5Gql = await gql<{
        schemaVersion: {
          id: string;
          versionNumber: number;
          publishedByApiKeyName: string | null;
        };
      }>(
        `
          query Ver($projectId: ID!) {
            schemaVersion(projectId: $projectId, versionNumber: 5) {
              id
              versionNumber
              publishedByApiKeyName
            }
          }
        `,
        { projectId },
        viewer.accessToken,
      );
      expect(v5Gql.errors).toBeUndefined();
      expect(v5Gql.data!.schemaVersion.publishedByApiKeyName).toBe(
        'GitHub Actions Deploy',
      );

      // 13. Cross-org isolation on schemaVersionById, closeProposal, REJECTED proposal, ADMIN overrideBreaking & AuditLogs
      const outsider = await registerUser('outsider');
      const outsiderVersion = await gql(
        `
          query VerById($versionId: ID!) {
            schemaVersionById(versionId: $versionId) { id }
          }
        `,
        { versionId: v5Gql.data!.schemaVersion.id },
        outsider.accessToken,
      );
      expect(outsiderVersion.errors?.[0].extensions?.code).toBe('FORBIDDEN');

      // Open Proposal #2 -> author closes it -> double close fails with CONFLICT
      const prop2Res = await gql<{
        createProposal: { id: string; proposalNumber: number };
      }>(
        `
          mutation CreateProp($projectId: ID!, $input: CreateProposalInput!) {
            createProposal(projectId: $projectId, input: $input) { id proposalNumber }
          }
        `,
        {
          projectId,
          input: {
            title: 'Draft proposal to close',
            candidateSdl: `${ciSafeSdl.replace('locale: String', 'locale: String\n timezone: String')}`,
          },
        },
        member.accessToken,
      );
      expect(prop2Res.errors).toBeUndefined();
      const prop2Id = prop2Res.data!.createProposal.id;
      expect(prop2Res.data!.createProposal.proposalNumber).toBe(2);

      const closeRes = await gql<{
        closeProposal: { status: string; closedAt: string | null };
      }>(
        `
          mutation Close($proposalId: ID!) {
            closeProposal(proposalId: $proposalId) { status closedAt }
          }
        `,
        { proposalId: prop2Id },
        member.accessToken,
      );
      expect(closeRes.errors).toBeUndefined();
      expect(closeRes.data!.closeProposal.status).toBe('CLOSED');
      expect(closeRes.data!.closeProposal.closedAt).not.toBeNull();

      const doubleClose = await gql(
        `
          mutation Close($proposalId: ID!) {
            closeProposal(proposalId: $proposalId) { status }
          }
        `,
        { proposalId: prop2Id },
        owner.accessToken,
      );
      expect(doubleClose.errors?.[0].extensions?.code).toBe('CONFLICT');

      // Open Proposal #3 -> OWNER rejects it -> subsequent merge fails with CONFLICT
      const prop3Res = await gql<{ createProposal: { id: string } }>(
        `
          mutation CreateProp($projectId: ID!, $input: CreateProposalInput!) {
            createProposal(projectId: $projectId, input: $input) { id }
          }
        `,
        {
          projectId,
          input: {
            title: 'Proposal to reject',
            candidateSdl: `${ciSafeSdl.replace('locale: String', 'locale: String\n country: String')}`,
          },
        },
        member.accessToken,
      );
      const prop3Id = prop3Res.data!.createProposal.id;

      const rejectRes = await gql<{
        reviewProposal: {
          proposal: { status: string; closedAt: string | null };
        };
      }>(
        `
          mutation Rev($proposalId: ID!, $input: ReviewProposalInput!) {
            reviewProposal(proposalId: $proposalId, input: $input) {
              proposal { status closedAt }
            }
          }
        `,
        {
          proposalId: prop3Id,
          input: { decision: 'REJECTED', body: 'Not aligned with roadmap' },
        },
        owner.accessToken,
      );
      expect(rejectRes.errors).toBeUndefined();
      expect(rejectRes.data!.reviewProposal.proposal.status).toBe('REJECTED');
      expect(rejectRes.data!.reviewProposal.proposal.closedAt).not.toBeNull();

      const mergeRejected = await gql(
        `
          mutation Merge($proposalId: ID!) {
            mergeProposal(proposalId: $proposalId) { proposal { id } }
          }
        `,
        { proposalId: prop3Id },
        owner.accessToken,
      );
      expect(mergeRejected.errors?.[0].extensions?.code).toBe('CONFLICT');

      // OWNER direct publish with overrideBreaking: true succeeds (v6)
      const ownerOverrideRes = await gql<{
        publishSchema: { versionNumber: number; breakingCount: number };
      }>(
        `
          mutation Pub($projectId: ID!, $input: PublishSchemaInput!) {
            publishSchema(projectId: $projectId, input: $input) {
              versionNumber
              breakingCount
            }
          }
        `,
        {
          projectId,
          input: {
            sdl: `
              type Query { user(id: ID!): User }
              type User { id: ID! name: String! }
            `,
            commitMessage: 'Emergency breaking cleanup',
            overrideBreaking: true,
          },
        },
        owner.accessToken,
      );
      expect(ownerOverrideRes.errors).toBeUndefined();
      expect(ownerOverrideRes.data!.publishSchema.versionNumber).toBe(6);
      expect(ownerOverrideRes.data!.publishSchema.breakingCount).toBeGreaterThan(
        0,
      );

      // Verify append-only AuditLog trail persisted all major registry & proposal actions
      const auditRes = await gql<{
        projectAuditLogs: {
          edges: Array<{ node: { action: string } }>;
        };
      }>(
        `
          query Logs($projectId: ID!) {
            projectAuditLogs(projectId: $projectId, first: 50) {
              edges { node { action } }
            }
          }
        `,
        { projectId },
        viewer.accessToken,
      );
      expect(auditRes.errors).toBeUndefined();
      const actions = new Set(
        auditRes.data!.projectAuditLogs.edges.map((e) => e.node.action),
      );
      expect(actions.has('schema.published')).toBe(true);
      expect(actions.has('proposal.opened')).toBe(true);
      expect(actions.has('proposal.rebased')).toBe(true);
      expect(actions.has('proposal.approved')).toBe(true);
      expect(actions.has('proposal.changes_requested')).toBe(true);
      expect(actions.has('proposal.merged')).toBe(true);
      expect(actions.has('proposal.closed')).toBe(true);
      expect(actions.has('proposal.rejected')).toBe(true);
    });

    it('serializes concurrent publishes with FOR UPDATE (monotonic versions + duplicate no-op detection)', async () => {
      const owner = await registerUser('race-owner');

      const orgRes = await gql<{ createOrganization: { id: string } }>(
        `
          mutation CreateOrg($input: CreateOrganizationInput!) {
            createOrganization(input: $input) { id }
          }
        `,
        { input: { name: `Race Org ${suffix}` } },
        owner.accessToken,
      );
      const orgId = orgRes.data!.createOrganization.id;
      createdOrgIds.push(orgId);

      // Disable breaking gate on this project so 5 distinct concurrent schemas can all publish
      const projRes = await gql<{ createProject: { id: string } }>(
        `
          mutation CreateProj($orgId: ID!, $input: CreateProjectInput!) {
            createProject(organizationId: $orgId, input: $input) { id }
          }
        `,
        {
          orgId,
          input: {
            name: 'Race Graph',
            slug: 'race-graph',
            governancePolicy: {
              requireApprovalForBreaking: false,
              requireApprovalForDangerous: false,
            },
          },
        },
        owner.accessToken,
      );
      const projectId = projRes.data!.createProject.id;

      // Fire 5 distinct publishes simultaneously
      const distinctResults = await Promise.all(
        [1, 2, 3, 4, 5].map((i) =>
          gql<{ publishSchema: { versionNumber: number } }>(
            `
              mutation Pub($projectId: ID!, $input: PublishSchemaInput!) {
                publishSchema(projectId: $projectId, input: $input) {
                  versionNumber
                }
              }
            `,
            {
              projectId,
              input: {
                sdl: `type Query { field${i}: String }`,
                commitMessage: `Concurrent #${i}`,
              },
            },
            owner.accessToken,
          ),
        ),
      );

      for (const res of distinctResults) {
        expect(res.errors).toBeUndefined();
      }
      const versionNumbers = distinctResults
        .map((r) => r.data!.publishSchema.versionNumber)
        .sort((a, b) => a - b);
      expect(versionNumbers).toEqual([1, 2, 3, 4, 5]);

      // Fire 2 simultaneous identical publishes -> exactly 1 succeeds (v6), 1 gets NO_CHANGES_DETECTED
      const identicalSdl = 'type Query { converged: Boolean! }';
      const dupResults = await Promise.all(
        [1, 2].map(() =>
          gql<{ publishSchema: { versionNumber: number } }>(
            `
              mutation Pub($projectId: ID!, $input: PublishSchemaInput!) {
                publishSchema(projectId: $projectId, input: $input) {
                  versionNumber
                }
              }
            `,
            { projectId, input: { sdl: identicalSdl } },
            owner.accessToken,
          ),
        ),
      );

      const successes = dupResults.filter((r) => !r.errors);
      const failures = dupResults.filter((r) => r.errors);
      expect(successes).toHaveLength(1);
      expect(successes[0].data!.publishSchema.versionNumber).toBe(6);
      expect(failures).toHaveLength(1);
      expect(failures[0].errors?.[0].extensions?.code).toBe(
        'NO_CHANGES_DETECTED',
      );
    });
  },
);