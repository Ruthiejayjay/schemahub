# SchemaHub — UI Design Specification & Figma Reference

> **Figma Design File:** [SchemaHub — UI Design](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO) (`fileKey: LJRJ4CBUHyOy5XoKwPypUO`)  
> **Interactive Browser Prototype:** [`docs/ui-prototype.html`](./ui-prototype.html)  
> **Schema Format Strategy:** v1 ships **GraphQL SDL** deeply behind a pluggable `SchemaAdapter` (`projects.schema_format`: `GRAPHQL_SDL` | `OPENAPI_3`), ready for OpenAPI/REST as a post-v1 stretch addition.  
> **Visual Direction:** Linear-inspired dark developer SaaS workspace · `1440×920` desktop shell · `Geist` + `JetBrains Mono`

---

## 1. Plain-Language Product Summary

Think of **SchemaHub** as **GitHub Pull Requests + a Safety Inspector + Auto-Updated Documentation** for a company's GraphQL API:

1. **Stores the official history of the API contract (Schema Registry)** — append-only snapshots (`v1`, `v2`, `v3`...) with canonical SHA-256 hashes.
2. **Automatically spots breaking changes before they hit production (Safety Inspector)** — AST-level comparison labeling every edit as **Breaking (Red)**, **Dangerous (Amber)**, or **Safe (Emerald)**.
3. **Blocks dangerous edits until approved (Approval Gate)** — safe changes publish immediately; breaking changes open a PR-style **Proposal** requiring `ADMIN`/`OWNER` review and passing a **Staleness Guard** before merge.
4. **Generates live docs and signed webhooks** — instant browsable API docs + query sandbox derived from the live schema, plus HMAC-SHA256 signed webhooks with SSRF protection and retries.

---

## 2. Figma Canvas Screens — Full End-to-End Organization Journey (10 Screens)

All **10 desktop screens** (`1440×920`, editable auto-layout frames bound to `SchemaHub Tokens` variables) are arranged chronologically in **3 phases (rows)** on page **`SchemaHub — UI Design`**:

### Phase 1: Entry, Organization Onboarding & Team RBAC Setup (`Row 1`)
| # | Screen | Route | Figma Node Link | Key UI Elements |
| :---: | :--- | :--- | :--- | :--- |
| **01** | **Sign In & Create Account** | `/login`, `/register` | [Open Frame (`11:33`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=11-33) | Split-screen dark auth: value-prop cards on the left; Sign In / Create Account tabs, JWT/refresh login form, and one-click **Sign in as Demo Admin** CTA on the right. |
| **02** | **Organization & First Graph Onboarding** | `/onboarding` | [Open Frame (`11:104`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=11-104) | Guided 3-step setup (`Create Organization ✓` → `First Graph & Policy` → `Publish Initial v1 SDL`), default governance toggles, initial team RBAC invites, and Step 3 v1 SDL + CI push preview. |
| **03** | **Organization Dashboard & Graphs Overview** | `/orgs/[orgSlug]` | [Open Frame (`13:21`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=13-21) | Org shell (`acme-fintech`), 4 KPI metric cards (Active Graphs, Open Proposals, Published Versions, Webhook Success), 3 Graph Project cards (`payments-graph`, `identity-graph`, `ledger-graph`), and live Org Activity feed. |
| **04** | **Team, RBAC Roles & Audit Log** | `/orgs/[orgSlug]/members` | [Open Frame (`13:199`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=13-199) | Member roster (`OWNER`, `ADMIN`, `MEMBER`, `VIEWER`), Invite Member CTA, RBAC Enforcement Matrix, and append-only immutable Audit Log column. |

### Phase 2: Daily Schema Authoring, Governance & Versioning (`Row 2`)
| # | Screen | Route | Figma Node Link | Key UI Elements |
| :---: | :--- | :--- | :--- | :--- |
| **05** | **Schema Editor & Breaking-Change Gate** | `/projects/[slug]/editor` | [Open Frame (`4:27`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=4-27) | Split workspace (`schema.graphql` SDL editor with inline breaking/safe line highlights + lint footer bar; right column Policy Gate card + `Component / AST Change Card` list). |
| **06** | **Schema Proposals & Approval Review** | `/projects/[slug]/proposals` | [Open Frame (`4:254`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=4-254) | Master-detail review queue (`#42`, stale `#41` with `STALE` guard banner, merged `#40`), AST impact breakdown, SDL diff preview, review thread, and Admin override approval action. |
| **07** | **Immutable Versions & Side-by-Side Diff** | `/projects/[slug]/versions` | [Open Frame (`14:21`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=14-21) | Immutable version timeline (`v14 LIVE HEAD` → `v11` with canonical SHA-256 hashes and author/CI badges), version compare selectors (`v12 → v14`), and line-level SDL diff viewer. |

### Phase 3: API Docs, Signed Webhooks & CI/CD Automation (`Row 3`)
| # | Screen | Route | Figma Node Link | Key UI Elements |
| :---: | :--- | :--- | :--- | :--- |
| **08** | **Docs Explorer & Query Sandbox** | `/projects/[slug]/docs` | [Open Frame (`5:21`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=5-21) | 3-column layout: searchable GraphQL type tree, field & deprecation documentation panel, and interactive GraphQL query sandbox with JSON response. |
| **09** | **Signed Webhooks & Live Delivery Console** | `/projects/[slug]/webhooks` | [Open Frame (`5:193`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=5-193) | Endpoint health & circuit-breaker strip, live `graphql-ws` delivery feed (`SUCCEEDED`, `RETRYING`, `SSRF_BLOCKED`, `FAILED_PERMANENT`), HMAC headers, attempt timeline, payload inspector, and Replay button. |
| **10** | **Governance Policy, CI Keys & Chaos Simulator** | `/projects/[slug]/settings` | [Open Frame (`14:236`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=14-236) | Breaking/dangerous & lint policy toggles, SHA-256 scoped CI API keys with one-time reveal banner, CI dry-run check snippet (`POST /api/v1/.../checks`), and Built-In Chaos Simulator triggers. |

> The interactive HTML prototype ([`docs/ui-prototype.html`](./ui-prototype.html)) lets you click through the Graph Workspace screens live in the browser.

---

## 3. Design System Tokens (`SchemaHub Tokens` — Dark Mode)

Defined as a Figma Variable Collection (`SchemaHub Tokens`, mode: `Dark`, 18 color variables) to mirror directly into Tailwind CSS v4 `@theme` / CSS custom properties:

| Token Name | Hex | Role / Usage |
| :--- | :--- | :--- |
| `bg/canvas` | `#090B10` | Main application canvas background |
| `bg/sidebar` | `#0E1118` | Topbar (`56px`), navigation sidebar (`240px`), and card headers |
| `bg/card` | `#131722` | Primary elevated panels and cards |
| `bg/code` | `#0B0E15` | Monaco SDL editor, diff blocks, and JSON payload viewers |
| `bg/subtle` | `#1A2030` | Nested cards, secondary buttons, and governance status box |
| `border/default` | `#232B3E` | Primary hairline borders (`1px`) across shells, cards, and inputs |
| `border/subtle` | `#1B2233` | Subtle dividers inside lists and editor gutters |
| `text/primary` | `#F1F5F9` | Headings, active labels, primary body text |
| `text/secondary` | `#94A3B8` | Descriptions, inactive nav items, secondary metadata |
| `text/muted` | `#64748B` | Line numbers, timestamps, rule codes, section headers |
| `brand/primary` | `#6366F1` | Primary CTA buttons, active nav highlight, brand mark (Indigo 500) |
| `brand/soft` | `#1E2246` | Active nav fill, avatar fill, primary pill background |
| `status/breaking` | `#F43F5E` | Breaking changes, blocked publish gate, SSRF block / failure (Rose 500) |
| `status/breaking-bg` | `#2A121B` | Breaking badge / diff-deletion row tint |
| `status/dangerous` | `#F59E0B` | Dangerous changes, `STALE` proposal warning, `RETRYING` state (Amber 500) |
| `status/dangerous-bg` | `#292011` | Dangerous badge / staleness banner tint |
| `status/safe` | `#10B981` | Safe changes, `v14 · live` badge, `SUCCEEDED`, `ws · live` (Emerald 500) |
| `status/safe-bg` | `#0E2620` | Safe badge / diff-addition row tint |

---

## 4. Typography & Layout Architecture

### Typography
- **UI Sans:** `Geist` (`Regular`, `Medium`, `SemiBold`, `Bold`)
  - Page Titles: `20px Bold`
  - Card Titles / Section Headers: `15px Bold` / `11px SemiBold uppercase`
  - Body & Controls: `12px–13px Regular/Medium`
- **Code & Technical Metadata:** `JetBrains Mono` (`Regular`, `Medium`, `Bold`)
  - SDL Editor, Diffs, JSON Payloads, SHA-256 Hashes, Rule Codes, Status Badges: `11px–12px`

### Application Shell Geometry
- **Topbar:** `56px` height — Brand hex logo + breadcrumb (`acme-fintech / payments-graph`) + `v14 · live` pill on the left; **Chaos Simulator** trigger + User avatar/role (`ADMIN`) on the right.
- **Left Sidebar:** `240px` fixed width — Graph Workspace nav (`Schema Editor`, `Proposals`, `Versions & Diff`, `Docs Explorer`, `Webhooks`, `Policy & CI Keys`), **Governance Gate** live status card (`Breaking Gate: Require Admin`, `Subscriptions: ws · live`), and engine footer (`PostgreSQL 18 · Redis 8`, `graphql-js AST Engine`).
- **Reusable Component:** `Component / AST Change Card` (`4:20` in Figma) — auto-height card displaying schema path (mono bold), criticality pill (`BREAKING` / `DANGEROUS` / `SAFE`), human-readable explanation, and rule code.
