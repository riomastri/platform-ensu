# AI Concierge — Dual-Mode Travel Planner (v10 Definitive Architecture Reconciliation & Implementation-Ready Specification)

## 1. Document Control and Version History

* **Author:** `riomastri`
* **Status:** `Proposed`
* **Version:** `v10` (Definitive Architecture Reconciliation & Implementation-Ready Specification)
* **Date:** `2026-12-04`
* **Repository:** `riomastri/platform-ensu` (active local checkout `main` @ `0029306495a7f8ceacc5a3c3c7e25c4bb9d13712`)
* **Authority 1 (Product Baseline):** [encounter-sumatra-mvp-marketplace.md](./encounter-sumatra-mvp-marketplace.md) (`ED-01`–`ED-10` with `ED-08` amendment; `OP-01`–`OP-14`; `T1`–`T4`; `VQ-01`–`VQ-06`; 17-screen Web/PWA MVP)
* **Preserved Historical Documents (Unchanged):**
  * [ai-concierge-dual-mode-travel-planner.md](./ai-concierge-dual-mode-travel-planner.md)
  * [ai-concierge-dual-mode-travel-planner-5.md](./ai-concierge-dual-mode-travel-planner-5.md)
  * [ai-concierge-dual-mode-travel-planner-6.md](./ai-concierge-dual-mode-travel-planner-6.md)
  * [ai-concierge-dual-mode-travel-planner-7.md](./ai-concierge-dual-mode-travel-planner-7.md)
  * [ai-concierge-dual-mode-travel-planner-8.md](./ai-concierge-dual-mode-travel-planner-8.md)
  * [ai-concierge-dual-mode-travel-planner-v9-reconciliation.md](./ai-concierge-dual-mode-travel-planner-v9-reconciliation.md)
  * [ai-concierge-v7-readiness.md](./reviews/ai-concierge-v7-readiness.md)
  * [ai-concierge-v8-readiness.md](./reviews/ai-concierge-v8-readiness.md)

| Version | Date | Summary |
| :--- | :--- | :--- |
| `v5`–`v8` | 2026-12-03 – 2026-12-04 | Provider isolation (`AI_ENVIRONMENT`), Architecture B (`needsApproval` removed), server-only `canonicalArgsJson`, split `decisionStatus`/`executionStatus`, `ai_usage_definer`, H-1 & `RoadRoutingProvider` framing. |
| `v9` | 2026-12-04 | Single-document consolidation, `sanitizeConciergeSseStream`, sequential tools `{ type: 'skip' }`, `onFinish`/`onAbort`/`onError`, original-device claim + `user_id IS NULL` anonymous RLS. |
| **`v10`** | **2026-12-04** | **Definitive PRD & 5-EGM reconciliation:** Reconciles PRD `ED-08` Product Phases (`Phase 1` foundation -> `Phase 2` Web/PWA AI Core + Owner-amended Free PDF -> `Phase 3–4` Custom Blueprint/Mobile); separates 5 document outputs & Ready-Made Screen 5 MVP flow; eliminates v9 `G+1..G+4` dual assistant rows AND `Admission Tx` (rate-limit moves into `Tx 1` + `skipRateLimit: true` in `Tx 2`); keeps `canonical_args_json` on `ai_approval_operations` (omitted from DTOs); adds `ai_approval_attempts` with `outcome_json` persistence & `Tx 3` lease-token fencing; separates lightweight `ai_escalation_confirmations` (`ESC-01`) + non-LLM fallback; adds explicit-intent proof for `check_product_availability`; adds per-thread durable generation lease (`130s` + 30s heartbeat); hardens `ai_usage_definer` (`ai_quota_config`, zero caller-controlled caps) + `ai_pdf_reservations` / `ai_pdf_circuit_state`; provides complete SQL DDL, RPC signatures, RLS (`NULLIF` + `thread/claim` escalation sync), Zod DTOs, and 8 readiness dimensions. |

---

## 2. Executive Summary and Readiness Decision

* **Specification Completeness:** **Complete (v10)** — Self-contained; resolves all 56 mandatory audit defects and all technical Blockers/Majors surfaced by the 5 independent EGM reviews.
* **Local Mocked Implementation Readiness:** **Ready for Local Mocked Development** (Engineering Phases 1–2 `0009` unblocked for local mocked dev & CI; `0009` decoupled from `curated_route_corridors` `0010`).
* **Production Launch & Class 4 Readiness:** **`BLOCKED`** — Production Class 4 AI, production fallback, Cloudflare Browser Run Class 4 PDF rendering, Mentawai ferry-cutoff validation, and live provider probes remain **`[Blocked]` / `[Requires Approval]`** pending Gates #1–#6 and authorized live probes (`T-PRB-01..02`).

---

## 3. Authority Map, Glossary, and Evidence Methodology

### 3.1 Precedence Order

1. **Authority 1 — Marketplace PRD:** [encounter-sumatra-mvp-marketplace.md](./encounter-sumatra-mvp-marketplace.md) (`ED-01`–`ED-10`, `OP-01`–`OP-14`, `T1`–`T4`, `VQ-01`–`VQ-06`, 17-screen MVP).
2. **Authority 2 — Explicit Owner Amendments:** OpenRouter Free dev (`nvidia/nemotron-3-ultra-550b-a55b:free`, `baidu/ernie-5.5-flash-preview:free`, `openrouter/free` with `tools: []`) vs direct Alibaba `qwen3.7-flash` & Xiaomi `mimo-v2.6-pro` prod; `AI_ENVIRONMENT` / `APP_DEPLOYMENT_ENVIRONMENT` isolation; Free On-Demand Personalized Itinerary PDF (no R2 persistence).
3. **Authority 3 — v9 Specification:** Independently re-verified from scratch.
4. **Authority 4 — Active Source Code:** `main` @ `0029306495a7f8ceacc5a3c3c7e25c4bb9d13712`.
5. **Authority 5 — External Documentation & Exact Locked Packages:** Verified against installed `node_modules` / `bun.lock` and official vendor docs dated `2026-12-04`.

### 3.2 Classification Labels

* `[Verified]` — Confirmed in active source, installed package source, migration SQL, executable test, or authoritative vendor documentation.
* `[Proposed]` — Target architecture specified for v10, not yet implemented in active source.
* `[Owner Approved]` — Explicit owner-approved product or technical decision.
* `[Assumption]` — Unproven external or operational behavior requiring runtime verification.
* `[Requires Approval]` — Requires a real decision from Owner, Legal, Finance, Ops, Editorial, or Safety.
* `[Blocked]` — Cannot be enabled until an identified prerequisite or approval gate passes.

### 3.3 Domain Glossary

* **`1P` / `3P`:** First-party Encounter Sumatra Signature packages (`KBLI 79121`) vs. third-party local supplier activities (`KBLI 79110`).
* **`KYB`:** Know Your Business supplier verification (`suppliers` / `supplier_kyb_docs`).
* **`ZDR` / `DPA`:** Zero Data Retention inference policy / Data Processing Agreement.
* **`NIK`:** *Nomor Induk Kependudukan* (Indonesian national ID number — Class 5 prohibited data).
* **`BMKG` / `Syahbandar` / `Dewan Adat`:** Indonesian Meteorology, Climatology, and Geophysical Agency / Harbor Master (maritime departure permits) / Mentawai Customary Council.

---

## 4. Immutable Product Requirements and Owner Amendments

1. **Dual-Mode Embedded Drawer (`PROD-UX-01` `[Owner Approved]`):** Extend [ConciergeDrawer.tsx](../../apps/web/src/components/ai/ConciergeDrawer.tsx) and `/api/concierge` across the **exact 17 MVP screens** (no 18th screen). Two conversation modes: `Guided` and `Chat`. `Plan` is a workspace tab, not a third mode. Supports destination selection (plus `open_to_suggestions`), duration, controlled travel-interest taxonomy, travel style, companions, budget, conditional questions, preference review, itinerary generation/refinement, back/edit/restart/resume/save progress, safety notices, verified/unverified source indicators, and free personalized PDF export.
2. **Five Distinct Document Outputs (`PROD-DOC-01` `[Verified]` / `[Owner Approved]`):**
   * **Output 1 — Booking Web e-Voucher:** Official booking proof (Screen 13).
   * **Output 2 — Booking PDF Voucher:** Downloadable PDF representation of an official booking voucher.
   * **Output 3 — Paid Ready-Made Itinerary PDF:** Existing MVP product on **Screen 5** (`itinerary_products`, `itinerary_orders`, ~Rp210,000, DOKU checkout, private R2 `pdf_r2_key`, single-use credit on eligible packages `>= Rp2,500,000` linked via `itinerary_orders.credited_to_booking_id` and `bookings.pdf_credit_applied_idr`, with `T3` 3P credit cap).
   * **Output 4 — Free Personalized Itinerary PDF (`[Owner Approved]` later amendment mapped to Product Phase 2):** On-demand export from the validated personalized planner via `POST /api/concierge/pdf` -> Cloudflare Browser Run, `Cache-Control: no-store`, **zero R2 persistence**, never merged with Ready-Made or Booking Vouchers.
   * **Output 5 — Custom Blueprint:** Separate paid, human-verified product (~Rp450,000) in **Product Phase 3–4**.
3. **Provider & Environment Isolation (`PROD-PROV-01` `[Owner Approved]`):**
   * Dev: `AI_ENVIRONMENT=development` -> Concierge `nvidia/nemotron-3-ultra-550b-a55b:free`, Advanced `baidu/ernie-5.5-flash-preview:free`, Fallback `openrouter/free` (`tools: []`, pure conversational fallback & permitted synthetic compaction only). Zero paid calls in dev; CI uses deterministic mocks only.
   * Prod: `AI_ENVIRONMENT=production` -> Concierge direct Alibaba Model Studio `qwen3.7-flash`, Advanced direct Xiaomi `mimo-v2.6-pro`. No invented production fallback.
   * `NODE_ENV` never selects or overrides `AI_ENVIRONMENT`. Incompatible combinations fail closed at startup.
4. **Data & Domain Authority (`PROD-DATA-01` `[Verified]`):** PostgreSQL is authoritative for catalog IDs, IDR pricing, 3-mode inventory (`PER_PAX`, `PER_UNIT`, `PER_SLOT`, locked at `SUPPLIER_CONFIRMED`, 1 supplier/order), Request-to-Book (`ED-07`), IDR-only DOKU checkout (`OP-14`, Midtrans fallback, Wise 1P >Rp15M), safety freezes (`BMKG`/`Syahbandar`), and planner state. Never use `ST_Distance` for road travel time.

---

## 5. Actual Repository Baseline (`commit 0029306495a7f8ceacc5a3c3c7e25c4bb9d13712`)

`[Verified]` Active packages and files inspected:
* **Exact Locked Packages (`bun.lock` & `node_modules`):** `@tanstack/ai@1.8.0`, `@tanstack/ai-client@1.2.1`, `@tanstack/ai-react@1.1.1`, `@tanstack/ai-cloudflare@1.2.1`, `@tanstack/ai-openai@1.2.0`, `@ag-ui/core@1.0.0` (31 `EventType` values), `drizzle-orm@0.45.4`, `pg@8.23.1`, `zod@4.6.7`. (`@tanstack/ai-openrouter` is not installed in `bun.lock`.)
* **Active Gaps Confirmed in Code:**
  * [concierge.ts](../../apps/web/src/routes/api/concierge.ts): Ephemeral `MAX_MESSAGES=30` / `MAX_TOTAL_CHARS=24000`; 2-part anon cookie falling back to `BETTER_AUTH_SECRET` / `'dev-anon-ai-secret'` and `===` comparison (`lines 99–127`); runs thread/message/usage DB operations under `actorRole: 'worker'` (`lines 268–270`) bypassing traveler/anon RLS; `calculateTripBudgetDef.server` trusts caller `unitPriceIdr` & hardcodes `210_000` credit (`lines 475–487`); `calculateRouteDef.server` hardcodes drive hours (`line 508`); pre-inserts `aiToolAuditLogs` before `createBookingRequestCore` (`lines 582–604`); `requestHumanAssistanceDef.server` inserts `ai_escalations` directly without confirmation or rate limit (`lines 679–709`); performs unawaited `void withTenantContext(...)` write to `ai_daily_usage` (`lines 731–754`).
  * [booking-request.server.ts](../../apps/web/src/server/booking-request.server.ts): `createBookingRequestCore` injects `deps.consumeRateLimit ?? consumePgRateLimitTx` (`line 185`) inside the `bookings` transaction (`lines 190–366`).
  * [pii-scrubber.ts](../../packages/domain/src/ai-guardrails/pii-scrubber.ts): `scrubAiStream` (`lines 109–197`) passes `TOOL_CALL_ARGS`, `TOOL_CALL_END`, `CUSTOM`, `RAW`, and unknown events raw (`line 183`).
  * [tools-registry.ts](../../packages/domain/src/ai-guardrails/tools-registry.ts): `createBookingRequestDef` (`line 241`, missing `slotLabel?`) and `requestHumanAssistanceDef` (`line 280`) set `needsApproval: true`; `generateItineraryPdfDef` (`lines 222–234`) outputs `REDIRECT_READY_MADE_CHECKOUT | SUMMARY_PREVIEW`.
  * [validate-itinerary.ts](../../packages/domain/src/ai-guardrails/validate-itinerary.ts): Trusts caller-supplied `isFrozenSafety` and `hasPadangHMinus1Buffer` (`lines 57, 72`).
  * [ai-router/index.ts](../../packages/integrations/src/ai-router/index.ts): Routes to `cloudflare_glm_4_7_flash`, `alibaba_sg_qwen3_7_flash/plus`, `openrouter_byok_zdr` (`lines 14–180`) without `AI_ENVIRONMENT` isolation.
  * [cloudflare-pdf/index.ts](../../packages/integrations/src/cloudflare-pdf/index.ts): Calls `/browser-rendering/pdf` (`line 23`) with `response.arrayBuffer()` (`line 46`), no `?cacheTTL=0`, no `AbortSignal.timeout`, no byte cap, and no `X-Browser-Ms-Used` metering.
  * [rag-sync.ts](../../apps/worker/src/jobs/rag-sync.ts): Inserts `ZERO_EMBEDDING_1024` with `onConflictDoNothing()` (`lines 17, 59–61`) with no `UNIQUE (locale, source_type, source_id)` constraint in `ai_knowledge_chunks`.
  * [0002_rls_and_indexes.sql](../../packages/db/drizzle/0002_rls_and_indexes.sql), [0004_rls_remaining_tables.sql](../../packages/db/drizzle/0004_rls_remaining_tables.sql), [0005_rls_booking_preflight_functions.sql](../../packages/db/drizzle/0005_rls_booking_preflight_functions.sql), [ensu.conf](../../deploy/nginx/ensu.conf): `withTenantContext` lacks `visitorSessionHash`; `0002:19` grants `ALL TABLES` to `app_runtime` via `ALTER DEFAULT PRIVILEGES`; `0004` omits `ai_daily_usage`, `ai_knowledge_chunks`, and anonymous `ai_threads` RLS; `0005` establishes `app_migrator`-owned `SECURITY DEFINER` pattern; `ensu.conf:6` sets `ensu_concierge` at `12r/m` (`burst=5`).

---

## 6. Target Architecture and Normative Constants (`CONST-01`)

```mermaid
flowchart LR
  UI["ConciergeDrawer (Guided | Chat + Plan Tab)"] -->|GET /thread (0 SQL writes)| API_T["GET /api/concierge/thread"]
  UI -->|POST /thread/claim & /archive| API_CLM["POST /api/concierge/thread/*"]
  UI -->|PATCH /planner-state| API_P["PATCH /api/concierge/planner-state"]
  UI -->|POST /api/concierge (chat / generate_plan / refine_plan / check_availability / approval_decision / escalation_confirm)| API_C["POST /api/concierge"]
  UI -->|POST /api/concierge/escalate-fallback| API_FB["POST /api/concierge/escalate-fallback"]
  UI -->|POST /api/concierge/pdf| API_PDF["POST /api/concierge/pdf"]

  API_T & API_CLM & API_P & API_C & API_FB & API_PDF --> SEC["Origin Check + SEC-COOKIE-01 + evaluateThreadOwnership"]
  API_C --> SSE["sanitizeConciergeSseStream (Allowlist Boundary)"]
  API_C --> PRIV["classifyAiPayloadDataClass + Server-Authoritative Context"]
  PRIV --> LLM["ai-router (AI_ENVIRONMENT fail-closed)"]
  API_C --> TOOLS["Sequential Tools (13 Core) + Explicit Intent Gate"]
  TOOLS --> PG[("PostgreSQL 18 + PostGIS + pgvector (app_runtime + FORCE RLS)")]
  API_PDF --> PDF["Cloudflare Browser Run (?cacheTTL=0 + ai_pdf_reservations)"]
  WORKER["apps/worker (RAG @cf/baai/bge-m3 + CAS Compaction)"] --> PG
```

### Authoritative Constants Registry (`CONST-01`)

| Constant ID | Value | Unit / Scope | Reset / Layer | Status |
| :--- | :--- | :--- | :--- | :--- |
| `MAX_REQUEST_BYTES` | `65536` | Bytes per HTTP request | Per request (Web/Nginx) | `[Verified]` (`concierge.ts:53`) |
| `RATE_LIMIT_AI_ANON` | `5/min`, `15/day` | Chat requests per `visitorSessionHash` | Rolling/UTC day (PG) | `[Verified]` (PRD) |
| `RATE_LIMIT_AI_AUTH` | `10/min`, `60/day` | Chat requests per `authUserId` | Rolling/UTC day (PG) | `[Verified]` (PRD) |
| `NGINX_CONCIERGE_CHAT_RATE` | `20 req/m`, `burst=5` | Per `CF-Connecting-IP` on `/api/concierge` (update `ensu.conf:6` from `12r/m`) | Nginx edge | `[Proposed]` (aligns to PRD) |
| `NGINX_CONCIERGE_READ_RATE` | `30 req/m`, `burst=10` | Per `CF-Connecting-IP` on `/api/concierge/thread` | Nginx edge | `[Proposed]` |
| `RATE_LIMIT_PLANNER_MUTATION` | `30/min` | `PATCH /planner-state` per thread owner | Rolling 60s (PG) | `[Proposed]` |
| `RATE_LIMIT_BOOKING_CONFIRM` | `5/60s` | `booking_request_confirm:${authUserId}` | Rolling 60s (PG) | `[Verified]` (`rate-limit/index.ts:32`) |
| `RATE_LIMIT_HUMAN_ASSISTANCE` | `5/10min` | `human_assist:${authUserId \| visitorSessionHash}` (`confirm` & fallback only; `cancel` unthrottled) | Rolling 10m (PG) | `[Proposed]` |
| `RATE_LIMIT_PDF_ANON` / `AUTH` | Anon `2/m, 5/d`; Auth `5/m, 20/d` | Free PDF exports per actor | Rolling/UTC day (PG) | `[Proposed]` / Gate #5 |
| `CONCIERGE_CONTEXT_MAX_RECENT_TURNS` | `12` | Completed turns (`user`+`assistant`) | Per LLM run | `[Proposed]` / Gate #5 |
| `CONCIERGE_CONTEXT_MAX_TOKENS` | `6000` | Input context tokens | Per LLM run | `[Proposed]` / Gate #5 |
| `CONCIERGE_TOOL_LOOP_MAX_ITERATIONS` | `6` | **Model iterations** (`agentLoopStrategy`), NOT tool count | Per LLM run | `[Proposed]` |
| `CONCIERGE_MAX_TOOL_CALLS_PER_TURN` | `4` | Tool calls within one model turn | Per turn | `[Proposed]` |
| `CONCIERGE_MAX_TOOL_CALLS_PER_RUN` | `10` | Total tool calls across complete run | Per LLM run | `[Proposed]` |
| `CONCIERGE_MAX_APPROVAL_OPS_PER_TURN` | `1` | Booking or escalation proposal per turn | Per turn (DB `UNIQUE`) | `[Proposed]` |
| `CONCIERGE_TURN_LEASE_MS` | `130000` | Per-thread active LLM lease (130s > Nginx 120s), renewed every `30000` ms | Per run | `[Proposed]` |
| `APPROVAL_EXPIRY_MS` | `900000` | Pending booking/quote validity (15 min) | From proposal commit | `[Proposed]` |
| `ESCALATION_EXPIRY_MS` | `900000` | Pending human-assistance confirmation TTL (15 min) | From proposal commit | `[Proposed]` |
| `MAX_APPROVAL_EXECUTION_ATTEMPTS` | `4` | Total execution attempts (`1` initial + `3` retries) | Per `ai_approval_operations` | `[Proposed]` |
| `ANON_COOKIE_TTL_SEC` | `2592000` | 30 days | Cookie `Max-Age` | `[Verified]` (`concierge.ts:186`) |
| `ANON_COOKIE_CLOCK_SKEW_SEC` | `60` | Max tolerated future `issuedAt` | Cookie verification | `[Proposed]` |
| `ANON_COOKIE_SECRET_MIN_BYTES` | `32` | Minimum UTF-8 secret byte length | Startup check | `[Proposed]` |
| `CF_NEURONS_DAILY_QUOTA` | `10000` (80% = `8000`) | Workers AI neuron circuit (`@cf/baai/bge-m3` only) | Daily UTC (PG) | `[Verified]` (`shared/src/index.ts:138`) |
| `CF_PDF_ACCOUNT_RATE` | `1 req / 20s` (Free) / `30 req / 1s` (Paid) | Global account throttle | `ai_usage_definer` | `[Proposed]` / Gate #3 |
| `CONCIERGE_PDF_MAX_CONCURRENT_RENDERS` | `1` (Free) / `3` (Paid) | In-process semaphore (rejects `503 PDF_CONCURRENCY_BUSY` if full, no queueing) | `ensu-web.service` | `[Proposed]` / Gate #3 |
| `CONCIERGE_PDF_DAILY_MS_FREE` | `600000` | 10 min/UTC day | `ai_quota_config` | `[Verified]` CF Free |
| `CONCIERGE_PDF_MONTHLY_MS_PAID` | `36000000` | 10 hr/UTC month included | `ai_quota_config` | `[Verified]` CF Paid |
| `CONCIERGE_PDF_TIMEOUT_MS` | `25000` | HTTP `AbortSignal.timeout` | Per Browser Run call | `[Proposed]` / Gate #3 |
| `CONCIERGE_PDF_RESERVE_MS` | `30000` | Covers CF default 30s action timeout | Per reservation | `[Proposed]` / Gate #3 |
| `CONCIERGE_PDF_RESERVE_TTL_MS` | `60000` | Lease before stale -> `'uncertain'` | `ai_pdf_reservations` | `[Proposed]` |
| `CONCIERGE_PDF_MAX_HTML_BYTES` | `262144` | 256 KB max self-contained HTML | Pre-call guard | `[Proposed]` |
| `CONCIERGE_PDF_MAX_BYTES` | `10485760` | 10 MB streaming PDF abort cap | Stream reader | `[Proposed]` |
| `CONCIERGE_MAX_ITINERARY_STOPS` | `20` | Max stops in planner/PDF | Validation | `[Proposed]` |
| `PDF_CIRCUIT_BREAKER` | `3` errors in `300s` -> `60s` open | Global singleton `ai_pdf_circuit_state` | Survives UTC midnight/month | `[Proposed]` |
| `RAG_FALLBACK_PROBE_LIMIT` | `501` | `500` retained + overflow flag | Retrieval fallback | `[Proposed]` |
| `NGINX_TIMEOUTS` | `120s` (`/concierge`), `45s` (`/pdf`) | `proxy_read_timeout` | Nginx | `[Proposed]` |

---

## 7. Product Interaction Contract (`Guided`, `Chat`, `Plan`)

* **Guided Mode (`active_mode = 'guided'`):** Progressive 8-step planner (`current_step`: `'destination' | 'duration' | 'interests' | 'style' | 'companions' | 'budget' | 'conditional' | 'review'`). Supports back/edit/restart (`POST /api/concierge/thread/archive`), resume, and save progress.
* **Chat Mode (`active_mode = 'chat'`):** Free-form Q&A grounded in PostgreSQL + approved `ai_knowledge_chunks`.
* **Plan Workspace Tab:** Renders validated stops, safety notices, verified vs. unverified indicators, and direct **Export Free Personalized PDF** button (`POST /api/concierge/pdf`).
* **No 18th Screen:** Embedded inside [ConciergeDrawer.tsx](../../apps/web/src/components/ai/ConciergeDrawer.tsx) across the 17 MVP screens.

---

## 8. Exactly 13 Controlled Tools & Explicit Intent Proof (`TOOL-INTENT-01`)

`[Verified]` Exact 13 tools in [tools-registry.ts](../../packages/domain/src/ai-guardrails/tools-registry.ts) (no 14th public LLM RAG tool; RAG context is injected server-side):

| # | Tool Name | Auth / Class | Key Input Fields (Zod) | Key Output / Behavior |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `search_destinations` | Read-only (Class 1/3+) | `query?`, `wave? (1..4)`, `locale ('id'\|'en', default 'id')` | `Array<{ id, slug, name, wave }>` from `regions` |
| 2 | `search_experiences` | Read-only (Class 1/3+) | `destinationSlug?`, `category?`, `dateRange?`, `maxPriceIdr?`, `locale` | `Array<{ id, slug, title, category, basePriceIdr, isFrozenSafety }>` |
| 3 | `search_itinerary_products` | Read-only (Class 1/3+) | `destinationSlug?`, `locale` | `Array<{ id, slug, title, priceIdr, minBookingThresholdIdr }>` (Screen 5 Ready-Made) |
| 4 | `get_product_details` | Read-only (Class 1/3+) | `slug` | `{ id, slug, titleId, titleEn, basePriceIdr, inventoryMode, minimumAdvanceHours, isHighRisk, isFrozenSafety }` |
| 5 | `check_product_availability` | **Explicit Intent Required** | `experienceId`, `startDate?`, `endDate?`, `paxCount?`, `unitCount?`, `slotLabel?` | `{ status: 'AVAILABLE'\|'UNAVAILABLE'\|'REQUIRES_INFO'\|'INELIGIBLE', available, remainingCapacity, capacityBasis?, reason?, missingFields? }` |
| 6 | `calculate_trip_budget` | Read-only (Class 1/3+) | `items: [{ experienceId, unitPriceIdr, quantity }]`, `applyPdfCreditId?` | Server recalculates from canonical `experiences.base_price_idr` & `itinerary_orders` credit (`credit_cap_3p`): `{ grossTotalIdr, creditAppliedIdr, netPayableIdr }` |
| 7 | `calculate_route` | Read-only (Class 1/3+) | `originHubCode`, `destinationRegionSlug`, `travelProfile` | Delegates to `RoadRoutingProvider` (never `ST_Distance`): `{ originHubCode, destinationRegionSlug, estimatedDriveHours, requiresHMinus1, notes }` |
| 8 | `get_supplier_information` | Read-only (Class 1/3+) | `supplierId` | Masked public profile: `{ supplierId, displayName, kybApproved, supportsUrgentSla }` |
| 9 | `generate_itinerary_draft` | Class 4 (or Class 2 synthetic) | `corridorWave1RegionIds (min 1)`, `days (1..21)`, `paxProfile` | Synthesizes candidate stops `{ paxProfile, stops[] }`; never persists directly without `validate_itinerary` |
| 10 | `validate_itinerary` | Deterministic Validator | `paxProfile`, `stops[]` (server ignores LLM safety booleans) | `{ valid, violations[], requiredProtocols[] }` using DB safety + WIB + `RoadRoutingProvider` |
| 11 | `generate_itinerary_pdf` | Read-only Checkout/Preview | `itineraryProductId?`, `customDraftId?` | Preserves PRD Screen 5 semantics: `{ action: 'REDIRECT_READY_MADE_CHECKOUT' \| 'SUMMARY_PREVIEW', checkoutUrl }`. **Never** generates free personalized PDF. |
| 12 | `create_booking_request` | **Auth + Approval Gated** | `experienceId`, `startDate`, `endDate`, `paxCount`, `unitCount?`, `slotLabel?`, `applyPdfCreditId?` | Anonymous -> `AUTH_REQUIRED` (`/login` Screen 6); Auth -> snapshots server-calculated `quoted_total_idr` & `quoted_policy_version` into `ai_approval_operations` (`AI-APPROVAL-01`); execution creates `SUPPLIER_REVIEW` booking. |
| 13 | `request_human_assistance` | **Lightweight Confirmation** | `category ('CUSTOM_COMPLEX'\|'SAFETY'\|'DISPUTE'\|'PAYMENT_HELP')`, `summary (min 5)` | Disabled in Class 3 pre-ZDR. Proposes `ai_escalation_confirmations` (`ESC-01`); never uses booking approval or booking rate limit. |

* **Explicit Intent Proof (`TOOL-INTENT-01` `[Proposed]`):** `check_product_availability` MUST NOT execute solely because the LLM emitted a tool call or `explicitIntent: true`. `onBeforeToolCall` permits execution only if: (a) the request is `POST /api/concierge` with `action: 'check_availability'`, OR (b) the **current** raw `user` message matches deterministic availability-intent patterns in `id` or `en` (e.g., `/\b(cek|ketersediaan|tersedia|slot|jadwal|kuota|availability|available|check\s+dates?|open\s+slots?)\b/i` or explicit date + pax/unit query). Once intent passes, missing `startDate`/`paxCount` passes through to the tool to return `REQUIRES_INFO` (`missingFields`); if intent fails, `onBeforeToolCall` returns `{ type: 'skip', result: { status: 'REQUIRES_EXPLICIT_INTENT' } }`.

---

## 9. Domain Model and Marketplace Invariants

Preserves all PRD marketplace contracts:
* **1 Supplier / Order**, **Request-to-Book** default (`ED-07`), inventory locked at `SUPPLIER_CONFIRMED` across `PER_PAX`, `PER_UNIT`, `PER_SLOT`.
* **IDR Canonical & Checkout (`OP-14`):** DOKU primary (+ QRIS Cross-Border per `VQ-01`), Midtrans fallback adapter, Wise 1P >Rp15M.
* **Ready-Made PDF Credit (`T3`):** ~Rp210,000 product on Screen 5; single-use credit unlocked on eligible bookings `>= Rp2,500,000`, atomically locked via `SELECT ... FOR UPDATE` (`packages/domain/src/itineraries/index.ts`), `3P` margin-protected (`credit_cap_3p`), persisted via `itinerary_orders.credited_to_booking_id` and `bookings.pdf_credit_applied_idr`.
* **AI Concierge Is Not an Alternative Booking Engine:** `create_booking_request` calls `createBookingRequestCoreTx` inside `Tx 2`, inheriting all `SUPPLIER_REVIEW` SLAs, insurer confirmation (`0005`), active-hold aggregation (`0005`), and safety freeze gates.

---

## 10. Provider Isolation, Capabilities, and Data Classification (`PRIV-CLASS-01`)

### 10.1 Environment & Startup Validation Matrix

| `AI_ENVIRONMENT` | `APP_DEPLOYMENT_ENVIRONMENT` | `NODE_ENV` | Startup Outcome | Concierge / Advanced / Fallback |
| :--- | :--- | :--- | :--- | :--- |
| `development` | `local` | `development` | **Allow (Dev)** | `nvidia/nemotron-3-ultra-550b-a55b:free` / `baidu/ernie-5.5-flash-preview:free` / `openrouter/free` (`tools: []`) |
| `development` | `production` or `preview` | any | **FAIL CLOSED (Startup Crash)** | Forbidden: OpenRouter Free must never run in prod/preview |
| `production` | `production` | `production` | **Allow (Prod)** | `qwen3.7-flash` (Alibaba direct) / `mimo-v2.6-pro` (Xiaomi direct) / **No Fallback** |
| `production` | `local` | any | **FAIL CLOSED (Startup Crash)** | Prevents accidental paid prod calls from local dev |
| `preview` | `preview` | any | `[Requires Approval]` Gate #5 | Fails closed until preview provider is approved; never OpenRouter Free for real user data |
| `test` | `ci` | `test` | **Allow (CI)** | Deterministic Mock Adapters only; zero network calls |

### 10.2 Provider Capability Registry (`[Proposed]`)

All model capabilities (`toolCalling`, `sequentialToolCalling`, `structuredOutput`, `streaming`, `errorSemantics`) default to `'unknown'` (`'verified_supported' | 'verified_unsupported' | 'unknown'`). Live capability probes (`T-PRB-01`) require `AI_LIVE_PROBE=1`, explicit authorization, and synthetic/public inputs only.

### 10.3 Data Classification (`Class 1–5`) Across ALL External AI Boundaries

* **Class 1:** Public catalog & approved `SUMATRA_SAFETY_POLICIES` -> Allowed everywhere.
* **Class 2:** Server-created synthetic fixtures (`ai_threads.is_synthetic_fixture = true`, set **only** by `development`/`ci` server harnesses; RLS `WITH CHECK (is_synthetic_fixture = false)` for `traveler`/`anonymous`) -> Allowed in `development`/`ci`, **Blocked** in `production`/`preview`.
* **Class 3:** Strictly stateless public FAQ (`messageCount === 0`, `ai_planner_states === null`, `authUserId === null`, strict FAQ/PII check, read-only catalog/safety tools only; `request_human_assistance` & mutating tools disabled) -> Allowed.
* **Class 4:** Real anonymous/authenticated preferences, drafts, transcripts, `summaryText`, compaction inputs, **RAG query embeddings**, reranking, approval/escalation summaries, **free PDF HTML** -> **Blocked** in `development` (OpenRouter Free), **Blocked** in `production` until **per-provider, per-model, per-endpoint** DPA + ZDR + region approvals pass (Gate #1 Alibaba, Gate #2 Xiaomi, Gate #3 Cloudflare Browser Run + Workers AI embeddings). PII scrubbing **never** downgrades Class 4 to Class 3.
* **Class 5:** Passports, NIK, payment/card data, auth tokens, supplier secrets -> **Blocked everywhere**.

### 10.4 Model Privacy Evidence & 80% Circuit Scope

* **Alibaba `qwen3.7-flash` (Gate #1 `[Requires Approval]`):** Official Alibaba Cloud Model Studio Singapore ZDR docs (`2026-12-04`) list `qwen-flash` ZDR series starting at `qwen3.8-flash` (with workspace-level ZDR toggle); `qwen3.7-flash` requires explicit contractual confirmation that the exact API path/model is ZDR-covered—or an explicit owner decision to upgrade to `qwen3.8-flash`.
* **Xiaomi `mimo-v2.6-pro` (Gate #2 `[Requires Approval]`):** No verified signed DPA, Singapore endpoint confirmation, retention policy, or subprocessor list exists; Class 4 remains **`[Blocked]`**.
* **Cloudflare 80% Neuron Circuit (`CF_NEURONS_DAILY_QUOTA`):** Applies solely to Cloudflare Workers AI (`@cf/baai/bge-m3` embeddings/reranking in worker/public RAG), NOT to direct Alibaba/Xiaomi LLM calls (there is no Cloudflare-to-Alibaba LLM failover).

---

## 11. Turn Lifecycle, Thread Concurrency Lease & Transcript Authority (`AI-TURN-01`)

### 11.1 Durable Per-Thread Active-Generation Lease & Turn Retry Semantics

`ai_threads FOR UPDATE` only serializes the short DB transaction, not the LLM stream. Therefore `ai_threads` carries a durable generation lease:
* `active_run_id uuid`, `active_turn_id text`, `active_lease_token uuid`, `active_lease_expires_at timestamptz`.
* **Acquisition & Conflict:** On `POST /api/concierge` (`chat | generate_plan | refine_plan | check_availability`):
  * If `threadId` is omitted, create a new `ai_threads` row first (issuing `ensu_ai_anon` if anonymous) and acquire the lease in the same transaction.
  * Lock `(0) ai_threads FOR UPDATE`. If `active_lease_token IS NOT NULL AND active_lease_expires_at > clock_timestamp()`:
    * If `active_turn_id === turnId` and `payloadSha256` differs -> `409 IDEMPOTENCY_KEY_CONFLICT`; otherwise -> `409 THREAD_TURN_IN_PROGRESS`.
  * If `active_turn_id` is not running and `ai_messages` (`role = 'user', turn_id = $turnId`) already exists: if `payloadSha256` differs -> `409 IDEMPOTENCY_KEY_CONFLICT`; if `assistant.status === 'completed'` -> return deterministic replay; if `assistant.status IN ('failed', 'aborted')` -> allow retry with same `turnId` + `payloadSha256`, resetting `assistant.status = 'streaming'`.
  * Otherwise acquire `active_lease_token = randomUUID()`, `active_lease_expires_at = clock_timestamp() + interval '130 seconds'`, insert/upsert `user` (`status = 'completed'`) and `assistant` (`status = 'streaming'`).
* **Heartbeat Renewal & Fencing Release:** Between `agentLoopStrategy` iterations (every `<= 30s`), renew `UPDATE ai_threads SET active_lease_expires_at = clock_timestamp() + interval '130 seconds' WHERE id = $1 AND active_lease_token = $2` (abort stream if 0 rows updated). `ChatMiddleware` `onFinish` sets `assistant.status = 'completed'` (or `'awaiting_approval'` if an approval/escalation card was proposed); `onAbort` sets `'aborted'`; `onError` sets `'failed'`—all clearing `active_run_id/active_turn_id/active_lease_token/active_lease_expires_at` **strictly `WHERE id = $1 AND active_lease_token = $2`**.
* **Pending Approval Does Not Block Chat:** `onFinish` releases the thread generation lease while `ai_approval_operations.decision_status` remains `'pending'`. New `Chat` turns may proceed while earlier approval cards remain immutable and executable.

### 11.2 Server-Authoritative Transcript (`@tanstack/ai-client@1.2.1` Verified)

`[Verified]` `fetchServerSentEvents` (`connection-adapters.js:764`) calls `buildRunAgentInputBody(messages, data, ...)` which serializes client `messages[]` by default.
* **v10 Protocol:** [ConciergeDrawer.tsx](../../apps/web/src/components/ai/ConciergeDrawer.tsx) wraps `fetchClient` to strip historical `messages` and send **only** `{ action, threadId?, turnId, message? }`. The server **never** trusts browser-supplied history; it reconstructs model context from PostgreSQL (`ai_threads.summary_text` + last `12` completed turns within `6000` tokens).

### 11.3 `@tanstack/ai@1.8.0` Sequential Tool Batch & Loop Limits (`AI-BATCH-01`)

* Set `toolExecution: 'sequential'` (default is `'parallel'` per `tool-calls.js:560`).
* `agentLoopStrategy: ({ iterationCount }) => !hasProposedGateInRun && iterationCount < CONCIERGE_TOOL_LOOP_MAX_ITERATIONS` (`6` model iterations, distinct from `4` tool calls/turn and `10` tool calls/run).
* In `onBeforeToolCall`: enforce `TOOL-INTENT-01` for `check_product_availability`, and once a booking approval or escalation confirmation is proposed in the run, return `{ type: 'skip', result: { status: 'TURN_APPROVAL_GATE_CLOSED' } }` (`tool-calls.js:354-386`) for any remaining tools in that turn.
* `needsApproval: true` is **removed** from [tools-registry.ts](../../packages/domain/src/ai-guardrails/tools-registry.ts).

---

## 12. Simplified Application-Owned Approval & Escalation Lifecycles

### 12.1 Eliminating `G+1..G+4` Dual Assistant Rows (`AI-APPROVAL-01`)

* `ai_messages` is strictly the **conversation transcript**: **at most 1 `user` row and 1 `assistant` row per `(thread_id, turn_id)`**.
* `ai_approval_operations` is the **sole authoritative state machine** for booking approval & execution, storing `canonical_args_json` directly (omitted from `ApprovalOperationDto`).
* `ai_approval_attempts` (`UNIQUE (approval_operation_id, idempotency_key)`) is the **idempotency & attempt ledger**, persisting `outcome_json` once execution finishes.

### 12.2 Booking Approval State Machine (`create_booking_request`)

* **`decision_status`:** `'pending' | 'approved' | 'rejected' | 'expired'` (`expires_at = created_at + 15m` expires `'pending'` only).
* **`execution_status`:** `'not_started' | 'running' | 'retryable_failed' | 'completed' | 'terminal_failed'`.
* **Valid Transitions:**
  * Proposal: `('pending', 'not_started')`.
  * Expire (`expires_at <= clock_timestamp()`): `('pending', 'not_started') -> ('expired', 'not_started')` (`410 APPROVAL_EXPIRED`).
  * Reject: `('pending', 'not_started') -> ('rejected', 'not_started')` (`200`).
  * Approve (Attempt 1): `('pending', 'not_started') -> ('approved', 'running')` (acquires `execution_lease_token`, `lease_expires_at = clock_timestamp() + 90s`).
  * Execution Success or Domain Refusal (`INELIGIBLE`, `UNAVAILABLE`, `INVALID_INPUT`): `('approved', 'running') -> ('approved', 'completed')`.
  * Terms Changed / Incomplete Evaluation (`BOOKING_TERMS_CHANGED`): `('approved', 'running') -> ('approved', 'terminal_failed')`.
  * Transient Failure / Expired `'running'` Lease: `('approved', 'running') -> ('approved', 'retryable_failed')` (if `execution_attempt_count < 4`) OR `('approved', 'terminal_failed')` (if `execution_attempt_count >= 4`).
  * Retry (`execution_attempt_count < 4` & no live lease): `('approved', 'retryable_failed' | expired 'running') -> ('approved', 'running')`.

### 12.3 Separate Lightweight Human Assistance Lifecycle (`ESC-01`)

`request_human_assistance` **does NOT use `ai_approval_operations` or booking rate limits**:
* Tool proposal inserts `ai_escalation_confirmations` (`status: 'pending' | 'confirmed' | 'cancelled' | 'expired'`, `expires_at = created_at + ESCALATION_EXPIRY_MS` (`900000` ms)).
* Explicit user action calls `POST /api/concierge` (`action: 'escalation_confirm'`, `{ threadId, confirmationId, decision: 'confirm' | 'cancel', idempotencyKey }`):
  * If `decision === 'confirm'`: check `RATE_LIMIT_HUMAN_ASSISTANCE` (`5 / 10min` keyed by `auth:${authUserId}` or `anon:${visitorSessionHash}`).
  * If `decision === 'cancel'`: unthrottled; transitions `'pending' -> 'cancelled'` (`200`).
  * If `status === 'pending' && expires_at <= clock_timestamp()`: transitions `'pending' -> 'expired'` (`410 ESCALATION_EXPIRED`).
  * Conflict: opposite decision on `'confirmed'`/`'cancelled'` -> `409 ESCALATION_DECISION_CONFLICT`; same `(confirmation_id, idempotency_key)` -> `200` replay; same `idempotency_key` with different `request_hash` -> `409 IDEMPOTENCY_KEY_CONFLICT`.
  * On `'confirm'`: inserts `ai_escalations` (`UNIQUE (confirmation_id) WHERE confirmation_id IS NOT NULL`), sets `status = 'confirmed', escalation_id = ...`, commits `200`.
* **Non-LLM Fallback:** When Class 4 AI is disabled (`503 PERSONALIZED_AI_UNAVAILABLE`), `POST /api/concierge/escalate-fallback` writes directly to `ai_escalations` under `RATE_LIMIT_HUMAN_ASSISTANCE` without invoking any LLM.

---

## 13. Transaction, Idempotency & Recovery Contract (`TX-APPROVAL-01`)

### 13.1 Canonical JSON & Idempotency Rules

* **Canonical JSON Serialization (`v1`):** UTF-8 NFC strings; object keys sorted lexicographically by UTF-16 code unit; finite numbers only (`-0` normalized to `0`); dates as ISO-8601 `YYYY-MM-DD` / UTC `...Z`; `undefined` omitted, `null` preserved; array order preserved. Hashed with `SHA-256` hex.
* **Idempotency Matrix:** Every mutating action checks `(scope, idempotency_key)`: same key + same `request_hash` -> replay persisted outcome (`200` if `outcome_json IS NOT NULL`); same key + different `request_hash` -> `409 IDEMPOTENCY_KEY_CONFLICT`; opposite decision on terminal/decided op -> `409 APPROVAL_DECISION_CONFLICT`. After `429` or `503` (`retryable_failed`), client issues a fresh `idempotencyKey` for retry (retrying the old failed key replays the recorded error or re-executes only if the prior attempt crashed with `outcome_json IS NULL` and expired lease).

### 13.2 Simplified 3-Transaction Choreography & Global Lock Order

**Global Acyclic Lock Order:** `(0) ai_threads FOR UPDATE -> (1) ai_messages (user/assistant for turn) -> (2) ai_planner_states -> (3) ai_safety_acknowledgments -> (4) ai_approval_operations -> (5) ai_approval_attempts -> (6) ai_escalation_confirmations -> (7) ai_escalations -> (8) ai_tool_audit_logs -> (9) domain tables (rate_limit_buckets, bookings, availability_schedules, notifications_outbox, pgboss.job)`.

Because [booking-request.server.ts](../../apps/web/src/server/booking-request.server.ts) (`line 185`) already injects `deps.consumeRateLimit`, **v10 eliminates `Admission Tx`**:

1. **`Tx 1` (Decision, One-Time Rate-Limit Admission & Lease Acquisition):**
   * Locks `(0) ai_threads -> (4) ai_approval_operations -> (5) ai_approval_attempts`.
   * **Idempotency & Conflict Check First:** Lookup `(approval_operation_id, idempotency_key)` in `ai_approval_attempts`. If found with different `request_hash` -> `409 IDEMPOTENCY_KEY_CONFLICT`. If found with `outcome_json IS NOT NULL` -> return persisted `outcome_json` (`200`). Check opposite decision (`reject` vs `approved` or vice versa) -> `409 APPROVAL_DECISION_CONFLICT`.
   * **Terminal / Lost-ACK Check:** If `execution_status IN ('completed', 'terminal_failed')` OR `EXISTS (SELECT 1 FROM bookings WHERE ai_approval_operation_id = $opId)`: reconcile `execution_status = 'completed'`, `resulting_booking_id = booking.id`, synthesize DTO if `outcome_json IS NULL`, return `200` (or `409 APPROVAL_RECOVERY_EXHAUSTED` if `terminal_failed` and caller sent `decision: 'retry'` with a new key).
   * **Expiry / Reject:** Handle `'pending'` expiry (`410 APPROVAL_EXPIRED`) or `'reject'` (`200`, audit log `REJECTED`).
   * **Initial Approve (`decision_status = 'pending'`):** Call `consumePgRateLimitTx(tx, 'booking_request_confirm:' + authUserId, ...)` **inside `Tx 1`**. If `!rate.allowed`, roll back `Tx 1` and return `429 RATE_LIMITED` (zero `execution_attempt_count` burned!). If allowed, set `decision_status = 'approved'`, `execution_status = 'running'`, `execution_lease_token = randomUUID()`, `execution_lease_expires_at = clock_timestamp() + 90s`, insert `ai_approval_attempts`, commit.
   * **Retry (`decision_status = 'approved'`):** Quota was already admitted in initial `Tx 1`! If live `execution_lease_expires_at > clock_timestamp()`, return `409 APPROVAL_EXECUTION_IN_PROGRESS`. If `execution_attempt_count >= 4`, set `execution_status = 'terminal_failed'`, commit, return `409 APPROVAL_RECOVERY_EXHAUSTED`. Otherwise acquire new `execution_lease_token`, set `execution_status = 'running'`, insert/reuse `ai_approval_attempts`, commit.
2. **`Tx 2` (Deterministic Booking Execution):**
   * Locks `(0) -> (4) ai_approval_operations` (verifies `execution_lease_token = $token`, `user_id = $authUserId`).
   * Increments `execution_attempt_count = execution_attempt_count + 1`.
   * Reads `canonical_args_json` directly from `ai_approval_operations`.
   * **Quote & Policy Re-Verification:** Compares current `experiences.policy_version` (`catalog.ts:66`) and server-recomputed `financialSnapshot.netPayableIdr` against `quoted_policy_version` & `quoted_total_idr`. Mismatch -> `execution_status = 'terminal_failed'` (`BOOKING_TERMS_CHANGED`), update `ai_approval_attempts.outcome_json`, commit `200` with `outcome.type = 'domain_refusal'`.
   * Calls `createBookingRequestCoreTx` with **`skipRateLimit: true`** and **`aiApprovalOperationId: op.id`** (single transaction, no nested tx; writes `bookings`, `bookingStatusAuditLogs`, `notificationsOutbox`, `enqueueJobInTx`).
   * On booking created OR domain refusal (`INELIGIBLE`, `UNAVAILABLE`, `INVALID_INPUT`): sets `execution_status = 'completed'`, `execution_lease_token = NULL`, `resulting_booking_id = booking?.id ?? null`, persists serialized response in `ai_approval_attempts.outcome_json`, commits `200`.
3. **`Tx 3` (Ambiguous-Commit Read-Back & Lease-Fenced Failure):**
   * Runs on thrown error from `Tx 2`. Locks `(0) -> (4) ai_approval_operations -> (5) ai_approval_attempts`.
   * Reads `bookings WHERE ai_approval_operation_id = $opId`. If booking exists: reconciles `execution_status = 'completed'`, `resulting_booking_id = booking.id`, `execution_lease_token = NULL`, updates `ai_approval_attempts.outcome_json`, commits `200` (never downgrades!).
   * Otherwise: **verify `op.execution_lease_token === $leaseToken`** (if mismatch, abort `Tx 3` without clobbering a newer retry's live lease!). Set `execution_lease_token = NULL`, `execution_status = (execution_attempt_count >= 4 ? 'terminal_failed' : 'retryable_failed')`, update `ai_approval_attempts.outcome_json` (error record), commit, return `503 BOOKING_EXECUTION_FAILED`.

---

## 14. Thread Ownership, Cookie Security (`SEC-COOKIE-01`) & Multi-Device Recovery

* **Startup Secret Enforcement:** `ANON_AI_COOKIE_SECRET` (`>= 32` bytes UTF-8) required eagerly at startup when `APP_DEPLOYMENT_ENVIRONMENT IN ('production', 'preview')` OR `NODE_ENV === 'production'`. Zero fallback to `BETTER_AUTH_SECRET` or hardcoded dev secrets. Optional `ANON_AI_COOKIE_SECRET_PREVIOUS` (`>= 32` bytes) for rotation.
* **3-Part Token:** `${visitorId}.${issuedAtEpochSec}.${hmacHex}` signed with `HMAC-SHA256(secret, 'ensu:anon-cookie:v1:' + visitorId + ':' + issuedAtEpochSec)`. Validates UUIDv4/v7, `issuedAt <= now + 60s` and `>= now - 2592000s`, hex format, and length-checked `crypto.timingSafeEqual`.
* **`visitor_session_hash`:** Domain-separated `sha256Hex('ensu:visitor-hash:v1:' + visitorId)` (survives cookie HMAC rotation).
* **Cookie & Origin Policy:** `HttpOnly; Path=/; SameSite=Lax; Max-Age=2592000` (`; Secure` in prod/preview). Mutating endpoints (`POST`, `PATCH`) enforce exact `Origin` match against `APP_CANONICAL_ORIGIN` (never trusting `Host`). Missing/untrusted `Origin` -> `403 FORBIDDEN_ORIGIN`.
* **Claim & Multi-Device Recovery:**
  * `POST /api/concierge/thread/claim`: Better Auth + `ensu_ai_anon` required. Locks `(0) ai_threads FOR UPDATE`. Idempotent `200` if already owned by `authUserId`. If `user_id IS NULL AND visitor_session_hash = $hash` -> updates `ai_threads` (`user_id = $authUserId, visitor_session_hash = NULL, claimed_at = now()`) **AND** updates `ai_escalation_confirmations` and `ai_escalations` (`SET user_id = $authUserId, visitor_session_hash = NULL WHERE thread_id = $threadId AND user_id IS NULL`).
  * **Second Device (`GET /api/concierge/thread?threadId=<uuid?>`):** Zero SQL writes. Authenticated without `threadId` selects most recent non-archived thread (`archived_at IS NULL ORDER BY last_activity_at DESC, id DESC LIMIT 1`) + `threadsSummary[]`. If caller also holds `ensu_ai_anon` matching an unclaimed thread (`user_id IS NULL AND visitor_session_hash = $hash AND archived_at IS NULL ORDER BY last_activity_at DESC, id DESC LIMIT 1`), sets `claimableAnonymousThreadId`. On first anonymous visit with no cookie, sets `Set-Cookie: ensu_ai_anon=...` and returns `threadId: null`.

---

## 15. Database Schema and Migration Design (`DB-SCHEMA-01`)

Migration `0009_ai_concierge_planner_rls.sql` (preceded by `bootstrap-ai-usage-role.sql` run by superuser/migration owner; `curated_route_corridors` isolated in `0010_curated_route_corridors.sql` if Option B is chosen):

```sql
-- bootstrap-ai-usage-role.sql (superuser / migration owner)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_usage_definer') THEN
    CREATE ROLE ai_usage_definer NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END $$;
```

Key `0009_ai_concierge_planner_rls.sql` definitions:
1. **Enums:** `CREATE TYPE public.ai_message_status AS ENUM ('pending','streaming','awaiting_approval','completed','failed','aborted');` (reuse existing `ai_escalation_category`, `ai_escalation_status`, `ai_locale`, `ai_message_role`, `ai_source_type` from `0001`).
2. **`ai_threads`:** Add `summary_text text`, `summary_revision int NOT NULL DEFAULT 0`, `compacted_through_message_id uuid REFERENCES public.ai_messages(id) ON DELETE SET NULL`, `compaction_status text NOT NULL DEFAULT 'idle' CHECK (compaction_status IN ('idle','running','failed'))`, `compaction_lease_expires_at timestamptz`, `active_run_id uuid`, `active_turn_id text`, `active_lease_token uuid`, `active_lease_expires_at timestamptz`, `is_synthetic_fixture boolean NOT NULL DEFAULT false`, `claimed_at timestamptz`, `archived_at timestamptz`, `last_activity_at timestamptz NOT NULL DEFAULT now()`, plus `CHECK (user_id IS NULL OR user_id <> '')` and `CHECK (visitor_session_hash IS NULL OR visitor_session_hash <> '')`.
3. **`ai_messages`:** (a) Add nullable `turn_id text`, `status public.ai_message_status`, `parts_json jsonb`, `payload_sha256 text`, `is_fallback boolean NOT NULL DEFAULT false`, `updated_at timestamptz NOT NULL DEFAULT now()`; (b) `SET LOCAL app.actor_role = 'admin';` then backfill `UPDATE public.ai_messages SET turn_id = 'legacy-' || id::text, status = 'completed', parts_json = jsonb_build_array(jsonb_build_object('type','text','text',content_scrubbed)) WHERE turn_id IS NULL;`; (c) `ALTER COLUMN turn_id SET NOT NULL, ALTER COLUMN status SET NOT NULL`; (d) `CREATE UNIQUE INDEX uq_ai_messages_thread_turn_role ON public.ai_messages (thread_id, turn_id, role);`.
4. **`ai_approval_operations`:** `id uuid PK DEFAULT uuidv7()`, `thread_id uuid NOT NULL REFERENCES public.ai_threads(id) ON DELETE CASCADE`, `turn_id text NOT NULL`, `tool_call_id text NOT NULL`, `user_id text NOT NULL CHECK (user_id <> '')`, `decision_status text NOT NULL CHECK (decision_status IN ('pending','approved','rejected','expired'))`, `execution_status text NOT NULL CHECK (execution_status IN ('not_started','running','retryable_failed','completed','terminal_failed'))`, `execution_attempt_count int NOT NULL DEFAULT 0`, `execution_lease_token uuid`, `execution_lease_expires_at timestamptz`, `last_error_code text`, `canonical_args_json jsonb NOT NULL`, `canonical_args_hash text NOT NULL`, `display_summary_json jsonb NOT NULL`, `quoted_total_idr bigint NOT NULL`, `quoted_currency char(3) NOT NULL DEFAULT 'IDR'`, `quoted_policy_version int NOT NULL`, `resulting_booking_id uuid REFERENCES public.bookings(id) ON DELETE RESTRICT`, `expires_at timestamptz NOT NULL`, `created_at timestamptz NOT NULL DEFAULT now()`, `updated_at timestamptz NOT NULL DEFAULT now()`, `UNIQUE (thread_id, turn_id)`, `UNIQUE (thread_id, turn_id, tool_call_id)`.
5. **`ai_approval_attempts`:** `id uuid PK DEFAULT uuidv7()`, `approval_operation_id uuid NOT NULL REFERENCES public.ai_approval_operations(id) ON DELETE CASCADE`, `idempotency_key text NOT NULL`, `request_hash text NOT NULL`, `decision text NOT NULL CHECK (decision IN ('approve','reject','retry'))`, `outcome_json jsonb`, `created_at timestamptz NOT NULL DEFAULT now()`, `UNIQUE (approval_operation_id, idempotency_key)`.
6. **`bookings`:** Add `ai_approval_operation_id uuid REFERENCES public.ai_approval_operations(id) ON DELETE RESTRICT`, `CREATE UNIQUE INDEX uq_bookings_ai_approval_op ON public.bookings (ai_approval_operation_id) WHERE ai_approval_operation_id IS NOT NULL;`.
7. **`ai_escalation_confirmations` & `ai_escalations`:** `ai_escalation_confirmations` (`id uuid PK DEFAULT uuidv7()`, `thread_id uuid NOT NULL REFERENCES public.ai_threads(id) ON DELETE CASCADE`, `turn_id text NOT NULL`, `tool_call_id text NOT NULL`, `user_id text CHECK (user_id IS NULL OR user_id <> '')`, `visitor_session_hash text CHECK (visitor_session_hash IS NULL OR visitor_session_hash <> '')`, `category public.ai_escalation_category NOT NULL`, `summary_scrubbed text NOT NULL`, `status text NOT NULL CHECK (status IN ('pending','confirmed','cancelled','expired'))`, `idempotency_key text`, `escalation_id uuid`, `expires_at timestamptz NOT NULL`, `created_at timestamptz NOT NULL DEFAULT now()`, `UNIQUE (thread_id, turn_id)`, `UNIQUE (thread_id, idempotency_key) WHERE idempotency_key IS NOT NULL`). `ai_escalations` adds `confirmation_id uuid REFERENCES public.ai_escalation_confirmations(id) ON DELETE RESTRICT` (`UNIQUE WHERE NOT NULL`) and `visitor_session_hash text CHECK (visitor_session_hash IS NULL OR visitor_session_hash <> '')`.
8. **`ai_planner_states`:** `thread_id uuid PK REFERENCES public.ai_threads(id) ON DELETE CASCADE`, `state_revision int NOT NULL DEFAULT 1 CHECK (state_revision >= 1)`, `plan_revision int NOT NULL DEFAULT 1 CHECK (plan_revision >= 1)`, `plan_hash text`, `active_mode text NOT NULL CHECK (active_mode IN ('guided','chat'))`, `current_step text NOT NULL CHECK (current_step IN ('destination','duration','interests','style','companions','budget','conditional','review'))`, `preferences_json jsonb`, `draft_itinerary_json jsonb`, `updated_at timestamptz NOT NULL DEFAULT now()`.
9. **`ai_safety_acknowledgments`:** `id uuid PK DEFAULT uuidv7()`, `thread_id uuid NOT NULL REFERENCES public.ai_threads(id) ON DELETE CASCADE`, `plan_hash text NOT NULL`, `plan_revision int NOT NULL`, `warning_code text NOT NULL`, `stop_slug text NOT NULL`, `safety_status_snapshot text NOT NULL`, `safety_record_version int NOT NULL`, `safety_verified_at_snapshot timestamptz NOT NULL`, `created_at timestamptz NOT NULL DEFAULT now()`, `UNIQUE (thread_id, plan_hash, plan_revision, warning_code, stop_slug, safety_record_version)`.
10. **PDF & Usage Metering Tables (Owned by `ai_usage_definer`; `REVOKE ALL ... FROM PUBLIC, app_runtime` overriding `0002:19`):**
    * `ai_quota_config` (`id int PK CHECK (id = 1)`, `plan_tier text NOT NULL CHECK (plan_tier IN ('free','paid'))`, `cf_neurons_daily_cap int NOT NULL DEFAULT 10000`, `pdf_daily_ms_cap bigint NOT NULL DEFAULT 600000`, `pdf_monthly_ms_cap bigint NOT NULL DEFAULT 36000000`, `pdf_reserve_ms int NOT NULL DEFAULT 30000`, `pdf_reserve_ttl_ms int NOT NULL DEFAULT 60000`, `pdf_account_rate_interval_ms int NOT NULL DEFAULT 20000`, `pdf_breaker_threshold int NOT NULL DEFAULT 3`, `pdf_breaker_window_sec int NOT NULL DEFAULT 300`, `pdf_breaker_open_sec int NOT NULL DEFAULT 60`).
    * `ai_pdf_circuit_state` (`id int PK CHECK (id = 1)`, `failure_count int NOT NULL DEFAULT 0`, `window_started_at timestamptz NOT NULL DEFAULT now()`, `breaker_open_until timestamptz`, `last_reserved_at timestamptz`).
    * `ai_monthly_usage` (`usage_month text PK`, `pdf_ms_reserved bigint NOT NULL DEFAULT 0`, `pdf_ms_used bigint NOT NULL DEFAULT 0`, `pdf_uncertain_ms bigint NOT NULL DEFAULT 0`).
    * `ai_daily_usage` (add `pdf_ms_reserved bigint NOT NULL DEFAULT 0`, `pdf_ms_used bigint NOT NULL DEFAULT 0`, `pdf_uncertain_ms bigint NOT NULL DEFAULT 0`).
    * `ai_pdf_reservations` (`id uuid PK DEFAULT uuidv7()`, `owner_key text NOT NULL`, `idempotency_key text NOT NULL`, `usage_date_utc date NOT NULL`, `usage_month_utc text NOT NULL`, `reserved_ms int NOT NULL`, `actual_ms int`, `status text NOT NULL CHECK (status IN ('reserved','settled','released','uncertain'))`, `fencing_generation int NOT NULL DEFAULT 1`, `lease_expires_at timestamptz NOT NULL`, `created_at timestamptz NOT NULL DEFAULT now()`, `settled_at timestamptz`, `UNIQUE (owner_key, idempotency_key)`).
11. **`ai_knowledge_chunks`:** Add `embedding_status text NOT NULL DEFAULT 'pending' CHECK (embedding_status IN ('pending','ready','failed'))`, `embedding_model text`, `embedding_attempts int NOT NULL DEFAULT 0`, `last_embedding_error text`, `editorial_status text NOT NULL DEFAULT 'pending' CHECK (editorial_status IN ('pending','approved','rejected'))`, `content_verified_at timestamptz`, `superseded_at timestamptz`, plus `UNIQUE (locale, source_type, source_id)` and partial HNSW/GIN indexes (`WHERE editorial_status = 'approved' AND superseded_at IS NULL AND embedding_status = 'ready'`).

---

## 16. RLS, Roles, and `SECURITY DEFINER` Security (`DB-RLS-01`)

**Trust Boundary:** PostgreSQL GUC-based RLS (`app.actor_role`, `app.current_user_id`, `app.visitor_session_hash`) protects against cross-tenant query bugs inside `app_runtime` (`NOSUPERUSER NOBYPASSRLS`); it does NOT protect against a compromised application server possessing `app_runtime` credentials. All RLS policies MUST use `NULLIF(current_setting('app.current_user_id', true), '')` and `NULLIF(current_setting('app.visitor_session_hash', true), '')`. [withTenantContext](../../packages/db/src/index.ts) adds `visitorSessionHash?: string | null` and executes `set_config('app.visitor_session_hash', ctx.visitorSessionHash ?? '', true)`.

| Table | `ENABLE` + `FORCE RLS` | `traveler` (`user_id = NULLIF(...)`) | `anonymous` (`user_id IS NULL AND visitor_session_hash = NULLIF(...)`) | `staff` / `worker` |
| :--- | :--- | :--- | :--- | :--- |
| `ai_threads` | Yes | `SELECT/INSERT/UPDATE` (`is_synthetic_fixture = false`); Claim: `SELECT/UPDATE` (`user_id IS NULL AND visitor_session_hash = NULLIF(...)` -> `WITH CHECK (user_id = NULLIF(...) AND visitor_session_hash IS NULL AND is_synthetic_fixture = false)`) | `SELECT/INSERT/UPDATE` (`user_id IS NULL AND visitor_session_hash = NULLIF(...)` -> `WITH CHECK (user_id IS NULL AND is_synthetic_fixture = false)`) | `ALL` |
| `ai_messages`, `ai_planner_states` | Yes | `SELECT/INSERT/UPDATE` via `ai_threads` owner | `SELECT/INSERT/UPDATE` via `ai_threads` (`user_id IS NULL`) | `ALL` |
| `ai_safety_acknowledgments`, `ai_tool_audit_logs` | Yes | `SELECT/INSERT` via `ai_threads` owner (no `DELETE`) | `SELECT/INSERT` via `ai_threads` (`user_id IS NULL`, no `DELETE`) | `ALL` |
| `ai_approval_operations`, `ai_approval_attempts` | Yes | `SELECT/INSERT/UPDATE` via `ai_threads` owner (no `DELETE`) | Denied | `ALL` |
| `ai_escalation_confirmations`, `ai_escalations` | Yes | `SELECT/INSERT/UPDATE` (`user_id = NULLIF(...)`) | `SELECT/INSERT/UPDATE` (`user_id IS NULL AND visitor_session_hash = NULLIF(...)`) | `ALL` |
| `ai_daily_usage`, `ai_monthly_usage`, `ai_pdf_reservations`, `ai_pdf_circuit_state`, `ai_quota_config` | Yes | **NO `app_runtime` policy** (`REVOKE ALL ... FROM PUBLIC, app_runtime`) | Denied | `ai_usage_definer` `ALL` |
| `ai_knowledge_chunks`, `curated_route_corridors` | Yes | `SELECT` (`approved` & non-superseded only) | `SELECT` (`approved` & non-superseded only) | `ALL` |

* **`ai_usage_definer` `SECURITY DEFINER` RPC Signatures (`SET search_path = pg_catalog, public`, `REVOKE ALL ... FROM PUBLIC; GRANT EXECUTE ... TO app_runtime;`, zero caller-controlled caps):**
  * `public.reserve_pdf_budget(p_owner_key text, p_idempotency_key text) RETURNS TABLE(allowed boolean, reason text, reservation_id uuid, fencing_generation int, reserved_ms int, breaker_open_until timestamptz, retry_after_sec int)`
  * `public.settle_pdf_budget(p_reservation_id uuid, p_fencing_generation int, p_actual_ms int, p_outcome text) RETURNS boolean` (`p_outcome IN ('settled','released','uncertain')`)
  * `public.reap_stale_pdf_reservations() RETURNS int` (transitions expired `'reserved'` -> `'uncertain'`, increments `fencing_generation`)
  * `public.get_ai_daily_usage(p_usage_date date) RETURNS TABLE(cf_neurons_estimated int, cf_request_count int)`
  * `public.increment_ai_neuron_usage(p_usage_date date, p_neurons_delta int, p_requests_delta int) RETURNS TABLE(allowed boolean, cf_neurons_estimated int)` (checks `ai_quota_config.cf_neurons_daily_cap * 0.8` / `1.0`)

---

## 17. SSE and Hydration Security (`SEC-SSE-01`)

`sanitizeConciergeSseStream` replaces `scrubAiStream` (`pii-scrubber.ts`) as a **fail-closed allowlist** over all 31 `@ag-ui/core@1.0.0` `EventType` values, tracking `Map<toolCallId, toolCallName>` from `TOOL_CALL_START` and `redactedToolCallIds: Set<string>`:
* `RUN_STARTED`, `RUN_FINISHED`, `STEP_STARTED`, `STEP_FINISHED`, `TEXT_MESSAGE_START`, `TEXT_MESSAGE_END`, `TOOL_CALL_START`: allowlisted IDs/names/`finishReason` only; strip `metadata`/`rawEvent`.
* `TEXT_MESSAGE_CONTENT`, `TEXT_MESSAGE_CHUNK`: streamed via `createStreamingPiiScrubber` (`96`-char holdback, flushed on `TEXT_MESSAGE_END` and stream close).
* `TOOL_CALL_ARGS`, `TOOL_CALL_CHUNK`: for `create_booking_request`, `request_human_assistance`, or unknown `toolCallId`, emit `delta: '{"redacted":true}'` on the **first** chunk for that `toolCallId` (adding to `redactedToolCallIds`) and **drop** subsequent argument chunks for that `toolCallId` so client JSON concatenation stays valid; scrub per-`toolCallId` for read-only catalog tools.
* `TOOL_CALL_END`: strip `input`/`args`/`metadata`; scrub `output`/`result` via `scrubJsonValue`.
* `TOOL_CALL_RESULT`: scrub `content`; strip stack traces.
* `CUSTOM`: exact name allowlist **only**: `ensu:approval_requested` (`ApprovalOperationDto`), `ensu:escalation_requested` (`EscalationConfirmationDto`), `ensu:planner_updated` (`PlannerStateDto`). All other `CUSTOM` events dropped.
* `RUN_ERROR`: mapped to allowlisted `{ code, message }` (`PERSISTENCE_UNAVAILABLE`, `STREAM_INTERRUPTED`, `AI_PROVIDER_UNAVAILABLE`); zero SQL/stack traces.
* `RAW`, `STATE_*`, `ACTIVITY_*`, `MESSAGES_SNAPSHOT`, `REASONING_*`, `SUBAGENT_*`, and any unknown `type`: **dropped** and logged (type/count only, zero payload).

Hydration (`GET /api/concierge/thread`) returns only strict DTOs—never `canonical_args_json`.

---

## 18. Planner State, Canonical Hashing & Safety Acknowledgments (`SAFE-ACK-01`)

* **`stateRevision` vs `planRevision`:** `stateRevision` increments on every `PATCH /api/concierge/planner-state` (`expectedRevision` CAS). `planRevision` increments only when `draftItineraryJson` or safety-relevant preferences (`paxCount`, `travelProfile`, `familyProfile`, `serviceDates`) change.
* **Canonical `planHash` (`v1`):** SHA-256 of canonical JSON (§13.1) over `{ schemaVersion: 'v1', stops[], serviceDates[], paxCount, travelProfile, familyProfile, routeEstimateVersions[], safetyRecordVersions[], emergencyFreezeStates[], safetyPolicyVersion }`.
* **Acknowledgment Uniqueness & Enforcement:** `ai_safety_acknowledgments` has `UNIQUE (thread_id, plan_hash, plan_revision, warning_code, stop_slug, safety_record_version)`. A safety record version bump invalidates prior acknowledgments and permits a fresh acknowledgment. `safety_verified_at` refresh alone without version/status change does not invalidate unless `safety_expires_at <= now()`. Closed, unknown, or emergency-frozen destinations remain hard-blocked (`422 SAFETY_BLOCKED`) and can never be acknowledged.
* **Plan Generation Pipeline:** `PATCH /planner-state` (preferences) -> `POST /concierge` `action: 'generate_plan'` -> server builds context -> LLM proposes candidate -> deterministic `validateItineraryWithDb` resolves canonical DB IDs, safety, H-1, and `RoadRoutingProvider` -> server persists accepted `draft_itinerary_json` + increments `planRevision` + recomputes `planHash`. Public `PATCH` cannot write unvalidated `draft_itinerary_json`.

---

## 19. Sumatra Safety, Mentawai H-1 & `RoadRoutingProvider` (`ROUTE-H1-01`)

* **Canonical Codes:** `warning_code` in `('MARAPI_BLOCKED','SAFETY_FREEZE_ACTIVE','PACU_JAWI_NON_SATURDAY','MENTAWAI_H1_REQUIRED','SYAHBANDAR_PERMIT_REQUIRED','MENTAWAI_MAX_PAX_EXCEEDED','FAMILY_DRIVE_LIMIT_EXCEEDED','ORANGUTAN_BIOSECURITY','ROUTE_UNVERIFIED')`; `originHubCode` from `transit_hubs.code` (`PDG`, `BTH`, `KNO`, `BTJ`, `MNT`).
* **Sumatra Rules (WIB `Asia/Jakarta`):** Gunung Marapi permanently blocked; Pacu Jawi valid Saturdays WIB only; Mentawai max 8 pax + Dewan Adat + Syahbandar permit + **Padang H-1 staging** (`serviceDate === subtractDaysWib(S, 1)`, server-derived, ignoring LLM booleans); Family max `4.5` hours/day driving; Orangutan biosecurity protocol; BMKG/Syahbandar emergency freeze checked on generation AND direct non-AI booking execution.
* **Mentawai Ferry Cutoff Limitation:** Date-only `S-1` validation is supported by current schema; exact ferry departure/check-in cutoff compliance remains `[Requires Approval]` / `[Blocked]` until authoritative ferry schedule data is onboarded (Gate #5); itineraries without verified ferry times are marked unverified.
* **`RoadRoutingProvider` (Gate #4):**
  * **Option A:** External verified routing API (e.g., Google Routes / Valhalla) with cached TTL, API cost, and fail-closed on outage/stale.
  * **Option B:** `curated_route_corridors` table (ops-curated `drive_hours`, `verified_at`, `expires_at`, isolated in `0010_curated_route_corridors.sql`).
  * Both return `{ status: 'verified_api' | 'curated_planning' | 'unavailable' | 'unknown' | 'stale', driveHours, verifiedAt }`. Missing/stale routes fail closed for family `4.5h/day` safety enforcement and **never** fall back to `ST_Distance`.

---

## 20. RAG, Editorial Workflow & Thread Compaction

* **Hybrid RAG Math (`rag-retrieval.ts`):** `hybridScore = 0.65 * clamp01(cosineSimilarity) + 0.35 * min(1, (1 / (60 + ftsRank)) * 61)` (`0` for FTS if unmatched), tie-broken by `content_verified_at DESC, id ASC`.
* **Zero-Embedding Repair & Ingestion:** `rag-sync.ts` must NOT insert `ZERO_EMBEDDING_1024` as valid. Tracks `embedding_status ('pending' | 'ready' | 'failed')`; uses `@cf/baai/bge-m3` (`1024`-dim); `ON CONFLICT (locale, source_type, source_id) DO UPDATE` repairs rows where `embedding_status != 'ready'` or source `updated_at > content_verified_at`.
* **Retrieval Bounds:** Queries filter `editorial_status = 'approved' AND superseded_at IS NULL AND embedding_status = 'ready'`. `LIMIT 501` is only a result cap; worst-case scan bounds MUST be verified with `EXPLAIN (ANALYZE, BUFFERS)` on synthetic data (`T-RAG-01`).
* **Compaction:** Worker compacts completed turns older than `12` only for Class 1–3 (`is_synthetic_fixture = true` in dev, or post-ZDR/DPA in prod), acquiring `compaction_status = 'running'` + `compaction_lease_expires_at = now() + 60s` and committing via atomic CAS (`WHERE id = $threadId AND summary_revision = $expected`) + `compacted_through_message_id` (UUIDv7), never touching active/pending turns.

---

## 21. Cloudflare PDF, Reservation Ledger & Metering (`PDF-METER-01`)

* **Endpoint & Cache Discrepancy:** Browser Run docs show `/accounts/{accountId}/browser-run/pdf` while API Reference & `cloudflare-pdf/index.ts:23` use `/accounts/{accountId}/browser-rendering/pdf`. Disabling default 5s cache uses `cacheTTL=0`. Both endpoint path and `cacheTTL=0` + `X-Browser-Ms-Used` are **`[Blocked]` on synthetic smoke test `T-PRB-02`**.
* **Idempotent Reservation Ledger (`ai_pdf_reservations` + `ai_pdf_circuit_state`):**
  1. `reserve_pdf_budget(owner_key, idempotency_key)` locks `ai_pdf_circuit_state (id = 1) FOR UPDATE`, checks breaker & `CF_PDF_ACCOUNT_RATE` (`last_reserved_at`), checks `ai_quota_config` daily/monthly caps against `settled + reserved + uncertain` for `usage_date_utc` / `usage_month_utc`, inserts `ai_pdf_reservations` (`reserved_ms = 30000`, `fencing_generation = 1`, `lease_expires_at = now() + 60s`), and replays existing row on duplicate `(owner_key, idempotency_key)`.
  2. Streamed fetch (`AbortSignal.timeout(25000)`, aborts immediately if `Content-Type !== 'application/pdf'` or streamed bytes `> 10 MB`).
  3. **Settlement Rule:** Once HTTP response headers arrive with `X-Browser-Ms-Used`, any subsequent stream abort (`> 10 MB` or socket drop) settles via `settle_pdf_budget` as `'settled'` with that `X-Browser-Ms-Used` (or `'uncertain'` if absent)—never `'released'`. `'released'` is strictly for pre-execution/4xx errors without `X-Browser-Ms-Used`. `'uncertain'` retains `reserved_ms` and increments `ai_pdf_circuit_state.failure_count`, with **zero blind retry**. Late responses with stale `fencing_generation` cannot mutate a reclaimed row.
  4. `reap_stale_pdf_reservations()` transitions expired `'reserved'` (`lease_expires_at < now()`) -> `'uncertain'` (anchored to stored `usage_date_utc`/`usage_month_utc`) and bumps `fencing_generation`.

---

## 22. API and DTO Contracts

All DTOs use strict Zod schemas (zero `Record<string, unknown>` for security-critical fields):

```ts
export const PlannerPreferencesSchema = z.object({
  destinationSlug: z.string().min(1).or(z.literal('open_to_suggestions')).optional(),
  durationTier: z.enum(['1_2_days', '3_4_days', '5_7_days', '8_plus_days']).optional(),
  interestSlugs: z.array(z.string()).max(10).optional(),
  travelStyle: z.enum(['relaxed', 'balanced', 'adventure', 'cultural']).optional(),
  companions: z.enum(['solo', 'couple', 'family', 'group']).optional(),
  paxCount: z.number().int().min(1).max(20).optional(),
  budgetTierIdr: z.enum(['budget', 'mid', 'premium']).optional(),
  serviceDates: z.object({ startDate: z.string(), endDate: z.string() }).optional(),
  conditionalAnswers: z.record(z.string(), z.string().max(200)).optional(),
})

export const ValidatedItineraryDraftSchema = z.object({
  paxProfile: z.enum(['family', 'couple', 'solo', 'group']),
  stops: z.array(z.object({
    destinationSlug: z.string(),
    experienceId: z.string().uuid().optional(),
    activityTitle: z.string(),
    serviceDate: z.string(),
    estimatedDriveHours: z.number().nonnegative().optional(),
    routeStatus: z.enum(['verified_api', 'curated_planning', 'unavailable', 'unknown', 'stale']),
    safetyStatus: z.enum(['open', 'caution_ordinary', 'caution_confirmation_required', 'closed', 'unknown']),
  })).max(20),
  requiredProtocols: z.array(z.string()),
  warnings: z.array(z.object({ warningCode: z.string(), stopSlug: z.string(), message: z.string() })),
})
```

* **`GET /api/concierge/thread?threadId=<uuid?>`:** Zero SQL writes; `Cache-Control: no-store, private`; returns `{ threadId, threadsSummary: Array<{ id, title, activeMode, updatedAt, archived }>, claimableAnonymousThreadId, messages: MessageDto[], pendingApprovals: ApprovalOperationDto[], pendingEscalations: EscalationConfirmationDto[], plannerState: PlannerStateDto | null }`.
* **`POST /api/concierge/thread/claim`:** Origin-checked, Better Auth + `ensu_ai_anon` -> `{ threadId }` -> `200 { claimed: true, threadId }`.
* **`POST /api/concierge/thread/archive`:** Origin-checked -> `{ threadId }` -> sets `archived_at = now()` on owned thread so traveler can restart fresh (`200 { archived: true }`).
* **`PATCH /api/concierge/planner-state`:** Origin-checked, `{ threadId?, expectedRevision?, activeMode?, currentStep?, preferencesJson?, acknowledgment?: { warningCode, stopSlug } }` -> `200 { plannerState: PlannerStateDto }` (`409 PLANNER_REVISION_CONFLICT`).
* **`POST /api/concierge`:** Origin-checked:
  * `action: 'chat' | 'generate_plan' | 'refine_plan'` (`{ threadId?, turnId, message? }` — `message` required for `'chat'`/`'refine_plan'`, optional for `'generate_plan'`) -> sanitized SSE (`SEC-SSE-01`).
  * `action: 'check_availability'` (`{ threadId?, turnId, experienceId, startDate, endDate?, paxCount, unitCount?, slotLabel? }`) -> deterministic `200 application/json` (`422` on invalid input).
  * `action: 'approval_decision'` (`{ threadId, turnId, approvalOperationId, decision: 'approve'|'reject'|'retry', idempotencyKey }`) -> `200 application/json` `{ operation, hydratedMessages, outcome }`.
  * `action: 'escalation_confirm'` (`{ threadId, confirmationId, decision: 'confirm'|'cancel', idempotencyKey }`) -> `200 application/json` `{ confirmation, escalationId }`.
* **`POST /api/concierge/escalate-fallback`:** Origin-checked; deterministic non-LLM escalation (`{ threadId?, category, summary }`) -> `200 { escalationId, queueStatus }`.
* **`POST /api/concierge/pdf`:** Origin-checked; `{ threadId, idempotencyKey }` -> `application/pdf`, `Cache-Control: no-store`, zero R2 (`400 NO_ACTIVE_DRAFT`, `422 SAFETY_BLOCKED | SAFETY_ACK_REQUIRED | PDF_TOO_COMPLEX`, `413 PAYLOAD_TOO_LARGE`, `503 PDF_CIRCUIT_OPEN | PDF_CONCURRENCY_BUSY`).

---

## 23. Nginx, Deployment & Distributed Concurrency

* [ensu.conf](../../deploy/nginx/ensu.conf): `real_ip_header CF-Connecting-IP` + Cloudflare `set_real_ip_from`; update `ensu_concierge` from `12r/m` (`line 6`) to `20r/m` (`burst=5`); add `30r/m` (`ensu_concierge_read`) on `/api/concierge/thread`; `proxy_buffering off` + `120s` timeout on `/api/concierge`; `45s` timeout on `/api/concierge/pdf`.
* `ensu-web.service`: `CONCIERGE_PDF_MAX_INSTANCES=1` (single `127.0.0.1:3000` process); scaling `> 1` web instance requires replacing the in-process semaphore with a DB lease table (`ai_pdf_concurrency_leases`) before raising `MAX_INSTANCES`.

---

## 24. Product Roadmap vs Engineering Phases & Readiness Matrix

* **Product Roadmap (`ED-08`):** `Product Phase 1` (AI foundation dev) -> `Product Phase 2` (Web/PWA MVP + AI Concierge Core + Owner-amended Free Personalized PDF + Ready-Made Screen 5 MVP) -> `Product Phase 3–4` (Custom Blueprint ~Rp450,000, React Native/Expo, Offline QR Scanner).
* **8-Dimension Readiness Matrix:**

| Scope / Engineering Phase | Local Mocked Impl | DB / Migration | Provider Integration | Live Probe | Legal / Privacy | Prod Class 4 | Prod Launch |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Eng Phase 1** (Ports, Constants, Router, SSE Scrubber) | **Ready** | N/A | Mock Ready | `T-PRB-01` `[Blocked]` | Gates #1–#2 | `[Blocked]` | `[Blocked]` |
| **Eng Phase 2** (Migration `0009`, RLS, `ai_usage_definer`) | **Ready** (`0009` decoupled from `0010`) | **Ready** | N/A | N/A | Gate #6 | `[Blocked]` | `[Blocked]` |
| **Eng Phase 3** (Worker RAG & Compaction) | **Ready** (Synthetic/Class 1–3) | Ready after `0009` | Workers AI Mock Ready | N/A | Gates #1–#3 | `[Blocked]` | `[Blocked]` |
| **Eng Phase 4** (Web Routes, Approval, Escalation, PDF) | **Ready** (Mocked PDF/LLM) | Ready after `0009` | `T-PRB-02` `[Blocked]` | `T-PRB-02` `[Blocked]` | Gates #1–#5 | `[Blocked]` | `[Blocked]` |
| **Eng Phase 5** (Drawer UI & E2E) | **Ready** (after Phases 1–4) | N/A | Mocked | N/A | Gates #1–#6 | `[Blocked]` | `[Blocked]` |

---

## 25. Acceptance, Golden Evaluation & Verification Matrix

* **100 Golden Evaluation Dataset (`bun run ai:eval`, `fakeText()`):** Synthetic/public inputs only; `>= 98%` aggregate accuracy across 100 versioned cases; **0% Gunung Marapi hallucinations**, **0% pricing hallucinations**; critical safety/leakage/intent failures are automatic **FAIL** regardless of aggregate score.
* **Integration & Concurrency Suites:** `T-SSE-01..05` (raw SSE bytes + `TOOL_CALL_ARGS` single-chunk redaction), `T-BATCH-01..04` (real `executeToolCalls`), `T-TX-01..15` (`Tx 1`/`Tx 2`/`Tx 3`, `skipRateLimit`, `outcome_json` replay, `Tx 3` lease-token fence, lost-ACK, terms changed, `ai_escalation_confirmations`), `T-CONC-01..08` (130s lease + heartbeat, chat during pending approval, claim + escalation sync, 2nd device, cookie/origin), `T-RLS-01..09` (`app_runtime` + `NULLIF` + `ai_usage_definer` + `0009` clean/upgrade), `T-PDF-01..10` (`ai_pdf_reservations` + `ai_pdf_circuit_state` `FOR UPDATE`, mid-stream `X-Browser-Ms-Used` settlement, OOM abort), `T-SAF-01..09` (`planHash`, `safety_record_version`, H-1), `T-RAG-01..04` (`EXPLAIN ANALYZE`, zero-embedding repair), `T-PRB-01..02` (skipped unless `AI_LIVE_PROBE=1`).

---

## 26. Risk Register and Approval Gates

1. **Gate #1 (`[Requires Approval]` — Owner/Legal/Ops):** Alibaba `qwen3.7-flash` Singapore ZDR & DPA (or approved switch to `qwen3.8-flash`). Blocks prod Class 4 Concierge.
2. **Gate #2 (`[Requires Approval]` — Owner/Legal/Ops):** Xiaomi `mimo-v2.6-pro` signed DPA, region, endpoint, billing. Blocks prod Class 4 Advanced.
3. **Gate #3 (`[Requires Approval]` / `[Blocked]` — Owner/Ops/Finance/Legal):** Cloudflare Browser Run tier (Free vs Paid), Workers AI Class 4 embedding DPA, Browser Run Class 4 DPA, and synthetic `T-PRB-02`. Blocks live PDF & Class 4 RAG embeddings.
4. **Gate #4 (`[Requires Approval]` — Owner/Ops):** `RoadRoutingProvider` Option A (external API) vs Option B (`0010_curated_route_corridors.sql`). Blocks live route-dependent safety checks; `0009` unblocked.
5. **Gate #5 (`[Requires Approval]` — Owner/Ops/Editorial/Safety):** Proposed operational quotas, `preview` profile, RAG TTLs, Mentawai ferry cutoff data, p95 SLOs.
6. **Gate #6 (`[Requires Approval]` — Product/Legal):** Retention/deletion policy (`ai_approval_operations`, `ai_safety_acknowledgments`).

---

## 27. v8-to-v9-to-v10 Reconciliation Register

Resolves all 56 mandatory audit defects (`R10-01`–`R10-08`):
* **R10-01 (PRD Phase & Product Alignment — Defects #1–#5):** Restored `ED-08` Product Phase 1–4 mapping; separated 5 document outputs; preserved Screen 5 Ready-Made MVP (`itinerary_orders.credited_to_booking_id`) & `generate_itinerary_pdf` semantics; mapped Free PDF as later owner amendment.
* **R10-02 (13 Tools & Explicit Intent — Defects #6–#8):** Exact 13 tools (+ `slotLabel?` on `create_booking_request`); server-verified explicit intent for `check_product_availability`; distinguished `agentLoopStrategy` iterations (`6`) from tool-call limits (`4/turn`, `10/run`).
* **R10-03 (Simplified Approval & Separate Escalation — Defects #9–#17, #56):** Eliminated `G+1..G+4` dual assistant rows AND `Admission Tx` (rate-limit moves into `Tx 1` + `skipRateLimit: true` in `Tx 2`); added `ai_approval_attempts` with `outcome_json` & `Tx 3` lease-token fencing; separated `ai_escalation_confirmations` (`ESC-01`) + `ON DELETE RESTRICT` on `bookings.ai_approval_operation_id`.
* **R10-04 (Thread Lease & Server Transcript — Defects #12–#13):** Added durable `ai_threads` active-generation lease (`130s` + 30s heartbeat); `fetchClient` strips client history.
* **R10-05 (Multi-Device, Cookie, RLS & `ai_usage_definer` — Defects #21–#28):** Defined 2nd-device thread selection; 3-part cookie clock-skew/rotation/canonical-origin; documented GUC/RLS trust boundary + `NULLIF` + `thread/claim` escalation sync; removed caller-controlled quota params from `ai_usage_definer` (`ai_quota_config`) and added `ai_daily_usage` RPC replacements.
* **R10-06 (PDF Ledger & Privacy — Defects #29–#43):** Added `ai_pdf_reservations` + singleton `ai_pdf_circuit_state` (`FOR UPDATE`, UTC date anchoring, mid-stream `X-Browser-Ms-Used` settlement); flagged `/browser-run/pdf` vs `/browser-rendering/pdf` & `cacheTTL=0` on `T-PRB-02`; closed Class 4 embedding/compaction/PDF gaps; verified Alibaba `qwen3.8-flash` vs `qwen3.7-flash` ZDR & Xiaomi missing DPA.
* **R10-07 (Safety Hash, H-1, Routing & RAG — Defects #18–#20, #44–#50):** Added `safety_record_version` to `ai_safety_acknowledgments` uniqueness; expanded `planHash` to all safety-relevant inputs; documented Mentawai ferry cutoff gap; defined `RoadRoutingProvider` Options A/B & decoupled `0010`; defined Hybrid RAG math, `embedding_status` zero-vector repair + `UNIQUE (locale, source_type, source_id)`, and `EXPLAIN (ANALYZE, BUFFERS)` scan proof.
* **R10-08 (Quotas, Golden Eval & Readiness — Defects #51–#55):** Preserved PRD AI quotas & 80% neuron circuit scope; defined 100 Golden Eval protocol; split 8 readiness dimensions (Local Mocked Ready vs Production Blocked).

---

## 28. Five-Perspective Review Results

All five independent EGM reviewers audited the v10 candidate (`2026-12-04`):

| Perspective | Conversation ID | Key Findings Surfaced | Disposition in Final v10 |
| :--- | :--- | :--- | :--- |
| **Zoom Out** (`egm-zoom-out`) | `0903ba2c` | 0 Blockers; 5 Majors (drop `Admission Tx` using `booking-request.server.ts:185` injection; drop `ai_approval_private_payloads` for non-PII args; simplify `ai_pdf_reservations`; align `ED-08` phases & remove dead CF LLM failover; simplify `ai_escalation_confirmations`/`ai_approval_attempts`/`ai_safety_acknowledgments`); 2 Minors (`TOOL-INTENT-01` keyword gate; `CONST-01` tuning). | **Adopted:** dropped `Admission Tx` & `ai_approval_private_payloads`, removed dead CF LLM failover (`increment_alibaba_failover_count`). **Retained with Justification (Disagreements):** `ai_approval_attempts`, `ai_escalation_confirmations`, `ai_pdf_reservations`/`ai_usage_definer`, `TOOL-INTENT-01`, and `Output 4` Free PDF are retained to satisfy explicit Owner/Prompt security, idempotency, and metering requirements. |
| **Comprehension** (`egm-comprehension`) | `9dbd1729` | 4 Blockers (`check_availability` action missing in §22; `ESC-01` expiry/cancel/rate-limit gaps; `ai_pdf_reservations` schema & semaphore reject behavior; `ai_message_status` / `active_mode` / `current_step` & abort retry), 5 Majors (`Tx 1` terminal vs idempotency order, `90s` lease vs `120s` Nginx, thread creation/archive, `Option A/B` collision, `R10-09..16`), 3 Minors. | **All 12 findings reconciled** in §3.3, §6, §11.1, §12.3, §13.2, §14, §15, §21, §22, §23, §27. |
| **Design Critic** (`egm-design`) | `4807f5df` | 7 Blockers (`skipRateLimit` in `Tx 2`, `outcome_json` & `resulting_booking_id` updates, `Tx 3` lease-token fence, `thread/claim` escalation RLS, `NULLIF` in RLS, `ai_approval_private_payloads` `FORCE RLS`, `reserve_pdf_budget` `FOR UPDATE` + UTC date + account rate), 5 Majors (`0009` `SET LOCAL app.actor_role`, `TOOL_CALL_ARGS` single redacted chunk, `check_availability`, `130s` lease, mid-stream `X-Browser-Ms-Used`), 3 Minors. | **All 15 findings reconciled** in §6, §11.1, §13.2, §14, §15, §16, §17, §21, §22. |
| **Implementation Readiness** (`e1a1450e`) | `e1a1450e` | 4 Blockers (complete `0009` DDL + `bootstrap-ai-usage-role.sql`, exact RPC signatures, complete Zod DTOs/6 endpoints, global lock order + lease renewal), 5 Majors (`ai_approval_attempts` lifecycle, `thread/claim` escalations, `REQUIRES_INFO` precedence, `CUSTOM` SSE & safety constants, test matrix), 3 Minors. | **All 12 findings reconciled** in §6, §8, §11.1, §13.2, §14, §15, §16, §17, §19, §20, §22, §25. |
| **Codebase Details** (`7baace69`) | `7baace69` | 1 Blocker (`bookings.applied_itinerary_order_id` does not exist -> `itinerary_orders.credited_to_booking_id`), 3 Majors (`ensu.conf:6` `12r/m` vs `20r/m`, missing `UNIQUE (locale, source_type, source_id)` in `0009`, 6 omitted §5 gaps), 2 Minors (`slotLabel?` on `create_booking_request`, `CREATE TYPE ai_message_status` & `ConciergeDrawer.tsx` path). | **All 6 findings reconciled** in §4, §5, §6, §8, §15, §23. |

---

## 29. Final Readiness Decision

* **Local Mocked Implementation:** **READY** — Engineering Phases 1–2 (`0009` decoupled from `0010`) and local mocked/CI test suites can be implemented safely without live provider credentials.
* **Production Launch / Class 4 AI:** **`BLOCKED`** — Production Class 4 inference, Cloudflare Browser Run live PDF rendering, and Mentawai ferry-cutoff enforcement remain blocked until Approval Gates #1–#6 and authorized live probes (`T-PRB-01..02`) pass.
