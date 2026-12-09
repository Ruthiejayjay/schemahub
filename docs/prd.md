# SchemaHub — Product Requirements Document (PRD)

> **Product:** SchemaHub — GraphQL Schema Registry, Breaking-Change Gate & API Documentation Platform  
> **Stack:** NestJS, Next.js (App Router), TypeScript, GraphQL (Code-First + `graphql-js`), PostgreSQL, Redis, BullMQ  
> **Target Build Window:** 10 Days (Dec 9–18, 2026)

---

## 1. Problem Statement & Product Vision

Teams running GraphQL APIs face a recurring production hazard: a backend engineer renames a field, removes an enum value, or makes an input field non-null, and deployed web/mobile clients silently break. Conversely, teams without a central registry struggle to know what the current production schema looks like, why a field changed, or whether a PR is safe to merge.

**SchemaHub** is a collaborative GraphQL Schema Registry and Governance Platform (inspired by GraphQL Hive and Apollo GraphOS) where engineering teams:
1. **Author, lint, and validate** GraphQL SDL schemas in a browser IDE or via CI.
2. **Automatically diff** candidate schemas against the active production schema using AST-level analysis.
3. **Gate breaking changes** behind an explicit review and approval workflow before publication.
4. **Auto-generate interactive API documentation** and explore types/queries for any historical version.
5. **Receive cryptographically signed webhooks** and real-time UI notifications whenever schemas are checked, proposed, approved, or published.

---

## 2. Target Users & RBAC Personas

Every user belongs to one or more **Organizations** with a single role per organization. Authorization is enforced server-side on every GraphQL resolver, field, subscription, and CI REST endpoint.

| Role | Capabilities |
| :--- | :--- |
| **`OWNER`** | Full control: manage org settings, transfer/delete org, manage all members/roles, rotate/revoke any API key, manage webhooks, approve/override breaking changes. |
| **`ADMIN`** | Manage projects (graphs), configure breaking-change & lint policies, manage project webhooks and API keys, approve or reject schema proposals (including breaking-change overrides). |
| **`MEMBER`** | Author schemas, run diffs and lint checks, create schema proposals, comment on proposals, publish **safe** changes (if project policy permits), browse docs & query explorer. |
| **`VIEWER`** | Read-only access to published schema versions, changelogs, proposals, and auto-generated API documentation. Cannot view webhook signing secrets or API keys. |

---

## 3. Scope: MVP vs. Explicit Non-Goals

To ship a genuinely senior-grade system in 10 days rather than an unfinished sprawl, scope is ruthlessly focused on high-signal engineering features.

### In Scope (v1 MVP)
1. **Multi-Tenant Organizations & Graph Projects** — Isolated org workspaces with RBAC, multiple GraphQL projects ("Graphs") per org, and configurable governance settings (`requireApprovalForBreaking`, `requireApprovalForDangerous`, `lintRules`).
2. **Schema Editor, Syntax Validator & Custom Linter** — Browser-based Monaco SDL editor with real-time `graphql-js` validation and structured lint rules (naming conventions, descriptions, deprecation reasons) surfaced inline with exact line/column diagnostics.
3. **Immutable Schema Registry & Versioning** — Append-only version snapshots (`v1`, `v2`, ...) with canonical SHA-256 hashes, author metadata, optional git commit/tag info, and idempotent no-op detection.
4. **AST Diff Engine & Breaking-Change Classifier** — Semantic AST comparison between any two versions (or a draft vs. active head), classifying every change as `BREAKING`, `DANGEROUS`, or `SAFE` with human-readable explanations and schema paths (e.g. `Mutation.createOrder.input.amount`).
5. **Proposal & Change-Approval Workflow** — PR-style proposals when a change violates auto-publish policy (or when explicitly opened for review). Includes staleness detection (if head advances before merge), reviewer comments, approve/reject actions, and audited publish.
6. **Auto-Generated Documentation & GraphQL Explorer** — Browsable documentation tree derived from the stored SDL (Queries, Mutations, Subscriptions, Object Types, Inputs, Enums, Interfaces, Unions, Deprecations) plus a GraphQL query runner against a configurable target endpoint (or built-in mock responder).
7. **Programmatic CI API & Scoped API Keys** — Hashed API keys (`sh_live_...`) with scopes (`schema:check`, `schema:publish`, `schema:read`) for running dry-run breaking-change checks or publishing directly from CI/CD pipelines.
8. **Signed Webhooks & Live Delivery Logs** — Outgoing `HMAC-SHA256` webhooks with SSRF protection, BullMQ retries with exponential backoff, dead-letter handling, manual replay, and real-time delivery status updates over GraphQL Subscriptions.
9. **Built-In Demo & Chaos Simulator** — Seeded realistic fintech/e-commerce GraphQL project with one-click actions to test breaking changes, dangerous changes, CI checks, and flaky webhook endpoints.

### Explicit Non-Goals (Deferred to v2 / Stretch if Finished Before Dec 18)
- **OpenAPI 3.1 / REST Schema Adapter** (v1 ships a deep `GRAPHQL_SDL` engine behind a pluggable `SchemaAdapter` interface + `projects.schema_format` enum so REST/OpenAPI drops in cleanly once v1 completes).
- **Apollo Federation v2 supergraph composition** (v1 manages single-SDL graphs; data model stays cleanly extensible for subgraphs later).
- **Real-time multi-cursor collaborative text editing (CRDT/OT)** inside the Monaco editor (v1 uses optimistic locking + proposal staleness checks instead).
- **Live gateway operation-usage telemetry** (breaking changes are classified structurally rather than weighted by production field hit rates).
- **Billing, Stripe subscriptions, OAuth/SAML SSO, or marketing landing pages**.

---

## 4. Core User Workflows & Acceptance Criteria

### Flow 1: Publish a Safe Schema Update
1. A `MEMBER` opens a project in the SDL Editor (preloaded with the active `current_version` SDL) and adds a nullable field `nickname: String` to `type User`.
2. Client/server validation runs: syntax is valid, linter passes, diff engine reports `1 SAFE` change, `0 DANGEROUS`, `0 BREAKING`.
3. Because no breaking changes exist and project policy allows safe auto-publish, the user clicks **Publish Version**.
4. Backend acquires a row lock on the project, assigns monotonic `versionNumber = N + 1`, persists the immutable `SchemaVersion` and structured `SchemaChange` rows, updates `currentVersionId`, writes an `AuditLog`, broadcasts a `schemaPublished` GraphQL Subscription event, and enqueues `schema.published` webhooks.
5. **Acceptance:** Identical SDL (even with reformatted whitespace) is rejected with a clear `NO_CHANGES_DETECTED` error; two simultaneous publish requests cannot produce duplicate version numbers or lost updates.

### Flow 2: Breaking-Change Gate & Approval Workflow
1. A `MEMBER` removes `email` from `type User` and changes `CreateUserInput.phone: String` to `String!`.
2. Diff engine detects `2 BREAKING` changes (`FIELD_REMOVED`, `INPUT_FIELD_TYPE_CHANGED_NON_NULL`).
3. Direct publish is blocked (`403 / BREAKING_CHANGE_REQUIRES_APPROVAL`). The user clicks **Open Proposal**, enters a title/description, and submits.
4. A `SchemaProposal` is created pinned to `baseVersionId`, with persisted `SchemaChange` records and a `proposal.opened` webhook dispatched.
5. An `ADMIN` or `OWNER` opens the proposal, inspects the side-by-side SDL diff and categorized breaking changes, leaves a review comment, and clicks **Approve & Publish** (providing an optional override justification).
6. **Staleness Guard:** If another version was published while this proposal was open (`project.currentVersionId !== proposal.baseVersionId`), publishing is blocked until the author clicks **Rebase / Re-check against Latest**, which recomputes the diff against the new head.

### Flow 3: CI/CD Pre-Merge Check (Programmatic API)
1. A CI pipeline calls `POST /api/v1/projects/:slug/checks` with header `Authorization: Bearer sh_live_...` and the candidate SDL in the JSON body.
2. SchemaHub validates syntax, runs configured lint rules, and diffs against the project's active version without mutating registry state.
3. Returns HTTP `200` with `{ passed: false, summary: { breaking: 1, dangerous: 0, safe: 2 }, lintErrors: [...], changes: [...] }` so CI can fail the PR build with exact diagnostics.

### Flow 4: Webhook Delivery, Failure & Replay
1. An `ADMIN` registers `https://example.com/webhooks/schemahub`, selects events (`schema.published`, `schema.breaking_detected`), and copies the one-time signing secret.
2. When an event fires, a BullMQ worker resolves DNS (blocking private/loopback/metadata IPs), signs the payload (`X-SchemaHub-Signature-256`), and POSTs with a 5s timeout.
3. If the target returns `500` or times out, the worker logs the `WebhookDeliveryAttempt`, pushes a real-time update via GraphQL Subscription, and retries with exponential backoff + jitter (up to 5 attempts).
4. After 5 failures, delivery moves to `FAILED_PERMANENT`. An `ADMIN` can inspect the response headers/body in the UI and trigger **Replay Delivery**.

---

## 5. Breaking-Change & Lint Rule Matrix

### AST Diff Classification (Minimum v1 Rule Set — 18 Rules)

| Criticality | Rule Code | Example |
| :--- | :--- | :--- |
| **`BREAKING`** | `TYPE_REMOVED` | Deleted `type Invoice` |
| **`BREAKING`** | `TYPE_KIND_CHANGED` | Changed `type Account` to `interface Account` |
| **`BREAKING`** | `FIELD_REMOVED` | Removed `User.legacyId` |
| **`BREAKING`** | `FIELD_TYPE_CHANGED` | `User.id: ID!` → `ID` (output widened to nullable) or `String` → `Int` |
| **`BREAKING`** | `FIELD_ARGUMENT_REMOVED` | Removed argument `limit` from `Query.orders` |
| **`BREAKING`** | `FIELD_ARGUMENT_ADDED_REQUIRED` | Added non-null argument without default value |
| **`BREAKING`** | `FIELD_ARGUMENT_TYPE_CHANGED` | Input arg narrowed `String` → `String!` or incompatible type |
| **`BREAKING`** | `INPUT_FIELD_REMOVED` | Removed field from `input CreateOrderInput` |
| **`BREAKING`** | `INPUT_FIELD_ADDED_REQUIRED` | Added `currency: String!` (no default) to an existing input |
| **`BREAKING`** | `INPUT_FIELD_TYPE_CHANGED` | `String` → `String!` on an input field |
| **`BREAKING`** | `ENUM_VALUE_REMOVED` | Removed `PENDING` from `enum OrderStatus` |
| **`BREAKING`** | `UNION_MEMBER_REMOVED` | Removed `CardPayment` from `union PaymentMethod` |
| **`BREAKING`** | `INTERFACE_IMPLEMENTATION_REMOVED` | `type Admin` no longer implements `Node` |
| **`DANGEROUS`** | `ENUM_VALUE_ADDED` | Added `REFUNDED` to `enum OrderStatus` (breaks exhaustive client switches) |
| **`DANGEROUS`** | `INPUT_FIELD_DEFAULT_CHANGED` | Changed default value of `limit: Int = 20` to `50` |
| **`DANGEROUS`** | `FIELD_DEPRECATED` | Added `@deprecated` directive to an existing field |
| **`SAFE`** | `FIELD_ADDED` / `TYPE_ADDED` / `OPTIONAL_ARG_ADDED` | Additive backward-compatible schema changes |
| **`SAFE`** | `DESCRIPTION_CHANGED` | Updated docstrings on types, fields, or arguments |

### Built-In Schema Lint Rules (v1)
- `TYPE_NAMES_PASCAL_CASE` (Warning/Error)
- `FIELD_NAMES_CAMEL_CASE` (Error)
- `ENUM_VALUES_SCREAMING_SNAKE` (Warning)
- `INPUT_TYPE_SUFFIX` — Input objects should end with `Input` (Warning)
- `REQUIRE_DEPRECATION_REASON` — `@deprecated` must include a non-empty `reason` (Error)
- `REQUIRE_DESCRIPTIONS` — Public types/root fields should have doc descriptions (Warning, toggleable)

---

## 6. Non-Functional & Engineering Requirements

| Area | Requirement |
| :--- | :--- |
| **Security** | Argon2/bcrypt password hashing, short-lived JWT access tokens (15m) + HttpOnly rotated refresh tokens, SHA-256 hashed API keys, AES-256-GCM encrypted webhook secrets, strict SSRF IP-range filtering on outbound webhooks. |
| **GraphQL Hardening** | Request-scoped DataLoaders (zero N+1), Relay cursor pagination, query depth limit (8), query complexity limit (1000), field-level RBAC, authenticated `graphql-ws` subscriptions. |
| **Concurrency & Integrity** | PostgreSQL `SELECT ... FOR UPDATE` serialization for version publishing, unique constraints on `(project_id, version_number)`, immutable `schema_versions` and `audit_logs`. |
| **Testing** | 100% unit-test coverage on `packages/schema-engine` (all 18 diff rules + linter edge cases); NestJS integration tests covering RBAC denials, concurrent publish races, proposal staleness, and webhook retries/SSRF blocking. |
| **Observability & Ops** | Structured JSON logging (Pino), health check endpoint (`/health` verifying Postgres + Redis), Docker Compose for local/prod parity, GitHub Actions CI running typecheck, lint, unit & integration tests. |

---

## 7. 10-Day Build Plan (Dec 9–18, 2026)

| Days | Milestone | Concrete Deliverable |
| :--- | :--- | :--- |
| **Days 1–2** *(Dec 9–10)* | Monorepo, DB Schema & `packages/schema-engine` | pnpm monorepo, Docker Compose (Postgres 18 + Redis 8), Prisma schema & migrations, **complete AST parser, canonicalizer, linter, and 18-rule breaking-change diff engine with full unit test suite**. |
| **Days 3–4** *(Dec 11–12)* | Auth, Orgs, Projects & GraphQL Control Plane | NestJS Auth (JWT + rotated refresh), Org RBAC guards, Projects CRUD, Code-First GraphQL setup with DataLoaders, cursor pagination, depth/complexity limits, and API Keys. |
| **Days 5–6** *(Dec 13–14)* | Registry Publishing, Proposals & CI Check API | Transactional version publisher (`FOR UPDATE`), proposal workflow with staleness checks & reviews, audit logging, CI REST endpoints (`/checks`, `/versions`), and integration tests for race conditions & RBAC. |
| **Day 7** *(Dec 15)* | Webhook Engine & Real-Time Subscriptions | BullMQ webhook queue, HMAC signing, SSRF validator, retry/dead-letter + manual replay, Redis PubSub GraphQL Subscriptions (`schemaPublished`, `proposalUpdated`, `webhookDeliveryUpdated`). |
| **Days 8–9** *(Dec 16–17)* | Next.js Frontend (IDE, Diffs, Docs, Proposals, Webhooks) | App Router UI: Auth, Org/Project switcher, Monaco SDL Editor with live lint markers, Side-by-Side Diff + Breaking-Change Tree, Proposal Review screen, Auto-Generated Docs Explorer, and Live Webhook Delivery Console. |
| **Day 10** *(Dec 18)* | Built-In Demo/Chaos Simulator, Polish & Deployment | Seeded realistic Fintech Graph, one-click simulator triggers (breaking PR, flaky webhook receiver), end-to-end verification, README + architecture docs, deployed public demo. |
