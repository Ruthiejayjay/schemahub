# SchemaHub — System Architecture & Technical Design

> **Architecture Style:** Modular Monolith Backend (NestJS) + Shared Pure Domain Engine (`packages/schema-engine`) + Next.js App Router Frontend  
> **Data & Messaging:** PostgreSQL 18 (Prisma) · Redis 8 (BullMQ + GraphQL PubSub + Rate Limiting)

---

## 1. High-Level System Architecture

```mermaid
flowchart TD
    subgraph Client["Clients"]
        web["Next.js Web App (App Router + Monaco + urql)"]
        ci["CI / CD Pipeline (GitHub Actions / CLI)"]
    end

    subgraph Edge["NestJS API Server"]
        gql["GraphQL Control Plane (/graphql + graphql-ws)"]
        rest["CI REST API (/api/v1/projects/...)"]
        auth["Auth & RBAC Layer (JWT / API Keys / OrgRoleGuard)"]
        dl["Request-Scoped DataLoaders"]
    end

    subgraph Core["NestJS Domain Modules"]
        engine["packages/schema-engine (AST Parser, Linter, Diff Engine)"]
        registry["Registry & Proposal Module (Transactional Publisher)"]
        webhooks["Webhook Module (Outbox / Queue Producer)"]
        audit["Audit Log Module"]
    end

    subgraph Infra["Infrastructure & Workers"]
        pg[("PostgreSQL 18 (Primary Store + Row Locks)")]
        redis[("Redis 8 (BullMQ + PubSub + Rate Limits)")]
        worker["BullMQ Webhook Worker (HMAC + SSRF Guard)"]
        target["External Webhook Endpoints"]
    end

    web -->|"HTTP Queries / Mutations + WS Subscriptions"| gql
    ci -->|"Bearer API Key (Check / Publish)"| rest
    gql --> auth
    rest --> auth
    auth --> dl
    auth --> registry
    registry --> engine
    registry --> pg
    registry --> audit
    audit --> pg
    registry -->|"Publish Events"| redis
    redis -->|"PubSub"| gql
    registry --> webhooks
    webhooks -->|"Enqueue Delivery Jobs"| redis
    redis --> worker
    worker -->|"Record Attempts"| pg
    worker -->|"Signed HTTP POST"| target
```

---

## 2. Monorepo Structure

Using a **pnpm workspace** keeps backend, frontend, and the pure GraphQL AST engine cleanly decoupled while sharing zero-drift TypeScript contracts:

```text
schemahub/
├── apps/
│   ├── api/                        # NestJS 11+ Modular Monolith
│   │   ├── prisma/                 # schema.prisma, migrations, seed
│   │   └── src/
│   │       ├── common/             # Guards, decorators, crypto, SSRF guard, errors
│   │       ├── modules/
│   │       │   ├── auth/           # JWT access, HttpOnly refresh rotation, Argon2
│   │       │   ├── organizations/  # Orgs, memberships, RBAC policies
│   │       │   ├── projects/       # Graphs, governance settings, API keys
│   │       │   ├── registry/       # Schema versions, transactional publisher, CI checks
│   │       │   ├── proposals/      # Change proposals, staleness check, reviews
│   │       │   ├── webhooks/       # Endpoints, BullMQ producer/worker, replay
│   │       │   ├── audit/          # Append-only audit trail
│   │       │   └── simulator/      # Demo seeds & built-in flaky webhook target
│   │       ├── graphql/            # DataLoader factory, complexity plugin, PubSub
│   │       ├── main.ts             # API HTTP/WS entrypoint
│   │       └── worker.ts           # Standalone BullMQ worker entrypoint (optional split)
│   └── web/                        # Next.js (App Router, Tailwind CSS v4, TypeScript)
│       └── src/
│           ├── app/                # Route groups: (auth), (dashboard)/orgs/[orgSlug]/...
│           ├── components/
│           │   ├── editor/         # Monaco GraphQL SDL Editor + DiffEditor
│           │   ├── diff/           # Categorized Breaking/Dangerous/Safe Change Tree
│           │   ├── docs/           # Auto-generated GraphQL Type Docs & Query Explorer
│           │   └── webhooks/       # Live Delivery Stream & Attempt Inspector
│           └── lib/                # urql client (HTTP + graphql-ws), auth refresh exchange
├── packages/
│   └── schema-engine/              # Pure TypeScript, zero Nest/DB dependencies
│       └── src/
│           ├── types.ts            # Format-agnostic SchemaAdapter interface & change contracts
│           ├── registry.ts         # Adapter registry (getSchemaAdapter(format))
│           └── adapters/
│               └── graphql/        # v1 GraphQL SDL adapter (OpenAPI adapter plugs in cleanly for v2)
│                   ├── parser.ts         # SDL parse, buildASTSchema, validation
│                   ├── canonicalizer.ts  # Lexicographic sort + SHA-256 fingerprint
│                   ├── linter.ts         # Pluggable AST visitor lint rules + line/col spans
│                   ├── diff.ts           # Covariance/contravariance AST diff engine (18+ rules)
│                   └── introspect.ts     # Structured doc-tree extractor for frontend Docs UI
├── docker-compose.yml              # Postgres 18, Redis 8, API, Worker, Web
└── pnpm-workspace.yaml
```

> **Why extract `packages/schema-engine`?**  
> 1. It runs **100% pure unit tests** in milliseconds with zero Docker/DB overhead.  
> 2. The Next.js frontend can import the exact same linter and parser directly in the browser for **instant zero-latency squiggly lines** in Monaco, while the backend re-runs it authoritatively on check/publish.

---

## 3. Core Engineering Deep Dives

### 3.1 Pluggable `SchemaAdapter` & AST Diff Engine (`packages/schema-engine`)

To keep v1 deeply focused on **GraphQL SDL** while making **OpenAPI 3.1 / REST** a clean drop-in adapter (without changing the database, proposals, webhooks, or CI pipeline), `packages/schema-engine` exposes a format-agnostic adapter interface keyed by `projects.schema_format`:

```ts
export type SchemaFormat = 'GRAPHQL_SDL' | 'OPENAPI_3';

export interface SchemaAdapter {
  readonly format: SchemaFormat;
  validate(rawContent: string): ValidationResult;
  canonicalize(rawContent: string): { canonicalContent: string; sha256: string };
  lint(rawContent: string, config: LintConfig): LintDiagnostic[];
  diff(oldContent: string | null, newContent: string): SchemaChangeRecord[];
  introspect(rawContent: string): DocTree;
}
```

In **v1**, `GraphQLSchemaAdapter` implements this contract using `graphql-js` (`parse` → `buildASTSchema` → `validateSchema`) instead of naive text diffing (`diffLines`). In **v2** (or as a stretch goal if v1 finishes ahead of Dec 18), `OpenApiSchemaAdapter` plugs into the same registry (`getSchemaAdapter('OPENAPI_3')`) so every downstream workflow works identically for REST APIs.

#### Canonicalization & Idempotency
Before hashing, the engine runs `lexicographicSortSchema(schema)` and `printSchema(sorted)` to produce a **canonical SDL**, then computes `SHA-256(canonicalSdl)`. This guarantees that reordering fields or changing whitespace does not create a spurious new version.

#### Type Compatibility Math (Covariance vs. Contravariance)
A common mistake when building schema diff tools is treating input types and output types identically. SchemaHub enforces proper variance:

| Position | Direction | Example Change | Classification |
| :--- | :--- | :--- | :--- |
| **Output** (Object/Interface field return type) | **Covariant** (narrowing is safe; widening breaks clients) | `String` → `String!` | `SAFE` (server promises stricter non-null output) |
| **Output** | **Covariant** | `String!` → `String` | `BREAKING` (clients assuming non-null may crash) |
| **Input** (Field argument or InputObject field) | **Contravariant** (widening is safe; narrowing breaks clients) | `String!` → `String` | `SAFE` (old clients still send valid non-null strings) |
| **Input** | **Contravariant** | `String` → `String!` | `BREAKING` (old clients omitting value now fail validation) |
| **List Wrappers** | Recursive | `[String!]` → `[String]` (Output) | `BREAKING` (inner nullability widened) |

#### Diff Output Contract
Every detected change produces a structured record stored in `schema_changes`:
```ts
export interface SchemaChangeRecord {
  criticality: 'BREAKING' | 'DANGEROUS' | 'SAFE';
  code: SchemaChangeCode;       // e.g. 'FIELD_TYPE_CHANGED'
  path: string;                 // e.g. 'User.email' or 'Mutation.pay.input.amount'
  message: string;              // Human-readable explanation
  meta: Record<string, unknown>; // { oldType: 'String!', newType: 'String' }
}
```

---

### 3.2 Transactional Schema Publishing & Concurrency Control

Two developers or two CI jobs can attempt to publish to the same project at the exact same millisecond. To guarantee strictly monotonic `version_number` values and prevent TOCTOU (time-of-check to time-of-use) bypasses of the breaking-change gate, publishing runs inside a single PostgreSQL transaction:

```mermaid
sequenceDiagram
    participant Caller as Client / CI
    participant API as RegistryService
    participant Engine as SchemaEngine
    participant PG as PostgreSQL
    participant Redis as Redis (PubSub + BullMQ)

    Caller->>API: publishSchema(projectId, sdl, options)
    API->>Engine: validateAndLint(sdl)
    Engine-->>API: valid AST + canonicalHash + lintDiagnostics
    API->>PG: BEGIN TRANSACTION
    API->>PG: SELECT * FROM projects WHERE id = $1 FOR UPDATE
    PG-->>API: locked project (currentVersionId, policy)
    API->>PG: SELECT * FROM schema_versions WHERE id = currentVersionId
    API->>Engine: diffSchemas(currentSdl, newSdl)
    Engine-->>API: changes[] (breaking, dangerous, safe)
    alt canonicalHash == current.sdlHash
        API->>PG: ROLLBACK
        API-->>Caller: Error: NO_CHANGES_DETECTED
    else breaking > 0 AND policy.requireApproval AND !overrideApproved
        API->>PG: ROLLBACK
        API-->>Caller: Error: BREAKING_CHANGE_REQUIRES_APPROVAL (changes[])
    else Safe or Approved
        API->>PG: INSERT INTO schema_versions (version = latest + 1)
        API->>PG: INSERT INTO schema_changes (bulk)
        API->>PG: UPDATE projects SET current_version_id, latest_version_number
        API->>PG: INSERT INTO audit_logs
        API->>PG: COMMIT
        API->>Redis: Publish GraphQL Subscription (schemaPublished)
        API->>Redis: Enqueue BullMQ WebhookDeliveries
        API-->>Caller: SchemaVersion (vN+1)
    end
```

#### Proposal Staleness Handling
- A `SchemaProposal` stores `base_version_id` (the `current_version_id` when the proposal was opened or last rebased).
- When an `ADMIN` clicks **Approve & Publish**, the transaction checks `project.current_version_id === proposal.base_version_id`.
- If they differ, the transaction aborts with `PROPOSAL_STALE`—preventing accidental clobbering of another developer's changes merged in the meantime. The UI offers a **Re-check against Latest Head** action that re-runs the diff and updates `base_version_id`.

---

### 3.3 GraphQL Control Plane Hardening

SchemaHub uses **NestJS Code-First GraphQL** (`@nestjs/graphql` + `@apollo/server` + `graphql-ws`) for the web application, and a focused **REST API (`/api/v1/...`)** for CI/CD integrations.

1. **N+1 Prevention (Request-Scoped DataLoaders):**
   - A `DataLoaderFactory` attached to GraphQL context instantiates per-request batch loaders: `usersById`, `projectsById`, `versionsById`, `changeCountsByVersionId`, `memberRoleByOrgAndUser`.
2. **Relay Cursor Pagination:**
   - All high-cardinality lists (`versions`, `proposals`, `auditLogs`, `webhookDeliveries`) use opaque base64 cursors encoding `(createdAt, id)` for deterministic keyset pagination (`WHERE (created_at, id) < ($cursorTime, $cursorId) ORDER BY created_at DESC, id DESC LIMIT $first + 1`).
3. **Query Depth & Complexity Limits:**
   - Max query depth: `8`.
   - Max complexity: `1000` (using `graphql-query-complexity`, weighting connection `first` arguments).
   - Introspection disabled in production unless authenticated (or explicitly toggled for the demo).
4. **Error Normalization:**
   - Domain errors extend a typed `DomainError` mapped to GraphQL `extensions.code` (`UNAUTHENTICATED`, `FORBIDDEN`, `SCHEMA_SYNTAX_ERROR`, `BREAKING_CHANGE_REQUIRES_APPROVAL`, `PROPOSAL_STALE`, `RATE_LIMITED`)—never leaking Prisma/SQL internals.
5. **Subscriptions Security:**
   - `graphql-ws` `onConnect` validates the JWT from `connectionParams.authorization`.
   - Each `@Subscription` resolver verifies the user holds at least `VIEWER` membership in the requested `projectId`'s organization before subscribing to the Redis PubSub channel (`project:{projectId}:events`).

---

### 3.4 SSRF-Safe Webhook Delivery Engine

```mermaid
sequenceDiagram
    participant Pub as Registry / Proposal Module
    participant Q as Redis / BullMQ Queue
    participant W as Webhook Worker
    participant SSRF as DNS & IP Validator
    participant Ext as Customer Endpoint
    participant PG as PostgreSQL
    participant Sub as GraphQL Subscriptions

    Pub->>PG: INSERT webhook_deliveries (status = PENDING)
    Pub->>Q: Enqueue job (deliveryId)
    Q->>W: Dequeue deliveryId
    W->>PG: Load delivery + endpoint (decrypt secret)
    W->>SSRF: Resolve hostname & validate IPs
    alt Private / Loopback / Metadata IP
        W->>PG: INSERT attempt (SSRF_BLOCKED) & mark FAILED_PERMANENT
        W->>Sub: Emit webhookDeliveryUpdated
    else Public IP Allowed
        W->>W: Sign HMAC-SHA256 (t.body)
        W->>Ext: HTTP POST (5s timeout, redirects disabled)
        alt 2xx Response
            W->>PG: INSERT attempt (2xx) & mark SUCCEEDED
            W->>PG: Reset endpoint consecutive_failures = 0
            W->>Sub: Emit webhookDeliveryUpdated
        else Non-2xx or Timeout
            W->>PG: INSERT attempt (error/status)
            alt Attempts < 5
                W->>PG: Update status = RETRYING, next_retry_at
                W->>Q: Throw error (BullMQ exponential backoff + jitter)
            else Attempts == 5
                W->>PG: Mark status = FAILED_PERMANENT & increment consecutive_failures
            end
            W->>Sub: Emit webhookDeliveryUpdated
        end
    end
```

#### Security Controls on Outbound Webhooks
- **Signature Format:**
  - `X-SchemaHub-Delivery: <delivery_uuid>`
  - `X-SchemaHub-Event: schema.published`
  - `X-SchemaHub-Timestamp: <unix_seconds>`
  - `X-SchemaHub-Signature-256: t=<unix_seconds>,v1=<hex_hmac_sha256>`
- **SSRF Defense:** Before opening the TCP socket, resolve DNS (`dns.lookup(..., { all: true })`) and reject any IP matching RFC1918 (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), loopback (`127.0.0.0/8`, `::1`), link-local / cloud metadata (`169.254.0.0/16`, `fe80::/10`), multicast, or CGNAT (`100.64.0.0/10`). Disable HTTP redirects (`redirect: 'manual'`) and cap stored response bodies at 4 KB.
- **Circuit Breaker:** If an endpoint reaches `10` consecutive permanent delivery failures, automatically set `is_active = false` (`disabled_reason = 'CONSECUTIVE_FAILURES'`) and log an audit entry so dead consumers cannot degrade worker throughput.
- **Demo Exception:** A dedicated internal simulator route (`/api/v1/simulator/webhook-sink/:mode` where `mode` is `ok`, `flaky`, or `slow`) is explicitly allowlisted when `ENABLE_SIMULATOR=true` so demo reviewers can trigger real retries safely.

---

## 4. Security & Authentication Model

| Credential Type | Storage | Transport | Lifecycle |
| :--- | :--- | :--- | :--- |
| **User Password** | `argon2id` hash | HTTPS POST only | Never logged or returned |
| **Access Token (JWT)** | Client memory only | `Authorization: Bearer` | 15 min TTL; carries `{ sub, tokenVersion }` |
| **Refresh Token** | SHA-256 hash in `refresh_tokens` table | `HttpOnly`, `Secure`, `SameSite=Lax` cookie | 7 day TTL; **rotated on every refresh**; reuse of a revoked token revokes the entire token family |
| **CI API Key** | `key_prefix` (12 chars) + `SHA-256(rawKey)` in `api_keys` | `Authorization: Bearer sh_live_...` | Displayed once at creation; scoped (`schema:read`, `schema:check`, `schema:publish`); optional expiry; revocable |
| **Webhook Secret** | `AES-256-GCM` ciphertext (`iv + tag + data`) using `WEBHOOK_ENCRYPTION_KEY` | Never returned after creation | Supports secret rotation |

---

## 5. Next.js Frontend Architecture

### Route Map
| Route | Purpose |
| :--- | :--- |
| `/login`, `/register` | Session auth + one-click **Sign in as Demo Admin** button |
| `/orgs/[orgSlug]` | Org overview, projects list, recent schema activity feed |
| `/orgs/[orgSlug]/members` | Member roster, role management, audit log |
| `/orgs/[orgSlug]/projects/[projectSlug]/editor` | Monaco SDL editor, instant client-side lint diagnostics, live **Check Diff** drawer, **Publish** or **Open Proposal** action |
| `/orgs/[orgSlug]/projects/[projectSlug]/versions` | Immutable version timeline, side-by-side Monaco Diff Viewer between any two versions |
| `/orgs/[orgSlug]/projects/[projectSlug]/proposals` | Open/merged/rejected proposals, breaking-change breakdown, staleness badge, comment thread, approve/reject controls |
| `/orgs/[orgSlug]/projects/[projectSlug]/docs` | Auto-generated GraphQL Type Docs browser (with search & deprecation badges) + Query Explorer |
| `/orgs/[orgSlug]/projects/[projectSlug]/webhooks` | Endpoint management, live delivery feed (via `graphql-ws`), attempt payload/status inspector, **Replay** button |
| `/orgs/[orgSlug]/projects/[projectSlug]/settings` | Governance policies (breaking/dangerous approval toggles, lint config), scoped CI API keys, Demo/Chaos Simulator panel |

### GraphQL Client Strategy
- **`urql`** with `@urql/exchange-graphcache` (normalized cache + optimistic updates for proposal comments/approvals), `@urql/exchange-auth` (silent access-token refresh on `UNAUTHENTICATED`), and `subscriptionExchange` backed by `graphql-ws`.
- **`@monaco-editor/react`** configured with GraphQL syntax highlighting, custom markers fed directly from `packages/schema-engine`'s linter, and `DiffEditor` for version comparisons.
