# SchemaHub: UI Design Specification & Figma Reference

> **Figma Design File:** [SchemaHub UI](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO) (`fileKey: LJRJ4CBUHyOy5XoKwPypUO`, Page: `SchemaHub UI`)  
> **Schema Format Strategy:** v1 ships **GraphQL SDL** behind a pluggable `SchemaAdapter` (`projects.schema_format`: `GRAPHQL_SDL` | `OPENAPI_3`), ready for OpenAPI/REST as a post-v1 addition.  
> **Visual Direction:** Warm Editorial Light Mode + True Neutral Carbon Dark Mode (`1440x920` desktop shell, full Light & Dark coverage across all 10 screens, Monochrome Ink CTAs + Signal Vermilion accents, `IBM Plex Sans` + `IBM Plex Mono`).

---

## 1. Plain-Language Product Summary

Think of **SchemaHub** as **GitHub Pull Requests + a Safety Inspector + Auto-Updated Documentation** for a company's GraphQL API:

1. **Stores the official history of the API contract (Schema Registry):** append-only snapshots (`v1`, `v2`, `v3`...) with canonical SHA-256 hashes.
2. **Automatically spots breaking changes before they hit production (Safety Inspector):** AST-level comparison labeling every edit as **Breaking (Crimson)**, **Dangerous (Ochre)**, or **Safe (Forest Green)**.
3. **Blocks dangerous edits until approved (Approval Gate):** safe changes publish immediately; breaking changes open a PR-style **Proposal** requiring `ADMIN`/`OWNER` review and passing a **Staleness Guard** before merge.
4. **Generates live docs and signed webhooks:** instant browsable API docs + query sandbox derived from the live schema, plus HMAC-SHA256 signed webhooks with SSRF protection and exponential-backoff retries.

---

## 2. Anti-"Vibe-Coded" Design Guardrails

Every screen in Figma and in the Next.js frontend follows these strict rules to keep the interface looking like an engineered developer tool rather than a generic AI template:

1. **No purple/indigo gradients or blue-black dark mode:** Light Mode uses warm stone/paper surfaces (`#F6F5F0` canvas, `#EFECE6` sidebar, `#FFFFFF` panels); Dark Mode uses true neutral carbon (`#111110` canvas, `#161614` sidebar, `#1B1B19` panels) with zero navy or violet tint.
2. **Monochrome Ink primary actions + restrained Signal Vermilion accent:** Primary CTA buttons are high-contrast solid ink (`#141413` in Light, `#F3F2ED` in Dark). Signal Vermilion (`#C84B24` Light / `#E06238` Dark) is reserved for the brand mark, active 2px sidebar rail, inline links, and subtle active highlights.
3. **Typography with character:** Strictly **`IBM Plex Sans`** for UI copy and **`IBM Plex Mono`** for SDL, diffs, SHA-256 hashes, timestamps, rule codes, and status labels. Never use Inter, Geist, or Space Grotesk.
4. **Sharp geometry and hairline dividers:** Outer panels use `6px` corners; buttons, inputs, and status tags use crisp `3px-4px` corners (zero `999px` pill badges). Lists and tables use flat `1px` hairline dividers instead of nested cards-inside-cards, colored card borders, or glowing drop shadows.
5. **No AI cliché copy or layouts:** Zero em dashes anywhere in headings, labels, or helper copy. No "badge above headline" or "3 feature cards in a row" on `/login` (replaced with a real miniature AST diff check table; Documentation, Privacy Policy, and Terms of Service links live on the marketing landing page rather than `/login`). Use concrete operational numbers (`148 / 149 delivered`, `3 breaking changes`) instead of vague marketing stats.

---

## 3. Figma Canvas Screens: End-to-End Organization Journey (20 Screens: 10 Light + 10 Dark)

All **20 desktop frames** (`1440x920`, editable auto-layout layers bound to Figma Variables, verified strictly `IBM Plex Sans` + `IBM Plex Mono`, zero raster UI screenshots) are organized on page **`SchemaHub UI`**:
- **Warm Editorial Light Mode:** Rows 1–3 (`y = 80, 1240, 2400`) bound to `SchemaHub Tokens`
- **True Neutral Carbon Dark Mode:** Rows 4–6 (`y = 3760, 4920, 6080`) bound to `SchemaHub Tokens (Dark)`

### Phase 1: Entry, Organization Onboarding & Team RBAC Setup
| # | Screen | Route | Light Mode Frame | Carbon Dark Frame | Key UI Elements |
| :---: | :--- | :--- | :--- | :--- | :--- |
| **01** | **Sign In** | `/login`, `/register` | [Light (`23:43`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=23-43) | [Dark (`31:44`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=31-44) | Clean split auth: left column shows a live AST pre-merge check table (`Payment.amountCents`, `CreatePaymentInput.phone`, `Customer.nickname`); right column has Sign In / Create Account tabs, JWT form, and **Continue with Demo Admin**. |
| **02** | **Organization & First Graph Setup** | `/onboarding` | [Light (`23:123`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=23-123) | [Dark (`31:120`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=31-120) | Guided 3-step setup (`01 Organization`, `02 First Graph & Policy`, `03 Publish Initial v1 SDL`), default governance rule toggles, initial team invites, and v1 SDL + CI dry-run preview. |
| **03** | **Organization Dashboard** | `/orgs/[orgSlug]` | [Light (`24:3`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=24-3) | [Dark (`31:232`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=31-232) | Org shell (`acme-fintech`), hairline-divided KPI strip (Active Graphs, Open Proposals, Published Versions, Webhook Deliveries `148 / 149`), Graph Projects table (`payments-graph`, `identity-graph`, `ledger-graph`), and live Org Activity log. |
| **04** | **Team, RBAC & Audit Log** | `/orgs/[orgSlug]/members` | [Light (`24:171`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=24-171) | [Dark (`31:400`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=31-400) | Member roster (`OWNER`, `ADMIN`, `MEMBER`, `VIEWER`), Invite Member CTA, compact RBAC Capability Matrix, and append-only immutable Audit Log feed. |

### Phase 2: Daily Schema Authoring, Governance & Versioning
| # | Screen | Route | Light Mode Frame | Carbon Dark Frame | Key UI Elements |
| :---: | :--- | :--- | :--- | :--- | :--- |
| **05** | **Schema Editor & Breaking-Change Gate** | `/projects/[slug]/editor` | [Light (`26:3`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=26-3) | [Dark (`31:586`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=31-586) | Split workspace: `schema.graphql` editor with inline breaking/safe line highlights and lint footer bar on the left; Policy Gate panel + `Component / AST Change Row` instances on the right. |
| **06** | **Schema Proposals & Approval Review** | `/projects/[slug]/proposals` | [Light (`26:208`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=26-208) | [Dark (`31:812`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=31-812) | Master-detail review queue (`#42`, stale `#41` with `STALE` guard tag, merged `#40`), AST impact table, SDL diff block, review notes, and Admin approval action. |
| **07** | **Immutable Versions & Diff** | `/projects/[slug]/versions` | [Light (`26:364`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=26-364) | [Dark (`31:968`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=31-968) | Append-only version ledger (`v14 LIVE` through `v11` with canonical SHA-256 hashes and author/CI metadata), compare range selector (`v12 -> v14`), and line-level SDL diff viewer. |

### Phase 3: API Docs, Signed Webhooks & CI/CD Automation
| # | Screen | Route | Light Mode Frame | Carbon Dark Frame | Key UI Elements |
| :---: | :--- | :--- | :--- | :--- | :--- |
| **08** | **Docs Explorer & Query Sandbox** | `/projects/[slug]/docs` | [Light (`27:45`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=27-45) | [Dark (`31:1166`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=31-1166) | 3-column layout: filterable GraphQL type list, field & `@deprecated` documentation table, and interactive GraphQL query sandbox with live JSON response. |
| **09** | **Signed Webhooks & Delivery Console** | `/projects/[slug]/webhooks` | [Light (`27:215`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=27-215) | [Dark (`31:1336`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=31-1336) | Endpoint health & circuit-breaker strip, live `graphql-ws` delivery list (`SSRF_BLOCKED`, `RETRYING`, `SUCCEEDED`), HMAC-SHA256 headers, attempt history, event payload viewer, and Replay CTA. |
| **10** | **Policy, CI Keys & Simulator** | `/projects/[slug]/settings` | [Light (`27:377`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=27-377) | [Dark (`31:1498`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=31-1498) | Governance & lint rule toggles, SHA-256 scoped CI API keys with one-time reveal banner, CI pre-merge check `curl` snippet (`POST /api/v1/projects/:slug/checks`), and Reliability & Diff Simulator triggers. |

---

## 4. Design System Tokens (Light & Carbon Dark Modes)

Defined as two parallel Figma Variable Collections (20 matching semantic color tokens each, structured for Starter-plan compatibility and direct 1:1 mapping into CSS custom properties in `apps/web/src/app/globals.css`):

- **Light Collection:** `SchemaHub Tokens` (`VariableCollectionId:3:2`, mode: `Light`)
- **Dark Collection:** `SchemaHub Tokens (Dark)` (`VariableCollectionId:27:23`, mode: `Dark`)

| Token Name | Light Hex | Carbon Dark Hex | Role / Usage |
| :--- | :---: | :---: | :--- |
| `bg/canvas` | `#F6F5F0` | `#111110` | Main application canvas (warm paper / neutral carbon) |
| `bg/sidebar` | `#EFECE6` | `#161614` | Left navigation sidebar (`240px`) and panel headers |
| `bg/card` | `#FFFFFF` | `#1B1B19` | Primary flat elevated panels and topbar (`56px`) |
| `bg/code` | `#FBFBF9` | `#141412` | SDL editor, diff blocks, curl snippets, and JSON viewers |
| `bg/subtle` | `#F1EFEA` | `#232320` | Active row hover tint, secondary surfaces, code badges |
| `border/default` | `#DDD9CF` | `#2D2D29` | Primary `1px` structural hairlines across shell, panels, and inputs |
| `border/subtle` | `#EAE7DF` | `#22221F` | Inner row dividers and editor gutters |
| `text/primary` | `#141413` | `#F3F2ED` | Headings, active labels, primary body copy (WCAG AAA contrast) |
| `text/secondary` | `#52504A` | `#A3A199` | Descriptions, inactive nav items, secondary metadata |
| `text/muted` | `#7A7770` | `#73716A` | Line numbers, timestamps, rule codes, uppercase table headers |
| `action/primary-bg` | `#141413` | `#F3F2ED` | Solid Monochrome Ink primary CTA button fill |
| `action/primary-fg` | `#FAF9F5` | `#111110` | Primary CTA button label text |
| `brand/primary` | `#C84B24` | `#E06238` | Signal Vermilion: brand mark, 2px active nav rail, links, type accents |
| `brand/soft` | `#F7E8E1` | `#2C1A13` | Subtle vermilion highlight tint for active inline indicators |
| `status/breaking` | `#B42318` | `#F0645A` | Breaking changes, blocked publish gate, SSRF block, circuit open |
| `status/breaking-bg` | `#FCEBE9` | `#2B1615` | Breaking tag fill and diff-deletion line highlight |
| `status/dangerous` | `#9A5708` | `#E5A235` | Dangerous changes, `STALE` proposal notice, `RETRYING` state |
| `status/dangerous-bg` | `#FBF3E2` | `#292112` | Dangerous tag fill and staleness banner tint |
| `status/safe` | `#166534` | `#4ADE80` | Safe changes, `v14 live` badge, `SUCCEEDED`, `LIVE` websocket state |
| `status/safe-bg` | `#EAF6EE` | `#12261A` | Safe tag fill and diff-addition line highlight |

---

## 5. Typography, Shell Geometry & Reusable Components

### Typography
- **UI Sans:** `IBM Plex Sans` (`Regular`, `Medium`, `SemiBold`, `Bold`)
  - Page Titles: `20px SemiBold`
  - Panel Titles: `14px-15px SemiBold`
  - Uppercase Micro-Headers: `10px SemiBold` (`IBM Plex Mono`)
  - Body & Controls: `12px-13px Regular/Medium`
- **Code & Technical Metadata:** `IBM Plex Mono` (`Regular`, `Medium`, `SemiBold`, `Bold`)
  - SDL Editor, Diffs, JSON Payloads, SHA-256 Hashes, Rule Codes, Status Tags: `10px-12px`

### Application Shell Geometry
- **Topbar:** `56px` height, `1px` bottom hairline: Signal Vermilion brand icon + `SchemaHub / acme-fintech / payments-graph` breadcrumb + `v14 live` status tag on the left; `Simulator` outline button + user initials square (`RJ`) on the right.
- **Left Sidebar:** `240px` fixed width (`bg/sidebar` with `1px` right hairline): `GRAPH WORKSPACE` navigation with a crisp `2px` Signal Vermilion left-rail on the active route, compact `GOVERNANCE POLICY` status panel (`Breaking gate: Admin only`, `Realtime WS: connected`), and bottom `Format: GRAPHQL_SDL` + short SHA-256 footer.
- **Reusable Components:**
  - Light: [`Component / AST Change Row` (`23:22`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=23-22)
  - Dark: [`Component / AST Change Row (Dark)` (`31:23`)](https://www.figma.com/design/LJRJ4CBUHyOy5XoKwPypUO?node-id=31-23)
