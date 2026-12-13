import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Prisma, SchemaVersion } from '@prisma/client';
import type { Request } from 'express';
import type { ApiKeyPrincipal } from '../../common/auth/auth.types';
import { DomainError } from '../../common/errors/domain.error';
import { parseWithZod } from '../../common/validation/zod.util';
import { PrismaService } from '../../prisma/prisma.service';
import {
  ApiKeyAuthGuard,
  RequireApiKeyScopes,
} from '../api-keys/api-key-auth.guard';
import {
  checkSchemaInputSchema,
  publishSchemaInputSchema,
  RegistryService,
} from './registry.service';

type ApiKeyRequest = Request & { apiKey?: ApiKeyPrincipal };

const ciPublishBodySchema = publishSchemaInputSchema.omit({
  overrideBreaking: true,
});

function assertJsonObjectBody(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new DomainError(
      'BAD_USER_INPUT',
      'Request body must be a JSON object',
    );
  }
  return body as Record<string, unknown>;
}

function serializeChange(change: {
  criticality: string;
  code: string;
  path: string;
  message: string;
  meta: Prisma.JsonValue | Record<string, unknown>;
}) {
  return {
    criticality: change.criticality,
    code: change.code,
    path: change.path,
    message: change.message,
    meta: change.meta,
  };
}

function serializeVersion(version: SchemaVersion, includeSdl: boolean) {
  return {
    id: version.id,
    projectId: version.projectId,
    versionNumber: version.versionNumber,
    ...(includeSdl ? { sdl: version.sdl } : {}),
    sdlHash: version.sdlHash,
    commitMessage: version.commitMessage,
    gitSha: version.gitSha,
    summary: {
      breaking: version.breakingCount,
      dangerous: version.dangerousCount,
      safe: version.safeCount,
    },
    createdAt: version.createdAt,
  };
}

@Controller('api/v1/projects/:slug')
export class CiRegistryController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registryService: RegistryService,
  ) {}

  private async resolveAuthorizedProject(slug: string, req: ApiKeyRequest) {
    const apiKey = req.apiKey;
    if (!apiKey) {
      throw new DomainError('UNAUTHENTICATED', 'Missing API key');
    }

    const project = await this.prisma.project.findUnique({
      where: { id: apiKey.projectId },
      select: {
        id: true,
        slug: true,
        name: true,
        organizationId: true,
      },
    });
    if (!project) {
      throw new DomainError('NOT_FOUND', 'Project not found');
    }

    if (project.slug !== slug.trim().toLowerCase()) {
      throw new DomainError(
        'FORBIDDEN',
        'API key is not authorized for this project',
      );
    }

    return { apiKey, project };
  }

  @Post('checks')
  @HttpCode(200)
  @UseGuards(ApiKeyAuthGuard)
  @RequireApiKeyScopes('schema:check')
  async runCheck(
    @Param('slug') slug: string,
    @Body() body: unknown,
    @Req() req: ApiKeyRequest,
  ) {
    const { project } = await this.resolveAuthorizedProject(slug, req);
    const parsed = parseWithZod(
      checkSchemaInputSchema,
      assertJsonObjectBody(body),
    );
    const result = await this.registryService.checkSchema(project.id, parsed);

    return {
      passed: result.passed,
      valid: result.valid,
      noChanges: result.noChanges,
      requiresApproval: result.requiresApproval,
      projectId: project.id,
      projectSlug: project.slug,
      baseVersionId: result.baseVersionId,
      baseVersionNumber: result.baseVersionNumber,
      canonicalHash: result.canonicalHash,
      summary: result.summary,
      validationErrors: result.validationErrors,
      lintErrors: result.lintErrors,
      lintWarnings: result.lintWarnings,
      lintDiagnostics: result.lintDiagnostics,
      changes: result.changes,
    };
  }

  @Post('versions')
  @HttpCode(201)
  @UseGuards(ApiKeyAuthGuard)
  @RequireApiKeyScopes('schema:publish')
  async publishVersion(
    @Param('slug') slug: string,
    @Body() body: unknown,
    @Req() req: ApiKeyRequest,
  ) {
    const { apiKey } = await this.resolveAuthorizedProject(slug, req);
    const parsed = parseWithZod(
      ciPublishBodySchema,
      assertJsonObjectBody(body),
    );
    const result = await this.registryService.publishSchemaFromApiKey(
      apiKey,
      parsed,
    );

    return {
      version: serializeVersion(result.version, false),
      changes: result.changes.map(serializeChange),
      lintDiagnostics: result.lintDiagnostics,
    };
  }

  @Get('versions')
  @UseGuards(ApiKeyAuthGuard)
  @RequireApiKeyScopes('schema:read')
  async listVersions(
    @Param('slug') slug: string,
    @Req() req: ApiKeyRequest,
    @Query('first') firstRaw?: string,
    @Query('after') after?: string,
  ) {
    const { project } = await this.resolveAuthorizedProject(slug, req);

    let first: number | null = null;
    if (firstRaw !== undefined && firstRaw !== '') {
      if (!/^[1-9]\d*$/.test(firstRaw)) {
        throw new DomainError(
          'BAD_USER_INPUT',
          'Query parameter "first" must be a positive integer',
        );
      }
      first = parseInt(firstRaw, 10);
    }

    const connection = await this.registryService.listVersions(
      project.id,
      first,
      after ?? null,
    );

    return {
      versions: connection.edges.map((edge) => ({
        cursor: edge.cursor,
        ...serializeVersion(edge.node as SchemaVersion, false),
      })),
      pageInfo: connection.pageInfo,
    };
  }

  @Get('versions/latest')
  @UseGuards(ApiKeyAuthGuard)
  @RequireApiKeyScopes('schema:read')
  async getLatestVersion(
    @Param('slug') slug: string,
    @Req() req: ApiKeyRequest,
  ) {
    const { project } = await this.resolveAuthorizedProject(slug, req);
    const version = await this.registryService.getCurrentVersion(project.id);
    if (!version) {
      throw new DomainError(
        'NOT_FOUND',
        'No schema versions have been published for this project yet',
      );
    }

    const changes = await this.prisma.schemaChange.findMany({
      where: { schemaVersionId: version.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

    return {
      version: serializeVersion(version, true),
      changes: changes.map(serializeChange),
    };
  }

  @Get('versions/:versionNumber')
  @UseGuards(ApiKeyAuthGuard)
  @RequireApiKeyScopes('schema:read')
  async getVersionByNumber(
    @Param('slug') slug: string,
    @Param('versionNumber') versionNumberRaw: string,
    @Req() req: ApiKeyRequest,
  ) {
    const { project } = await this.resolveAuthorizedProject(slug, req);
    if (!/^[1-9]\d*$/.test(versionNumberRaw)) {
      throw new DomainError(
        'BAD_USER_INPUT',
        'versionNumber must be a positive integer',
      );
    }

    const version = await this.registryService.findVersionByNumber(
      project.id,
      parseInt(versionNumberRaw, 10),
    );
    const changes = await this.prisma.schemaChange.findMany({
      where: { schemaVersionId: version.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

    return {
      version: serializeVersion(version, true),
      changes: changes.map(serializeChange),
    };
  }
}