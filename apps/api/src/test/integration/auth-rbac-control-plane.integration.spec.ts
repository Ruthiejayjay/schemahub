import { ConfigService } from '@nestjs/config';
import { OrgRole } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DomainError } from '../../common/errors/domain.error';
import { DataLoaderFactory, orgUserKey } from '../../graphql/dataloaders.factory';
import { ApiKeyScopeEnum } from '../../graphql/enums';
import { ApiKeysService } from '../../modules/api-keys/api-keys.service';
import { AuditService } from '../../modules/audit/audit.service';
import { AuthService } from '../../modules/auth/auth.service';
import { AuthorizationService } from '../../modules/auth/authorization.service';
import { OrganizationsService } from '../../modules/organizations/organizations.service';
import { ProjectsService } from '../../modules/projects/projects.service';
import { PrismaService } from '../../prisma/prisma.service';

const runDbTests = process.env.RUN_INTEGRATION_TESTS === 'true';

describe.skipIf(!runDbTests)(
  'Auth, Organizations, RBAC & API Keys — Integration Suite',
  () => {
  const prisma = new PrismaService();
  const config = new ConfigService({
    JWT_ACCESS_SECRET: 'integration_test_jwt_secret_minimum_32_chars',
    NODE_ENV: 'test',
  });

  const authService = new AuthService(prisma, config);
  const authzService = new AuthorizationService(prisma);
  const auditService = new AuditService(prisma);
  const orgsService = new OrganizationsService(
    prisma,
    auditService,
    authzService,
  );
  const projectsService = new ProjectsService(
    prisma,
    auditService,
    authzService,
  );
  const apiKeysService = new ApiKeysService(prisma, auditService, authzService);
  const loaderFactory = new DataLoaderFactory(prisma);

  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const createdUserIds: string[] = [];
  const createdOrgIds: string[] = [];

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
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
    await prisma.$disconnect();
  });

  it('rotates refresh tokens, revokes token family on reuse, and invalidates JWTs on logoutAll', async () => {
    const reg = await authService.register({
      email: `owner-${suffix}@test.schemahub.dev`,
      name: 'Owner User',
      password: 'password123',
    });
    createdUserIds.push(reg.user.id);

    const verified = await authService.verifyAccessToken(reg.accessToken);
    expect(verified.id).toBe(reg.user.id);

    // Rotate once
    const rotated = await authService.refreshSession(reg.rawRefreshToken);
    expect(rotated.rawRefreshToken).not.toBe(reg.rawRefreshToken);

    // Replay the old revoked token -> reuse detected, entire family revoked
    await expect(
      authService.refreshSession(reg.rawRefreshToken),
    ).rejects.toThrow(DomainError);

    // Even the newer rotated token in the same family must now be rejected
    await expect(
      authService.refreshSession(rotated.rawRefreshToken),
    ).rejects.toThrow(DomainError);

    // Fresh login + logoutAll invalidates active JWT immediately via tokenVersion
    const loggedIn = await authService.login({
      email: `owner-${suffix}@test.schemahub.dev`,
      password: 'password123',
    });
    await authService.logoutAll(reg.user.id);
    await expect(
      authService.verifyAccessToken(loggedIn.accessToken),
    ).rejects.toThrow(DomainError);
  });

  it('enforces org RBAC, last-OWNER guard, cursor pagination, DataLoaders, and scoped API keys', async () => {
    const owner = await authService.register({
      email: `rbac-owner-${suffix}@test.schemahub.dev`,
      name: 'RBAC Owner',
      password: 'password123',
    });
    const viewer = await authService.register({
      email: `rbac-viewer-${suffix}@test.schemahub.dev`,
      name: 'RBAC Viewer',
      password: 'password123',
    });
    createdUserIds.push(owner.user.id, viewer.user.id);

    // Create org -> owner is automatically OWNER + audit log written
    const org = await orgsService.create(owner.user.id, {
      name: `Acme Test ${suffix}`,
    });
    createdOrgIds.push(org.id);

    await orgsService.addMember(owner.user.id, org.id, {
      email: viewer.user.email,
      role: OrgRole.VIEWER,
    });

    // Last-OWNER demotion/removal must fail with CONFLICT
    await expect(
      orgsService.updateMemberRole(
        owner.user.id,
        org.id,
        owner.user.id,
        OrgRole.ADMIN,
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    // RBAC check via DataLoader
    const loaders = loaderFactory.createLoaders();
    expect(
      await loaders.memberRoleByOrgAndUser.load(
        orgUserKey(org.id, viewer.user.id),
      ),
    ).toBe(OrgRole.VIEWER);

    await expect(
      authzService.requireOrgRole(
        viewer.user.id,
        org.id,
        OrgRole.ADMIN,
        loaders,
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // Create 3 projects and verify Relay cursor pagination
    const p1 = await projectsService.create(owner.user.id, org.id, {
      name: 'Alpha Graph',
    });
    const p2 = await projectsService.create(owner.user.id, org.id, {
      name: 'Beta Graph',
    });
    const p3 = await projectsService.create(owner.user.id, org.id, {
      name: 'Gamma Graph',
    });

    // Duplicate slug rejected
    await expect(
      projectsService.create(owner.user.id, org.id, { name: 'Alpha Graph' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    const page1 = await projectsService.listByOrganization(org.id, 2);
    expect(page1.edges).toHaveLength(2);
    expect(page1.pageInfo.hasNextPage).toBe(true);

    const page2 = await projectsService.listByOrganization(
      org.id,
      2,
      page1.pageInfo.endCursor,
    );
    expect(page2.edges).toHaveLength(1);
    expect(page2.pageInfo.hasNextPage).toBe(false);

    const returnedIds = new Set([
      ...page1.edges.map((e) => e.node.id),
      ...page2.edges.map((e) => e.node.id),
    ]);
    expect(returnedIds).toEqual(new Set([p1.id, p2.id, p3.id]));

    // Scoped CI API key lifecycle
    const { apiKey, plainTextKey } = await apiKeysService.create(
      owner.user.id,
      p1.id,
      {
        name: 'GitHub Actions PR Check',
        scopes: [ApiKeyScopeEnum.SCHEMA_CHECK, ApiKeyScopeEnum.SCHEMA_READ],
      },
    );

    const principal = await apiKeysService.authenticate(plainTextKey, [
      'schema:check',
    ]);
    expect(principal.projectId).toBe(p1.id);
    expect(principal.id).toBe(apiKey.id);

    // Missing scope -> FORBIDDEN
    await expect(
      apiKeysService.authenticate(plainTextKey, ['schema:publish']),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // Revoke -> UNAUTHENTICATED
    await apiKeysService.revoke(owner.user.id, apiKey.id);
    await expect(
      apiKeysService.authenticate(plainTextKey, ['schema:check']),
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });

    // Audit trail recorded org, member, project, and API key events
    const logs = await auditService.listByOrganization(org.id, 20);
    const actions = logs.edges.map((e) => e.node.action);
    expect(actions).toContain('organization.created');
    expect(actions).toContain('member.added');
    expect(actions).toContain('project.created');
    expect(actions).toContain('api_key.created');
    expect(actions).toContain('api_key.revoked');
  });
});