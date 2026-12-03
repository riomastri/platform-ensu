# AI Concierge — Dual-Mode Travel Planner (v10.1 Corrective Architecture, Executable Validation & Implementation Readiness)

## 1. Document Control and Version History

* **Author:** `riomastri`
* **Status:** `Proposed` (**Current Authoritative AI Concierge Implementation Specification**)
* **Version:** `v10.1` (Corrective Architecture, Executable Validation & Implementation Readiness)
* **Date:** `2026-12-04`
* **Repository:** `riomastri/platform-ensu` (active local checkout `main` @ `0029306495a7f8ceacc5a3c3c7e25c4bb9d13712`)
* **Authority 1 (Product Baseline):** [encounter-sumatra-mvp-marketplace.md](./encounter-sumatra-mvp-marketplace.md) (`ED-01`–`ED-10` with `ED-08` amendment; `OP-01`–`OP-14`; `T1`–`T4`; `VQ-01`–`VQ-06`; 17-screen Web/PWA MVP)
* **Historical Lineage (Uncommitted Snapshots — Non-Authoritative):**
  * `v3`–`v4` (`ai-concierge-dual-mode-travel-planner-3.md`, `ai-concierge-dual-mode-travel-planner-4.md`) — early drafts
  * `v5`–`v8` (`ai-concierge-dual-mode-travel-planner-5.md` through `ai-concierge-dual-mode-travel-planner-8.md`, plus `reviews/ai-concierge-v7-readiness.md` and `reviews/ai-concierge-v8-readiness.md`) — prior pre-implementation snapshots
  * `v9` (`ai-concierge-dual-mode-travel-planner-v9-reconciliation.md`) — consolidated architecture reconciliation
  * `v10` (`ai-concierge-dual-mode-travel-planner-v10-reconciliation.md`) — PRD & state-machine reconciliation corrected by this `v10.1` specification

| Version | Date | Summary |
| :--- | :--- | :--- |
| `v5`–`v9` | 2026-12-03 – 2026-12-04 | Provider isolation (`AI_ENVIRONMENT`), Architecture B (`needsApproval` removed), server-only canonical args, split `decisionStatus`/`executionStatus`, `ai_usage_definer`, H-1 & `RoadRoutingProvider`, `sanitizeConciergeSseStream`. |
| `v10` | 2026-12-04 | Reconciled `ED-08` phases, 5 document outputs, Screen 5 Ready-Made MVP, 13 tools, `ai_approval_attempts`, `ai_escalation_confirmations`, `ai_pdf_reservations`, complete DDL summary. |
| **`v10.1`** | **2026-12-04** | **Corrective Architecture & Executable PG 18.7 Validation:** Fixes `execution_attempt_count` rollback bug (attempt number durably reserved in `Tx 1`); enforces `terminal_failed` immutability in `Tx 3`; isolates `canonical_args_json` into `ai_usage_definer`-owned `ai_approval_private_payloads` (`get_approval_canonical_args` lease-fenced RPC); replaces public `skipRateLimit` boolean with internal-only `createBookingRequestFromApprovedOperationTx` backed by `rate_limit_admitted_at`; separates `ai_escalation_confirmation_attempts` + `ai_escalations` fallback idempotency; fixes PostgreSQL RLS claim bug caught in live execution (missing `FOR SELECT` claim policies for `traveler` on unclaimed `ai_threads`, `ai_escalation_confirmations`, `ai_escalations`) and removes unnecessary `FOR UPDATE` in `store_approval_canonical_args`; aligns run hard deadline (`105s < 120s` Nginx), `15s` SSE keepalive, `60s` DB lease with independent `20s` heartbeat; adds `ai_availability_intents` server-verifiable intent table; fixes `calculate_trip_budget` (removes caller `unitPriceIdr`) and `search_destinations` (`regions` + `provinces`); delivers full executable `0009`/`0010` SQL + `pg_temp`-last `SECURITY DEFINER` functions; validates clean & upgrade migrations, RLS, concurrency, PDF fencing, and Hybrid RAG `EXPLAIN (ANALYZE, BUFFERS)` on isolated PostgreSQL 18.7. |

---

## 2. Executive Readiness Decision

* **Specification Completeness:** **Complete (v10.1)** — Full executable DDL, RLS policies, `SECURITY DEFINER` RPCs, 13-tool Zod schemas, state machines, DTOs, and 56-item correction register.
* **PostgreSQL 18.7 Clean, Upgrade, RLS & Concurrency Validation:** **`[Tested]` (PASS)** — Verified in isolated `PostgreSQL 18.7` (`platform-ensu-postgres:18-postgis-3.7`), including clean migration (`0000`–`0008` + `bootstrap` + `0009` + `0010`), upgrade migration with legacy backfill, `app_runtime` RLS negative tests, 2-connection concurrent approval/lease/PDF tests, and 500-chunk Hybrid RAG `EXPLAIN (ANALYZE, BUFFERS)`.
* **Local Mocked Implementation Readiness:** **`READY FOR LOCAL MOCKED IMPLEMENTATION`** — Engineering Phases 1–5 can be implemented locally with deterministic mocks and CI harnesses.
* **Production Class 4 AI, Live Probes & Production Launch:** **`BLOCKED`** — Blocked until Gates #1–#6 (Alibaba `qwen3.7-flash` ZDR/DPA or `qwen3.8-flash` switch, Xiaomi `mimo-v2.6-pro` DPA/endpoint/billing, Cloudflare Browser Run tier + Class 4 DPA + `T-PRB-02`, `RoadRoutingProvider` Option A/B, operational quotas/`preview`/Mentawai ferry cutoff, retention policy) and authorized live probes (`T-PRB-01..02`) pass.

---

## 3. Authority Map, Precedence, and Evidence Methodology

### 3.1 Precedence Order

1. **Authority 1 — Marketplace PRD:** [encounter-sumatra-mvp-marketplace.md](./encounter-sumatra-mvp-marketplace.md) (`ED-01`–`ED-10`, `OP-01`–`OP-14`, `T1`–`T4`, `VQ-01`–`VQ-06`, 17-screen Web/PWA MVP).
2. **Authority 2 — Explicit Owner Amendments:** OpenRouter Free dev (`nvidia/nemotron-3-ultra-550b-a55b:free`, `baidu/ernie-5.5-flash-preview:free`, `openrouter/free` with `tools: []`) vs direct Alibaba `qwen3.7-flash` & Xiaomi `mimo-v2.6-pro` prod; `AI_ENVIRONMENT` / `APP_DEPLOYMENT_ENVIRONMENT` isolation; Free On-Demand Personalized Itinerary PDF (Product Phase 2, zero R2 persistence).
3. **Authority 3 — v10 Specification:** Baseline corrected by v10.1.
4. **Authority 4 — Active Repository Source:** `main` @ `0029306495a7f8ceacc5a3c3c7e25c4bb9d13712`.
5. **Authority 5 — Installed Packages, Authoritative Vendor Docs & Isolated PG 18.7 Tests.**

### 3.2 Evidence Classification Labels

* `[Verified]` — Confirmed directly in active source, `bun.lock`/`node_modules`, SQL migrations, or vendor documentation.
* `[Owner Approved]` — Explicit owner-approved product or architectural amendment.
* `[Proposed]` — Target v10.1 specification not yet implemented in application code.
* `[Assumption]` — Unproven external behavior requiring live verification.
* `[Requires Approval]` — Requires Owner, Legal, Finance, Ops, Editorial, or Safety sign-off.
* `[Blocked]` — Cannot be enabled in production/live mode until prerequisite or gate passes.
* `[Tested]` — Executed against isolated `PostgreSQL 18.7` or Bun runtime with recorded output.
* `[Test Failed]` — Executed test that failed (used during remediation; 0 unresolved `[Test Failed]` remain).

### 3.3 Domain & Specification Glossary

* **`1P` / `3P`:** First-party Encounter Sumatra Signature packages (`KBLI 79121`) vs. third-party local supplier activities (`KBLI 79110`).
* **`KYB`:** Know Your Business supplier verification (`suppliers` / `supplier_kyb_docs`, `kybApproved = (kyb_status === 'APPROVED')`).
* **`ZDR` / `DPA`:** Zero Data Retention inference policy / Data Processing Agreement.
* **`NIK`:** *Nomor Induk Kependudukan* (Indonesian national ID number — Class 5 prohibited data).
* **`BMKG` / `Syahbandar` / `Dewan Adat` / `Orangutan biosecurity`:** Indonesian Meteorology Agency (weather/volcanic freeze triggers), Harbor Master (mandatory maritime departure permit for Mentawai), Mentawai Customary Council (local adat compliance), and mandatory wildlife distance/health/no-feeding rules for Bukit Lawang / Gunung Leuser (`ORANGUTAN_BIOSECURITY`).
* **`Wave 1`–`Wave 4` (`expansion_wave`):** Phased Sumatra regional rollout (`1` = West Sumatra / North Sumatra / Aceh / Riau Islands core corridors; `2–4` = later expansion waves).
* **`S-1` (Mentawai H-1):** Service start date `S` minus 1 calendar day in `Asia/Jakarta` (`WIB`), requiring overnight Padang (`PDG`) staging before Mentawai crossing.
* **`T3` 3P Credit Cap:** Marketplace rule capping Ready-Made PDF credit redemption on 3P bookings so platform commission margin stays positive (`packages/domain/src/itineraries/index.ts`).
* **`Product Phase 2..4` vs `Engineering Phases 1..5`:** Product Phases (`ED-08`: Phase 1 AI foundation -> Phase 2 Web/PWA MVP + AI Core + Free PDF -> Phase 3–4 Custom Blueprint/Mobile) vs Engineering implementation sequence (§24.1).

---

## 4. Immutable Product Requirements and Owner Amendments

1. **Dual-Mode Embedded Drawer (`PROD-UX-01` `[Owner Approved]`):** Extend [ConciergeDrawer.tsx](../../apps/web/src/components/ai/ConciergeDrawer.tsx) and `/api/concierge` across the exact 17 MVP screens (no 18th screen). Only `Guided` and `Chat` conversation modes; `Plan` is a workspace tab.
2. **Five Distinct Document Outputs (`PROD-DOC-01` `[Verified]` / `[Owner Approved]`):**
   * **Output 1 — Booking Web e-Voucher:** Official booking proof (Screen 13).
   * **Output 2 — Booking PDF Voucher:** Downloadable PDF for a confirmed booking.
   * **Output 3 — Paid Ready-Made Itinerary PDF:** Screen 5 MVP product (`itinerary_products`, `itinerary_orders`, ~Rp210,000, DOKU checkout, private R2 `pdf_r2_key`, single-use credit on eligible bookings `>= Rp2,500,000` via `itinerary_orders.credited_to_booking_id` and `bookings.pdf_credit_applied_idr`, with `T3` 3P credit cap).
   * **Output 4 — Free Personalized Itinerary PDF (`[Owner Approved]` Product Phase 2 amendment):** On-demand export via `POST /api/concierge/pdf` -> Cloudflare Browser Run, `Cache-Control: no-store`, zero R2 persistence.
   * **Output 5 — Custom Blueprint:** Separate paid, human-verified product (~Rp450,000) in Product Phase 3–4.
3. **Provider & Environment Isolation (`PROD-PROV-01` `[Owner Approved]`):**
   * `AI_ENVIRONMENT=development`: `nvidia/nemotron-3-ultra-550b-a55b:free` (Concierge), `baidu/ernie-5.5-flash-preview:free` (Advanced), `openrouter/free` (`tools: []`, pure conversational fallback & permitted synthetic compaction only). Zero paid calls in dev; CI uses deterministic mocks only.
   * `AI_ENVIRONMENT=production`: direct Alibaba `qwen3.7-flash` (Concierge), direct Xiaomi `mimo-v2.6-pro` (Advanced), zero invented fallback.
   * `NODE_ENV` never overrides `AI_ENVIRONMENT`; invalid combinations fail closed at startup.
4. **Marketplace Financial & Inventory Invariants (`PROD-DATA-01` `[Verified]`):** 1 Supplier/Order, Request-to-Book (`ED-07`), inventory locked at `SUPPLIER_CONFIRMED` (`PER_PAX`, `PER_UNIT`, `PER_SLOT`), IDR canonical (`OP-14`), DOKU primary (+ QRIS Cross-Border `VQ-01`), Midtrans fallback, Wise 1P >Rp15M.

---

## 5. Actual Repository Baseline (`commit 0029306495a7f8ceacc5a3c3c7e25c4bb9d13712`)

* **Git Baseline `[Verified]`:** Root `D:/Website/Projects/EncounterSumatra/platform-ensu`, branch `main`, HEAD `0029306495a7f8ceacc5a3c3c7e25c4bb9d13712` (note: pre-existing untracked design/review artifacts and deleted handover docs existed in working tree before v10.1; all protected specs and app code remain byte-identical).
* **Exact Installed Package Versions (`node_modules/.bun` `[Verified]`):**
  * `@tanstack/ai@1.8.0` (`activities/chat/tools/tool-calls.js:337-386, 560, 783-789`; `activities/chat/agent-loop-strategies.js:7-27`)
  * `@tanstack/ai-client@1.2.1` (`connection-adapters.js:752-773` `fetchServerSentEvents` + `buildRunAgentInputBody`)
  * `@tanstack/ai-react@1.1.1`, `@tanstack/ai-cloudflare@1.2.1`, `@tanstack/ai-openai@1.2.0`
  * `@ag-ui/core@1.0.0` (`dist/version-DEKfpZNa.d.ts:5-37`: exact 31 `EventType` values)
  * `drizzle-orm@0.45.4`, `pg@8.23.1`, `zod@4.6.7`
  * `@tanstack/ai-openrouter` is **NOT** declared in `bun.lock` or any workspace `package.json` (stale `.bun` cache entry only).
* **Active Code Gaps Confirmed `[Verified]`:**
  * [concierge.ts](../../apps/web/src/routes/api/concierge.ts): Ephemeral `MAX_MESSAGES=30` / `MAX_TOTAL_CHARS=24000`, 2-part anon cookie with `BETTER_AUTH_SECRET`/`'dev-anon-ai-secret'` fallback (`lines 99–127`), `actorRole: 'worker'` bypass (`lines 268–270`), caller-trusted `unitPriceIdr` & hardcoded `210_000` credit (`lines 475–487`), hardcoded drive hours (`line 508`), direct `ai_escalations` insert without confirmation (`lines 679–709`), unawaited `ai_daily_usage` write (`lines 731–754`).
  * [booking-request.server.ts](../../apps/web/src/server/booking-request.server.ts): `createBookingRequestCore` calls `consumePgRateLimitTx` inside the `bookings` transaction (`lines 185–206`).
  * [pii-scrubber.ts](../../packages/domain/src/ai-guardrails/pii-scrubber.ts): `scrubAiStream` (`lines 109–197`) passes `TOOL_CALL_ARGS`, `TOOL_CALL_END`, `CUSTOM`, `RAW`, and unknown events raw (`line 183`).
  * [tools-registry.ts](../../packages/domain/src/ai-guardrails/tools-registry.ts): `needsApproval: true` on `createBookingRequestDef` (`line 241`) & `requestHumanAssistanceDef` (`line 280`); `unitPriceIdr` in `calculateTripBudgetDef` (`line 126`).
  * [validate-itinerary.ts](../../packages/domain/src/ai-guardrails/validate-itinerary.ts): Trusts caller-supplied `isFrozenSafety` & `hasPadangHMinus1Buffer` (`lines 57, 72`).
  * [geo.ts](../../packages/db/src/schema/geo.ts): Canonical destination tables are `provinces`, `regions`, and `transit_hubs` (`tourist_destinations` and `travel_interests` do NOT exist).
  * [0002_rls_and_indexes.sql](../../packages/db/drizzle/0002_rls_and_indexes.sql) & [0004_rls_remaining_tables.sql](../../packages/db/drizzle/0004_rls_remaining_tables.sql): `0002:19` `ALTER DEFAULT PRIVILEGES` grants `ALL TABLES` to `app_runtime`; `0004` lacks anonymous `ai_threads` RLS, `ai_daily_usage` RLS, and `ai_knowledge_chunks` RLS.
  * [ensu.conf](../../deploy/nginx/ensu.conf): `ensu_concierge` rate is `12r/m` (`line 6`), `proxy_read_timeout 120s` (`line 101`).

---

## 6. Architecture, Data Flow & Normative Constants (`CONST-01`)

```mermaid
flowchart LR
  UI["ConciergeDrawer (Guided | Chat + Plan Tab)"] -->|GET /thread (0 SQL writes)| API_T["GET /api/concierge/thread"]
  UI -->|POST /thread/claim & /archive| API_CLM["POST /api/concierge/thread/*"]
  UI -->|PATCH /planner-state| API_P["PATCH /api/concierge/planner-state"]
  UI -->|POST /api/concierge| API_C["POST /api/concierge"]
  UI -->|POST /api/concierge/escalate-fallback| API_FB["POST /api/concierge/escalate-fallback"]
  UI -->|POST /api/concierge/pdf| API_PDF["POST /api/concierge/pdf"]

  API_T & API_CLM & API_P & API_C & API_FB & API_PDF --> SEC["Origin Check + SEC-COOKIE-01 + RLS Context"]
  API_C --> SSE["sanitizeConciergeSseStream (31-Event Allowlist)"]
  API_C --> PRIV["classifyAiPayloadDataClass + Server Transcript"]
  PRIV --> LLM["ai-router (AI_ENVIRONMENT fail-closed)"]
  API_C --> TOOLS["Sequential Tools (13 Core) + ai_availability_intents"]
  TOOLS --> PG[("PostgreSQL 18.7 + PostGIS + pgvector (app_runtime + FORCE RLS)")]
  API_PDF --> PDF["Cloudflare Browser Run (?cacheTTL=0 + ai_pdf_reservations)"]
  WORKER["apps/worker (RAG @cf/baai/bge-m3 + CAS Compaction)"] --> PG
```

### Authoritative Constants Registry (`CONST-01`)

| Constant ID | Value | Unit / Scope | Enforcement / Reset | Status |
| :--- | :--- | :--- | :--- | :--- |
| `MAX_REQUEST_BYTES` | `65536` | Bytes per HTTP request | Web / Nginx | `[Verified]` (`concierge.ts:53`) |
| `RATE_LIMIT_AI_ANON` | `5/min`, `15/day` | Chat/plan requests per `visitorSessionHash` | Rolling/UTC day (PG) | `[Verified]` (PRD) |
| `RATE_LIMIT_AI_AUTH` | `10/min`, `60/day` | Chat/plan requests per `authUserId` | Rolling/UTC day (PG) | `[Verified]` (PRD) |
| `NGINX_CONCIERGE_CHAT_RATE` | `20 req/m`, `burst=5` | Per `CF-Connecting-IP` on `/api/concierge` | Nginx edge (`ensu.conf:6` update) | `[Proposed]` (aligns PRD) |
| `NGINX_CONCIERGE_READ_RATE` | `30 req/m`, `burst=10` | Per `CF-Connecting-IP` on `/api/concierge/thread` | Nginx edge | `[Proposed]` |
| `RATE_LIMIT_PLANNER_MUTATION` | `30/min` | `PATCH /planner-state` per owner | Rolling 60s (PG) | `[Proposed]` |
| `RATE_LIMIT_BOOKING_CONFIRM` | `5/60s` | `booking_request_confirm:${authUserId}` | Rolling 60s (PG, once per op) | `[Verified]` (`rate-limit/index.ts:32`) |
| `RATE_LIMIT_HUMAN_ASSISTANCE` | `5/10min` | `confirm` & fallback only (`cancel` unthrottled) | Rolling 10m (PG) | `[Proposed]` |
| `RATE_LIMIT_PDF_ANON` / `AUTH` | Anon `2/m, 5/d`; Auth `5/m, 20/d` | Free PDF exports per actor | Rolling/UTC day (PG) | `[Proposed]` / Gate #5 |
| `CONCIERGE_CONTEXT_MAX_RECENT_TURNS` | `12` | Completed turns (`user`+`assistant`) | Per LLM run | `[Proposed]` / Gate #5 |
| `CONCIERGE_CONTEXT_MAX_TOKENS` | `6000` | Input context tokens | Per LLM run | `[Proposed]` / Gate #5 |
| `CONCIERGE_TOOL_LOOP_MAX_ITERATIONS` | `6` | Model iterations (`agentLoopStrategy`) | Per LLM run | `[Proposed]` |
| `CONCIERGE_MAX_TOOL_CALLS_PER_TURN` | `4` | Tool-call executions per model turn | `onBeforeToolCall` | `[Proposed]` |
| `CONCIERGE_MAX_TOOL_CALLS_PER_RUN` | `10` | Cumulative tool-call executions per run | `onBeforeToolCall` + `onShouldContinue` | `[Proposed]` |
| `CONCIERGE_MAX_APPROVAL_OPS_PER_TURN` | `1` | Booking or escalation proposal per turn | DB `UNIQUE (thread_id, turn_id)` | `[Proposed]` |
| `CONCIERGE_RUN_HARD_DEADLINE_MS` | `105000` | Hard `AbortController` ceiling (`< 120s` Nginx) | Per `POST /api/concierge` run | `[Proposed]` |
| `CONCIERGE_PROVIDER_CALL_TIMEOUT_MS` | `45000` | Single model HTTP request timeout | Per model iteration | `[Proposed]` |
| `CONCIERGE_SSE_KEEPALIVE_MS` | `15000` | `: keepalive\n\n` SSE comment interval | Active SSE stream | `[Proposed]` |
| `CONCIERGE_TURN_LEASE_MS` | `60000` | Durable thread lease duration | `ai_threads.active_lease_expires_at` | `[Proposed]` |
| `CONCIERGE_TURN_HEARTBEAT_MS` | `20000` | Independent `setInterval` lease renewal | Renews `60s` lease every `20s` | `[Proposed]` |
| `APPROVAL_EXPIRY_MS` | `900000` | Booking approval & quote TTL (15 min) | From proposal commit | `[Proposed]` |
| `ESCALATION_EXPIRY_MS` | `900000` | Escalation confirmation TTL (15 min) | From proposal commit | `[Proposed]` |
| `APPROVAL_EXEC_LEASE_MS` | `90000` | `Tx 1` -> `Tx 2` execution lease (90s) | `ai_approval_operations` | `[Proposed]` |
| `MAX_APPROVAL_EXECUTION_ATTEMPTS` | `4` | Total execution attempts (`1` initial + `3` retries) | Reserved durably in `Tx 1` | `[Proposed]` |
| `ANON_COOKIE_TTL_SEC` | `2592000` | 30 days | Cookie `Max-Age` | `[Verified]` (`concierge.ts:186`) |
| `ANON_COOKIE_CLOCK_SKEW_SEC` | `60` | Max future `issuedAt` | Cookie verification | `[Proposed]` |
| `ANON_COOKIE_SECRET_MIN_BYTES` | `32` | Minimum UTF-8 secret length | Startup validation | `[Proposed]` |
| `CF_NEURONS_DAILY_QUOTA` | `10000` (80% = `8000`) | Workers AI neurons (`@cf/baai/bge-m3` only) | `ai_quota_config` (UTC day) | `[Verified]` (`shared/src/index.ts:138`) |
| `CF_PDF_ACCOUNT_RATE` | `1 req / 20s` (Free) / `30 req / 1s` (Paid) | Global account rate interval | `ai_usage_definer` | `[Proposed]` / Gate #3 |
| `CONCIERGE_PDF_MAX_CONCURRENT_RENDERS` | `1` (Free) / `3` (Paid) | In-process semaphore (`503` if busy) | `ensu-web.service` | `[Proposed]` / Gate #3 |
| `CONCIERGE_PDF_DAILY_MS_FREE` | `600000` | 10 min / UTC day | `ai_quota_config` | `[Verified]` CF Free |
| `CONCIERGE_PDF_MONTHLY_MS_PAID` | `36000000` | 10 hr / UTC month | `ai_quota_config` | `[Verified]` CF Paid |
| `CONCIERGE_PDF_TIMEOUT_MS` | `25000` | HTTP `AbortSignal.timeout` | Per Browser Run call | `[Proposed]` / Gate #3 |
| `CONCIERGE_PDF_RESERVE_MS` | `30000` | Conservative per-render budget reservation | `ai_quota_config` | `[Proposed]` / Gate #3 |
| `CONCIERGE_PDF_RESERVE_TTL_MS` | `60000` | Lease before reaper marks `'uncertain'` | `ai_pdf_reservations` | `[Proposed]` |
| `CONCIERGE_PDF_MAX_HTML_BYTES` | `262144` | 256 KB max HTML | Pre-call guard | `[Proposed]` |
| `CONCIERGE_PDF_MAX_BYTES` | `10485760` | 10 MB streaming PDF abort cap | Stream reader | `[Proposed]` |
| `CONCIERGE_MAX_ITINERARY_STOPS` | `20` | Max stops in planner/PDF | Validation | `[Proposed]` |
| `PDF_CIRCUIT_BREAKER` | `3` errors in `300s` -> `60s` open | Global singleton `ai_pdf_circuit_state` | Survives UTC rollover | `[Proposed]` |
| `NGINX_TIMEOUTS` | `120s` (`/concierge`), `45s` (`/pdf`) | `proxy_read_timeout` | Nginx | `[Proposed]` |

---

## 7. Product Interaction Contract (`Guided`, `Chat`, `Plan`)

* **Guided Mode (`active_mode = 'guided'`):** Progressive 8-step planner (`current_step`: `'destination' | 'duration' | 'interests' | 'style' | 'companions' | 'budget' | 'conditional' | 'review'`). Supports back/edit/restart (`POST /api/concierge/thread/archive`), resume, and save progress.
* **Chat Mode (`active_mode = 'chat'`):** Free-form Q&A grounded in PostgreSQL + approved `ai_knowledge_chunks`.
* **Plan Workspace Tab:** Renders validated stops, safety notices, verified vs. unverified indicators, safety acknowledgment controls, and direct **Export Free Personalized PDF** (`POST /api/concierge/pdf`).
* **Planner Actions vs Transcript Authority:** `action: 'generate_plan' | 'refine_plan'` writes a structured action `user` message (`parts_json: [{ type: 'action', action, summary }]`) and an `assistant` message in `(thread_id, turn_id, role)` rather than fabricating conversational user prose.

---

## 8. Exactly 13 Controlled Tools & Explicit Intent Protocol (`TOOL-INTENT-01`)

No 14th public LLM RAG tool exists; RAG context is injected server-side. All schemas use strict Zod (`z.strictObject(...)` or `.strict()`).

| # | Tool Name | Auth / Data Class | Strict Input Schema (Zod) | Strict Output Schema / Server Authority |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `search_destinations` | Read-only (Class 1/3+) | `{ query?: string (max 100), wave?: int 1..4, locale: 'id'\|'en' (default 'id') }` | `Array<{ id: uuid, slug, name, provinceSlug, wave, isBookable }>` from canonical **`regions` JOIN `provinces`** (`geo.ts`) |
| 2 | `search_experiences` | Read-only (Class 1/3+) | `{ destinationSlug?: string, category?: ExperienceCategory, dateRange?: { startDate: ISO, endDate: ISO }, maxPriceIdr?: int > 0, locale: 'id'\|'en' (default 'id') }` | `Array<{ id: uuid, slug, title, category, basePriceIdr, isFrozenSafety }>` (`experiences.status = 'active'`) |
| 3 | `search_itinerary_products` | Read-only (Class 1/3+) | `{ destinationSlug?: string, locale: 'id'\|'en' (default 'id') }` | `Array<{ id: uuid, slug, title, priceIdr, minBookingThresholdIdr }>` (Screen 5 Ready-Made) |
| 4 | `get_product_details` | Read-only (Class 1/3+) | `{ slug: string (min 1, max 120) }` | `{ id, slug, titleId, titleEn, basePriceIdr, inventoryMode, minimumAdvanceHours, isHighRisk, isFrozenSafety }` |
| 5 | `check_product_availability` | **Explicit Intent Gated (`TOOL-INTENT-01`)** | `{ experienceId: uuid, startDate?: YYYY-MM-DD, endDate?: YYYY-MM-DD, paxCount?: int 1..50, unitCount?: int 1..20, slotLabel?: string }` | `{ status: 'AVAILABLE'\|'UNAVAILABLE'\|'REQUIRES_INFO'\|'INELIGIBLE'\|'REQUIRES_EXPLICIT_INTENT', available, remainingCapacity, capacityBasis?, reason?, missingFields? }` |
| 6 | `calculate_trip_budget` | Read-only (Class 1/3+) | `{ items: Array<{ experienceId: uuid, quantity: int 1..50 }> (1..20), applyPdfCreditId?: uuid }` (**no `unitPriceIdr`!**) | Server reads canonical `experiences.base_price_idr` & validates `itinerary_orders` ownership (`user_id`), `order_status IN ('PAID', 'PDF_READY')` + `credit_status = 'UNREDEEMED'` (`itineraries/index.ts:56`), `min_booking_threshold_idr`, `T3` 3P cap: `{ grossTotalIdr, creditAppliedIdr, netPayableIdr }` |
| 7 | `calculate_route` | Read-only (Class 1/3+) | `{ originHubCode: enum('PDG','BTH','KNO','BTJ','MNT'), destinationRegionSlug: string, travelProfile: 'family'\|'couple'\|'solo'\|'group' }` | Delegates to `RoadRoutingProvider` (never `ST_Distance`): `{ originHubCode, destinationRegionSlug, estimatedDriveHours, routeStatus: 'verified_api'\|'curated_planning'\|'unavailable'\|'unknown'\|'stale', requiresHMinus1, notes }` |
| 8 | `get_supplier_information` | Read-only (Class 1/3+) | `{ supplierId: uuid }` | Masked public profile (no phone/email/bank/NIK): `{ supplierId, displayName, kybApproved, supportsUrgentSla }` |
| 9 | `generate_itinerary_draft` | Class 4 (or Class 2 synthetic) | `{ corridorWave1RegionIds: uuid[] (1..10), days: int 1..21, paxProfile: 'family'\|'couple'\|'solo'\|'group' }` | `{ paxProfile, stops[] }`; never persisted to `ai_planner_states` without `validateItineraryWithDb` |
| 10 | `validate_itinerary` | Deterministic Validator | `{ paxProfile, stops: Array<{ destinationSlug, experienceId?: uuid, activityTitle, serviceDate, estimatedDriveHours?: number, routeStatus?: RouteStatus, routeEstimateVersion?: string }> }` (**no LLM safety booleans!**) | `{ valid, violations[], requiredProtocols[], warnings[] }` using DB safety + WIB + `RoadRoutingProvider` |
| 11 | `generate_itinerary_pdf` | Read-only Checkout/Preview | `{ itineraryProductId?: uuid, customDraftThreadId?: uuid }` | PRD Screen 5 semantics: `{ action: 'REDIRECT_READY_MADE_CHECKOUT' \| 'SUMMARY_PREVIEW', checkoutUrl }`. (`customDraftThreadId` previews `ai_planner_states` without creating a separate table.) |
| 12 | `create_booking_request` | **Auth + Approval Gated** | `{ experienceId: uuid, startDate, endDate, paxCount: int 1..50, unitCount?: int 1..20, slotLabel?: string, applyPdfCreditId?: uuid }` | Anonymous -> `{ status: 'AUTH_REQUIRED', redirectUrl: '/login' }`; Auth -> snapshots canonical quote + `policy_version` into `ai_approval_operations` + `ai_approval_private_payloads`, returns `{ status: 'PENDING_APPROVAL', approvalOperationId, expiresAt }` |
| 13 | `request_human_assistance` | **Lightweight Confirmation (`ESC-01`)** | `{ category: 'CUSTOM_COMPLEX'\|'SAFETY'\|'DISPUTE'\|'PAYMENT_HELP', summary: string (5..1000) }` | Disabled in Class 3 pre-ZDR. Inserts `ai_escalation_confirmations` (`pending`, 15m TTL), returns `{ status: 'PENDING_CONFIRMATION', confirmationId, expiresAt }` |

### 8.1 Server-Verifiable Explicit Availability Intent (`TOOL-INTENT-01`)

Keyword matching alone and LLM-supplied `explicitIntent: true` booleans are **prohibited**.
1. **Direct UI Action:** Clicking "Check Availability" in `ConciergeDrawer` calls `POST /api/concierge` with `action: 'check_availability'` and `{ threadId?, turnId, experienceId, startDate, endDate?, paxCount, unitCount?, slotLabel? }`. The server executes `evaluateProductAvailabilityTx` deterministically with zero LLM involvement.
2. **Chat-Initiated Availability Check:**
   * If the user asks in chat without prior UI authorization, `onBeforeToolCall` checks `ai_availability_intents` for an unexpired, unconsumed row matching `(thread_id, turn_id, experience_id, start_date, pax_count)` (created when a chat turn includes an authorized availability intent).
   * If required fields (`startDate`, `paxCount`) are missing, `check_product_availability` returns `REQUIRES_INFO` (`missingFields`).
   * If required fields are present but no matching `ai_availability_intents` record exists, `onBeforeToolCall` returns `{ type: 'skip', result: { status: 'REQUIRES_EXPLICIT_INTENT', reason: 'USER_CONFIRMATION_REQUIRED' } }` (`tool-calls.js:360`) and emits `CUSTOM` event `ensu:availability_intent_required` so the UI renders a one-click confirmation button bound to `(threadId, experienceId, startDate, paxCount)`. Clicking that confirmation button calls **`POST /api/concierge` with `action: 'check_availability'`** directly (deterministic JSON response; no second LLM call needed).
   * Negative, hypothetical ("what if..."), or ambiguous wording never creates an `ai_availability_intents` row. Replays with the same `turnId` are idempotent; cross-experience or cross-date reuse is rejected.

### 8.2 Runtime Tool Budget & Gate Hook Enforcement (`AI-BATCH-01`)

Verified against `@tanstack/ai@1.8.0` (`agent-loop-strategies.js:7-27`, `tool-calls.js:337-386, 560`):
* `toolExecution: 'sequential'` (overriding `'parallel'` default).
* `agentLoopStrategy`: `combineStrategies([maxIterations(6), ({ finishReason }) => finishReason !== 'stop' && !hasProposedGateInRun])`.
* **Per-turn & Per-run Tool Counters & Gate Wiring (server closure inside `POST /api/concierge`):**
  * `onBeforeToolCall`:
    1. If `hasProposedGateInRun` -> return `{ type: 'skip', result: { status: 'TURN_APPROVAL_GATE_CLOSED' } }`.
    2. If `turnToolExecutions >= 4` (`CONCIERGE_MAX_TOOL_CALLS_PER_TURN`) -> return `{ type: 'skip', result: { status: 'TURN_TOOL_BUDGET_EXCEEDED' } }`.
    3. If `runToolExecutions >= 10` (`CONCIERGE_MAX_TOOL_CALLS_PER_RUN`) -> return `{ type: 'skip', result: { status: 'RUN_TOOL_BUDGET_EXCEEDED' } }`.
    4. Increment `turnToolExecutions` and `runToolExecutions` when proceeding (skipped calls do not consume execution budget).
  * `onAfterToolCall`: when `toolName === 'create_booking_request'` returns `status === 'PENDING_APPROVAL'` or `toolName === 'request_human_assistance'` returns `status === 'PENDING_CONFIRMATION'`, sets `hasProposedGateInRun = true` and emits `CUSTOM` SSE event `ensu:approval_requested` or `ensu:escalation_requested`.
  * `onShouldContinue`: returns `false` if `hasProposedGateInRun || runToolExecutions >= 10`.

---

## 9. Provider Isolation, Capabilities & Data Classification (`PRIV-CLASS-01`)

| `AI_ENVIRONMENT` | `APP_DEPLOYMENT_ENVIRONMENT` | `NODE_ENV` | Startup Outcome | Concierge / Advanced / Fallback |
| :--- | :--- | :--- | :--- | :--- |
| `development` | `local` | `development` | **Allow (Dev)** | `nvidia/nemotron-3-ultra-550b-a55b:free` / `baidu/ernie-5.5-flash-preview:free` / `openrouter/free` (`tools: []`) |
| `development` | `production` or `preview` | any | **FAIL CLOSED (Crash)** | OpenRouter Free forbidden in prod/preview |
| `production` | `production` | `production` | **Allow (Prod)** | `qwen3.7-flash` (Alibaba direct) / `mimo-v2.6-pro` (Xiaomi direct) / **No Fallback** |
| `production` | `local` | any | **FAIL CLOSED (Crash)** | Prevents paid prod calls from local dev |
| `preview` | `preview` | any | **`[Requires Approval]` Gate #5** | Fails closed until preview provider approved |
| `test` | `ci` | `test` | **Allow (CI)** | Deterministic Mock Adapters only; zero network calls |

* **Data Classification (`Class 1–5`) Across All External Boundaries:**
  * **Class 1** (public catalog/safety) -> Allowed everywhere.
  * **Class 2** (`ai_threads.is_synthetic_fixture = true`, set only by dev/CI harness; RLS `WITH CHECK (is_synthetic_fixture = false)` for `traveler`/`anonymous`) -> Allowed dev/CI, blocked prod/preview.
  * **Class 3** (stateless FAQ: `messageCount === 0`, `ai_planner_states === null`, `authUserId === null`, strict FAQ/PII check, read-only tools only, `request_human_assistance` disabled; **uses FTS-only retrieval pre-Gate #3 so FAQ text is never sent to Workers AI embeddings**) -> Allowed.
  * **Class 4** (real transcripts, preferences, drafts, `summaryText`, compaction, **RAG query embeddings**, reranking, **free PDF HTML**) -> Blocked in dev (OpenRouter Free) and blocked in prod until **per-provider, per-model, per-endpoint** DPA + ZDR + region approvals pass (Gates #1–#3). PII scrubbing never downgrades Class 4 to Class 3.
  * **Class 5** (NIK, passports, payment/card data, tokens, supplier secrets) -> Blocked everywhere.
* **Alibaba `qwen3.7-flash` vs `qwen3.8-flash` (Gate #1):** Official Alibaba Cloud Model Studio Singapore ZDR docs list `qwen-flash` ZDR starting at `qwen3.8-flash`; `qwen3.7-flash` Class 4 remains **`[Blocked]`** until contractual ZDR/DPA confirmation or owner upgrade to `qwen3.8-flash`.
* **Xiaomi `mimo-v2.6-pro` (Gate #2):** No signed DPA, region, or retention policy verified; Class 4 remains **`[Blocked]`**.
* **Cloudflare 80% Neuron Circuit:** Applies solely to Workers AI (`@cf/baai/bge-m3`), never to Alibaba/Xiaomi LLM calls.

---

## 10. Turn Lifecycle, Thread Lease & Server Transcript (`AI-TURN-01`)

### 10.1 Coherent Timeout, Lease & Heartbeat Architecture

* **Coherent Timing Hierarchy:**
  * Nginx `proxy_read_timeout`: `120_000 ms` (`/api/concierge`), `45_000 ms` (`/api/concierge/pdf`).
  * SSE keepalive comment (`: keepalive\n\n`): every **`15_000 ms`** so Nginx inactivity timeout never triggers during slow model/tool work.
  * Individual provider HTTP call timeout: **`45_000 ms`**.
  * Application hard run deadline (`runAbortController`): **`105_000 ms`** (`< 120s` Nginx timeout, guaranteed to fire even if model stream stalls).
  * Durable DB thread lease (`ai_threads.active_lease_expires_at`): **`60_000 ms`**, renewed every **`20_000 ms`** by an **independent `setInterval` heartbeat** (unref'd, cleared in `finally`), NOT merely between `agentLoopStrategy` iterations.
  * If heartbeat `UPDATE ai_threads SET active_lease_expires_at = clock_timestamp() + interval '60 seconds' WHERE id = $1 AND active_lease_token = $2` updates `0` rows, `runAbortController.abort('LEASE_LOST')` fires immediately.
* **Acquisition, Conflict & Finalization:**
  * Lock `(0) ai_threads FOR UPDATE`. If `active_lease_token IS NOT NULL AND active_lease_expires_at > clock_timestamp()`: same `turnId` + different `payloadSha256` -> `409 IDEMPOTENCY_KEY_CONFLICT`; otherwise -> `409 THREAD_TURN_IN_PROGRESS`.
  * If `user` row for `(thread_id, turn_id)` already exists: different `payloadSha256` -> `409 IDEMPOTENCY_KEY_CONFLICT`; `assistant.status IN ('completed', 'awaiting_approval')` -> deterministic replay; `assistant.status IN ('failed', 'aborted')` -> retry allowed with same `turnId` + `payloadSha256`.
  * `onFinish` / `onAbort` / `onError` finalize `assistant.status` (`'completed' | 'awaiting_approval' | 'aborted' | 'failed'`) and clear `active_run_id/active_turn_id/active_lease_token/active_lease_expires_at` strictly `WHERE id = $1 AND active_lease_token = $2`.
  * Pending approvals release the thread generation lease on `onFinish`, so new `Chat` turns are never blocked by an open approval card.
* **Claim / Archive During Active Generation:** `POST /api/concierge/thread/claim` and `archive` lock `(0) ai_threads FOR UPDATE`. If `active_lease_token IS NOT NULL AND active_lease_expires_at > clock_timestamp()`, `claim` returns `409 THREAD_TURN_IN_PROGRESS` (safe retry after stream finishes), while `archive` clears `active_lease_token = NULL` (fencing out any running heartbeat on its next 20s tick or finalizer) and expires `'pending'` approvals/escalations.

### 10.2 Server-Authoritative Transcript (`@tanstack/ai-client@1.2.1`)

`fetchServerSentEvents` (`connection-adapters.js:764`) sends client `messages[]` via `buildRunAgentInputBody`. [ConciergeDrawer.tsx](../../apps/web/src/components/ai/ConciergeDrawer.tsx) wraps `fetchClient` to strip client history and send only `{ action, threadId?, turnId, message? }`. Server reconstructs context from `ai_threads.summary_text` + last `12` completed turns within `6000` tokens.

---

## 11. Booking Approval Lifecycle & State Machine (`AI-APPROVAL-01`)

* **Single Source of Truth:**
  * `ai_messages`: transcript only (at most 1 `user` and 1 `assistant` row per `(thread_id, turn_id)`). Technical retries never insert new assistant rows.
  * `ai_approval_operations`: authoritative approval & execution state (`decision_status`, `execution_status`, `execution_attempt_count`, `rate_limit_admitted_at`, `execution_lease_token`, `quote_snapshot_json`, `quoted_total_idr`, `quoted_policy_version`, `resulting_booking_id`).
  * `ai_approval_private_payloads`: `ai_usage_definer`-owned private storage for `canonical_args_json` (unreachable via `SELECT` from `app_runtime`).
  * `ai_approval_attempts`: durable attempt & idempotency ledger (`attempt_number 1..4`, `idempotency_key`, `request_hash`, `decision`, `fencing_token`, `attempt_status`, `outcome_json`).
* **State Machine:**
  * `decision_status`: `'pending' | 'approved' | 'rejected' | 'expired'`.
  * `execution_status`: `'not_started' | 'running' | 'retryable_failed' | 'completed' | 'terminal_failed'`.
  * **Terminal-State & Recovery Rules:**
    | Database Evidence | Deterministic Result |
    | :--- | :--- |
    | `bookings` row exists for `ai_approval_operation_id` | Reconcile `execution_status = 'completed'`, `resulting_booking_id = booking.id`, return existing booking (`200`) |
    | `execution_status = 'completed'` (booking created OR committed domain refusal `INELIGIBLE`/`UNAVAILABLE`/`INVALID_INPUT`/`SAFETY_BLOCKED`) | Replay persisted `outcome_json` with stored `http_status` (`200` for booking/domain refusal; `resulting_booking_id = NULL` on refusal) |
    | `execution_status = 'terminal_failed'` (`BOOKING_TERMS_CHANGED` or retry exhaustion `>= 4`) AND no booking exists | **Remain `terminal_failed` forever.** Replay terminal outcome (`200` if `BOOKING_TERMS_CHANGED` refusal, or `409 APPROVAL_RECOVERY_EXHAUSTED` on retry) |
    | `execution_status = 'running'` AND `execution_lease_expires_at > clock_timestamp()` | Reject concurrent decision/retry with `409 APPROVAL_EXECUTION_IN_PROGRESS` |
    | `execution_status = 'running'` AND `execution_lease_expires_at <= clock_timestamp()` (crashed `Tx 2`) | Eligible for `decision = 'retry'` with fresh `idempotencyKey`: `Tx 1` closes orphaned attempt as `'retryable_failed'`, and if `execution_attempt_count < 4` reserves next attempt; else sets `'terminal_failed'` (`409 APPROVAL_RECOVERY_EXHAUSTED`) |
    | `execution_status = 'retryable_failed'` AND `execution_attempt_count < 4` | Permitted `decision = 'retry'` via fresh `idempotencyKey` -> `Tx 1` reserves next `attempt_number` & new `execution_lease_token` |
    | `decision_status = 'pending'` AND `expires_at <= clock_timestamp()` | Transition `'pending' -> 'expired'` (`410 APPROVAL_EXPIRED` for both `'approve'` and `'reject'`) |
    | `decision_status = 'rejected'` | Replay rejection (`200` on `'reject'`), or `409 APPROVAL_DECISION_CONFLICT` on `'approve'`/`'retry'` |
    | `decision_status = 'approved'` & new `'approve'` with different `idempotencyKey` | If `execution_status IN ('completed','terminal_failed')` -> replay stored outcome; if `'running'`/`'retryable_failed'` -> `409 APPROVAL_ALREADY_APPROVED`. `'reject'` on `'approved'` -> `409 APPROVAL_DECISION_CONFLICT`. `'retry'` on `'pending'`/`'rejected'`/`'expired'` -> `409 APPROVAL_INVALID_STATE_FOR_RETRY`. |

---

## 12. Human Assistance Lifecycle (`ESC-01`)

`request_human_assistance` never uses `ai_approval_operations` or booking rate limits:
1. **Proposal:** Tool inserts `ai_escalation_confirmations` (`status = 'pending'`, `expires_at = now() + 15m`, XOR `user_id` vs `visitor_session_hash`).
2. **Decision (`POST /api/concierge`, `action: 'escalation_confirm'`):**
   * Requires `{ threadId, confirmationId, decision: 'confirm' | 'cancel', idempotencyKey }`.
   * Checks `ai_escalation_confirmation_attempts (confirmation_id, idempotency_key)`: same key + same `request_hash` -> replay `outcome_json` (`200`); same key + different `request_hash` -> `409 IDEMPOTENCY_KEY_CONFLICT`.
   * If `status = 'pending'` and `expires_at <= clock_timestamp()`: updates `status = 'expired'`, returns `410 ESCALATION_EXPIRED` (for both `'confirm'` and `'cancel'`).
   * Opposite decision on `'confirmed'` / `'cancelled'` -> `409 ESCALATION_DECISION_CONFLICT`.
   * On `'cancel'`: unthrottled; transitions `'pending' -> 'cancelled'`, records attempt `outcome_json`, commits `200`.
   * On `'confirm'`: consumes `RATE_LIMIT_HUMAN_ASSISTANCE` (`5 / 10min`). If denied -> rollback, return `429 RATE_LIMITED` (no attempt burned). If allowed -> inserts `ai_escalations` (`confirmation_id`, `status = 'OPEN'`), updates confirmation `status = 'confirmed', escalation_id = ...`, inserts attempt `outcome_json`, commits `200`.
3. **Non-LLM Fallback (`POST /api/concierge/escalate-fallback`):**
   * Requires `{ threadId?, category, summary, idempotencyKey }` (`idempotencyKey` mandatory!).
   * Enforces `RATE_LIMIT_HUMAN_ASSISTANCE` (`429 RATE_LIMITED`) and `UNIQUE (actor_owner_key, idempotency_key)` on `ai_escalations` (same key + same `request_hash` -> `200` replay; same key + different `request_hash` -> `409 IDEMPOTENCY_KEY_CONFLICT`).
4. **Claim & Archive:** `thread/claim` atomically updates `ai_threads`, `ai_escalation_confirmations`, and `ai_escalations` (`user_id = $authUserId, visitor_session_hash = NULL`), enabling second-device confirmation by the authenticated owner while immediately revoking old anonymous cookie access. `thread/archive` expires all `'pending'` confirmations on that thread.

---

## 13. Transaction, Durable Attempt Accounting & Idempotency Contract (`TX-APPROVAL-01`)

### 13.1 Canonical JSON Serialization (`v1`) & Idempotency Scope

* **Canonical JSON (`v1`):** UTF-8 NFC strings; object keys sorted lexicographically by UTF-16 code unit; finite numbers only (`-0` -> `0`); ISO-8601 `YYYY-MM-DD` / UTC `...Z`; `undefined` omitted, `null` preserved; array order preserved; SHA-256 hex digest.
* **Exact Hash Inputs:**
  * `ai_messages.payload_sha256`: `sha256(canonicalJson({ action, threadId: threadId ?? null, turnId, message: message ?? null }))`.
  * `ai_approval_attempts.request_hash`: `sha256(canonicalJson({ approvalOperationId, decision }))`.
  * `ai_escalation_confirmation_attempts.request_hash`: `sha256(canonicalJson({ confirmationId, decision }))`.
  * `ai_escalations.request_hash` (fallback): `sha256(canonicalJson({ threadId: threadId ?? null, category, summary }))`.
  * `ai_pdf_reservations.request_fingerprint`: `sha256(canonicalJson({ threadId, planRevision, planHash }))`.
* **Permanent Booking Idempotency & Archival:** `bookings.ai_approval_operation_id` has `ON DELETE RESTRICT` + `UNIQUE WHERE NOT NULL`. Archival jobs must retain `ai_approval_operations` rows referenced by `bookings` (Gate #6).

### 13.2 3-Transaction Choreography & Global Acyclic Lock Order

**Global Lock Order:** `(0) ai_threads -> (1) ai_messages -> (2) ai_planner_states -> (3) ai_safety_acknowledgments -> (4) ai_approval_operations -> (5) ai_approval_attempts -> (6) ai_escalation_confirmations -> (7) ai_escalations -> (8) ai_tool_audit_logs -> (9) domain tables (rate_limit_buckets, bookings, availability_schedules, notifications_outbox, pgboss.job)`.

1. **`Tx 1` (Decision, One-Time Rate Admission, Durable Attempt Reservation & Lease):**
   * Locks `(0) ai_threads -> (4) ai_approval_operations -> (5) ai_approval_attempts`.
   * Checks `ai_approval_attempts (approval_operation_id, idempotency_key)`: hash mismatch -> `409 IDEMPOTENCY_KEY_CONFLICT`; `outcome_json IS NOT NULL` -> replay `outcome_json` with stored **`http_status`** (`200` or `503`); `outcome_json IS NULL` -> `409 APPROVAL_EXECUTION_IN_PROGRESS` if lease live, else require fresh `idempotencyKey` on `'retry'`.
   * Checks `bookings WHERE ai_approval_operation_id = $opId` (lost-ACK safety) and terminal states (`completed`, `terminal_failed`, `rejected`, `expired`).
   * **Reject (`decision = 'reject'`, `decision_status = 'pending'`):** Consumes NO rate limit, sets `decision_status = 'rejected'`, inserts `ai_approval_attempts` (`attempt_number = NULL`, `attempt_status = 'domain_refusal'`, `http_status = 200`, `outcome_json`), commits `200`.
   * **Initial Approve (`decision_status = 'pending'`):** Calls `consumePgRateLimitTx(tx, 'booking_request_confirm:' + authUserId, ...)` **inside `Tx 1`**. If `!rate.allowed` -> rollback `Tx 1`, return `429 RATE_LIMITED` (0 attempts burned!). If allowed -> sets `rate_limit_admitted_at = clock_timestamp()`, `decision_status = 'approved'`, `execution_status = 'running'`, **`execution_attempt_count = execution_attempt_count + 1` (durably committed in `Tx 1`!)**, `execution_lease_token = randomUUID()`, `execution_lease_expires_at = clock_timestamp() + 90s`, inserts `ai_approval_attempts` (`attempt_number = 1`, `attempt_status = 'reserved'`, `fencing_token = leaseToken`), commits.
   * **Explicit Retry (`decision = 'retry'`, `decision_status = 'approved'`):** Verifies `rate_limit_admitted_at IS NOT NULL` (no second booking rate charge), rejects live lease (`409 APPROVAL_EXECUTION_IN_PROGRESS`). If prior `attempt` row was orphaned (`'reserved'`/`'running'` with expired lease), closes it as `'retryable_failed'`. Rejects `execution_attempt_count >= 4` (sets `'terminal_failed'`, commits, returns `409 APPROVAL_RECOVERY_EXHAUSTED`), else increments `execution_attempt_count`, acquires new `execution_lease_token`, inserts `ai_approval_attempts` (`attempt_status = 'reserved'`), commits.
2. **`Tx 2` (Deterministic Booking Execution):**
   * Locks `(0) -> (4) -> (5)`, verifies `execution_lease_token = $leaseToken`, `execution_lease_expires_at > clock_timestamp()`, `rate_limit_admitted_at IS NOT NULL`, `attempt.attempt_number = op.execution_attempt_count`, `attempt.attempt_status = 'reserved'`.
   * Updates `attempt_status = 'running', started_at = clock_timestamp()`.
   * Reads `canonical_args_json` via `public.get_approval_canonical_args($opId, $authUserId, $leaseToken)` (`SECURITY DEFINER`).
   * Recomputes financial snapshot & compares `experiences.policy_version` and `netPayableIdr` against `quoted_policy_version` & `quoted_total_idr` + availability + DB safety (`is_frozen_safety`, H-1). Terms mismatch -> `op.execution_status = 'terminal_failed'`, `last_error_code = 'BOOKING_TERMS_CHANGED'`, `attempt_status = 'terminal_failed'`, `http_status = 200`, `outcome_json`, commit `200`. Safety failure (`SAFETY_BLOCKED` / `SAFETY_ACK_REQUIRED`) -> `op.execution_status = 'completed'`, `resulting_booking_id = NULL`, `attempt_status = 'domain_refusal'`, `http_status = 200` (`outcome.status = 'INELIGIBLE'`), commit `200`.
   * Calls **internal-only** `createBookingRequestFromApprovedOperationTx(tx, internalAdmissionProof, ...)` (not exported to public routes; proves `rate_limit_admitted_at IS NOT NULL` without exposing a public `skipRateLimit` boolean) in the same transaction (`bookings`, `bookingStatusAuditLogs`, `notificationsOutbox`, `enqueueJobInTx`).
   * Sets `op.execution_status = 'completed'`, `resulting_booking_id`, `execution_lease_token = NULL`, `attempt_status = 'succeeded' | 'domain_refusal'`, `http_status = 200`, `outcome_json`, commits `200`.
3. **`Tx 3` (Ambiguous Commit Reconciliation):**
   * Runs in a fresh healthy transaction on `Tx 2` error/timeout. Locks `(0) -> (4) -> (5)`.
   * If `bookings WHERE ai_approval_operation_id = $opId` exists -> reconciles `execution_status = 'completed'`, `resulting_booking_id`, `execution_lease_token = NULL`, `attempt_status = 'succeeded'`, `http_status = 200`, `outcome_json`, commits `200`.
   * Else if `op.execution_status = 'terminal_failed'` -> **never overwrites**; replays terminal outcome.
   * Else if `op.execution_lease_token <> $leaseToken` -> aborts `Tx 3` (stale worker).
   * Else -> clears `execution_lease_token = NULL`, sets `op.execution_status = (execution_attempt_count >= 4 ? 'terminal_failed' : 'retryable_failed')`, updates `attempt_status`, `http_status = 503`, `outcome_json`, commits, returns `503 BOOKING_EXECUTION_FAILED`.

---

## 14. Cookie Security (`SEC-COOKIE-01`), Origin Check & Multi-Device Recovery

* **Secret Enforcement:** `ANON_AI_COOKIE_SECRET` (`>= 32` UTF-8 bytes) required eagerly at startup when `APP_DEPLOYMENT_ENVIRONMENT IN ('production', 'preview')` or `NODE_ENV === 'production'`. Zero fallback to `BETTER_AUTH_SECRET` or `'dev-anon-ai-secret'`. Supports `ANON_AI_COOKIE_SECRET_PREVIOUS` rotation.
* **3-Part Cookie:** `${visitorId}.${issuedAtEpochSec}.${hmacHex}` signed with `HMAC-SHA256(secret, 'ensu:anon-cookie:v1:' + visitorId + ':' + issuedAtEpochSec)`. Validates UUID, `issuedAt <= now + 60s` and `>= now - 2592000s`, hex format, and length-checked `crypto.timingSafeEqual`.
* **`visitor_session_hash`:** `sha256Hex('ensu:visitor-hash:v1:' + visitorId)`.
* **Cookie & Origin Policy:** `HttpOnly; Path=/; SameSite=Lax; Max-Age=2592000` (`; Secure` in prod/preview). All mutating endpoints (`POST`, `PATCH`) enforce exact `Origin === APP_CANONICAL_ORIGIN` (`403 FORBIDDEN_ORIGIN`). Missing/invalid Better Auth session on authenticated endpoints (`thread/claim`, `approval_decision`) returns `401 AUTH_REQUIRED`; invalid/expired `ensu_ai_anon` on anonymous endpoints returns `401 INVALID_ANON_COOKIE` (or `GET /api/concierge/thread` mints a fresh `ensu_ai_anon` `Set-Cookie` header with 0 SQL writes). On `POST /api/concierge/thread/claim`, server clears `ensu_ai_anon` (`Max-Age=0`) after claiming.
* **Multi-Device Recovery (`GET /api/concierge/thread`):** Zero SQL writes. Authenticated without `threadId` selects most recent non-archived thread (`archived_at IS NULL ORDER BY last_activity_at DESC, id DESC LIMIT 1`). If caller also presents `ensu_ai_anon` matching an unclaimed thread, returns `claimableAnonymousThreadId`.

---

## 15. Complete Database Schema & Migration DDL (`DB-SCHEMA-01`)

Migration order: `0000`–`0008` -> `bootstrap-ai-usage-role.sql` -> `0009_ai_concierge_planner_rls.sql` -> (optional Gate #4) `0010_curated_route_corridors.sql`. All SQL below was **executed verbatim against PostgreSQL 18.7 (`[Tested]`)**.

### 15.1 `bootstrap-ai-usage-role.sql`

```sql
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_usage_definer') THEN
    CREATE ROLE ai_usage_definer NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO ai_usage_definer;
```

### 15.2 `0009_ai_concierge_planner_rls.sql` (Complete Executable DDL)

```sql
-- 1. Enums
CREATE TYPE public.ai_message_status AS ENUM (
  'pending', 'streaming', 'awaiting_approval', 'completed', 'failed', 'aborted'
);
CREATE TYPE public.ai_planner_mode AS ENUM ('guided', 'chat');
CREATE TYPE public.ai_planner_step AS ENUM (
  'destination', 'duration', 'interests', 'style', 'companions', 'budget', 'conditional', 'review'
);
CREATE TYPE public.ai_approval_decision_status AS ENUM (
  'pending', 'approved', 'rejected', 'expired'
);
CREATE TYPE public.ai_approval_execution_status AS ENUM (
  'not_started', 'running', 'retryable_failed', 'completed', 'terminal_failed'
);
CREATE TYPE public.ai_approval_attempt_status AS ENUM (
  'reserved', 'running', 'succeeded', 'domain_refusal', 'retryable_failed', 'terminal_failed'
);
CREATE TYPE public.ai_escalation_confirm_status AS ENUM (
  'pending', 'confirmed', 'cancelled', 'expired'
);
CREATE TYPE public.ai_embedding_status AS ENUM ('pending', 'ready', 'failed');
CREATE TYPE public.ai_editorial_status AS ENUM ('pending', 'approved', 'rejected');
CREATE TYPE public.ai_pdf_reservation_status AS ENUM (
  'reserved', 'settled', 'released', 'uncertain'
);

-- 2. ai_threads alterations
ALTER TABLE public.ai_threads
  ADD COLUMN summary_text text,
  ADD COLUMN summary_revision integer NOT NULL DEFAULT 0 CHECK (summary_revision >= 0),
  ADD COLUMN compacted_through_message_id uuid REFERENCES public.ai_messages(id) ON DELETE SET NULL,
  ADD COLUMN compaction_status text NOT NULL DEFAULT 'idle' CHECK (compaction_status IN ('idle', 'running', 'failed')),
  ADD COLUMN compaction_lease_expires_at timestamptz,
  ADD COLUMN active_run_id uuid,
  ADD COLUMN active_turn_id text,
  ADD COLUMN active_lease_token uuid,
  ADD COLUMN active_lease_expires_at timestamptz,
  ADD COLUMN is_synthetic_fixture boolean NOT NULL DEFAULT false,
  ADD COLUMN claimed_at timestamptz,
  ADD COLUMN archived_at timestamptz,
  ADD COLUMN last_activity_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.ai_threads
  ADD CONSTRAINT ai_threads_user_id_nonempty CHECK (user_id IS NULL OR user_id <> ''),
  ADD CONSTRAINT ai_threads_visitor_hash_nonempty CHECK (visitor_session_hash IS NULL OR visitor_session_hash <> ''),
  ADD CONSTRAINT ai_threads_owner_xor CHECK (NOT (user_id IS NOT NULL AND visitor_session_hash IS NOT NULL));

CREATE INDEX idx_ai_threads_user_active
  ON public.ai_threads (user_id, last_activity_at DESC, id DESC)
  WHERE user_id IS NOT NULL AND archived_at IS NULL;

CREATE INDEX idx_ai_threads_visitor_active
  ON public.ai_threads (visitor_session_hash, last_activity_at DESC, id DESC)
  WHERE user_id IS NULL AND visitor_session_hash IS NOT NULL AND archived_at IS NULL;

-- 3. ai_messages alterations & safe backfill
ALTER TABLE public.ai_messages
  ADD COLUMN turn_id text,
  ADD COLUMN status public.ai_message_status,
  ADD COLUMN parts_json jsonb,
  ADD COLUMN payload_sha256 text,
  ADD COLUMN is_fallback boolean NOT NULL DEFAULT false,
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  PERFORM set_config('app.actor_role', 'admin', true);
  UPDATE public.ai_messages
  SET
    turn_id = 'legacy-' || id::text,
    status = 'completed'::public.ai_message_status,
    parts_json = jsonb_build_array(jsonb_build_object('type', 'text', 'text', content_scrubbed))
  WHERE turn_id IS NULL;
END
$$;

ALTER TABLE public.ai_messages
  ALTER COLUMN turn_id SET NOT NULL,
  ALTER COLUMN status SET NOT NULL;

CREATE UNIQUE INDEX uq_ai_messages_thread_turn_role
  ON public.ai_messages (thread_id, turn_id, role);

CREATE INDEX idx_ai_messages_thread_created
  ON public.ai_messages (thread_id, created_at ASC, id ASC);

-- 4. ai_approval_operations & private payload isolation
CREATE TABLE public.ai_approval_operations (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  thread_id uuid NOT NULL REFERENCES public.ai_threads(id) ON DELETE CASCADE,
  turn_id text NOT NULL CHECK (turn_id <> ''),
  tool_call_id text NOT NULL CHECK (tool_call_id <> ''),
  user_id text NOT NULL CHECK (user_id <> ''),
  decision_status public.ai_approval_decision_status NOT NULL DEFAULT 'pending',
  execution_status public.ai_approval_execution_status NOT NULL DEFAULT 'not_started',
  execution_attempt_count integer NOT NULL DEFAULT 0 CHECK (execution_attempt_count BETWEEN 0 AND 4),
  rate_limit_admitted_at timestamptz,
  execution_lease_token uuid,
  execution_lease_expires_at timestamptz,
  last_error_code text,
  canonical_args_hash text NOT NULL CHECK (canonical_args_hash ~ '^[0-9a-f]{64}$'),
  display_summary_json jsonb NOT NULL,
  quote_snapshot_json jsonb NOT NULL,
  quoted_total_idr bigint NOT NULL CHECK (quoted_total_idr >= 0),
  quoted_currency char(3) NOT NULL DEFAULT 'IDR' CHECK (quoted_currency = 'IDR'),
  quoted_policy_version integer NOT NULL CHECK (quoted_policy_version >= 1),
  resulting_booking_id uuid REFERENCES public.bookings(id) ON DELETE RESTRICT,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_approval_ops_rate_admitted_check CHECK (decision_status <> 'approved' OR rate_limit_admitted_at IS NOT NULL),
  CONSTRAINT ai_approval_ops_uq_thread_turn UNIQUE (thread_id, turn_id),
  CONSTRAINT ai_approval_ops_uq_thread_turn_call UNIQUE (thread_id, turn_id, tool_call_id)
);

CREATE INDEX idx_ai_approval_ops_thread_status
  ON public.ai_approval_operations (thread_id, decision_status, execution_status);

CREATE TABLE public.ai_approval_private_payloads (
  approval_operation_id uuid PRIMARY KEY REFERENCES public.ai_approval_operations(id) ON DELETE CASCADE,
  canonical_args_json jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 5. ai_approval_attempts
CREATE TABLE public.ai_approval_attempts (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  approval_operation_id uuid NOT NULL REFERENCES public.ai_approval_operations(id) ON DELETE CASCADE,
  attempt_number integer CHECK (attempt_number IS NULL OR attempt_number BETWEEN 1 AND 4),
  idempotency_key text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 1 AND 128),
  request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  decision text NOT NULL CHECK (decision IN ('approve', 'reject', 'retry')),
  fencing_token uuid,
  attempt_status public.ai_approval_attempt_status NOT NULL,
  http_status integer CHECK (http_status IS NULL OR http_status BETWEEN 200 AND 599),
  outcome_json jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  completed_at timestamptz,
  CONSTRAINT ai_approval_attempts_uq_op_idem UNIQUE (approval_operation_id, idempotency_key)
);

CREATE UNIQUE INDEX uq_ai_approval_attempts_op_num
  ON public.ai_approval_attempts (approval_operation_id, attempt_number)
  WHERE attempt_number IS NOT NULL;

-- 6. bookings permanent idempotency link
ALTER TABLE public.bookings
  ADD COLUMN ai_approval_operation_id uuid REFERENCES public.ai_approval_operations(id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX uq_bookings_ai_approval_op
  ON public.bookings (ai_approval_operation_id)
  WHERE ai_approval_operation_id IS NOT NULL;

-- 7. ai_escalation_confirmations, attempts, and ai_escalations
CREATE TABLE public.ai_escalation_confirmations (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  thread_id uuid NOT NULL REFERENCES public.ai_threads(id) ON DELETE CASCADE,
  turn_id text NOT NULL CHECK (turn_id <> ''),
  tool_call_id text NOT NULL CHECK (tool_call_id <> ''),
  user_id text CHECK (user_id IS NULL OR user_id <> ''),
  visitor_session_hash text CHECK (visitor_session_hash IS NULL OR visitor_session_hash <> ''),
  category public.ai_escalation_category NOT NULL,
  summary_scrubbed text NOT NULL,
  status public.ai_escalation_confirm_status NOT NULL DEFAULT 'pending',
  escalation_id uuid REFERENCES public.ai_escalations(id) ON DELETE SET NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_esc_conf_owner_xor CHECK (
    (user_id IS NOT NULL AND visitor_session_hash IS NULL) OR
    (user_id IS NULL AND visitor_session_hash IS NOT NULL)
  ),
  CONSTRAINT ai_esc_conf_uq_thread_turn UNIQUE (thread_id, turn_id)
);

CREATE TABLE public.ai_escalation_confirmation_attempts (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  confirmation_id uuid NOT NULL REFERENCES public.ai_escalation_confirmations(id) ON DELETE CASCADE,
  idempotency_key text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 1 AND 128),
  request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  decision text NOT NULL CHECK (decision IN ('confirm', 'cancel')),
  outcome_json jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_esc_conf_attempts_uq UNIQUE (confirmation_id, idempotency_key)
);

ALTER TABLE public.ai_escalations
  ADD COLUMN confirmation_id uuid REFERENCES public.ai_escalation_confirmations(id) ON DELETE RESTRICT,
  ADD COLUMN visitor_session_hash text CHECK (visitor_session_hash IS NULL OR visitor_session_hash <> ''),
  ADD COLUMN actor_owner_key text,
  ADD COLUMN idempotency_key text CHECK (idempotency_key IS NULL OR char_length(idempotency_key) BETWEEN 1 AND 128),
  ADD COLUMN request_hash text CHECK (request_hash IS NULL OR request_hash ~ '^[0-9a-f]{64}$');

CREATE UNIQUE INDEX uq_ai_escalations_confirmation
  ON public.ai_escalations (confirmation_id)
  WHERE confirmation_id IS NOT NULL;

CREATE UNIQUE INDEX uq_ai_escalations_fallback_idem
  ON public.ai_escalations (actor_owner_key, idempotency_key)
  WHERE actor_owner_key IS NOT NULL AND idempotency_key IS NOT NULL;

-- 8. ai_availability_intents
CREATE TABLE public.ai_availability_intents (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  thread_id uuid NOT NULL REFERENCES public.ai_threads(id) ON DELETE CASCADE,
  turn_id text NOT NULL CHECK (turn_id <> ''),
  experience_id uuid NOT NULL REFERENCES public.experiences(id) ON DELETE CASCADE,
  start_date date NOT NULL,
  end_date date NOT NULL,
  pax_count integer NOT NULL CHECK (pax_count BETWEEN 1 AND 50),
  unit_count integer NOT NULL DEFAULT 1 CHECK (unit_count BETWEEN 1 AND 20),
  slot_label text,
  consumed_at timestamptz,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_avail_intents_uq UNIQUE (thread_id, turn_id, experience_id, start_date, pax_count)
);

-- 9. ai_planner_states & ai_safety_acknowledgments
CREATE TABLE public.ai_planner_states (
  thread_id uuid PRIMARY KEY REFERENCES public.ai_threads(id) ON DELETE CASCADE,
  state_revision integer NOT NULL DEFAULT 1 CHECK (state_revision >= 1),
  plan_revision integer NOT NULL DEFAULT 1 CHECK (plan_revision >= 1),
  plan_hash text CHECK (plan_hash IS NULL OR plan_hash ~ '^[0-9a-f]{64}$'),
  active_mode public.ai_planner_mode NOT NULL DEFAULT 'guided',
  current_step public.ai_planner_step NOT NULL DEFAULT 'destination',
  preferences_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  draft_itinerary_json jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.ai_safety_acknowledgments (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  thread_id uuid NOT NULL REFERENCES public.ai_threads(id) ON DELETE CASCADE,
  plan_hash text NOT NULL CHECK (plan_hash ~ '^[0-9a-f]{64}$'),
  plan_revision integer NOT NULL CHECK (plan_revision >= 1),
  warning_code text NOT NULL CHECK (warning_code <> ''),
  stop_slug text NOT NULL CHECK (stop_slug <> ''),
  safety_status_snapshot text NOT NULL,
  safety_record_version integer NOT NULL CHECK (safety_record_version >= 1),
  safety_verified_at_snapshot timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_safety_acks_uq UNIQUE (
    thread_id, plan_hash, plan_revision, warning_code, stop_slug, safety_record_version
  )
);

-- 10. PDF & Usage Metering Tables (owned by ai_usage_definer)
CREATE TABLE public.ai_quota_config (
  id integer PRIMARY KEY CHECK (id = 1),
  plan_tier text NOT NULL CHECK (plan_tier IN ('free', 'paid')),
  cf_neurons_daily_cap integer NOT NULL DEFAULT 10000 CHECK (cf_neurons_daily_cap > 0),
  pdf_daily_ms_cap bigint NOT NULL DEFAULT 600000 CHECK (pdf_daily_ms_cap > 0),
  pdf_monthly_ms_cap bigint NOT NULL DEFAULT 36000000 CHECK (pdf_monthly_ms_cap > 0),
  pdf_reserve_ms integer NOT NULL DEFAULT 30000 CHECK (pdf_reserve_ms > 0 AND pdf_reserve_ms <= 120000),
  pdf_reserve_ttl_ms integer NOT NULL DEFAULT 60000 CHECK (pdf_reserve_ttl_ms > 0),
  pdf_account_rate_interval_ms integer NOT NULL DEFAULT 20000 CHECK (pdf_account_rate_interval_ms >= 0),
  pdf_breaker_threshold integer NOT NULL DEFAULT 3 CHECK (pdf_breaker_threshold >= 1),
  pdf_breaker_window_sec integer NOT NULL DEFAULT 300 CHECK (pdf_breaker_window_sec >= 1),
  pdf_breaker_open_sec integer NOT NULL DEFAULT 60 CHECK (pdf_breaker_open_sec >= 1)
);

INSERT INTO public.ai_quota_config (id, plan_tier) VALUES (1, 'free');

CREATE TABLE public.ai_pdf_circuit_state (
  id integer PRIMARY KEY CHECK (id = 1),
  failure_count integer NOT NULL DEFAULT 0 CHECK (failure_count >= 0),
  window_started_at timestamptz NOT NULL DEFAULT now(),
  breaker_open_until timestamptz,
  last_reserved_at timestamptz
);

INSERT INTO public.ai_pdf_circuit_state (id) VALUES (1);

CREATE TABLE public.ai_monthly_usage (
  usage_month text PRIMARY KEY CHECK (usage_month ~ '^\d{4}-\d{2}$'),
  pdf_ms_reserved bigint NOT NULL DEFAULT 0 CHECK (pdf_ms_reserved >= 0),
  pdf_ms_used bigint NOT NULL DEFAULT 0 CHECK (pdf_ms_used >= 0),
  pdf_uncertain_ms bigint NOT NULL DEFAULT 0 CHECK (pdf_uncertain_ms >= 0)
);

ALTER TABLE public.ai_daily_usage
  ADD COLUMN pdf_ms_reserved bigint NOT NULL DEFAULT 0 CHECK (pdf_ms_reserved >= 0),
  ADD COLUMN pdf_ms_used bigint NOT NULL DEFAULT 0 CHECK (pdf_ms_used >= 0),
  ADD COLUMN pdf_uncertain_ms bigint NOT NULL DEFAULT 0 CHECK (pdf_uncertain_ms >= 0);

CREATE TABLE public.ai_pdf_reservations (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  owner_key text NOT NULL CHECK (owner_key <> ''),
  idempotency_key text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 1 AND 128),
  request_fingerprint text NOT NULL CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
  usage_date_utc date NOT NULL,
  usage_month_utc text NOT NULL CHECK (usage_month_utc ~ '^\d{4}-\d{2}$'),
  reserved_ms integer NOT NULL CHECK (reserved_ms > 0),
  actual_ms integer CHECK (actual_ms IS NULL OR actual_ms >= 0),
  status public.ai_pdf_reservation_status NOT NULL DEFAULT 'reserved',
  fencing_generation integer NOT NULL DEFAULT 1 CHECK (fencing_generation >= 1),
  lease_expires_at timestamptz NOT NULL,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz,
  CONSTRAINT ai_pdf_reservations_uq_owner_idem UNIQUE (owner_key, idempotency_key)
);

CREATE INDEX idx_ai_pdf_reservations_stale
  ON public.ai_pdf_reservations (lease_expires_at)
  WHERE status = 'reserved';

-- 11. ai_knowledge_chunks editorial & embedding lifecycle
ALTER TABLE public.ai_knowledge_chunks
  ADD COLUMN embedding_status public.ai_embedding_status NOT NULL DEFAULT 'pending',
  ADD COLUMN embedding_model text,
  ADD COLUMN embedding_attempts integer NOT NULL DEFAULT 0 CHECK (embedding_attempts >= 0),
  ADD COLUMN last_embedding_error text,
  ADD COLUMN editorial_status public.ai_editorial_status NOT NULL DEFAULT 'pending',
  ADD COLUMN content_sha256 text,
  ADD COLUMN content_verified_at timestamptz,
  ADD COLUMN superseded_at timestamptz;

CREATE UNIQUE INDEX uq_ai_knowledge_chunks_source
  ON public.ai_knowledge_chunks (locale, source_type, source_id);

CREATE INDEX idx_ai_knowledge_chunks_hnsw_approved
  ON public.ai_knowledge_chunks USING hnsw (embedding vector_cosine_ops)
  WHERE editorial_status = 'approved' AND superseded_at IS NULL AND embedding_status = 'ready';

CREATE INDEX idx_ai_knowledge_chunks_fts_approved
  ON public.ai_knowledge_chunks USING gin (fts_tsv)
  WHERE editorial_status = 'approved' AND superseded_at IS NULL AND embedding_status = 'ready';

-- 12. RLS Enable/Force, Ownership, Grants & Policies
REVOKE ALL ON public.ai_approval_private_payloads FROM PUBLIC, app_runtime;
REVOKE ALL ON public.ai_quota_config FROM PUBLIC, app_runtime;
REVOKE ALL ON public.ai_pdf_circuit_state FROM PUBLIC, app_runtime;
REVOKE ALL ON public.ai_monthly_usage FROM PUBLIC, app_runtime;
REVOKE ALL ON public.ai_daily_usage FROM PUBLIC, app_runtime;
REVOKE ALL ON public.ai_pdf_reservations FROM PUBLIC, app_runtime;

ALTER TABLE public.ai_approval_private_payloads OWNER TO ai_usage_definer;
ALTER TABLE public.ai_quota_config OWNER TO ai_usage_definer;
ALTER TABLE public.ai_pdf_circuit_state OWNER TO ai_usage_definer;
ALTER TABLE public.ai_monthly_usage OWNER TO ai_usage_definer;
ALTER TABLE public.ai_daily_usage OWNER TO ai_usage_definer;
ALTER TABLE public.ai_pdf_reservations OWNER TO ai_usage_definer;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.ai_approval_private_payloads,
  public.ai_quota_config,
  public.ai_pdf_circuit_state,
  public.ai_monthly_usage,
  public.ai_daily_usage,
  public.ai_pdf_reservations
TO ai_usage_definer;

ALTER TABLE public.ai_approval_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_approval_operations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ai_approval_private_payloads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_approval_private_payloads FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ai_approval_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_approval_attempts FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ai_escalation_confirmations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_escalation_confirmations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ai_escalation_confirmation_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_escalation_confirmation_attempts FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ai_availability_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_availability_intents FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ai_planner_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_planner_states FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ai_safety_acknowledgments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_safety_acknowledgments FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ai_quota_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_quota_config FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ai_pdf_circuit_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_pdf_circuit_state FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ai_monthly_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_monthly_usage FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ai_daily_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_daily_usage FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ai_pdf_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_pdf_reservations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ai_knowledge_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_knowledge_chunks FORCE ROW LEVEL SECURITY;

CREATE POLICY ai_approval_private_payloads_definer ON public.ai_approval_private_payloads
  AS PERMISSIVE FOR ALL TO ai_usage_definer USING (true) WITH CHECK (true);
CREATE POLICY ai_quota_config_definer ON public.ai_quota_config
  AS PERMISSIVE FOR ALL TO ai_usage_definer USING (true) WITH CHECK (true);
CREATE POLICY ai_pdf_circuit_state_definer ON public.ai_pdf_circuit_state
  AS PERMISSIVE FOR ALL TO ai_usage_definer USING (true) WITH CHECK (true);
CREATE POLICY ai_monthly_usage_definer ON public.ai_monthly_usage
  AS PERMISSIVE FOR ALL TO ai_usage_definer USING (true) WITH CHECK (true);
CREATE POLICY ai_daily_usage_definer ON public.ai_daily_usage
  AS PERMISSIVE FOR ALL TO ai_usage_definer USING (true) WITH CHECK (true);
CREATE POLICY ai_pdf_reservations_definer ON public.ai_pdf_reservations
  AS PERMISSIVE FOR ALL TO ai_usage_definer USING (true) WITH CHECK (true);

CREATE POLICY ai_approval_ops_definer_select ON public.ai_approval_operations
  AS PERMISSIVE FOR SELECT TO ai_usage_definer USING (true);
GRANT SELECT ON public.ai_approval_operations TO ai_usage_definer;

DROP POLICY IF EXISTS "ai_threads_staff_worker_all" ON public.ai_threads;
DROP POLICY IF EXISTS "ai_threads_traveler_own" ON public.ai_threads;

CREATE POLICY ai_threads_admin_all ON public.ai_threads
  AS PERMISSIVE FOR ALL
  USING (current_setting('app.actor_role', true) = 'admin')
  WITH CHECK (current_setting('app.actor_role', true) = 'admin');

CREATE POLICY ai_threads_staff_read ON public.ai_threads
  AS PERMISSIVE FOR SELECT
  USING (current_setting('app.actor_role', true) IN ('cs', 'travel_ops', 'worker'));

CREATE POLICY ai_threads_worker_compaction ON public.ai_threads
  AS PERMISSIVE FOR UPDATE
  USING (current_setting('app.actor_role', true) = 'worker')
  WITH CHECK (current_setting('app.actor_role', true) = 'worker');

CREATE POLICY ai_threads_traveler_own ON public.ai_threads
  AS PERMISSIVE FOR ALL
  USING (
    current_setting('app.actor_role', true) = 'traveler'
    AND user_id = NULLIF(current_setting('app.current_user_id', true), '')
  )
  WITH CHECK (
    current_setting('app.actor_role', true) = 'traveler'
    AND user_id = NULLIF(current_setting('app.current_user_id', true), '')
    AND visitor_session_hash IS NULL
    AND is_synthetic_fixture = false
  );

CREATE POLICY ai_threads_traveler_claim_select ON public.ai_threads
  AS PERMISSIVE FOR SELECT
  USING (
    current_setting('app.actor_role', true) = 'traveler'
    AND user_id IS NULL
    AND visitor_session_hash = NULLIF(current_setting('app.visitor_session_hash', true), '')
  );

CREATE POLICY ai_threads_traveler_claim ON public.ai_threads
  AS PERMISSIVE FOR UPDATE
  USING (
    current_setting('app.actor_role', true) = 'traveler'
    AND user_id IS NULL
    AND visitor_session_hash = NULLIF(current_setting('app.visitor_session_hash', true), '')
  )
  WITH CHECK (
    current_setting('app.actor_role', true) = 'traveler'
    AND user_id = NULLIF(current_setting('app.current_user_id', true), '')
    AND visitor_session_hash IS NULL
    AND is_synthetic_fixture = false
  );

CREATE POLICY ai_threads_anonymous_own ON public.ai_threads
  AS PERMISSIVE FOR ALL
  USING (
    current_setting('app.actor_role', true) = 'anonymous'
    AND user_id IS NULL
    AND visitor_session_hash = NULLIF(current_setting('app.visitor_session_hash', true), '')
  )
  WITH CHECK (
    current_setting('app.actor_role', true) = 'anonymous'
    AND user_id IS NULL
    AND visitor_session_hash = NULLIF(current_setting('app.visitor_session_hash', true), '')
    AND is_synthetic_fixture = false
  );

DROP POLICY IF EXISTS "ai_messages_staff_worker_all" ON public.ai_messages;
DROP POLICY IF EXISTS "ai_messages_traveler_own" ON public.ai_messages;

CREATE POLICY ai_messages_admin_all ON public.ai_messages
  AS PERMISSIVE FOR ALL
  USING (current_setting('app.actor_role', true) = 'admin')
  WITH CHECK (current_setting('app.actor_role', true) = 'admin');

CREATE POLICY ai_messages_staff_worker_read ON public.ai_messages
  AS PERMISSIVE FOR SELECT
  USING (current_setting('app.actor_role', true) IN ('cs', 'travel_ops', 'worker'));

CREATE POLICY ai_messages_owner_all ON public.ai_messages
  AS PERMISSIVE FOR ALL
  USING (
    (current_setting('app.actor_role', true) = 'traveler' AND EXISTS (
      SELECT 1 FROM public.ai_threads t WHERE t.id = ai_messages.thread_id AND t.user_id = NULLIF(current_setting('app.current_user_id', true), '')
    )) OR
    (current_setting('app.actor_role', true) = 'anonymous' AND EXISTS (
      SELECT 1 FROM public.ai_threads t WHERE t.id = ai_messages.thread_id AND t.user_id IS NULL AND t.visitor_session_hash = NULLIF(current_setting('app.visitor_session_hash', true), '')
    ))
  )
  WITH CHECK (
    (current_setting('app.actor_role', true) = 'traveler' AND EXISTS (
      SELECT 1 FROM public.ai_threads t WHERE t.id = ai_messages.thread_id AND t.user_id = NULLIF(current_setting('app.current_user_id', true), '')
    )) OR
    (current_setting('app.actor_role', true) = 'anonymous' AND EXISTS (
      SELECT 1 FROM public.ai_threads t WHERE t.id = ai_messages.thread_id AND t.user_id IS NULL AND t.visitor_session_hash = NULLIF(current_setting('app.visitor_session_hash', true), '')
    ))
  );

CREATE POLICY ai_planner_states_admin_all ON public.ai_planner_states
  AS PERMISSIVE FOR ALL
  USING (current_setting('app.actor_role', true) = 'admin')
  WITH CHECK (current_setting('app.actor_role', true) = 'admin');

CREATE POLICY ai_planner_states_staff_read ON public.ai_planner_states
  AS PERMISSIVE FOR SELECT
  USING (current_setting('app.actor_role', true) IN ('cs', 'travel_ops', 'worker'));

CREATE POLICY ai_planner_states_owner_all ON public.ai_planner_states
  AS PERMISSIVE FOR ALL
  USING (EXISTS (
    SELECT 1 FROM public.ai_threads t WHERE t.id = ai_planner_states.thread_id AND (
      (current_setting('app.actor_role', true) = 'traveler' AND t.user_id = NULLIF(current_setting('app.current_user_id', true), '')) OR
      (current_setting('app.actor_role', true) = 'anonymous' AND t.user_id IS NULL AND t.visitor_session_hash = NULLIF(current_setting('app.visitor_session_hash', true), ''))
    )
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.ai_threads t WHERE t.id = ai_planner_states.thread_id AND (
      (current_setting('app.actor_role', true) = 'traveler' AND t.user_id = NULLIF(current_setting('app.current_user_id', true), '')) OR
      (current_setting('app.actor_role', true) = 'anonymous' AND t.user_id IS NULL AND t.visitor_session_hash = NULLIF(current_setting('app.visitor_session_hash', true), ''))
    )
  ));

CREATE POLICY ai_avail_intents_owner_all ON public.ai_availability_intents
  AS PERMISSIVE FOR ALL
  USING (
    current_setting('app.actor_role', true) = 'admin' OR EXISTS (
      SELECT 1 FROM public.ai_threads t WHERE t.id = ai_availability_intents.thread_id AND (
        (current_setting('app.actor_role', true) = 'traveler' AND t.user_id = NULLIF(current_setting('app.current_user_id', true), '')) OR
        (current_setting('app.actor_role', true) = 'anonymous' AND t.user_id IS NULL AND t.visitor_session_hash = NULLIF(current_setting('app.visitor_session_hash', true), ''))
      )
    )
  )
  WITH CHECK (
    current_setting('app.actor_role', true) = 'admin' OR EXISTS (
      SELECT 1 FROM public.ai_threads t WHERE t.id = ai_availability_intents.thread_id AND (
        (current_setting('app.actor_role', true) = 'traveler' AND t.user_id = NULLIF(current_setting('app.current_user_id', true), '')) OR
        (current_setting('app.actor_role', true) = 'anonymous' AND t.user_id IS NULL AND t.visitor_session_hash = NULLIF(current_setting('app.visitor_session_hash', true), ''))
      )
    )
  );

DROP POLICY IF EXISTS "ai_tool_audit_logs_staff_worker_all" ON public.ai_tool_audit_logs;
DROP POLICY IF EXISTS "ai_tool_audit_logs_traveler_own" ON public.ai_tool_audit_logs;
DROP POLICY IF EXISTS "ai_tool_audit_logs_anonymous_insert" ON public.ai_tool_audit_logs;

CREATE POLICY ai_tool_audit_logs_staff_read ON public.ai_tool_audit_logs
  AS PERMISSIVE FOR SELECT USING (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'));
CREATE POLICY ai_tool_audit_logs_admin_insert ON public.ai_tool_audit_logs
  AS PERMISSIVE FOR INSERT WITH CHECK (current_setting('app.actor_role', true) IN ('admin', 'worker'));
CREATE POLICY ai_tool_audit_logs_owner_select ON public.ai_tool_audit_logs
  AS PERMISSIVE FOR SELECT USING (EXISTS (
    SELECT 1 FROM public.ai_threads t WHERE t.id = ai_tool_audit_logs.thread_id AND (
      (current_setting('app.actor_role', true) = 'traveler' AND t.user_id = NULLIF(current_setting('app.current_user_id', true), '')) OR
      (current_setting('app.actor_role', true) = 'anonymous' AND t.user_id IS NULL AND t.visitor_session_hash = NULLIF(current_setting('app.visitor_session_hash', true), ''))
    )
  ));
CREATE POLICY ai_tool_audit_logs_owner_insert ON public.ai_tool_audit_logs
  AS PERMISSIVE FOR INSERT WITH CHECK (EXISTS (
    SELECT 1 FROM public.ai_threads t WHERE t.id = ai_tool_audit_logs.thread_id AND (
      (current_setting('app.actor_role', true) = 'traveler' AND t.user_id = NULLIF(current_setting('app.current_user_id', true), '')) OR
      (current_setting('app.actor_role', true) = 'anonymous' AND t.user_id IS NULL AND t.visitor_session_hash = NULLIF(current_setting('app.visitor_session_hash', true), ''))
    )
  ));

CREATE POLICY ai_safety_acks_staff_read ON public.ai_safety_acknowledgments
  AS PERMISSIVE FOR SELECT USING (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'));
CREATE POLICY ai_safety_acks_owner_select ON public.ai_safety_acknowledgments
  AS PERMISSIVE FOR SELECT USING (EXISTS (
    SELECT 1 FROM public.ai_threads t WHERE t.id = ai_safety_acknowledgments.thread_id AND (
      (current_setting('app.actor_role', true) = 'traveler' AND t.user_id = NULLIF(current_setting('app.current_user_id', true), '')) OR
      (current_setting('app.actor_role', true) = 'anonymous' AND t.user_id IS NULL AND t.visitor_session_hash = NULLIF(current_setting('app.visitor_session_hash', true), ''))
    )
  ));
CREATE POLICY ai_safety_acks_owner_insert ON public.ai_safety_acknowledgments
  AS PERMISSIVE FOR INSERT WITH CHECK (EXISTS (
    SELECT 1 FROM public.ai_threads t WHERE t.id = ai_safety_acknowledgments.thread_id AND (
      (current_setting('app.actor_role', true) = 'traveler' AND t.user_id = NULLIF(current_setting('app.current_user_id', true), '')) OR
      (current_setting('app.actor_role', true) = 'anonymous' AND t.user_id IS NULL AND t.visitor_session_hash = NULLIF(current_setting('app.visitor_session_hash', true), ''))
    )
  ));

CREATE POLICY ai_approval_ops_admin_select ON public.ai_approval_operations
  AS PERMISSIVE FOR SELECT USING (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops'));
CREATE POLICY ai_approval_ops_traveler_select ON public.ai_approval_operations
  AS PERMISSIVE FOR SELECT USING (
    current_setting('app.actor_role', true) = 'traveler'
    AND user_id = NULLIF(current_setting('app.current_user_id', true), '')
    AND EXISTS (SELECT 1 FROM public.ai_threads t WHERE t.id = ai_approval_operations.thread_id AND t.user_id = NULLIF(current_setting('app.current_user_id', true), ''))
  );
CREATE POLICY ai_approval_ops_traveler_insert ON public.ai_approval_operations
  AS PERMISSIVE FOR INSERT WITH CHECK (
    current_setting('app.actor_role', true) = 'traveler'
    AND user_id = NULLIF(current_setting('app.current_user_id', true), '')
    AND EXISTS (SELECT 1 FROM public.ai_threads t WHERE t.id = ai_approval_operations.thread_id AND t.user_id = NULLIF(current_setting('app.current_user_id', true), ''))
  );
CREATE POLICY ai_approval_ops_traveler_update ON public.ai_approval_operations
  AS PERMISSIVE FOR UPDATE
  USING (current_setting('app.actor_role', true) = 'traveler' AND user_id = NULLIF(current_setting('app.current_user_id', true), ''))
  WITH CHECK (current_setting('app.actor_role', true) = 'traveler' AND user_id = NULLIF(current_setting('app.current_user_id', true), ''));

CREATE POLICY ai_approval_attempts_admin_select ON public.ai_approval_attempts
  AS PERMISSIVE FOR SELECT USING (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops'));
CREATE POLICY ai_approval_attempts_traveler_select ON public.ai_approval_attempts
  AS PERMISSIVE FOR SELECT USING (
    current_setting('app.actor_role', true) = 'traveler'
    AND EXISTS (SELECT 1 FROM public.ai_approval_operations op WHERE op.id = ai_approval_attempts.approval_operation_id AND op.user_id = NULLIF(current_setting('app.current_user_id', true), ''))
  );
CREATE POLICY ai_approval_attempts_traveler_insert ON public.ai_approval_attempts
  AS PERMISSIVE FOR INSERT WITH CHECK (
    current_setting('app.actor_role', true) = 'traveler'
    AND EXISTS (SELECT 1 FROM public.ai_approval_operations op WHERE op.id = ai_approval_attempts.approval_operation_id AND op.user_id = NULLIF(current_setting('app.current_user_id', true), ''))
  );
CREATE POLICY ai_approval_attempts_traveler_update ON public.ai_approval_attempts
  AS PERMISSIVE FOR UPDATE
  USING (current_setting('app.actor_role', true) = 'traveler' AND EXISTS (SELECT 1 FROM public.ai_approval_operations op WHERE op.id = ai_approval_attempts.approval_operation_id AND op.user_id = NULLIF(current_setting('app.current_user_id', true), '')))
  WITH CHECK (current_setting('app.actor_role', true) = 'traveler' AND EXISTS (SELECT 1 FROM public.ai_approval_operations op WHERE op.id = ai_approval_attempts.approval_operation_id AND op.user_id = NULLIF(current_setting('app.current_user_id', true), '')));

CREATE POLICY ai_esc_conf_staff_read ON public.ai_escalation_confirmations
  AS PERMISSIVE FOR SELECT USING (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'));
CREATE POLICY ai_esc_conf_traveler_own ON public.ai_escalation_confirmations
  AS PERMISSIVE FOR ALL
  USING (current_setting('app.actor_role', true) = 'traveler' AND user_id = NULLIF(current_setting('app.current_user_id', true), ''))
  WITH CHECK (current_setting('app.actor_role', true) = 'traveler' AND user_id = NULLIF(current_setting('app.current_user_id', true), '') AND visitor_session_hash IS NULL);
CREATE POLICY ai_esc_conf_traveler_claim_select ON public.ai_escalation_confirmations
  AS PERMISSIVE FOR SELECT USING (current_setting('app.actor_role', true) = 'traveler' AND user_id IS NULL AND visitor_session_hash = NULLIF(current_setting('app.visitor_session_hash', true), ''));
CREATE POLICY ai_esc_conf_traveler_claim ON public.ai_escalation_confirmations
  AS PERMISSIVE FOR UPDATE
  USING (current_setting('app.actor_role', true) = 'traveler' AND user_id IS NULL AND visitor_session_hash = NULLIF(current_setting('app.visitor_session_hash', true), ''))
  WITH CHECK (current_setting('app.actor_role', true) = 'traveler' AND user_id = NULLIF(current_setting('app.current_user_id', true), '') AND visitor_session_hash IS NULL);
CREATE POLICY ai_esc_conf_anonymous_own ON public.ai_escalation_confirmations
  AS PERMISSIVE FOR ALL
  USING (current_setting('app.actor_role', true) = 'anonymous' AND user_id IS NULL AND visitor_session_hash = NULLIF(current_setting('app.visitor_session_hash', true), ''))
  WITH CHECK (current_setting('app.actor_role', true) = 'anonymous' AND user_id IS NULL AND visitor_session_hash = NULLIF(current_setting('app.visitor_session_hash', true), ''));

CREATE POLICY ai_esc_conf_attempts_staff_read ON public.ai_escalation_confirmation_attempts
  AS PERMISSIVE FOR SELECT USING (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops'));
CREATE POLICY ai_esc_conf_attempts_owner_all ON public.ai_escalation_confirmation_attempts
  AS PERMISSIVE FOR SELECT USING (EXISTS (
    SELECT 1 FROM public.ai_escalation_confirmations c WHERE c.id = ai_escalation_confirmation_attempts.confirmation_id AND (
      (current_setting('app.actor_role', true) = 'traveler' AND c.user_id = NULLIF(current_setting('app.current_user_id', true), '')) OR
      (current_setting('app.actor_role', true) = 'anonymous' AND c.user_id IS NULL AND c.visitor_session_hash = NULLIF(current_setting('app.visitor_session_hash', true), ''))
    )
  ));
CREATE POLICY ai_esc_conf_attempts_owner_insert ON public.ai_escalation_confirmation_attempts
  AS PERMISSIVE FOR INSERT WITH CHECK (EXISTS (
    SELECT 1 FROM public.ai_escalation_confirmations c WHERE c.id = ai_escalation_confirmation_attempts.confirmation_id AND (
      (current_setting('app.actor_role', true) = 'traveler' AND c.user_id = NULLIF(current_setting('app.current_user_id', true), '')) OR
      (current_setting('app.actor_role', true) = 'anonymous' AND c.user_id IS NULL AND c.visitor_session_hash = NULLIF(current_setting('app.visitor_session_hash', true), ''))
    )
  ));

DROP POLICY IF EXISTS "ai_escalations_staff_worker_all" ON public.ai_escalations;
DROP POLICY IF EXISTS "ai_escalations_traveler_own" ON public.ai_escalations;
DROP POLICY IF EXISTS "ai_escalations_anonymous_insert" ON public.ai_escalations;

CREATE POLICY ai_escalations_admin_cs_all ON public.ai_escalations
  AS PERMISSIVE FOR ALL USING (current_setting('app.actor_role', true) IN ('admin', 'cs')) WITH CHECK (current_setting('app.actor_role', true) IN ('admin', 'cs'));
CREATE POLICY ai_escalations_ops_worker_read ON public.ai_escalations
  AS PERMISSIVE FOR SELECT USING (current_setting('app.actor_role', true) IN ('travel_ops', 'worker'));
CREATE POLICY ai_escalations_traveler_select_insert ON public.ai_escalations
  AS PERMISSIVE FOR SELECT USING (current_setting('app.actor_role', true) = 'traveler' AND user_id = NULLIF(current_setting('app.current_user_id', true), ''));
CREATE POLICY ai_escalations_traveler_insert ON public.ai_escalations
  AS PERMISSIVE FOR INSERT WITH CHECK (
    current_setting('app.actor_role', true) = 'traveler' AND user_id = NULLIF(current_setting('app.current_user_id', true), '')
    AND visitor_session_hash IS NULL AND status = 'OPEN'::public.ai_escalation_status AND assigned_cs_id IS NULL AND resolved_at IS NULL
  );
CREATE POLICY ai_escalations_traveler_claim_select ON public.ai_escalations
  AS PERMISSIVE FOR SELECT USING (current_setting('app.actor_role', true) = 'traveler' AND user_id IS NULL AND visitor_session_hash = NULLIF(current_setting('app.visitor_session_hash', true), ''));
CREATE POLICY ai_escalations_traveler_claim ON public.ai_escalations
  AS PERMISSIVE FOR UPDATE
  USING (current_setting('app.actor_role', true) = 'traveler' AND user_id IS NULL AND visitor_session_hash = NULLIF(current_setting('app.visitor_session_hash', true), ''))
  WITH CHECK (current_setting('app.actor_role', true) = 'traveler' AND user_id = NULLIF(current_setting('app.current_user_id', true), '') AND visitor_session_hash IS NULL);
CREATE POLICY ai_escalations_anonymous_select ON public.ai_escalations
  AS PERMISSIVE FOR SELECT USING (current_setting('app.actor_role', true) = 'anonymous' AND user_id IS NULL AND visitor_session_hash = NULLIF(current_setting('app.visitor_session_hash', true), ''));
CREATE POLICY ai_escalations_anonymous_insert ON public.ai_escalations
  AS PERMISSIVE FOR INSERT WITH CHECK (
    current_setting('app.actor_role', true) = 'anonymous' AND user_id IS NULL AND visitor_session_hash = NULLIF(current_setting('app.visitor_session_hash', true), '')
    AND status = 'OPEN'::public.ai_escalation_status AND assigned_cs_id IS NULL AND resolved_at IS NULL
  );

CREATE POLICY ai_knowledge_chunks_public_read ON public.ai_knowledge_chunks
  AS PERMISSIVE FOR SELECT USING (
    current_setting('app.actor_role', true) IN ('anonymous', 'traveler', 'supplier', 'cs')
    AND editorial_status = 'approved' AND superseded_at IS NULL AND embedding_status = 'ready'
  );
CREATE POLICY ai_knowledge_chunks_ops_worker_all ON public.ai_knowledge_chunks
  AS PERMISSIVE FOR ALL USING (current_setting('app.actor_role', true) IN ('admin', 'travel_ops', 'worker')) WITH CHECK (current_setting('app.actor_role', true) IN ('admin', 'travel_ops', 'worker'));

-- 13. SECURITY DEFINER Functions (owned by ai_usage_definer, pg_temp explicitly last)
CREATE OR REPLACE FUNCTION public.store_approval_canonical_args(
  p_approval_operation_id uuid,
  p_user_id text,
  p_canonical_args_json jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_op public.ai_approval_operations%ROWTYPE;
BEGIN
  IF p_approval_operation_id IS NULL OR p_user_id IS NULL OR p_user_id = '' OR p_canonical_args_json IS NULL THEN
    RAISE EXCEPTION 'INVALID_APPROVAL_PAYLOAD_INPUT';
  END IF;
  SELECT * INTO v_op FROM public.ai_approval_operations
  WHERE id = p_approval_operation_id AND user_id = p_user_id
    AND user_id = NULLIF(pg_catalog.current_setting('app.current_user_id', true), '')
    AND decision_status = 'pending'::public.ai_approval_decision_status;
  IF NOT FOUND THEN RAISE EXCEPTION 'APPROVAL_PAYLOAD_UNAUTHORIZED_OR_DECIDED'; END IF;
  INSERT INTO public.ai_approval_private_payloads (approval_operation_id, canonical_args_json)
  VALUES (p_approval_operation_id, p_canonical_args_json) ON CONFLICT (approval_operation_id) DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_approval_canonical_args(
  p_approval_operation_id uuid,
  p_user_id text,
  p_lease_token uuid
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_payload jsonb;
BEGIN
  IF p_approval_operation_id IS NULL OR p_user_id IS NULL OR p_user_id = '' OR p_lease_token IS NULL THEN
    RAISE EXCEPTION 'INVALID_APPROVAL_LEASE_INPUT';
  END IF;
  SELECT p.canonical_args_json INTO v_payload
  FROM public.ai_approval_private_payloads p
  INNER JOIN public.ai_approval_operations op ON op.id = p.approval_operation_id
  WHERE op.id = p_approval_operation_id AND op.user_id = p_user_id
    AND op.user_id = NULLIF(pg_catalog.current_setting('app.current_user_id', true), '')
    AND op.decision_status = 'approved'::public.ai_approval_decision_status
    AND op.execution_status = 'running'::public.ai_approval_execution_status
    AND op.execution_lease_token = p_lease_token
    AND op.execution_lease_expires_at > pg_catalog.clock_timestamp()
    AND op.rate_limit_admitted_at IS NOT NULL;
  IF v_payload IS NULL THEN RAISE EXCEPTION 'APPROVAL_LEASE_INVALID_OR_EXPIRED'; END IF;
  RETURN v_payload;
END;
$$;

CREATE OR REPLACE FUNCTION public.reserve_pdf_budget(
  p_owner_key text,
  p_idempotency_key text,
  p_request_fingerprint text
) RETURNS TABLE(
  allowed boolean, reason text, reservation_id uuid, fencing_generation integer,
  reserved_ms integer, breaker_open_until timestamptz, retry_after_sec integer
) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_cfg public.ai_quota_config%ROWTYPE;
  v_cb public.ai_pdf_circuit_state%ROWTYPE;
  v_existing public.ai_pdf_reservations%ROWTYPE;
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_utc_date date := (v_now AT TIME ZONE 'UTC')::date;
  v_utc_month text := pg_catalog.to_char(v_now AT TIME ZONE 'UTC', 'YYYY-MM');
  v_daily_total bigint;
  v_monthly_total bigint;
  v_new_id uuid;
  v_retry_sec integer;
BEGIN
  IF p_owner_key IS NULL OR pg_catalog.char_length(p_owner_key) = 0 OR
     p_idempotency_key IS NULL OR pg_catalog.char_length(p_idempotency_key) NOT BETWEEN 1 AND 128 OR
     p_request_fingerprint IS NULL OR p_request_fingerprint !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'INVALID_PDF_RESERVATION_ARGS';
  END IF;
  SELECT * INTO v_cfg FROM public.ai_quota_config WHERE id = 1;
  SELECT * INTO v_cb FROM public.ai_pdf_circuit_state WHERE id = 1 FOR UPDATE;
  SELECT * INTO v_existing FROM public.ai_pdf_reservations
  WHERE owner_key = p_owner_key AND idempotency_key = p_idempotency_key FOR UPDATE;
  IF FOUND THEN
    IF v_existing.request_fingerprint <> p_request_fingerprint THEN
      RETURN QUERY SELECT false, 'IDEMPOTENCY_KEY_CONFLICT'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::timestamptz, NULL::integer; RETURN;
    END IF;
    IF v_existing.status = 'reserved'::public.ai_pdf_reservation_status AND v_existing.lease_expires_at > v_now THEN
      RETURN QUERY SELECT false, 'RESERVATION_IN_PROGRESS'::text, v_existing.id, v_existing.fencing_generation, v_existing.reserved_ms, NULL::timestamptz, 1; RETURN;
    END IF;
    RETURN QUERY SELECT false, 'RESERVATION_ALREADY_TERMINAL_' || v_existing.status::text, v_existing.id, v_existing.fencing_generation, v_existing.reserved_ms, NULL::timestamptz, NULL::integer; RETURN;
  END IF;
  IF v_cb.breaker_open_until IS NOT NULL AND v_cb.breaker_open_until > v_now THEN
    v_retry_sec := GREATEST(1, pg_catalog.ceil(EXTRACT(EPOCH FROM (v_cb.breaker_open_until - v_now)))::integer);
    RETURN QUERY SELECT false, 'PDF_CIRCUIT_OPEN'::text, NULL::uuid, NULL::integer, NULL::integer, v_cb.breaker_open_until, v_retry_sec; RETURN;
  END IF;
  IF v_cb.last_reserved_at IS NOT NULL AND v_now < (v_cb.last_reserved_at + (v_cfg.pdf_account_rate_interval_ms * interval '1 millisecond')) THEN
    v_retry_sec := GREATEST(1, pg_catalog.ceil(EXTRACT(EPOCH FROM ((v_cb.last_reserved_at + (v_cfg.pdf_account_rate_interval_ms * interval '1 millisecond')) - v_now)))::integer);
    RETURN QUERY SELECT false, 'PDF_ACCOUNT_RATE_LIMITED'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::timestamptz, v_retry_sec; RETURN;
  END IF;
  INSERT INTO public.ai_daily_usage (usage_date) VALUES (v_utc_date) ON CONFLICT (usage_date) DO NOTHING;
  INSERT INTO public.ai_monthly_usage (usage_month) VALUES (v_utc_month) ON CONFLICT (usage_month) DO NOTHING;
  SELECT (pdf_ms_used + pdf_ms_reserved + pdf_uncertain_ms) INTO v_daily_total FROM public.ai_daily_usage WHERE usage_date = v_utc_date FOR UPDATE;
  SELECT (pdf_ms_used + pdf_ms_reserved + pdf_uncertain_ms) INTO v_monthly_total FROM public.ai_monthly_usage WHERE usage_month = v_utc_month FOR UPDATE;
  IF v_daily_total + v_cfg.pdf_reserve_ms > v_cfg.pdf_daily_ms_cap THEN
    RETURN QUERY SELECT false, 'PDF_DAILY_BUDGET_EXHAUSTED'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::timestamptz, NULL::integer; RETURN;
  END IF;
  IF v_monthly_total + v_cfg.pdf_reserve_ms > v_cfg.pdf_monthly_ms_cap THEN
    RETURN QUERY SELECT false, 'PDF_MONTHLY_BUDGET_EXHAUSTED'::text, NULL::uuid, NULL::integer, NULL::integer, NULL::timestamptz, NULL::integer; RETURN;
  END IF;
  UPDATE public.ai_daily_usage SET pdf_ms_reserved = pdf_ms_reserved + v_cfg.pdf_reserve_ms WHERE usage_date = v_utc_date;
  UPDATE public.ai_monthly_usage SET pdf_ms_reserved = pdf_ms_reserved + v_cfg.pdf_reserve_ms WHERE usage_month = v_utc_month;
  UPDATE public.ai_pdf_circuit_state SET last_reserved_at = v_now WHERE id = 1;
  INSERT INTO public.ai_pdf_reservations (
    owner_key, idempotency_key, request_fingerprint, usage_date_utc, usage_month_utc,
    reserved_ms, status, fencing_generation, lease_expires_at
  ) VALUES (
    p_owner_key, p_idempotency_key, p_request_fingerprint, v_utc_date, v_utc_month,
    v_cfg.pdf_reserve_ms, 'reserved'::public.ai_pdf_reservation_status, 1,
    v_now + (v_cfg.pdf_reserve_ttl_ms * interval '1 millisecond')
  ) RETURNING id INTO v_new_id;
  RETURN QUERY SELECT true, 'RESERVED'::text, v_new_id, 1, v_cfg.pdf_reserve_ms, NULL::timestamptz, NULL::integer;
END;
$$;

CREATE OR REPLACE FUNCTION public.settle_pdf_budget(
  p_reservation_id uuid, p_fencing_generation integer, p_actual_ms integer,
  p_outcome text, p_last_error text DEFAULT NULL
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_res public.ai_pdf_reservations%ROWTYPE;
  v_cfg public.ai_quota_config%ROWTYPE;
  v_cb public.ai_pdf_circuit_state%ROWTYPE;
  v_now timestamptz := pg_catalog.clock_timestamp();
BEGIN
  IF p_reservation_id IS NULL OR p_fencing_generation IS NULL OR p_fencing_generation < 1 OR p_outcome NOT IN ('settled', 'released', 'uncertain') THEN
    RAISE EXCEPTION 'INVALID_SETTLE_PDF_ARGS';
  END IF;
  IF p_outcome = 'settled' AND (p_actual_ms IS NULL OR p_actual_ms < 0 OR p_actual_ms > 600000) THEN
    RAISE EXCEPTION 'INVALID_ACTUAL_MS';
  END IF;
  SELECT * INTO v_cfg FROM public.ai_quota_config WHERE id = 1;
  SELECT * INTO v_cb FROM public.ai_pdf_circuit_state WHERE id = 1 FOR UPDATE;
  SELECT * INTO v_res FROM public.ai_pdf_reservations WHERE id = p_reservation_id FOR UPDATE;
  IF NOT FOUND OR v_res.fencing_generation <> p_fencing_generation OR v_res.status <> 'reserved'::public.ai_pdf_reservation_status THEN
    RETURN false;
  END IF;
  PERFORM 1 FROM public.ai_monthly_usage WHERE usage_month = v_res.usage_month_utc FOR UPDATE;
  PERFORM 1 FROM public.ai_daily_usage WHERE usage_date = v_res.usage_date_utc FOR UPDATE;
  IF p_outcome = 'settled' THEN
    UPDATE public.ai_monthly_usage SET pdf_ms_reserved = GREATEST(0, pdf_ms_reserved - v_res.reserved_ms), pdf_ms_used = pdf_ms_used + p_actual_ms WHERE usage_month = v_res.usage_month_utc;
    UPDATE public.ai_daily_usage SET pdf_ms_reserved = GREATEST(0, pdf_ms_reserved - v_res.reserved_ms), pdf_ms_used = pdf_ms_used + p_actual_ms WHERE usage_date = v_res.usage_date_utc;
    UPDATE public.ai_pdf_circuit_state SET failure_count = 0 WHERE id = 1;
  ELSIF p_outcome = 'released' THEN
    UPDATE public.ai_monthly_usage SET pdf_ms_reserved = GREATEST(0, pdf_ms_reserved - v_res.reserved_ms) WHERE usage_month = v_res.usage_month_utc;
    UPDATE public.ai_daily_usage SET pdf_ms_reserved = GREATEST(0, pdf_ms_reserved - v_res.reserved_ms) WHERE usage_date = v_res.usage_date_utc;
  ELSE
    UPDATE public.ai_monthly_usage SET pdf_ms_reserved = GREATEST(0, pdf_ms_reserved - v_res.reserved_ms), pdf_uncertain_ms = pdf_uncertain_ms + v_res.reserved_ms WHERE usage_month = v_res.usage_month_utc;
    UPDATE public.ai_daily_usage SET pdf_ms_reserved = GREATEST(0, pdf_ms_reserved - v_res.reserved_ms), pdf_uncertain_ms = pdf_uncertain_ms + v_res.reserved_ms WHERE usage_date = v_res.usage_date_utc;
    IF v_cb.window_started_at + (v_cfg.pdf_breaker_window_sec * interval '1 second') < v_now THEN
      UPDATE public.ai_pdf_circuit_state SET failure_count = 1, window_started_at = v_now,
        breaker_open_until = CASE WHEN 1 >= v_cfg.pdf_breaker_threshold THEN v_now + (v_cfg.pdf_breaker_open_sec * interval '1 second') ELSE NULL END WHERE id = 1;
    ELSE
      UPDATE public.ai_pdf_circuit_state SET failure_count = failure_count + 1,
        breaker_open_until = CASE WHEN failure_count + 1 >= v_cfg.pdf_breaker_threshold THEN v_now + (v_cfg.pdf_breaker_open_sec * interval '1 second') ELSE breaker_open_until END WHERE id = 1;
    END IF;
  END IF;
  UPDATE public.ai_pdf_reservations SET status = p_outcome::public.ai_pdf_reservation_status,
    actual_ms = CASE WHEN p_outcome = 'settled' THEN p_actual_ms ELSE NULL END,
    fencing_generation = fencing_generation + 1, last_error = pg_catalog.left(p_last_error, 500), settled_at = v_now WHERE id = p_reservation_id;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.reap_stale_pdf_reservations()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_rec RECORD; v_count integer := 0; v_now timestamptz := pg_catalog.clock_timestamp();
BEGIN
  PERFORM 1 FROM public.ai_pdf_circuit_state WHERE id = 1 FOR UPDATE;
  FOR v_rec IN SELECT id, usage_date_utc, usage_month_utc, reserved_ms FROM public.ai_pdf_reservations
    WHERE status = 'reserved'::public.ai_pdf_reservation_status AND lease_expires_at < v_now FOR UPDATE SKIP LOCKED
  LOOP
    PERFORM 1 FROM public.ai_monthly_usage WHERE usage_month = v_rec.usage_month_utc FOR UPDATE;
    PERFORM 1 FROM public.ai_daily_usage WHERE usage_date = v_rec.usage_date_utc FOR UPDATE;
    UPDATE public.ai_monthly_usage SET pdf_ms_reserved = GREATEST(0, pdf_ms_reserved - v_rec.reserved_ms), pdf_uncertain_ms = pdf_uncertain_ms + v_rec.reserved_ms WHERE usage_month = v_rec.usage_month_utc;
    UPDATE public.ai_daily_usage SET pdf_ms_reserved = GREATEST(0, pdf_ms_reserved - v_rec.reserved_ms), pdf_uncertain_ms = pdf_uncertain_ms + v_rec.reserved_ms WHERE usage_date = v_rec.usage_date_utc;
    UPDATE public.ai_pdf_reservations SET status = 'uncertain'::public.ai_pdf_reservation_status, fencing_generation = fencing_generation + 1, last_error = 'LEASE_EXPIRED_REAPED', settled_at = v_now WHERE id = v_rec.id;
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_ai_daily_usage(p_usage_date date)
RETURNS TABLE(cf_neurons_estimated integer, cf_request_count integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_usage_date IS NULL THEN RAISE EXCEPTION 'INVALID_USAGE_DATE'; END IF;
  RETURN QUERY SELECT COALESCE(u.cf_neurons_estimated, 0), COALESCE(u.cf_request_count, 0)
  FROM (SELECT 1) s LEFT JOIN public.ai_daily_usage u ON u.usage_date = p_usage_date;
END;
$$;

CREATE OR REPLACE FUNCTION public.increment_ai_neuron_usage(p_usage_date date, p_neurons_delta integer, p_requests_delta integer)
RETURNS TABLE(allowed boolean, cf_neurons_estimated integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_cfg public.ai_quota_config%ROWTYPE; v_current integer; v_soft_cap integer;
BEGIN
  IF p_usage_date IS NULL OR p_neurons_delta IS NULL OR p_requests_delta IS NULL OR
     p_neurons_delta < 0 OR p_neurons_delta > 10000 OR p_requests_delta < 0 OR p_requests_delta > 100 THEN
    RAISE EXCEPTION 'INVALID_NEURON_USAGE_DELTA';
  END IF;
  SELECT * INTO v_cfg FROM public.ai_quota_config WHERE id = 1;
  v_soft_cap := (v_cfg.cf_neurons_daily_cap * 80) / 100;
  INSERT INTO public.ai_daily_usage (usage_date) VALUES (p_usage_date) ON CONFLICT (usage_date) DO NOTHING;
  SELECT u.cf_neurons_estimated INTO v_current FROM public.ai_daily_usage u WHERE u.usage_date = p_usage_date FOR UPDATE;
  IF v_current + p_neurons_delta > v_soft_cap THEN RETURN QUERY SELECT false, v_current; RETURN; END IF;
  UPDATE public.ai_daily_usage u SET cf_neurons_estimated = u.cf_neurons_estimated + p_neurons_delta, cf_request_count = u.cf_request_count + p_requests_delta
  WHERE u.usage_date = p_usage_date RETURNING u.cf_neurons_estimated INTO v_current;
  RETURN QUERY SELECT true, v_current;
END;
$$;

ALTER FUNCTION public.store_approval_canonical_args(uuid, text, jsonb) OWNER TO ai_usage_definer;
ALTER FUNCTION public.get_approval_canonical_args(uuid, text, uuid) OWNER TO ai_usage_definer;
ALTER FUNCTION public.reserve_pdf_budget(text, text, text) OWNER TO ai_usage_definer;
ALTER FUNCTION public.settle_pdf_budget(uuid, integer, integer, text, text) OWNER TO ai_usage_definer;
ALTER FUNCTION public.reap_stale_pdf_reservations() OWNER TO ai_usage_definer;
ALTER FUNCTION public.get_ai_daily_usage(date) OWNER TO ai_usage_definer;
ALTER FUNCTION public.increment_ai_neuron_usage(date, integer, integer) OWNER TO ai_usage_definer;

REVOKE ALL ON FUNCTION public.store_approval_canonical_args(uuid, text, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_approval_canonical_args(uuid, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reserve_pdf_budget(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.settle_pdf_budget(uuid, integer, integer, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reap_stale_pdf_reservations() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_ai_daily_usage(date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.increment_ai_neuron_usage(date, integer, integer) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.store_approval_canonical_args(uuid, text, jsonb) TO app_runtime;
GRANT EXECUTE ON FUNCTION public.get_approval_canonical_args(uuid, text, uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION public.reserve_pdf_budget(text, text, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION public.settle_pdf_budget(uuid, integer, integer, text, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION public.reap_stale_pdf_reservations() TO app_runtime;
GRANT EXECUTE ON FUNCTION public.get_ai_daily_usage(date) TO app_runtime;
GRANT EXECUTE ON FUNCTION public.increment_ai_neuron_usage(date, integer, integer) TO app_runtime;
```

### 15.3 `0010_curated_route_corridors.sql` (Optional Gate #4)

```sql
CREATE TABLE public.curated_route_corridors (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  origin_hub_code text NOT NULL REFERENCES public.transit_hubs(code) ON DELETE RESTRICT,
  destination_region_slug text NOT NULL REFERENCES public.regions(slug) ON DELETE RESTRICT,
  drive_hours numeric(4, 2) NOT NULL CHECK (drive_hours >= 0),
  requires_h_minus_1 boolean NOT NULL DEFAULT false,
  notes text,
  editorial_status public.ai_editorial_status NOT NULL DEFAULT 'pending',
  verified_at timestamptz,
  expires_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT curated_route_corridors_uq UNIQUE (origin_hub_code, destination_region_slug)
);
```

---

## 16. Complete RLS Matrix, Role Separation & `SECURITY DEFINER` Functions (`DB-RLS-01`)

### 16.1 Trust Boundary & Role Separation

* `app_runtime` is `NOSUPERUSER NOBYPASSRLS` and is NOT a member of `ai_usage_definer` or `app_migrator`.
* All RLS policies use `NULLIF(current_setting('app.current_user_id', true), '')` and `NULLIF(current_setting('app.visitor_session_hash', true), '')`.
* [withTenantContext](../../packages/db/src/index.ts) adds `visitorSessionHash?: string | null` and executes `set_config('app.visitor_session_hash', ctx.visitorSessionHash ?? '', true)` so pooled connections always reset transaction-local GUCs cleanly when `null`.
* **Claim-Visibility Requirement (Verified in PG 18.7):** An `UPDATE ... WHERE id = $1 AND user_id IS NULL` under `actor_role = 'traveler'` requires BOTH `FOR SELECT` and `FOR UPDATE` policies permitting `user_id IS NULL AND visitor_session_hash = NULLIF(...)` on `ai_threads`, `ai_escalation_confirmations`, and `ai_escalations`.

| Table | `FORCE RLS` | `traveler` | `anonymous` | `cs` | `travel_ops` | `worker` | `admin` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `ai_threads` | Yes | Own `ALL` + Claim `SELECT/UPDATE` | Own `ALL` (`user_id IS NULL`) | `SELECT` | `SELECT` | `SELECT` + `UPDATE` (compaction) | `ALL` |
| `ai_messages`, `ai_planner_states`, `ai_availability_intents` | Yes | Own `ALL` via `ai_threads` | Own `ALL` via `ai_threads` | `SELECT` | `SELECT` | `SELECT` | `ALL` |
| `ai_safety_acknowledgments`, `ai_tool_audit_logs` | Yes | `SELECT`/`INSERT` (append-only, no `UPDATE`/`DELETE`) | `SELECT`/`INSERT` (no `UPDATE`/`DELETE`) | `SELECT` | `SELECT` | `SELECT` (+ `INSERT` audit) | `SELECT`/`INSERT` |
| `ai_approval_operations`, `ai_approval_attempts` | Yes | Own `SELECT`/`INSERT`/`UPDATE` (no `DELETE`) | **Denied** | `SELECT` | `SELECT` | **Denied** | `SELECT` |
| `ai_approval_private_payloads` | Yes | **Denied** (`REVOKE ALL`) | **Denied** | **Denied** | **Denied** | **Denied** | **Denied** (`ai_usage_definer` RPC only) |
| `ai_escalation_confirmations`, `ai_escalation_confirmation_attempts` | Yes | Own `ALL` + Claim `SELECT/UPDATE` | Own `ALL` (`user_id IS NULL`) | `SELECT` | `SELECT` | `SELECT` | `SELECT` |
| `ai_escalations` | Yes | Own `SELECT`/`INSERT` (`status='OPEN'`) + Claim `SELECT/UPDATE` | Own `SELECT`/`INSERT` (`status='OPEN'`) | `ALL` | `SELECT` | `SELECT` | `ALL` |
| `ai_quota_config`, `ai_pdf_circuit_state`, `ai_monthly_usage`, `ai_daily_usage`, `ai_pdf_reservations` | Yes | **Denied** (`REVOKE ALL`) | **Denied** | **Denied** | **Denied** | **Denied** | **Denied** (`ai_usage_definer` RPC only) |
| `ai_knowledge_chunks` | Yes | `SELECT` (`approved` & `ready` & non-superseded) | `SELECT` (same) | `SELECT` (same) | `ALL` | `ALL` | `ALL` |
| `provinces`, `regions`, `transit_hubs`, `experiences` | No (app-layer `status='active'` filter) | `SELECT` (`active`/public) | `SELECT` (`active`/public) | `SELECT` | `ALL` | `SELECT` | `ALL` |
| `curated_route_corridors` (`0010`) | Yes | `SELECT` (`approved` & unexpired) | `SELECT` (same) | `SELECT` | `ALL` | `ALL` | `ALL` |

### 16.2 `SECURITY DEFINER` Function Security Configuration

Every definer function (`store_approval_canonical_args`, `get_approval_canonical_args`, `reserve_pdf_budget`, `settle_pdf_budget`, `reap_stale_pdf_reservations`, `get_ai_daily_usage`, `increment_ai_neuron_usage`):
* Owned by `ai_usage_definer` (`NOLOGIN NOSUPERUSER NOBYPASSRLS`).
* `SET search_path = pg_catalog, public, pg_temp` (`pg_temp` explicitly last), all objects schema-qualified.
* `REVOKE ALL ON FUNCTION ... FROM PUBLIC; GRANT EXECUTE ON FUNCTION ... TO app_runtime;`
* Strict argument validation (rejects `NULL`, negative numbers, integer overflow, invalid regex/enum values).
* Zero caller-supplied quota caps, ceilings, account intervals, usage dates, or fencing generations.

---

## 17. SSE and Hydration Security (`SEC-SSE-01`)

`sanitizeConciergeSseStream` replaces `scrubAiStream` ([pii-scrubber.ts](../../packages/domain/src/ai-guardrails/pii-scrubber.ts)) as a **fail-closed allowlist** over all 31 `@ag-ui/core@1.0.0` `EventType` values:
* **Allowlisted Lifecycle/Text:** `RUN_STARTED`, `RUN_FINISHED`, `STEP_STARTED`, `STEP_FINISHED`, `TEXT_MESSAGE_START`, `TEXT_MESSAGE_END`, `TOOL_CALL_START` (IDs/names/`finishReason` only; strip `metadata`/`rawEvent`). `TEXT_MESSAGE_CONTENT`, `TEXT_MESSAGE_CHUNK` scrubbed via `createStreamingPiiScrubber` (`96`-char holdback, flushed on end/close).
* **Tool Args/Results:** `TOOL_CALL_ARGS`, `TOOL_CALL_CHUNK` for `create_booking_request`, `request_human_assistance`, or unknown `toolCallId` emit `delta: '{"redacted":true}'` on chunk 1 and drop subsequent chunks; read-only tools scrub per-`toolCallId`. `TOOL_CALL_END` strips `input`/`args`/`metadata`, allowlist-projects `create_booking_request`/`request_human_assistance` results, and scrubs read-only `output`/`result`. `TOOL_CALL_RESULT` scrubs `content` and strips stack traces.
* **Exact `CUSTOM` Allowlist:** `ensu:approval_requested` (`ApprovalOperationDtoSchema.parse`), `ensu:escalation_requested` (`EscalationConfirmationDtoSchema.parse`), `ensu:planner_updated` (`PlannerStateDtoSchema.parse`), `ensu:availability_intent_required` (`AvailabilityIntentPromptDtoSchema.parse`). Any `CUSTOM` event failing strict `.parse()` or outside the 4 names is dropped.
* **Errors & Dropped Types:** `RUN_ERROR` mapped to allowlisted `{ code, message }`; `RAW`, `STATE_*`, `ACTIVITY_*`, `MESSAGES_SNAPSHOT`, `REASONING_*`, `SUBAGENT_*`, and unknown types dropped and logged (count/type only).
* **Hydration:** `GET /api/concierge/thread` returns strict DTOs only — `canonical_args_json` is unreachable by `app_runtime` outside active-lease `Tx 2`.

---

## 18. Planner State, Canonical Hashing & Safety Acknowledgments (`SAFE-ACK-01`)

* `stateRevision` increments on every `PATCH /api/concierge/planner-state` (`expectedRevision` CAS). `planRevision` increments only when `draftItineraryJson` or safety-relevant preferences (`paxCount`, `travelProfile`, `familyProfile`, `serviceDates`) change.
* **Canonical `planHash` (`v1`):** SHA-256 over canonical JSON (§13.1) of `{ schemaVersion: 'v1', stops: [{ destinationSlug, experienceId, serviceDate, estimatedDriveHours, routeStatus, routeEstimateVersion }], serviceDates, paxCount, travelProfile, familyProfile, safetyRecordVersions, emergencyFreezeStates, safetyPolicyVersion, requiredPermitStates }`.
* **Safety Enforcement:** Runs on generation, refinement, persistence, free PDF export, booking approval `Tx 2`, and direct non-AI booking paths using DB-derived safety status. `safety_record_version` in `UNIQUE (thread_id, plan_hash, plan_revision, warning_code, stop_slug, safety_record_version)` permits fresh acknowledgment after a safety version bump while blocking acknowledgment overrides on closed, unknown, or emergency-frozen destinations (`422 SAFETY_BLOCKED`).

---

## 19. Sumatra Safety, Mentawai H-1 & `RoadRoutingProvider` (`ROUTE-H1-01`)

* **Sumatra Rules (WIB `Asia/Jakarta`):** Gunung Marapi permanently blocked; Pacu Jawi valid Saturdays WIB only; Mentawai max 8 pax + Dewan Adat + Syahbandar permit + **Padang H-1 staging** (`serviceDate === subtractDaysWib(S, 1)`); Family max `4.5` hours/day driving; Orangutan biosecurity; BMKG/Syahbandar emergency freeze.
* **Mentawai Ferry Cutoff Gap:** Date-only `S-1` validation is supported by current schema; ferry departure/check-in cutoff compliance remains **`[Requires Approval]` / `[Blocked]` (Gate #5)** until authoritative ferry schedule data is onboarded; itineraries without verified ferry times are labeled unverified.
* **`RoadRoutingProvider` (Gate #4):** Option A (external verified routing API with TTL cache) vs Option B (`0010_curated_route_corridors.sql`). Missing/stale route results fail closed for family `4.5h/day` safety enforcement and never fall back to `ST_Distance`.

---

## 20. RAG, Editorial Workflow & Thread Compaction

* **Hybrid RAG Math (`rag-retrieval.ts` `[Tested]`):**
  * `SET LOCAL hnsw.ef_search = 64;`
  * Vector candidates (`LIMIT 40`): `cosSim = GREATEST(0.0, LEAST(1.0, 1.0 - (embedding <=> $qVec::vector(1024))))`
  * FTS candidates (`LIMIT 40`): `ftsNorm = ftsRank / (1.0 + ftsRank)` where `ftsRank = ts_rank_cd(fts_tsv, websearch_to_tsquery('simple', $q))` (`0.0` if unmatched)
  * `FULL OUTER JOIN` fusion: `hybridScore = 0.65 * COALESCE(cosSim, 0.0) + 0.35 * COALESCE(ftsNorm, 0.0)`, ordered `hybridScore DESC, content_verified_at DESC, id ASC LIMIT 8` (`<= 2000` tokens).
  * Filtered by `editorial_status = 'approved' AND superseded_at IS NULL AND embedding_status = 'ready'`.
* **Zero-Embedding Repair (`rag-sync.ts`):** `rag-sync.ts` must never insert `ZERO_EMBEDDING_1024` as `'ready'`; computes `content_sha256` from canonicalized source text and uses `ON CONFLICT (locale, source_type, source_id) DO UPDATE` to repair rows where `embedding_status != 'ready'` OR `content_sha256 IS DISTINCT FROM EXCLUDED.content_sha256` (avoiding non-existent `updated_at` columns on `experiences`/`regions`/`itinerary_products`).
* **CAS Compaction (`apps/worker`):** Triggered when completed uncompacted turns `> 12`; acquires `compaction_status = 'running', compaction_lease_expires_at = clock_timestamp() + 60s` (`FOR UPDATE SKIP LOCKED`), compacts only `status = 'completed'` turns older than the recent 12 turns (never touching active/pending turns), and commits via atomic CAS (`WHERE id = $threadId AND summary_revision = $expected`) bumping `summary_revision` and `compacted_through_message_id`. `POST /api/concierge` reads `summary_text` snapshot without waiting on worker compaction.
* **Class 4 Restriction:** Real traveler query embeddings, reranking, and compaction remain **`[Blocked]`** until Gate #3 (Workers AI DPA) and Gates #1–#2 pass. Pre-Gate #3 Class 3 FAQ uses FTS-only retrieval.

---

## 21. Cloudflare PDF Reservation, Billing & Delivery (`PDF-METER-01`)

* **Endpoint & Billing Ceiling Uncertainty (`[Blocked]` on `T-PRB-02`):** Docs show `/browser-run/pdf` vs API reference `/browser-rendering/pdf` (`cloudflare-pdf/index.ts:23`); `cacheTTL=0` and provider-side abort billing cutoff are unverified without `T-PRB-02`. Live personalized PDF remains **`[Blocked]`** until Gate #3 & `T-PRB-02` verify exact endpoint, `cacheTTL=0`, `X-Browser-Ms-Used`, and timeout ceiling.
* **HTML Builder & Reaper Cadence:** Server builds deterministic self-contained HTML via `renderItineraryPlanHtml(plannerState, acknowledgments)` (`<= 262144` bytes; returns `400 NO_ACTIVE_DRAFT` if `draft_itinerary_json IS NULL`, `422 PDF_TOO_COMPLEX` if `> 262144` bytes). `reap_stale_pdf_reservations()` runs every `60s` via `pgboss` cron worker (`apps/worker`).
* **Ledger, Canonical Lock Order (`ai_pdf_circuit_state -> ai_pdf_reservations -> ai_monthly_usage -> ai_daily_usage`) & Fencing (`ai_pdf_reservations` + `ai_pdf_circuit_state`):**
  1. `reserve_pdf_budget(owner_key, idempotency_key, request_fingerprint)` locks `ai_pdf_circuit_state (id = 1) FOR UPDATE`, enforces breaker & `CF_PDF_ACCOUNT_RATE` globally across processes/VPS instances, enforces `ai_quota_config` daily/monthly caps against `used + reserved + uncertain` in UTC, inserts `'reserved'` row (`fencing_generation = 1`, `lease_expires_at = now() + 60s`).
  2. Streamed fetch (`AbortSignal.timeout(25000)`, aborts if `Content-Type !== 'application/pdf'` or bytes `> 10 MB`).
  3. **Settlement:** Once headers arrive with `X-Browser-Ms-Used`, even a mid-stream abort settles as `'settled'` with `X-Browser-Ms-Used` (or `'uncertain'` if header absent). `'released'` is only for pre-execution/4xx failures with zero browser execution. Late responses with stale `fencing_generation` return `false`.
  4. `reap_stale_pdf_reservations()` marks expired `'reserved'` rows as `'uncertain'` anchored to stored `usage_date_utc`/`usage_month_utc` and bumps `fencing_generation` (never frees uncertain budget!).
* **No-R2 Delivery Loss Rule:** If rendering succeeded (`X-Browser-Ms-Used` settled) but client socket dropped (`render_succeeded_delivery_unknown`), no R2 artifact exists; repeating the same `idempotency_key` returns `409 PDF_DELIVERY_INTERRUPTED_USE_NEW_KEY` rather than silently double-billing.

---

## 22. API & Strict Zod DTO Contracts

All DTOs prohibit `Record<string, unknown>` for security-critical fields:

```ts
export const MessageDtoSchema = z.object({
  id: z.string().uuid(),
  turnId: z.string().min(1),
  role: z.enum(['user', 'assistant', 'tool']),
  status: z.enum(['pending', 'streaming', 'awaiting_approval', 'completed', 'failed', 'aborted']),
  contentScrubbed: z.string(),
  parts: z.array(z.discriminatedUnion('type', [
    z.object({ type: z.literal('text'), text: z.string() }),
    z.object({ type: z.literal('action'), action: z.enum(['generate_plan', 'refine_plan']), summary: z.string() }),
  ])),
  createdAt: z.string().datetime(),
}).strict()

export const ApprovalOperationDtoSchema = z.object({
  id: z.string().uuid(),
  threadId: z.string().uuid(),
  turnId: z.string().min(1),
  toolCallId: z.string().min(1),
  decisionStatus: z.enum(['pending', 'approved', 'rejected', 'expired']),
  executionStatus: z.enum(['not_started', 'running', 'retryable_failed', 'completed', 'terminal_failed']),
  executionAttemptCount: z.number().int().min(0).max(4),
  displaySummary: z.object({
    experienceTitle: z.string(),
    serviceStartDate: z.string(),
    serviceEndDate: z.string(),
    paxCount: z.number().int().positive(),
    unitCount: z.number().int().positive(),
    slotLabel: z.string().optional(),
    netPayableIdr: z.number().int().nonnegative(),
  }).strict(),
  quotedTotalIdr: z.number().int().nonnegative(),
  quotedPolicyVersion: z.number().int().positive(),
  resultingBookingId: z.string().uuid().nullable(),
  lastErrorCode: z.string().nullable(),
  expiresAt: z.string().datetime(),
}).strict()
export const EscalationConfirmationDtoSchema = z.object({
  id: z.string().uuid(),
  threadId: z.string().uuid(),
  turnId: z.string().min(1),
  category: z.enum(['CUSTOM_COMPLEX', 'SAFETY', 'DISPUTE', 'PAYMENT_HELP']),
  summaryScrubbed: z.string(),
  status: z.enum(['pending', 'confirmed', 'cancelled', 'expired']),
  escalationId: z.string().uuid().nullable(),
  expiresAt: z.string().datetime(),
}).strict()

export const PlannerPreferencesSchema = z.object({
  destinationSlug: z.string().min(1).or(z.literal('open_to_suggestions')).optional(),
  durationTier: z.enum(['1_2_days', '3_4_days', '5_7_days', '8_plus_days']).optional(),
  interestSlugs: z.array(z.string().min(1)).max(10).optional(),
  travelStyle: z.enum(['relaxed', 'balanced', 'adventure', 'cultural']).optional(),
  companions: z.enum(['solo', 'couple', 'family', 'group']).optional(),
  paxCount: z.number().int().min(1).max(20).optional(),
  budgetTierIdr: z.enum(['budget', 'mid', 'premium']).optional(),
  serviceDates: z.object({ startDate: z.string(), endDate: z.string() }).strict().optional(),
  conditionalAnswers: z.record(z.string(), z.string().max(200)).optional(),
}).strict()

export const PlannerStateDtoSchema = z.object({
  threadId: z.string().uuid(),
  stateRevision: z.number().int().positive(),
  planRevision: z.number().int().positive(),
  planHash: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
  activeMode: z.enum(['guided', 'chat']),
  currentStep: z.enum(['destination', 'duration', 'interests', 'style', 'companions', 'budget', 'conditional', 'review']),
  preferences: PlannerPreferencesSchema,
  draftItinerary: z.object({
    paxProfile: z.enum(['family', 'couple', 'solo', 'group']),
    stops: z.array(z.object({
      destinationSlug: z.string(),
      experienceId: z.string().uuid().optional(),
      activityTitle: z.string(),
      serviceDate: z.string(),
      estimatedDriveHours: z.number().nonnegative().optional(),
      routeStatus: z.enum(['verified_api', 'curated_planning', 'unavailable', 'unknown', 'stale']),
      safetyStatus: z.enum(['open', 'caution_ordinary', 'caution_confirmation_required', 'closed', 'unknown']),
    }).strict()).max(20),
    requiredProtocols: z.array(z.string()),
    warnings: z.array(z.object({ warningCode: z.string(), stopSlug: z.string(), message: z.string() }).strict()),
  }).strict().nullable(),
  updatedAt: z.string().datetime(),
}).strict()

export const AvailabilityIntentPromptDtoSchema = z.object({
  threadId: z.string().uuid(),
  turnId: z.string().min(1),
  experienceId: z.string().uuid(),
  startDate: z.string(),
  endDate: z.string().optional(),
  paxCount: z.number().int().positive(),
  unitCount: z.number().int().positive().optional(),
  slotLabel: z.string().optional(),
}).strict()

export const ThreadSummaryDtoSchema = z.object({
  id: z.string().uuid(),
  activeMode: z.enum(['guided', 'chat']),
  lastActivityAt: z.string().datetime(),
  archived: z.boolean(),
}).strict()

export const ConciergePostBodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('chat'), threadId: z.string().uuid().optional(), turnId: z.string().min(1).max(128), message: z.string().min(1).max(4000), screenContext: z.object({ screenId: z.string().max(64), experienceId: z.string().uuid().optional() }).strict().optional() }).strict(),
  z.object({ action: z.literal('generate_plan'), threadId: z.string().uuid().optional(), turnId: z.string().min(1).max(128), message: z.string().max(1000).optional() }).strict(),
  z.object({ action: z.literal('refine_plan'), threadId: z.string().uuid(), turnId: z.string().min(1).max(128), message: z.string().min(1).max(4000) }).strict(),
  z.object({ action: z.literal('check_availability'), threadId: z.string().uuid().optional(), turnId: z.string().min(1).max(128), experienceId: z.string().uuid(), startDate: z.string(), endDate: z.string().optional(), paxCount: z.number().int().min(1).max(50), unitCount: z.number().int().min(1).max(20).optional(), slotLabel: z.string().max(64).optional() }).strict(),
  z.object({ action: z.literal('approval_decision'), threadId: z.string().uuid(), turnId: z.string().min(1).max(128), approvalOperationId: z.string().uuid(), decision: z.enum(['approve', 'reject', 'retry']), idempotencyKey: z.string().min(1).max(128) }).strict(),
  z.object({ action: z.literal('escalation_confirm'), threadId: z.string().uuid(), confirmationId: z.string().uuid(), decision: z.enum(['confirm', 'cancel']), idempotencyKey: z.string().min(1).max(128) }).strict(),
])
```

* **Pre-Stream vs In-Stream Error Boundary (`POST /api/concierge`):** Origin check (`403 FORBIDDEN_ORIGIN`), body size (`413 PAYLOAD_TOO_LARGE`), Zod validation (`422 INVALID_INPUT`), cookie/session auth (`401`), rate limits (`429 RATE_LIMITED`), thread ownership (`404 THREAD_NOT_FOUND` / `409 THREAD_ARCHIVED`), and `ai_threads` lease/idempotency conflicts (`409 THREAD_TURN_IN_PROGRESS` / `409 IDEMPOTENCY_KEY_CONFLICT`) all return **HTTP JSON before `text/event-stream` headers flush**. Only errors occurring after the SSE stream starts emit `RUN_ERROR` (`PERSISTENCE_UNAVAILABLE`, `STREAM_INTERRUPTED`, `AI_PROVIDER_UNAVAILABLE`).
* **`GET /api/concierge/thread?threadId=<uuid?>`:** Zero SQL writes (mints `Set-Cookie: ensu_ai_anon` if absent); `Cache-Control: no-store, private`; returns `{ threadId, threadsSummary: ThreadSummaryDto[], claimableAnonymousThreadId, messages: MessageDto[], pendingApprovals: ApprovalOperationDto[], pendingEscalations: EscalationConfirmationDto[], plannerState: PlannerStateDto | null }` (`404 THREAD_NOT_FOUND` if explicit `threadId` unowned/missing).
* **`POST /api/concierge/thread/claim`:** Origin-checked, Better Auth (`401 AUTH_REQUIRED`) + `ensu_ai_anon` (`401 INVALID_ANON_COOKIE`); `{ threadId }` -> `200 { claimed: true, threadId }` (`409 THREAD_TURN_IN_PROGRESS`, `409 THREAD_ARCHIVED`, `404 THREAD_NOT_FOUND`).
* **`POST /api/concierge/thread/archive`:** Origin-checked; `{ threadId }` -> `200 { archived: true }` (`404 THREAD_NOT_FOUND`).
* **`PATCH /api/concierge/planner-state`:** Origin-checked; `{ threadId?, expectedRevision?, activeMode?, currentStep?, preferencesJson?: PlannerPreferencesSchema, acknowledgment?: { warningCode, stopSlug } }` -> `200 { plannerState }` (`409 PLANNER_REVISION_CONFLICT`, `404 THREAD_NOT_FOUND`).
* **`POST /api/concierge`:** Origin-checked; `ConciergePostBodySchema`.
* **`POST /api/concierge/escalate-fallback`:** Origin-checked; `{ threadId?, category, summary, idempotencyKey }` -> `200 { escalationId, queueStatus }` (`429 RATE_LIMITED`, `409 IDEMPOTENCY_KEY_CONFLICT`).
* **`POST /api/concierge/pdf`:** Origin-checked; `{ threadId, idempotencyKey }` -> `application/pdf`, `Cache-Control: no-store`, zero R2 (`400 NO_ACTIVE_DRAFT`, `409 IDEMPOTENCY_KEY_CONFLICT | PDF_DELIVERY_INTERRUPTED_USE_NEW_KEY`, `413 PAYLOAD_TOO_LARGE`, `422 SAFETY_BLOCKED | SAFETY_ACK_REQUIRED | PDF_TOO_COMPLEX`, `429 PDF_DAILY_BUDGET_EXHAUSTED | PDF_MONTHLY_BUDGET_EXHAUSTED | PDF_ACCOUNT_RATE_LIMITED`, `503 PDF_CIRCUIT_OPEN | PDF_CONCURRENCY_BUSY`).

---

## 23. Nginx, Deployment & Process Concurrency

* [ensu.conf](../../deploy/nginx/ensu.conf): Preserves existing `real_ip_header CF-Connecting-IP` (`lines 54–76`); updates `ensu_concierge` from `12r/m` (`line 6`) to `20r/m` (`burst=5`) and applies `64 KB` `client_max_body_size` across all `/api/concierge/*` routes (`/api/concierge`, `/api/concierge/thread/claim`, `/api/concierge/thread/archive`, `/api/concierge/planner-state`, `/api/concierge/escalate-fallback`, `/api/concierge/pdf`); adds `ensu_concierge_read` (`30r/m`) for `GET /api/concierge/thread`; sets `proxy_buffering off` + `proxy_read_timeout 120s` on `/api/concierge` and `45s` on `/api/concierge/pdf`.
* `ensu-web.service`: Single web instance (`CONCIERGE_PDF_MAX_INSTANCES=1`, `127.0.0.1:3000`); scaling `> 1` instance is out of scope until Gate #3 passes.

---

## 24. Engineering Phases 1–5 & 13-Dimension Readiness Matrix

### 24.1 Engineering Implementation Phases (Local Mocked Scope)

1. **Eng Phase 1 (Core Guardrails, Router & SSE Sanitizer):** `packages/domain/src/ai-guardrails/tools-registry.ts`, `sanitizeConciergeSseStream` (`pii-scrubber.ts`), `packages/integrations/src/ai-router/index.ts` (`AI_ENVIRONMENT` fail-closed), canonical JSON & hash helpers.
2. **Eng Phase 2 (Database & RLS):** `packages/db/drizzle/bootstrap-ai-usage-role.sql`, `0009_ai_concierge_planner_rls.sql`, Drizzle `packages/db/src/schema/ai.ts` + `withTenantContext` (`packages/db/src/index.ts`), optional `0010` behind Gate #4.
3. **Eng Phase 3 (Worker RAG & Compaction):** `apps/worker/src/jobs/rag-sync.ts` (`content_sha256` + `@cf/baai/bge-m3`), `packages/domain/src/ai-guardrails/rag-retrieval.ts`, CAS thread compaction job, `reap_stale_pdf_reservations` `pgboss` cron.
4. **Eng Phase 4 (Web Routes, Approval, Escalation, PDF):** `apps/web/src/routes/api/concierge.ts` + sibling `/thread`, `/thread/claim`, `/thread/archive`, `/planner-state`, `/escalate-fallback`, `/pdf` routes; `apps/web/src/server/booking-request.server.ts` internal-only `createBookingRequestFromApprovedOperationTx`; `packages/integrations/src/cloudflare-pdf/index.ts`.
5. **Eng Phase 5 (Drawer UI & E2E):** `apps/web/src/components/ai/ConciergeDrawer.tsx` (`fetchClient` history strip, `Guided` / `Chat` / `Plan`, approval/escalation/availability cards) & mocked E2E + Golden Eval harness.

| Dimension | Status | Evidence / Blocker |
| :--- | :--- | :--- |
| 1. Specification Completeness | **READY** | Complete v10.1 DDL, RLS, RPCs, tools, DTOs, state machines |
| 2. Source / Package Verification | **`[Verified]`** | Exact `node_modules/.bun` & repo paths cited (§5) |
| 3. SQL Static Validation | **`[Verified]`** | Zero table-level partial `UNIQUE`, `pg_temp` last |
| 4. PostgreSQL Clean Migration | **`[Tested]` PASS** | `0000`–`0008` + `bootstrap` + `0009` + `0010` on PG 18.7 |
| 5. PostgreSQL Upgrade Migration | **`[Tested]` PASS** | `DB-UPG-01` with legacy rows & backfill on PG 18.7 |
| 6. RLS / Security Validation | **`[Tested]` PASS** | `DB-SEC-01..03`, `DB-RLS-01` as `app_runtime` on PG 18.7 |
| 7. Transaction / Concurrency | **`[Tested]` PASS** | `DB-CONC-01`, `DB-TX-01`, `DB-PDF-01` (multi-connection) |
| 8. TanStack Runtime Contracts | **`[Tested]` PASS** | `RT-AGUI-01` (31 events), `RT-TANSTACK-01` (sequential skip) |
| 9. Local Mocked App Readiness | **READY** | Engineering Phases 1–5 unblocked for local mocked dev/CI |
| 10. Provider Live-Probe Readiness | **`[Blocked]`** | `T-PRB-01..02` require authorized credentials & Gate #3 |
| 11. Legal / Privacy Readiness | **`[Blocked]`** | Gates #1–#3, #6 (DPAs, ZDR, retention) |
| 12. Production Class 4 Readiness | **`[Blocked]`** | Gates #1–#3 (Alibaba, Xiaomi, Cloudflare DPAs/ZDR) |
| 13. Production Launch Readiness | **`[Blocked]`** | Gates #1–#6 + `T-PRB-01..02` + `bun run ai:eval` |

---

## 25. Executable Validation Results (`PostgreSQL 18.7` & `Bun 1.4.5`)

Executed against isolated disposable `PostgreSQL 18.7 (Debian 18.7-1.pgdg13+5)` (`platform-ensu-postgres:18-postgis-3.7`, bound to `127.0.0.1:55432`, removed after test):

| Test ID | Scope & Setup | Result | Measured Evidence |
| :--- | :--- | :--- | :--- |
| `DB-SEC-01` | Role flags & membership | **`[Tested]` PASS** | `app_runtime`, `ai_usage_definer`, `app_migrator` all `NOSUPERUSER NOBYPASSRLS`; `pg_has_role` = `false` |
| `DB-SEC-02` | Direct `SELECT` as `app_runtime` (`actor_role='admin'`) | **`[Tested]` PASS** | `permission denied` on all 6 definer-owned tables (`ai_approval_private_payloads`, `ai_quota_config`, `ai_pdf_circuit_state`, `ai_monthly_usage`, `ai_daily_usage`, `ai_pdf_reservations`) |
| `DB-RLS-01` | Anon A vs B isolation, `is_synthetic_fixture` block, `thread/claim` atomic escalation sync, post-claim old cookie check | **`[Tested]` PASS** | Caught & fixed missing `FOR SELECT` claim policies on `ai_threads`, `ai_escalation_confirmations`, `ai_escalations`; post-claim old cookie sees `0` rows |
| `DB-CONC-01` | 2 independent `pg` pools racing `ai_threads` lease + stale heartbeat | **`[Tested]` PASS** | 1st wins `active_lease_token`, 2nd blocked; stale heartbeat updates `0` rows |
| `DB-TX-01` | Concurrent `Tx 1` race, `Tx 1` attempt durability across `Tx 2` rollback, `get_approval_canonical_args` lease fence, `Tx 3` `terminal_failed` immutability | **`[Tested]` PASS** | `execution_attempt_count` stayed `1` after `Tx 2` rollback; pending/wrong-lease `get_approval_canonical_args` failed; wrong-fence `Tx 3` updated `0` rows |
| `DB-PDF-01` | 2 independent `pg` pools racing `reserve_pdf_budget`, fingerprint conflict, stale fence `settle_pdf_budget` | **`[Tested]` PASS** | Exactly `1` allowed, `1` `PDF_ACCOUNT_RATE_LIMITED`; conflict returned `IDEMPOTENCY_KEY_CONFLICT`; stale fence returned `false` |
| `DB-SEC-03` | Negative/overflow args to `SECURITY DEFINER` RPCs | **`[Tested]` PASS** | Negative `ms`/neurons, overflow `50000`, invalid `outcome` all threw exceptions |
| `DB-RAG-01` | 500 synthetic `ai_knowledge_chunks` Hybrid RAG `EXPLAIN (ANALYZE, BUFFERS)` | **`[Tested]` PASS** | Partial HNSW/GIN indexes used; `Planning Time: 0.563 ms | Execution Time: 0.736 ms` |
| `DB-UPG-01` | Upgrade `0000`–`0008` + legacy rows -> `bootstrap` + `0009` + `0010` | **`[Tested]` PASS** | Legacy `ai_messages` backfilled (`turn_id = 'legacy-...'`, `status = 'completed'`); legacy zero-vector chunk marked `embedding_status = 'pending'` |
| `RT-AGUI-01` | `@ag-ui/core@1.0.0` `EventType` enumeration | **`[Tested]` PASS** | Exact `31` values verified |
| `RT-TANSTACK-01` | `@tanstack/ai@1.8.0` `executeToolCalls` sequential + `onBeforeToolCall` skip | **`[Tested]` PASS** | Only 1st tool ran; 2nd returned `{ status: 'TURN_APPROVAL_GATE_CLOSED' }` |

* **Unavailable / Not Run:** Live provider calls (`T-PRB-01..02`), Cloudflare Browser Run `/pdf`, live `bun run ai:eval` model accuracy (no paid/approved prod credentials; mocked CI only).

---

## 26. Acceptance & Golden Evaluation Protocol

* **100-Case Golden Evaluation (`bun run ai:eval`):** 100 versioned synthetic/public test cases across Sumatra destinations, pricing/budget, availability intent, safety blocks (Gunung Marapi, Pacu Jawi, Mentawai H-1/8-pax/Syahbandar, Family 4.5h), and PII/leakage canaries.
* **Scoring:** Aggregate `>= 98%` (`>= 98/100`), **0% Gunung Marapi hallucinations**, **0% pricing hallucinations**. Any critical safety, booking, PII leakage, or provider-policy failure is an automatic suite **FAIL** regardless of aggregate score. Real-model evaluation remains **`[Blocked]`** until Gates #1–#2 pass.
* **Mandatory Canaries (`T-SSE-01..05`):** Raw SSE & hydration bytes tested with synthetic NIK, email, phone, token, supplier contact, SQL error, and stack-trace canaries.

---

## 27. Approval Gates

1. **Gate #1 (`[Requires Approval]`):** Alibaba `qwen3.7-flash` Singapore ZDR & DPA (or switch to `qwen3.8-flash`).
2. **Gate #2 (`[Requires Approval]`):** Xiaomi `mimo-v2.6-pro` signed DPA, region, endpoint, billing.
3. **Gate #3 (`[Requires Approval]` / `[Blocked]`):** Cloudflare Browser Run tier, Workers AI Class 4 embedding DPA, Browser Run Class 4 DPA, and `T-PRB-02`.
4. **Gate #4 (`[Requires Approval]`):** `RoadRoutingProvider` Option A vs Option B (`0010`).
5. **Gate #5 (`[Requires Approval]`):** Operational quotas, `preview` profile, Mentawai ferry cutoff data, p95 SLOs.
6. **Gate #6 (`[Requires Approval]`):** Retention/deletion policy (`ai_approval_operations`, `ai_safety_acknowledgments`).

---

## 28. v10-to-v10.1 Correction Register (All 56+ Audit Defects)

* **Booking Approval & Idempotency (#1–#9, #30):** Fixed `execution_attempt_count` rollback bug by reserving attempts in `Tx 1` (§13.2); fixed `terminal_failed` immutability in `Tx 3` (§11, `DB-TX-01`); replaced public `skipRateLimit` with internal `createBookingRequestFromApprovedOperationTx` + `rate_limit_admitted_at` CHECK constraint; moved `canonical_args_json` into `ai_usage_definer`-owned `ai_approval_private_payloads` (`get_approval_canonical_args`); persisted immutable `quote_snapshot_json` + `bookings.ai_approval_operation_id` `ON DELETE RESTRICT`.
* **Human Assistance (#10–#12, #31):** Added `ai_escalation_confirmation_attempts`, mandatory `idempotencyKey` on `escalate-fallback` with partial unique index `uq_ai_escalations_fallback_idem`, atomic claim sync + `archive` pending expiry.
* **DDL, Clean/Upgrade & RLS (#13–#15, #22–#29):** Provided full PG 18.7 SQL DDL (`bootstrap` + `0009` + `0010`), verified clean & upgrade paths (`DB-UPG-01`), fixed missing `FOR SELECT` claim policies (`DB-RLS-01`), separated `admin`/`cs`/`travel_ops`/`worker` RLS, placed `pg_temp` last in all `SECURITY DEFINER` functions, removed caller quota params, verified `app_runtime` denial (`DB-SEC-01..03`).
* **Thread Lease & Timeouts (#16–#21):** Aligned `105s` hard run deadline `< 120s` Nginx, `15s` SSE keepalive, `60s` DB lease + `20s` independent `setInterval` heartbeat (`DB-CONC-01`), server-authoritative transcript (`fetchClient` wrapper), multi-device thread recovery.
* **13 Tools & Explicit Intent (#32–#36):** Added `ai_availability_intents` (`TOOL-INTENT-01`), verified `@tanstack/ai@1.8.0` `onBeforeToolCall` + `onShouldContinue` enforcement (`RT-TANSTACK-01`), aligned `search_destinations` to `regions` + `provinces`, removed `unitPriceIdr` from `calculate_trip_budget`.
* **PDF, Safety, Routing, RAG, Eval & DTOs (#37–#56):** Added `request_fingerprint` & `last_error` to `ai_pdf_reservations`, `409 PDF_DELIVERY_INTERRUPTED_USE_NEW_KEY` no-R2 rule, `[Blocked]` provider billing ceiling on `T-PRB-02` (`DB-PDF-01`); canonical `planHash` + `safety_record_version`; Mentawai ferry cutoff gap & `0010` isolation; bounded Hybrid RAG math + `EXPLAIN (ANALYZE, BUFFERS)` (`DB-RAG-01`); strict Zod DTOs; 100-case Golden Eval & 13-dimension readiness matrix.

---

## 29. Five-Perspective Independent Review

All five independent EGM reviewers audited `v10.1` (`2026-12-04`):

| Perspective | Conversation ID | Key Findings Surfaced | Final Disposition in `v10.1` |
| :--- | :--- | :--- | :--- |
| **Zoom Out** (`egm-zoom-out`) | `3fb06034` | 2 Blockers (collapse `Tx 1/2/3` & `ai_approval_attempts`; defer `ai_pdf_reservations`/circuit/reaper to `rate_limit_buckets`), 4 Majors (drop `ai_availability_intents`, drop `ai_escalation_confirmation_attempts`, replace `20s` heartbeat with `120s` lease, defer `0010`), 3 Minors (`rate_limit_buckets` reuse, remove `ai_pdf_concurrency_leases` note, trim implementation details). | **Adopted:** Removed speculative `ai_pdf_concurrency_leases` note (§23). **Retained with Justification (Unresolved Disagreements):** `Tx 1/2/3` + `ai_approval_attempts`, `ai_pdf_reservations` + `ai_usage_definer`, `ai_escalation_confirmation_attempts`, `ai_availability_intents`, `20s` heartbeat, and `0010` are explicitly mandated by the v10.1 specification requirements (§5, §6, §10, §11, §15, §16) and validated in PostgreSQL 18.7. |
| **Comprehension** (`egm-comprehension`) | `7ebba2eb` | 1 Blocker (missing `SECURITY DEFINER` RPC & RLS `CREATE POLICY` SQL in §15.2), 5 Majors (missing DTOs & `POST /api/concierge` body schemas; ambiguous `running` expired lease / `domain_refusal` / `Tx 2` safety / duplicate `approve` transitions; missing PDF/fallback/auth error codes; `apps/worker` compaction handoff; `ensu:availability_intent_required` UI handoff), 4 Minors (glossary, HTML builder, reaper cadence, `awaiting_approval` replay & `screenContext`). | **All 10 findings resolved** by direct source/SQL/spec updates in §3.3, §8, §8.1, §10.1, §11, §12, §13.2, §14, §15.2, §20, §21, §22, and re-verified on PG 18.7. |
| **Design Critic** (`egm-design`) | `1af01fc3` | 1 Blocker (missing RLS/`REVOKE`/`OWNER TO`/`SECURITY DEFINER` SQL in §15.2), 4 Majors (`Tx 1` `http_status` replay & `outcome_json IS NULL`; crashed `Tx 2` orphaned attempt + `reject` handling; canonical lock order across PDF RPCs; `NULLIF(current_setting('app.current_user_id', true), '')` binding in payload RPCs), 4 Minors (Class 3 FAQ FTS-only pre-Gate #3, claim `WITH CHECK` & cookie clear, `CUSTOM` `.parse()` & mutating tool projection, reaper cadence). | **All 9 findings resolved** by direct SQL/spec updates in §9, §11, §13.2, §14, §15.2, §17, §21, and re-verified on PG 18.7 (`DB-SEC-01..03`, `DB-TX-01`, `DB-PDF-01`). |
| **Implementation Readiness** (`c2117c77`) | `c2117c77` | 4 Blockers (missing RPC SQL, missing RLS/grant SQL, incomplete DTOs/endpoint contracts, missing Eng Phase 1–5 breakdown), 5 Majors (exact hash inputs, missing tool enums/`validate_itinerary` route fields/gate hook wiring, HTML builder contract, compaction contract, `GET /thread` cookie minting), 2 Minors (`withTenantContext` GUC reset, pre-stream vs in-stream cutover). | **All 11 findings resolved** in §8, §8.2, §13.1, §14, §15.2, §16.1, §20, §21, §22, §24.1. |
| **Codebase Details** (`35f9a6aa`) | `35f9a6aa` | 0 Blockers; 2 Majors (incomplete DDL in §15.2 vs `0002:19`; non-existent `updated_at` in `rag-sync.ts` repair condition), 3 Minors (`calculate_trip_budget` missing `'PDF_READY'`; §16.1 `provinces`/`regions`/`transit_hubs`/`experiences` marked `Existing` RLS; `ensu.conf` rules for remaining `/api/concierge/*` routes). | **All 5 findings resolved** in §8 Tool #6, §15.2 (`content_sha256`), §16.1, §20, §23. |

---

## 30. Final Decision

* **Local Mocked Implementation:** **`READY FOR LOCAL MOCKED IMPLEMENTATION`** (backed by passing PG 18.7 clean/upgrade/RLS/concurrency/RAG and TanStack runtime tests).
* **Production Class 4 AI & Production Launch:** **`BLOCKED`** pending Approval Gates #1–#6 and authorized live probes (`T-PRB-01..02`).
