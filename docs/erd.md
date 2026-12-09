# SchemaHub — Entity Relationship Diagram (ERD) & Database Schema

> **Database:** PostgreSQL 18 · **ORM:** Prisma (with raw SQL migrations where PostgreSQL-specific `CHECK` constraints or partial indexes are needed)  
> **Primary Keys:** UUIDv7 (time-ordered UUIDs for index locality & clean cursor pagination)  
> **Timestamps:** All stored as `TIMESTAMPTZ` in UTC

---

## 1. Entity Relationship Diagram

```mermaid
erDiagram
    users ||--o{ refresh_tokens : "owns"
    users ||--o{ organization_members : "belongs_to"
    organizations ||--o{ organization_members : "has"
    organizations ||--o{ projects : "owns"
    organizations ||--o{ audit_logs : "records"

    projects ||--o{ api_keys : "authorizes"
    projects ||--o{ schema_versions : "versions"
    projects ||--o| schema_versions : "current_version"
    projects ||--o{ schema_proposals : "tracks"
    projects ||--o{ webhook_endpoints : "notifies"

    users ||--o{ api_keys : "created_by"
    users ||--o{ schema_versions : "published_by"
    api_keys ||--o{ schema_versions : "published_via"
    users ||--o{ schema_proposals : "authored_by"
    users ||--o{ proposal_reviews : "reviewed_by"
    users ||--o{ audit_logs : "acted_by"

    schema_versions ||--o{ schema_proposals : "base_version"
    schema_versions ||--o| schema_proposals : "merged_into"
    schema_versions ||--o{ schema_changes : "has_changes"

    schema_proposals ||--o{ proposal_reviews : "receives"
    schema_proposals ||--o{ schema_changes : "proposes_changes"

    webhook_endpoints ||--o{ webhook_deliveries : "dispatches"
    webhook_deliveries ||--o{ webhook_delivery_attempts : "attempts"

    users {
        uuid id PK
        varchar email UK
        varchar name
        text password_hash
        integer token_version
        timestamptz created_at
        timestamptz updated_at
    }

    refresh_tokens {
        uuid id PK
        uuid user_id FK
        uuid family_id
        varchar token_hash UK
        timestamptz expires_at
        timestamptz revoked_at
        timestamptz created_at
    }

    organizations {
        uuid id PK
        varchar name
        varchar slug UK
        timestamptz created_at
        timestamptz updated_at
    }

    organization_members {
        uuid id PK
        uuid organization_id FK
        uuid user_id FK
        varchar role
        timestamptz created_at
    }

    projects {
        uuid id PK
        uuid organization_id FK
        varchar name
        varchar slug
        varchar schema_format
        text description
        varchar target_endpoint_url
        uuid current_version_id FK
        integer latest_version_number
        jsonb governance_policy
        timestamptz created_at
        timestamptz updated_at
    }

    api_keys {
        uuid id PK
        uuid project_id FK
        uuid created_by_id FK
        varchar name
        varchar key_prefix
        varchar key_hash UK
        jsonb scopes
        timestamptz last_used_at
        timestamptz expires_at
        timestamptz revoked_at
        timestamptz created_at
    }

    schema_versions {
        uuid id PK
        uuid project_id FK
        integer version_number
        text sdl
        varchar sdl_hash
        text commit_message
        varchar git_sha
        integer breaking_count
        integer dangerous_count
        integer safe_count
        uuid published_by_user_id FK
        uuid published_by_api_key_id FK
        timestamptz created_at
    }

    schema_proposals {
        uuid id PK
        uuid project_id FK
        integer proposal_number
        varchar title
        text description
        varchar status
        uuid base_version_id FK
        uuid merged_version_id FK
        text candidate_sdl
        varchar candidate_sdl_hash
        integer breaking_count
        integer dangerous_count
        integer safe_count
        jsonb lint_diagnostics
        uuid author_id FK
        timestamptz merged_at
        timestamptz closed_at
        timestamptz created_at
        timestamptz updated_at
    }

    proposal_reviews {
        uuid id PK
        uuid proposal_id FK
        uuid reviewer_id FK
        varchar decision
        text body
        timestamptz created_at
    }

    schema_changes {
        uuid id PK
        uuid schema_version_id FK
        uuid proposal_id FK
        varchar criticality
        varchar code
        varchar path
        text message
        jsonb meta
        timestamptz created_at
    }

    webhook_endpoints {
        uuid id PK
        uuid project_id FK
        varchar name
        text url
        text signing_secret_encrypted
        jsonb subscribed_events
        boolean is_active
        integer consecutive_failures
        varchar disabled_reason
        timestamptz created_at
        timestamptz updated_at
    }

    webhook_deliveries {
        uuid id PK
        uuid webhook_endpoint_id FK
        uuid project_id FK
        varchar event_type
        jsonb payload
        varchar status
        integer attempt_count
        timestamptz next_retry_at
        timestamptz completed_at
        timestamptz created_at
    }

    webhook_delivery_attempts {
        uuid id PK
        uuid delivery_id FK
        integer attempt_number
        integer http_status
        integer duration_ms
        text response_body_preview
        varchar error_code
        text error_message
        timestamptz created_at
    }

    audit_logs {
        uuid id PK
        uuid organization_id FK
        uuid project_id FK
        uuid actor_user_id FK
        uuid actor_api_key_id FK
        varchar action
        varchar resource_type
        uuid resource_id
        jsonb metadata
        timestamptz created_at
    }
```

---

## 2. Table-by-Table Specification

### 2.1 Identity & Multi-Tenancy

#### `users`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | UUIDv7 |
| `email` | `VARCHAR(255)` | `NOT NULL, UNIQUE` | Stored lowercased/trimmed |
| `name` | `VARCHAR(120)` | `NOT NULL` | Display name |
| `password_hash` | `TEXT` | `NOT NULL` | Argon2id hash |
| `token_version` | `INTEGER` | `NOT NULL DEFAULT 1` | Incremented on password reset / global logout to invalidate active JWTs |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | UTC |

#### `refresh_tokens`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | |
| `user_id` | `UUID` | `FK → users.id ON DELETE CASCADE` | |
| `family_id` | `UUID` | `NOT NULL` | Groups rotated tokens from one login session to detect token reuse attacks |
| `token_hash` | `VARCHAR(64)` | `NOT NULL, UNIQUE` | SHA-256 hex digest of raw cookie token |
| `expires_at` | `TIMESTAMPTZ` | `NOT NULL` | |
| `revoked_at` | `TIMESTAMPTZ` | `NULL` | Set when rotated or logged out |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL` | |
- **Indexes:** `(user_id, family_id)`, `(expires_at)`.

#### `organizations`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | |
| `name` | `VARCHAR(120)` | `NOT NULL` | |
| `slug` | `VARCHAR(80)` | `NOT NULL, UNIQUE` | URL-safe lowercase slug (`acme-fintech`) |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | |

#### `organization_members`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | |
| `organization_id` | `UUID` | `FK → organizations.id ON DELETE CASCADE` | |
| `user_id` | `UUID` | `FK → users.id ON DELETE CASCADE` | |
| `role` | `org_role` ENUM | `NOT NULL` | `'OWNER' \| 'ADMIN' \| 'MEMBER' \| 'VIEWER'` |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL` | |
- **Unique:** `(organization_id, user_id)`.
- **Index:** `(user_id, organization_id)` for fast "my organizations" lookups.

---

### 2.2 Projects, API Keys & Schema Registry

#### `projects`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | Locked with `SELECT ... FOR UPDATE` during schema publish |
| `organization_id` | `UUID` | `FK → organizations.id ON DELETE CASCADE` | |
| `name` | `VARCHAR(120)` | `NOT NULL` | |
| `slug` | `VARCHAR(80)` | `NOT NULL` | Unique per organization |
| `schema_format` | `schema_format` ENUM | `NOT NULL DEFAULT 'GRAPHQL_SDL'` | `'GRAPHQL_SDL' \| 'OPENAPI_3'` (v1 ships `GRAPHQL_SDL`; pluggable adapter for OpenAPI/REST) |
| `description` | `TEXT` | `NULL` | |
| `target_endpoint_url` | `VARCHAR(500)` | `NULL` | Optional live GraphQL endpoint for Query Explorer |
| `current_version_id` | `UUID` | `NULL, FK → schema_versions.id ON DELETE SET NULL` | Active published schema head |
| `latest_version_number` | `INTEGER` | `NOT NULL DEFAULT 0` | Monotonic version counter |
| `governance_policy` | `JSONB` | `NOT NULL` | `{ requireApprovalForBreaking: true, requireApprovalForDangerous: false, lintRules: {...} }` |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | |
- **Unique:** `(organization_id, slug)`.

#### `api_keys`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | |
| `project_id` | `UUID` | `FK → projects.id ON DELETE CASCADE` | Scoped to a single project for least privilege |
| `created_by_id` | `UUID` | `FK → users.id ON DELETE SET NULL` | |
| `name` | `VARCHAR(120)` | `NOT NULL` | e.g., `"GitHub Actions CI"` |
| `key_prefix` | `VARCHAR(16)` | `NOT NULL` | e.g., `"sh_live_9f3a"` (safe to display in UI) |
| `key_hash` | `VARCHAR(64)` | `NOT NULL, UNIQUE` | SHA-256 hash of full key |
| `scopes` | `JSONB` | `NOT NULL` | Array of `'schema:read' \| 'schema:check' \| 'schema:publish'` |
| `last_used_at` / `expires_at` / `revoked_at` | `TIMESTAMPTZ` | `NULL` | |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL` | |
- **Index:** `(project_id, revoked_at)`.

#### `schema_versions` *(Append-Only / Immutable)*
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | |
| `project_id` | `UUID` | `FK → projects.id ON DELETE CASCADE` | |
| `version_number` | `INTEGER` | `NOT NULL` | `1, 2, 3, ...` strictly monotonic per project |
| `sdl` | `TEXT` | `NOT NULL` | Original validated SDL |
| `sdl_hash` | `VARCHAR(64)` | `NOT NULL` | SHA-256 of canonical lexicographically-sorted SDL |
| `commit_message` | `TEXT` | `NULL` | Changelog summary |
| `git_sha` | `VARCHAR(40)` | `NULL` | Optional CI metadata |
| `breaking_count` / `dangerous_count` / `safe_count` | `INTEGER` | `NOT NULL DEFAULT 0` | Denormalized counts for fast version-list rendering |
| `published_by_user_id` | `UUID` | `NULL, FK → users.id ON DELETE SET NULL` | Set when published via web UI |
| `published_by_api_key_id` | `UUID` | `NULL, FK → api_keys.id ON DELETE SET NULL` | Set when published via CI |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL` | |
- **Unique:** `(project_id, version_number)`.
- **Index:** `(project_id, created_at DESC, id DESC)` (keyset pagination).

---

### 2.3 Change Proposals, Reviews & Diff Records

#### `schema_proposals`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | |
| `project_id` | `UUID` | `FK → projects.id ON DELETE CASCADE` | |
| `proposal_number` | `INTEGER` | `NOT NULL` | Human-friendly `#1`, `#2` per project |
| `title` | `VARCHAR(200)` | `NOT NULL` | |
| `description` | `TEXT` | `NULL` | |
| `status` | `proposal_status` ENUM | `NOT NULL DEFAULT 'OPEN'` | `'OPEN' \| 'APPROVED' \| 'MERGED' \| 'REJECTED' \| 'CLOSED'` |
| `base_version_id` | `UUID` | `NULL, FK → schema_versions.id ON DELETE RESTRICT` | Head version this proposal was diffed against (`NULL` only for initial v1 proposal) |
| `merged_version_id` | `UUID` | `NULL, UNIQUE, FK → schema_versions.id ON DELETE SET NULL` | Resulting published version once merged |
| `candidate_sdl` | `TEXT` | `NOT NULL` | Proposed SDL |
| `candidate_sdl_hash` | `VARCHAR(64)` | `NOT NULL` | Canonical SHA-256 |
| `breaking_count` / `dangerous_count` / `safe_count` | `INTEGER` | `NOT NULL DEFAULT 0` | Snapshot counts against `base_version_id` |
| `lint_diagnostics` | `JSONB` | `NOT NULL DEFAULT '[]'` | Stored lint warnings/errors |
| `author_id` | `UUID` | `FK → users.id ON DELETE SET NULL` | |
| `merged_at` / `closed_at` | `TIMESTAMPTZ` | `NULL` | |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | |
- **Unique:** `(project_id, proposal_number)`.
- **Index:** `(project_id, status, created_at DESC, id DESC)`.

#### `proposal_reviews`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | |
| `proposal_id` | `UUID` | `FK → schema_proposals.id ON DELETE CASCADE` | |
| `reviewer_id` | `UUID` | `FK → users.id ON DELETE SET NULL` | |
| `decision` | `review_decision` ENUM | `NOT NULL` | `'COMMENTED' \| 'APPROVED' \| 'CHANGES_REQUESTED' \| 'REJECTED'` |
| `body` | `TEXT` | `NULL` | Review comment or breaking-change override justification |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL` | |
- **Index:** `(proposal_id, created_at ASC)`.

#### `schema_changes`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | |
| `schema_version_id` | `UUID` | `NULL, FK → schema_versions.id ON DELETE CASCADE` | |
| `proposal_id` | `UUID` | `NULL, FK → schema_proposals.id ON DELETE CASCADE` | |
| `criticality` | `change_criticality` ENUM | `NOT NULL` | `'BREAKING' \| 'DANGEROUS' \| 'SAFE'` |
| `code` | `VARCHAR(64)` | `NOT NULL` | e.g., `'FIELD_REMOVED'`, `'ENUM_VALUE_ADDED'` |
| `path` | `VARCHAR(255)` | `NOT NULL` | Dot path, e.g., `'Mutation.createOrder.input.amount'` |
| `message` | `TEXT` | `NOT NULL` | Human-readable explanation |
| `meta` | `JSONB` | `NOT NULL DEFAULT '{}'` | Structured before/after types |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL` | |
- **Check Constraint (Exclusive Arc):**
  ```sql
  CHECK (
    (schema_version_id IS NOT NULL AND proposal_id IS NULL)
    OR (schema_version_id IS NULL AND proposal_id IS NOT NULL)
  )
  ```
- **Indexes:** `(schema_version_id, criticality)`, `(proposal_id, criticality)`.

---

### 2.4 Webhooks & Audit Trail

#### `webhook_endpoints`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | |
| `project_id` | `UUID` | `FK → projects.id ON DELETE CASCADE` | |
| `name` | `VARCHAR(120)` | `NOT NULL` | |
| `url` | `TEXT` | `NOT NULL` | Validated HTTPS (or allowlisted simulator URL) |
| `signing_secret_encrypted` | `TEXT` | `NOT NULL` | AES-256-GCM encrypted HMAC secret |
| `subscribed_events` | `JSONB` | `NOT NULL` | e.g., `["schema.published", "schema.breaking_detected"]` |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT true` | Circuit breaker flips to `false` after 10 consecutive permanent failures |
| `consecutive_failures` | `INTEGER` | `NOT NULL DEFAULT 0` | Reset to `0` on any `2xx` |
| `disabled_reason` | `VARCHAR(64)` | `NULL` | `'MANUAL' \| 'CONSECUTIVE_FAILURES'` |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | |
- **Index:** `(project_id, is_active)`.

#### `webhook_deliveries`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | Sent as `X-SchemaHub-Delivery` header for consumer idempotency |
| `webhook_endpoint_id` | `UUID` | `FK → webhook_endpoints.id ON DELETE CASCADE` | |
| `project_id` | `UUID` | `FK → projects.id ON DELETE CASCADE` | Denormalized for fast project-level delivery console queries |
| `event_type` | `VARCHAR(64)` | `NOT NULL` | `'schema.published' \| 'proposal.opened' \| ...` |
| `payload` | `JSONB` | `NOT NULL` | Immutable serialized JSON event body |
| `status` | `delivery_status` ENUM | `NOT NULL DEFAULT 'PENDING'` | `'PENDING' \| 'RETRYING' \| 'SUCCEEDED' \| 'FAILED_PERMANENT'` |
| `attempt_count` | `INTEGER` | `NOT NULL DEFAULT 0` | |
| `next_retry_at` / `completed_at` | `TIMESTAMPTZ` | `NULL` | |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL` | |
- **Indexes:** `(project_id, created_at DESC, id DESC)`, `(webhook_endpoint_id, status)`.

#### `webhook_delivery_attempts` *(Append-Only)*
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | |
| `delivery_id` | `UUID` | `FK → webhook_deliveries.id ON DELETE CASCADE` | |
| `attempt_number` | `INTEGER` | `NOT NULL` | `1..5` (continues incrementing on manual replay) |
| `http_status` | `INTEGER` | `NULL` | `NULL` on network timeout / DNS / SSRF block |
| `duration_ms` | `INTEGER` | `NOT NULL` | Round-trip latency |
| `response_body_preview` | `TEXT` | `NULL` | Truncated to 4 KB |
| `error_code` | `VARCHAR(64)` | `NULL` | `'TIMEOUT' \| 'SSRF_BLOCKED' \| 'DNS_ERROR' \| 'HTTP_ERROR'` |
| `error_message` | `TEXT` | `NULL` | |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL` | |
- **Unique:** `(delivery_id, attempt_number)`.

#### `audit_logs` *(Append-Only)*
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PK` | |
| `organization_id` | `UUID` | `FK → organizations.id ON DELETE CASCADE` | |
| `project_id` | `UUID` | `NULL, FK → projects.id ON DELETE SET NULL` | `NULL` for org-level actions (e.g., role change) |
| `actor_user_id` | `UUID` | `NULL, FK → users.id ON DELETE SET NULL` | |
| `actor_api_key_id` | `UUID` | `NULL, FK → api_keys.id ON DELETE SET NULL` | |
| `action` | `VARCHAR(80)` | `NOT NULL` | e.g., `'schema.published'`, `'proposal.approved'`, `'api_key.revoked'`, `'webhook.replayed'` |
| `resource_type` | `VARCHAR(64)` | `NOT NULL` | `'SCHEMA_VERSION' \| 'PROPOSAL' \| 'PROJECT' \| 'API_KEY' \| 'WEBHOOK'` |
| `resource_id` | `UUID` | `NOT NULL` | |
| `metadata` | `JSONB` | `NOT NULL DEFAULT '{}'` | Contextual diff summary, override justification, IP/user-agent |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL` | |
- **Indexes:** `(organization_id, created_at DESC, id DESC)`, `(project_id, created_at DESC, id DESC)`.

---

## 3. Key Relational & Integrity Invariants

1. **Exclusive-Arc `schema_changes` (No Weak Polymorphism):** Rather than using untyped `(entity_type, entity_id)` columns that break foreign keys, `schema_changes` enforces a strict PostgreSQL `CHECK` constraint linking every change row to *either* a `schema_version` *or* a `schema_proposal` with full cascade integrity.
2. **Circular Reference Handling (`projects` ↔ `schema_versions`):** `projects.current_version_id` is nullable (`NULL` before `v1` is published) and updated atomically inside the same transaction that inserts the new `schema_versions` row.
3. **Immutable History:** `schema_versions`, `webhook_delivery_attempts`, and `audit_logs` are strictly append-only—no `UPDATE` endpoints exist for them. Manual webhook replays append a new `attempt_number` on the existing delivery (or spawn a new linked delivery) so full operational history is preserved.
4. **Keyset Pagination Readiness:** Every list table carries a composite `(scope_id, created_at DESC, id DESC)` index so Relay cursor pagination stays $O(\log N)$ regardless of page depth.
