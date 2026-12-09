# syntax=docker/dockerfile:1.7

# ---------------------------------------------------------
# Stage 1: Base with pnpm enabled via corepack
# ---------------------------------------------------------
FROM node:22-alpine AS base
RUN apk add --no-cache libc6-compat openssl
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@10.6.0 --activate
WORKDIR /app

# ---------------------------------------------------------
# Stage 2: Install workspace dependencies (layer-cached)
# ---------------------------------------------------------
FROM base AS deps
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/schema-engine/package.json ./packages/schema-engine/
COPY apps/api/package.json ./apps/api/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile

# ---------------------------------------------------------
# Stage 3: Build schema-engine, Prisma Client & NestJS API
# ---------------------------------------------------------
FROM deps AS builder
COPY tsconfig.base.json ./
COPY packages/schema-engine ./packages/schema-engine
COPY apps/api ./apps/api

RUN pnpm --filter @schemahub/schema-engine build
RUN pnpm --filter @schemahub/api prisma:generate
RUN pnpm --filter @schemahub/api build

# Prune into a self-contained production bundle for apps/api
RUN pnpm --filter @schemahub/api deploy --prod --legacy /prod/api
# Carry over compiled dist, prisma schema, and generated Prisma client
RUN rm -rf /prod/api/dist /prod/api/prisma && \
    cp -r /app/apps/api/dist /prod/api/dist && \
    cp -r /app/apps/api/prisma /prod/api/prisma && \
    PRISMA_SRC=$(find /app/node_modules/.pnpm -maxdepth 3 -type d -name ".prisma" | head -n 1) && \
    rm -rf /prod/api/node_modules/.prisma && \
    cp -r "$PRISMA_SRC" /prod/api/node_modules/.prisma && \
    for dir in /prod/api/node_modules/.pnpm/@prisma+client*/node_modules; do \
      rm -rf "$dir/.prisma" && cp -r "$PRISMA_SRC" "$dir/.prisma"; \
    done

# ---------------------------------------------------------
# Stage 4: Minimal non-root runtime (shared by API & Worker)
# ---------------------------------------------------------
FROM node:22-alpine AS runner
RUN apk add --no-cache openssl wget
WORKDIR /app
ENV NODE_ENV=production

COPY --from=builder --chown=node:node /prod/api ./

USER node
EXPOSE 4000

# Default runs the HTTP/GraphQL/WS API; docker-compose overrides to dist/worker.js for BullMQ
CMD ["node", "dist/main.js"]