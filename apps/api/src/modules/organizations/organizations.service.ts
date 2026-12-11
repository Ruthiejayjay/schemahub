import { Injectable } from '@nestjs/common';
import { Organization, OrganizationMember, OrgRole } from '@prisma/client';
import { z } from 'zod';
import { DomainError } from '../../common/errors/domain.error';
import {
  assertUuid,
  parseWithZod,
  SLUG_REGEX,
  slugify,
} from '../../common/validation/zod.util';
import type { DataLoaders } from '../../graphql/dataloaders.factory';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthorizationService } from '../auth/authorization.service';
import {
  AddOrganizationMemberInput,
  CreateOrganizationInput,
  UpdateOrganizationInput,
} from './organizations.models';

const createOrgSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Organization name must be at least 2 characters')
    .max(120, 'Organization name must be 120 characters or fewer'),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(2, 'Slug must be at least 2 characters')
    .max(80, 'Slug must be 80 characters or fewer')
    .regex(SLUG_REGEX, 'Slug must be lowercase alphanumeric with hyphens')
    .optional(),
});

const updateOrgSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .min(2)
      .max(80)
      .regex(SLUG_REGEX, 'Slug must be lowercase alphanumeric with hyphens')
      .optional(),
  })
  .refine((data) => data.name !== undefined || data.slug !== undefined, {
    message: 'Provide at least one field to update',
  });

const addMemberSchema = z.object({
  email: z.string().trim().toLowerCase().email('Please provide a valid email'),
  role: z.nativeEnum(OrgRole),
});

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly authorizationService: AuthorizationService,
  ) {}

  async listForUser(userId: string): Promise<Organization[]> {
    return this.prisma.organization.findMany({
      where: {
        members: { some: { userId } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  async findBySlugForUser(
    userId: string,
    slug: string,
    loaders?: DataLoaders,
  ): Promise<Organization> {
    const org = await this.prisma.organization.findUnique({
      where: { slug: slug.trim().toLowerCase() },
    });
    if (!org) {
      throw new DomainError('NOT_FOUND', 'Organization not found');
    }

    await this.authorizationService.requireOrgRole(
      userId,
      org.id,
      OrgRole.VIEWER,
      loaders,
    );
    return org;
  }

  async findById(
    organizationId: string,
    loaders?: DataLoaders,
  ): Promise<Organization> {
    assertUuid(organizationId, 'organizationId');
    const org = loaders
      ? await loaders.organizationById.load(organizationId)
      : await this.prisma.organization.findUnique({
          where: { id: organizationId },
        });
    if (!org) {
      throw new DomainError('NOT_FOUND', 'Organization not found');
    }
    return org;
  }

  async create(
    actorUserId: string,
    input: CreateOrganizationInput,
  ): Promise<Organization> {
    const derivedSlug = input.slug ? input.slug : slugify(input.name);
    const parsed = parseWithZod(createOrgSchema, {
      name: input.name,
      slug: derivedSlug,
    });
    const slug = parsed.slug ?? slugify(parsed.name);

    const existing = await this.prisma.organization.findUnique({
      where: { slug },
      select: { id: true },
    });
    if (existing) {
      throw new DomainError(
        'CONFLICT',
        `Organization slug "${slug}" is already taken`,
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({
        data: {
          name: parsed.name,
          slug,
          members: {
            create: {
              userId: actorUserId,
              role: OrgRole.OWNER,
            },
          },
        },
      });

      await this.auditService.record(
        {
          organizationId: org.id,
          actorUserId,
          action: 'organization.created',
          resourceType: 'ORGANIZATION',
          resourceId: org.id,
          metadata: { name: org.name, slug: org.slug },
        },
        tx,
      );

      return org;
    });
  }

  async update(
    actorUserId: string,
    organizationId: string,
    input: UpdateOrganizationInput,
  ): Promise<Organization> {
    assertUuid(organizationId, 'organizationId');
    const parsed = parseWithZod(updateOrgSchema, {
      ...(input.name !== undefined && input.name !== null
        ? { name: input.name }
        : {}),
      ...(input.slug !== undefined && input.slug !== null
        ? { slug: input.slug }
        : {}),
    });

    if (parsed.slug) {
      const conflict = await this.prisma.organization.findFirst({
        where: { slug: parsed.slug, id: { not: organizationId } },
        select: { id: true },
      });
      if (conflict) {
        throw new DomainError(
          'CONFLICT',
          `Organization slug "${parsed.slug}" is already taken`,
        );
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.organization.update({
        where: { id: organizationId },
        data: {
          ...(parsed.name !== undefined ? { name: parsed.name } : {}),
          ...(parsed.slug !== undefined ? { slug: parsed.slug } : {}),
        },
      });

      await this.auditService.record(
        {
          organizationId: updated.id,
          actorUserId,
          action: 'organization.updated',
          resourceType: 'ORGANIZATION',
          resourceId: updated.id,
          metadata: { changes: parsed },
        },
        tx,
      );

      return updated;
    });
  }

  async delete(organizationId: string): Promise<boolean> {
    assertUuid(organizationId, 'organizationId');
    const existing = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true },
    });
    if (!existing) {
      throw new DomainError('NOT_FOUND', 'Organization not found');
    }

    await this.prisma.organization.delete({ where: { id: organizationId } });
    return true;
  }

  async listMembers(organizationId: string): Promise<OrganizationMember[]> {
    assertUuid(organizationId, 'organizationId');
    return this.prisma.organizationMember.findMany({
      where: { organizationId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  async addMember(
    actorUserId: string,
    organizationId: string,
    input: AddOrganizationMemberInput,
  ): Promise<OrganizationMember> {
    assertUuid(organizationId, 'organizationId');
    const parsed = parseWithZod(addMemberSchema, input);

    const targetUser = await this.prisma.user.findUnique({
      where: { email: parsed.email },
      select: { id: true, email: true },
    });
    if (!targetUser) {
      throw new DomainError(
        'NOT_FOUND',
        `No user account found for ${parsed.email}`,
      );
    }

    const existing = await this.prisma.organizationMember.findUnique({
      where: {
        organizationId_userId: { organizationId, userId: targetUser.id },
      },
      select: { id: true },
    });
    if (existing) {
      throw new DomainError(
        'CONFLICT',
        'User is already a member of this organization',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const member = await tx.organizationMember.create({
        data: {
          organizationId,
          userId: targetUser.id,
          role: parsed.role,
        },
      });

      await this.auditService.record(
        {
          organizationId,
          actorUserId,
          action: 'member.added',
          resourceType: 'ORGANIZATION_MEMBER',
          resourceId: member.id,
          metadata: {
            targetUserId: targetUser.id,
            email: targetUser.email,
            role: parsed.role,
          },
        },
        tx,
      );

      return member;
    });
  }

  async updateMemberRole(
    actorUserId: string,
    organizationId: string,
    targetUserId: string,
    role: OrgRole,
  ): Promise<OrganizationMember> {
    assertUuid(organizationId, 'organizationId');
    assertUuid(targetUserId, 'userId');

    return this.prisma.$transaction(async (tx) => {
      // Serialize concurrent owner changes on this organization
      await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${organizationId}::uuid FOR UPDATE`;

      const target = await tx.organizationMember.findUnique({
        where: {
          organizationId_userId: { organizationId, userId: targetUserId },
        },
      });
      if (!target) {
        throw new DomainError('NOT_FOUND', 'Organization member not found');
      }

      if (target.role === role) {
        return target;
      }

      if (target.role === OrgRole.OWNER && role !== OrgRole.OWNER) {
        const ownerCount = await tx.organizationMember.count({
          where: { organizationId, role: OrgRole.OWNER },
        });
        if (ownerCount <= 1) {
          throw new DomainError(
            'CONFLICT',
            'Organization must retain at least one OWNER',
          );
        }
      }

      const updated = await tx.organizationMember.update({
        where: { id: target.id },
        data: { role },
      });

      await this.auditService.record(
        {
          organizationId,
          actorUserId,
          action: 'member.role_updated',
          resourceType: 'ORGANIZATION_MEMBER',
          resourceId: updated.id,
          metadata: {
            targetUserId,
            previousRole: target.role,
            newRole: role,
          },
        },
        tx,
      );

      return updated;
    });
  }

  async removeMember(
    actorUserId: string,
    organizationId: string,
    targetUserId: string,
    loaders?: DataLoaders,
  ): Promise<boolean> {
    assertUuid(organizationId, 'organizationId');
    assertUuid(targetUserId, 'userId');

    if (actorUserId !== targetUserId) {
      await this.authorizationService.requireOrgRole(
        actorUserId,
        organizationId,
        OrgRole.OWNER,
        loaders,
      );
    } else {
      await this.authorizationService.requireOrgRole(
        actorUserId,
        organizationId,
        OrgRole.VIEWER,
        loaders,
      );
    }

    return this.prisma.$transaction(async (tx) => {
      // Serialize concurrent owner removals on this organization
      await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${organizationId}::uuid FOR UPDATE`;

      const target = await tx.organizationMember.findUnique({
        where: {
          organizationId_userId: { organizationId, userId: targetUserId },
        },
      });
      if (!target) {
        throw new DomainError('NOT_FOUND', 'Organization member not found');
      }

      if (target.role === OrgRole.OWNER) {
        const ownerCount = await tx.organizationMember.count({
          where: { organizationId, role: OrgRole.OWNER },
        });
        if (ownerCount <= 1) {
          throw new DomainError(
            'CONFLICT',
            'Cannot remove the last OWNER of an organization',
          );
        }
      }

      await tx.organizationMember.delete({ where: { id: target.id } });

      await this.auditService.record(
        {
          organizationId,
          actorUserId,
          action: 'member.removed',
          resourceType: 'ORGANIZATION_MEMBER',
          resourceId: target.id,
          metadata: {
            targetUserId,
            removedRole: target.role,
          },
        },
        tx,
      );

      return true;
    });
  }
}
