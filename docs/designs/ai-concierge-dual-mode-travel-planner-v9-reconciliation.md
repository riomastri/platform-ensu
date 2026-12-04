# AI Concierge — Dual-Mode Travel Planner (v9 Consolidated Architecture & Reconciliation)

## 1. Document Control and Version History

* **Author:** `riomastri`
* **Status:** `Proposed`
* **Version:** `v9` (Single-Document Architecture Consolidation, Security/Transaction Hardening & Pre-Implementation Audit)
* **Date:** `2026-12-04`
* **Repository:** `riomastri/platform-ensu` (active local checkout `main` @ `0029306495a7f8ceacc5a3c3c7e25c4bb9d13712`)
* **Baseline PRD:** [encounter-sumatra-mvp-marketplace.md](file:///D:/Website/Projects/EncounterSumatra/platform-ensu/docs/designs/encounter-sumatra-mvp-marketplace.md) (`ED-08`: AI Concierge Core MVP Phase 2 amendment; `OP-01`–`OP-14`: Marketplace inventory, SLAs, safety freeze, IDR-only checkout, 24h complaint hold, and operator insurance rules)
* **Preserved Historical Versions (Unchanged):**
  * [ai-concierge-dual-mode-travel-planner-5.md](file:///D:/Website/Projects/EncounterSumatra/platform-ensu/docs/designs/ai-concierge-dual-mode-travel-planner-5.md)
  * [ai-concierge-dual-mode-travel-planner-6.md](file:///D:/Website/Projects/EncounterSumatra/platform-ensu/docs/designs/ai-concierge-dual-mode-travel-planner-6.md)
  * [ai-concierge-dual-mode-travel-planner-7.md](file:///D:/Website/Projects/EncounterSumatra/platform-ensu/docs/designs/ai-concierge-dual-mode-travel-planner-7.md)
  * [ai-concierge-dual-mode-travel-planner-8.md](file:///D:/Website/Projects/EncounterSumatra/platform-ensu/docs/designs/ai-concierge-dual-mode-travel-planner-8.md) & canonical [ai-concierge-dual-mode-travel-planner.md](file:///D:/Website/Projects/EncounterSumatra/platform-ensu/docs/designs/ai-concierge-dual-mode-travel-planner.md)
  * [ai-concierge-v7-readiness.md](file:///D:/Website/Projects/EncounterSumatra/platform-ensu/docs/designs/reviews/ai-concierge-v7-readiness.md)
  * [ai-concierge-v8-readiness.md](file:///D:/Website/Projects/EncounterSumatra/platform-ensu/docs/designs/reviews/ai-concierge-v8-readiness.md)

| Version | Date | Summary of Change |
| :--- | :--- | :--- |
| `v5` | 2026-12-03 | OpenRouter Free dev vs direct Alibaba/Xiaomi prod isolation; `AI_ENVIRONMENT` vs `NODE_ENV`; H-1 & RoadRoutingProvider framing. |
| `v6` | 2026-12-03 | Transaction, retrieval, and provider-routing hardening. |
| `v7` | 2026-12-04 | Pre-implementation reconciliation against repository & installed TanStack AI packages. |
| `v8` | 2026-12-04 | Architecture B (`needsApproval` removed), server-only `canonicalArgsJson`, split `decisionStatus`/`executionStatus`, `Admission Tx`, `(0) ai_threads FOR UPDATE` lock order, `ai_monthly_usage` + `ai_usage_definer`, server-derived `S-1` H-1, fail-closed cookie & Class 4 gates. |
| **`v9`** | **2026-12-04** | **Single-document consolidation & 5-EGM reconciliation:** Complete SSE/hydration allowlist (`SEC-SSE-01`), `toolExecution: 'sequential'` + `{ type: 'skip' }` `onBeforeToolCall` + `onFinish`/`onAbort`/`onError` (`AI-BATCH-01`), clarified `Admission Tx` vs `Tx 3` boundary + `G+4` off-by-one fix + `'running'` crash recovery + `ai_escalations` read-back (`TX-APPROVAL-01`), original-device claim + `user_id IS NULL` anonymous RLS + `withTenantContext` `visitorSessionHash` (`DB-RLS-01`), `ai_usage_definer` explicit `GRANT`/`REVOKE` + reservation TTL + streaming PDF cap (`PDF-METER-01`), separated `stateRevision` vs `planRevision` (`SAFE-ACK-01`), full DTOs (§20), and Product vs Engineering phase disambiguation (§22). |

---

## 2. Executive Summary and Readiness Decision

**Overall Readiness Decision:** **`NOT READY FOR IMPLEMENTATION`**

`[Verified]` / `[Proposed]` Technically, v9 resolves all identified architectural, transactional, stream-security, RLS, and documentation-redundancy contradictions across v8, the active `platform-ensu` checkout, and all 5 EGM v9 reviews. However, **overall implementation readiness remains `NOT READY FOR IMPLEMENTATION`** because external provider privacy gates (Alibaba `qwen3.7-flash`, Xiaomi `mimo-v2.6-pro`, Cloudflare Browser Run data processing & smoke test `T-PRB-02`), infrastructure/domain selections (`RoadRoutingProvider` Option A vs Option B gating Engineering Phase 2 migration `0009`), and operational/legal retention policies remain unapproved (`[Requires Approval]` / `[Blocked]`).

* **Engineering Phase 1 (Domain Ports, Constants, Policies & AI Router Isolation):** **Technically Ready (Local Mocked Only)** — zero live credentials required.
* **Engineering Phase 2 (Database Schema, Migration `0009`, RLS, RPCs & CI):** **Blocked** on Gate #4 (`RoadRoutingProvider` Option A vs Option B).
* **Engineering Phase 3 (Worker RAG Ingestion, Editorial Approval & Thread Compaction):** **Blocked for Production Class 4** on Gates #1 & #2 (ZDR/DPA); local synthetic compaction ready after Phase 2.
* **Engineering Phase 4 (Web Adapters, Approval Execution, Cookie Security & PDF):** **Blocked** on Gates #1, #2, #3 (`T-PRB-02` endpoint/metering verification & Cloudflare DPA/tier).
* **Engineering Phase 5 (Frontend Dual-Mode UI & E2E):** **Blocked** on Engineering Phases 1–4.

---

## 3. Evidence Methodology and Source Inventory

### 3.1 Classification Tags

Every material claim in this document is classified with one of five tags:
* **`[Verified]`** — Confirmed in active local source, installed package implementation/declarations, SQL migrations, or authoritative external documentation with URL and verification date.
* **`[Proposed]`** — An architectural decision or implementation contract specified for v9, not yet implemented in active source.
* **`[Assumption]`** — A hypothesis or unprobed external behavior that cannot currently be established without runtime execution.
* **`[Requires Approval]`** — Requires explicit Owner, Ops, Product, Finance, Editorial, Safety, or Legal authorization.
* **`[Blocked]`** — Cannot proceed until an identified technical or approval dependency is resolved.

### 3.2 Inspected Active Repository & Package Inventory (`commit 0029306495a7f8ceacc5a3c3c7e25c4bb9d13712`)

| Artifact / Package | Exact Version / Path | Key Verified Facts |
| :--- | :--- | :--- |
| `@tanstack/ai` | `1.8.0` (`node_modules/@tanstack/ai/dist/esm/activities/chat/index.js`, `tools/tool-calls.js`, `middleware/types.d.ts`) | `toolExecution` defaults to `'parallel'` (`tool-calls.js:560`); `'sequential'` runs one tool at a time (`lines 567, 765`). `needsApproval: true` intercepts before `execute()` (`lines 599-601, 715-723`). `TOOL_CALL_END` can carry `output`/`result` (`lines 235-247`). `onBeforeToolCall` returns `BeforeToolCallDecision` (`{ type: 'skip', result } \| { type: 'transformArgs', args } \| { type: 'abort' } \| void`, `middleware/types.d.ts:323-338`, `tool-calls.js:354-386`). Terminal middleware hooks are `onFinish`, `onAbort`, `onError` (`middleware/types.d.ts:721-731`; no `onRunFinished`). |
| `@tanstack/ai-client` | `1.2.1` (`node_modules/.bun/@tanstack+ai-client@1.2.1+.../interrupt-manager.js`, `chat-client.js`) | `InterruptManager` classifies interrupts without `tanstack:interruptBinding` as `unbound`; `setMessagesManually()` does not reset `InterruptManager`; `CUSTOM` events route to `onCustomEvent()`. |
| `@tanstack/ai-react` | `1.1.1` (`node_modules/.bun/@tanstack+ai-react@1.1.1+...`) | `useChat` wraps `ChatClient` and exposes `setMessages`, `sendMessage`, `isLoading`, `error`. |
| `@ag-ui/core` | `1.0.0` (`node_modules/.bun/@ag-ui+core@1.0.0+.../version-DEKfpZNa.d.ts:5-37`) | Defines **31** `EventType` values including `TOOL_CALL_ARGS`, `TOOL_CALL_CHUNK`, `TOOL_CALL_END`, `TOOL_CALL_RESULT`, `CUSTOM`, `RAW`, `RUN_ERROR`, `REASONING_*`, `STATE_*`, `ACTIVITY_*`, `SUBAGENT_*`. |
| `drizzle-orm` / `pg` | `0.45.4` / `8.23.1` | Node PostgreSQL driver with `withTenantContext` (`SET LOCAL`) in `packages/db/src/index.ts:86-97` (currently sets `app.actor_role`, `app.current_user_id`, `app.current_supplier_id`; lacks `visitorSessionHash`). |
| `apps/web/src/routes/api/concierge.ts` | Lines `1-765` | Ephemeral `MAX_MESSAGES=30`/`MAX_TOTAL_CHARS=24000`; 2-part cookie fallback to `BETTER_AUTH_SECRET`/`'dev-anon-ai-secret'` and `===` comparison (`lines 99-127`); pre-inserts `aiToolAuditLogs` before `createBookingRequestCore` (`lines 582-604`). |
| `apps/web/src/server/booking-request.server.ts` | Lines `1-367` | `createBookingRequestCore` calls `consumePgRateLimitTx` inside the same `withTenantContext` transaction as `bookings` insert, `bookingStatusAuditLogs`, `notificationsOutbox`, and `enqueueJobInTx` (`lines 190-366`). |
| `packages/domain/src/ai-guardrails/pii-scrubber.ts` | Lines `1-197` | `scrubAiStream` (`lines 109-197`) passes `TOOL_CALL_ARGS`, `TOOL_CALL_END`, `CUSTOM`, `RAW`, and unknown chunk types through untouched via `yield rawChunk` (`line 183`). |
| `packages/domain/src/ai-guardrails/tools-registry.ts` | Lines `1-305` | `createBookingRequestDef` (`line 237`) and `requestHumanAssistanceDef` (`line 276`) set `needsApproval: true`. `generateItineraryPdfDef` (`lines 222-234`) only allows `REDIRECT_READY_MADE_CHECKOUT` or `SUMMARY_PREVIEW`. |
| `packages/domain/src/ai-guardrails/validate-itinerary.ts` | Lines `1-111` | Trusts caller-supplied `hasPadangHMinus1Buffer` and `isFrozenSafety` (`lines 57, 72`). |
| `packages/domain/src/rate-limit/index.ts` | Lines `1-223` | `consumePgRateLimitTx` upserts `rate_limit_buckets` (`lines 128-178`). |
| `packages/integrations/src/ai-router/index.ts` | Lines `1-180` | Routes to `cloudflare_glm_4_7_flash`, `alibaba_sg_qwen3_7_*`, `openrouter_byok_zdr` (`lines 14-180`). |
| `packages/integrations/src/cloudflare-pdf/index.ts` | Lines `1-48` | Calls `/browser-rendering/pdf` (`line 23`) and `response.arrayBuffer()` (`line 46`) without `?cacheTTL=0`, `AbortSignal.timeout`, byte cap, or `X-Browser-Ms-Used` reading. |
| `apps/worker/src/jobs/rag-sync.ts` | Lines `1-116` | Inserts `ZERO_EMBEDDING_1024` with `onConflictDoNothing()` (`lines 17, 59-61`). |
| `packages/db/src/schema/ai.ts`, `bookings.ts`, `geo.ts` | Active Drizzle schemas | `ai_threads.user_id` is `text('user_id')` (`ai.ts:49`); `bookings` has no `ai_approval_operation_id`; `geo.ts` defines `provinces`, `regions`, and `transit_hubs`. |
| `packages/db/drizzle/0002_rls_and_indexes.sql`, `0004_rls_remaining_tables.sql` | Active SQL migrations | Creates `app_runtime` (`NOSUPERUSER NOBYPASSRLS`) with `ALTER DEFAULT PRIVILEGES ... GRANT ... TO app_runtime` (`0002:19`); enables `FORCE ROW LEVEL SECURITY` on `ai_threads`, `ai_messages`, `ai_tool_audit_logs`, `ai_escalations`, `rate_limit_buckets`; omits `ai_daily_usage`. |
| `deploy/nginx/ensu.conf`, `deploy/systemd/ensu-*.service` | Infra configs | Nginx uses `CF-Connecting-IP` + Cloudflare `set_real_ip_from`, `proxy_buffering off` on `/api/concierge`; `ensu-web.service` sets `NODE_ENV=production` on single `127.0.0.1:3000` process. |

### 3.3 External Documentation Inventory

* **Cloudflare Browser Run Limits & Pricing** (`https://developers.cloudflare.com/browser-run/limits/`, `https://developers.cloudflare.com/browser-run/pricing/`, verified `2026-12-04`): Workers Free = `1 req / 10s` Quick Actions, `10 min/UTC day` browser time, `3` concurrent browsers (Browser Sessions); Workers Paid = `30 req/s` Quick Actions default, `10 hours/month` included (`$0.09/hr` overage), `10` included concurrent browsers / `200` default limit (Browser Sessions). Quick Actions billed via `X-Browser-Ms-Used`.
* **Cloudflare Browser Run Quick Actions Cache & Endpoint Discrepancy** (`https://developers.cloudflare.com/browser-run/quick-actions/`, `pdf-endpoint/`, `api/resources/browser_rendering/subresources/pdf/methods/create/`, verified `2026-12-04`): Default 5s generated-content cache disabled via `cacheTTL=0`; Browser Run docs show `/browser-run/pdf` whereas API Reference & repo `cloudflare-pdf/index.ts` use `/browser-rendering/pdf` (`[Blocked]` on synthetic smoke test `T-PRB-02`).
* **Alibaba Cloud Model Studio & Xiaomi MiMo Privacy** (verified `2026-12-03`): Alibaba Singapore ZDR docs list `qwen-flash` ZDR starting at `qwen3.8-flash` (`qwen3.7-flash` requires explicit confirmation or switch); Xiaomi MiMo (`mimo-v2.6-pro`) lacks verified ZDR/signed DPA.

---

## 4. Immutable Product Requirements and Scope

1. **Embedded Drawer & Dual-Mode UX:** Extend `ConciergeDrawer` and `/api/concierge` (desktop floating panel, mobile bottom-sheet/full-screen). Exactly two primary conversation modes (`Guided` and `Chat`); `Plan` is a workspace tab, not a third mode. Support back/revise/restart/resume, safety notices, verified/unverified labels, and on-demand free personalized PDF export without R2 storage.
2. **Data Authority:** PostgreSQL is authoritative for catalog IDs, prices, availability, booking state, inventory, safety status, and structured planner state. `ai_knowledge_chunks` supplies approved descriptive knowledge with provenance only. Never use straight-line `ST_Distance` for road travel time; use `RoadRoutingProvider`.
3. **Explicit-Intent & Approval Boundaries:** Availability checks (`check_product_availability`) require explicit traveler intent; `create_booking_request` remains approval-gated and deterministically executed without re-running the LLM. Keep Ready-Made Itinerary paid catalog (`Product Phase 2`) and automated multi-service booking orchestration (`Product Phase 3`) outside current engineering scope.
4. **Provider Policies:** `AI_ENVIRONMENT` selects provider profile (`development` = OpenRouter Free `nvidia/nemotron-3-ultra-550b-a55b:free`, `baidu/ernie-5.5-flash-preview:free`, `openrouter/free`; `production` = direct Alibaba `qwen3.7-flash` & Xiaomi `mimo-v2.6-pro`). `NODE_ENV` must never override `AI_ENVIRONMENT`. CI uses deterministic mocked providers only. Class 4 personal data is blocked in production until model-specific ZDR/DPA approvals are confirmed.

---

## 5. Existing Repository Baseline

`[Verified]` As detailed in Section 3.2, `platform-ensu` currently implements:
* A stateless `/api/concierge` SSE endpoint with `needsApproval: true` on `create_booking_request` and `request_human_assistance`, no `ai_approval_operations` or `ai_planner_states` tables, no `GET /api/concierge/thread` hydration, and no `POST /api/concierge/thread/claim`.
* `scrubAiStream` in `pii-scrubber.ts` which leaks un-scrubbed `TOOL_CALL_ARGS`, `TOOL_CALL_END`, `CUSTOM`, `RAW`, and unknown events (`line 183`).
* `createBookingRequestCore` in `booking-request.server.ts` which couples `consumePgRateLimitTx` with `bookings` insertion in one transaction.
* `handleRagSyncJob` inserting `ZERO_EMBEDDING_1024`, and `renderPdfViaCloudflareBrowserRun` calling `/browser-rendering/pdf` without metering, byte caps, timeout, or `?cacheTTL=0`.

---

## 6. Target Architecture and Data Flow

```mermaid
flowchart LR
  UI["ConciergeDrawer (Guided | Chat + Plan Workspace)"] -->|GET /thread (0 DB writes)| API_T["GET /api/concierge/thread"]
  UI -->|POST /thread/claim (orig device)| API_CLM["POST /api/concierge/thread/claim"]
  UI -->|PATCH /planner-state| API_P["PATCH /api/concierge/planner-state"]
  UI -->|POST /api/concierge (SSE chat / JSON approval_decision)| API_C["POST /api/concierge"]
  UI -->|POST /api/concierge/pdf| API_PDF["POST /api/concierge/pdf"]

  API_T & API_CLM & API_P & API_C & API_PDF --> AUTH["Origin Check + evaluateThreadOwnership (timingSafeEqual)"]
  API_C --> SSE["sanitizeConciergeSseStream (Allowlist Boundary)"]
  API_C --> CTX["classifyAiPayloadDataClass + Bounded Context"]
  CTX --> LLM["ai-router (AI_ENVIRONMENT isolation)"]
  API_C --> TOOLS["Sequential Tools + 1-Approval/Turn Gate"]
  TOOLS --> PG[("PostgreSQL 18 + PostGIS + pgvector (app_runtime + FORCE RLS)")]
  API_PDF --> PDF["Cloudflare Browser Run (?cacheTTL=0 + ai_usage_definer Metering)"]
  WORKER["apps/worker (RAG @cf/baai/bge-m3 + CAS Compaction)"] --> PG
```

### Normative Parameter & Constants Registry (`CONST-01`)

All normative limits have **one authoritative definition** here and are referenced by ID elsewhere:

| Constant ID / Name | Value | Owner / Gate |
| :--- | :--- | :--- |
| `MAX_REQUEST_BYTES` | `65536` (64 KB) | Existing `concierge.ts:53` |
| `CONCIERGE_GUIDED_ENABLED` | `'true'` (env flag) | `[Proposed]` |
| `GUIDED_DURATION_TIERS` | `['1_2_days', '3_4_days', '5_7_days', '8_plus_days']` | `[Proposed]` |
| `CONCIERGE_CONTEXT_MAX_RECENT_TURNS` | `12` completed turns (both `user` & `assistant` `status='completed'`) | `[Proposed]` / Gate #5 |
| `CONCIERGE_CONTEXT_MAX_TOKENS` | `6000` tokens (input context budget) | `[Proposed]` / Gate #5 |
| `CONCIERGE_TOOL_LOOP_MAX_ITERATIONS` | `6` iterations per run | `[Proposed]` |
| `CONCIERGE_STREAM_SCRUB_HOLDBACK_CHARS` | `96` chars lookbehind | Existing `pii-scrubber.ts:70` |
| `CONCIERGE_TURN_LEASE_MS` | `90000` (90s) | `[Proposed]` |
| `APPROVAL_EXPIRY_MS` | `900000` (15m, `pending` only) | `[Proposed]` |
| `MAX_APPROVAL_RECOVERY_RETRIES` | `3` (`G+2`, `G+3`, `G+4`; `G+5` exhausted) | `[Proposed]` |
| `ANON_COOKIE_TTL_SEC` | `2592000` (30 days) | Existing `concierge.ts:186` |
| `ANON_COOKIE_SECRET_MIN_BYTES` | `32` bytes UTF-8 | `[Proposed]` (`SEC-COOKIE-01`) |
| `RATE_LIMIT_POLICIES.booking_request_confirm` | `5 req / 60s` per `authUserId` | Existing `rate-limit/index.ts:32` |
| `RATE_LIMIT_POLICIES.ai_pdf_anon` / `auth` | Anon `2/m, 5/d`; Auth `5/m, 20/d` | `[Proposed]` / Gate #5 |
| `CF_PDF_ACCOUNT_RATE` | `1 req / 20s` (Free conservative 2x margin under `1 req / 10s` CF limit) / `30 req / 1s` (Paid) | `[Proposed]` / Gate #3 |
| `CONCIERGE_PDF_MAX_CONCURRENT_RENDERS` | `1` (Free) / `3` (Paid) | `[Proposed]` / Gate #3 |
| `CONCIERGE_PDF_MAX_INSTANCES` | `1` (`Option A` single `ensu-web.service`) | `[Proposed]` / Gate #3 |
| `CONCIERGE_PDF_DAILY_MS_FREE` | `600000` ms (10 min/UTC day) | `[Verified]` CF Free Limit |
| `CONCIERGE_PDF_MONTHLY_MS_PAID` | `36000000` ms (10 hr/UTC month included; overage per Gate #3) | `[Verified]` CF Paid Limit |
| `CONCIERGE_PDF_TIMEOUT_MS` | `25000` (25s `AbortSignal.timeout`) | `[Proposed]` / Gate #3 |
| `CONCIERGE_PDF_RESERVE_MS` | `25000` (pre-call reserve; adjusted if `actionTimeout` verified in `T-PRB-02`) | `[Proposed]` / Gate #3 |
| `CONCIERGE_PDF_RESERVE_TTL_MS` | `60000` (60s stale-reservation reclamation TTL) | `[Proposed]` |
| `CONCIERGE_PDF_MAX_HTML_BYTES` | `262144` (256 KB) | `[Proposed]` |
| `CONCIERGE_PDF_MAX_BYTES` | `10485760` (10 MB) | `[Proposed]` |
| `CONCIERGE_MAX_ITINERARY_STOPS` | `20` stops | `[Proposed]` |
| `PDF_CIRCUIT_BREAKER` | `3` failures/uncertainties in `5m` -> `60s` open (`503 PDF_CIRCUIT_OPEN`) | `[Proposed]` |
| `RAG_FALLBACK_PROBE_LIMIT` | `501` (`500` retained + overflow flag) | `[Proposed]` |
| `SAFETY_DEFAULT_TTL_HOURS` | `24` hours (from `safety_verified_at`, unless overridden per destination) | `[Proposed]` / Gate #5 |
| `NGINX_CONCIERGE_READ_RATE` | `30r/m` (`ensu_concierge_read`) | `[Proposed]` |
| `NGINX_TIMEOUTS` | `120s` (`/api/concierge` SSE), `45s` (`/api/concierge/pdf`) | `[Proposed]` |

---

## 7. Product Interaction Contract — Guided, Chat, Plan

* **Modes:** `Guided` (default when `CONCIERGE_GUIDED_ENABLED === 'true'` and plan incomplete) and `Chat` (free-form Q&A). `Plan` is a workspace tab displaying stops, safety notices, verified vs. unverified badges, and direct Export PDF.
* **Guided Steps:** (1) Destination (`tourist_destinations` + `'open_to_suggestions'`), (2) Duration (`GUIDED_DURATION_TIERS`), (3) Travel Interests (`travel_interests`), (4) Travel Style, (5) Companions, (6) Budget, (7) Conditional Questions, (8) Preference Review & Generate (`PATCH /api/concierge/planner-state` + `POST /api/concierge` `action: 'generate_plan'`).
* **Direct UI Export vs. `generate_itinerary_pdf` Tool:** Direct UI Export calls `POST /api/concierge/pdf` with `{ threadId }`. The LLM tool `generate_itinerary_pdf` is never auto-invoked during `generate_plan`/`refine_plan`; when explicitly requested, `itineraryProductId` omitted returns `{ action: 'TRIGGER_FREE_PDF_EXPORT', endpoint: '/api/concierge/pdf', threadId }`, while `itineraryProductId` specified returns `{ action: 'REDIRECT_READY_MADE_CHECKOUT', checkoutUrl }` (requires updating `generateItineraryPdfDef.outputSchema` in `tools-registry.ts:230-233`).
* **Critical User Journeys (Observable Behavior):**
  * **CUJ 1 (Guided + Original-Device Claim + Multi-Device Recovery):** Anonymous traveler uses `Guided` -> `Plan`, signs in on the **same device** (`POST /api/concierge/thread/claim` binds `user_id`), and can then recover the authenticated thread on any second device via zero-write `GET /api/concierge/thread`.
  * **CUJ 2 (Long-Session Chat + Approval Booking):** Sessions `> 30` messages / `> 24,000` chars continue via bounded context (`CONCIERGE_CONTEXT_MAX_RECENT_TURNS` + `summaryText`); `create_booking_request` runs under `AI-APPROVAL-01` & `TX-APPROVAL-01`.
  * **CUJ 3 (Safety / H-1 / Road Routing / Free PDF):** Enforces `SAFE-ACK-01`, `ROUTE-H1-01`, and `PDF-METER-01`.

---

## 8. Domain Model and Authoritative Data Sources

* **PostgreSQL Authority:** `tourist_destinations`, `travel_interests`, `destination_interests`, `experience_interests`, `experiences`, `availability_schedules`, `suppliers`, `transit_hubs`, `bookings`, `ai_planner_states`, `ai_safety_acknowledgments`, and (if Option B) `curated_route_corridors`.
* **Descriptive Knowledge Only:** `ai_knowledge_chunks` provides approved descriptive prose with source provenance (`sourceType`, `sourceId`, `contentVerifiedAt`), never overriding prices, availability, or safety status.

---

## 9. AI Runtime, Provider Isolation, and Data Classification (`PRIV-CLASS-01`)

### 9.1 Environment & Provider Matrix

| `AI_ENVIRONMENT` | `APP_DEPLOYMENT_ENVIRONMENT` | Concierge Primary | Advanced | Fallback | CI / Live Calls |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `development` | `local` | `nvidia/nemotron-3-ultra-550b-a55b:free` | `baidu/ernie-5.5-flash-preview:free` | `openrouter/free` (`pure_conversational_chat` & `thread_compaction` only, `tools: []`) | No paid models |
| `production` | `production` | `qwen3.7-flash` (Alibaba direct) | `mimo-v2.6-pro` (Xiaomi direct) | Policy per Gate #5 (never OpenRouter Free) | Class 4 blocked until ZDR/DPA |
| `preview` | `preview` | `[Requires Approval]` Gate #5 | `[Requires Approval]` Gate #5 | Must not use OpenRouter Free for real traveler data | Gate #5 |
| `test` / CI | `ci` | Deterministic Mock Adapter | Deterministic Mock Adapter | Deterministic Mock Adapter | Zero live calls |

* `NODE_ENV` must never override `AI_ENVIRONMENT`.
* Provider capabilities default to `CapabilityStatus = 'unknown'` (`verified_supported | verified_unsupported | unknown`) until authorized `AI_LIVE_PROBE=1` verifies tool-calling.

### 9.2 Deterministic Data Classification (`PRIV-CLASS-01`)

| Class | Scope & Provenance | Dev (`OpenRouter Free`) | Prod Pre-ZDR/DPA | Prod Post-ZDR/DPA |
| :--- | :--- | :--- | :--- | :--- |
| **Class 1** | Public catalog (`tourist_destinations`, `experiences`, `SUMATRA_SAFETY_POLICIES`) | Allowed | Allowed | Allowed |
| **Class 2** | Synthetic dev fixtures **only when `ai_threads.is_synthetic_fixture = true`** (server-set in `development`/`ci` only; rejected in `production`/`preview`) | Allowed | Blocked | Blocked |
| **Class 3** | Stateless public FAQ Q&A (`messageCount === 0`, `ai_planner_states === null`, `authUserId === null`, passes strict FAQ/PII check, **read-only catalog/safety tools only — `request_human_assistance` & mutating tools disabled**), WIB calendar check, de-identified route hours | Allowed | Allowed | Allowed |
| **Class 4** | Real anonymous or authenticated preferences, itinerary drafts, multi-turn transcripts, `summaryText`, compaction input, approval/booking/escalation args, personalized PDF HTML | **Blocked** | **Blocked (`503 PERSONALIZED_AI_UNAVAILABLE`)** | Allowed only on ZDR/DPA-approved models |
| **Class 5** | Passports/NIK (Indonesian national ID), payment/card data, auth tokens, supplier contracts, secrets | **Blocked** | **Blocked** | **Blocked** |

* **Resolving Synthetic-Data Contradiction:** Browser payloads cannot pass `isSynthetic` or `dataClass`. Only `AI_ENVIRONMENT IN ('development', 'ci')` server test harnesses may create threads with `is_synthetic_fixture = true` (enforced by RLS `WITH CHECK (is_synthetic_fixture = false)` for `traveler`/`anonymous`). PII scrubbing never downgrades Class 4 to Class 3.

---

## 10. TanStack AI Application-Owned Approval and Stream Security (`SEC-SSE-01`, `AI-APPROVAL-01`, `AI-BATCH-01`)

### 10.1 Architecture B Lifecycle (`AI-APPROVAL-01`)

1. Remove `needsApproval: true` from `createBookingRequestDef` and `requestHumanAssistanceDef` in `packages/domain/src/ai-guardrails/tools-registry.ts`; update `outputSchema` on `createBookingRequestDef`, `requestHumanAssistanceDef`, and `generateItineraryPdfDef`.
2. `ConciergeDrawer` wraps `fetchServerSentEvents('/api/concierge', { fetchClient })` to inject top-level `action: 'chat'` and stable `turnId`.
3. `POST /api/concierge` passes `toolExecution: 'sequential'` and `agentLoopStrategy: ({ iterationCount }) => !hasRequestedApprovalInRun && iterationCount < CONCIERGE_TOOL_LOOP_MAX_ITERATIONS` to `chat()`.
4. When `create_booking_request` (`authUserId !== null`) or `request_human_assistance` runs, it persists `ai_approval_operations` (`decisionStatus='pending'`, `executionStatus='not_started'`, server-only `canonicalArgsJson`, allowlisted `displaySummaryJson`), transitions lease `G` to `'awaiting_approval'`, emits `CUSTOM('ensu:approval_requested', ApprovalOperationDto)` (zero `canonicalArgs`), and sets `hasRequestedApprovalInRun = true`.
5. `ChatMiddleware` `onFinish` (alongside `onAbort` / `onError`, per `@tanstack/ai@1.8.0` `middleware/types.d.ts:721-731`) checks if lease `G` is `'awaiting_approval'` and preserves it (never overwriting to `'completed'`). `InterruptManager` remains empty; `resolveInterrupts()`/`cancelInterrupts()` are never called.
6. Clicking Approve / Reject / Retry submits `POST /api/concierge` (`action: 'approval_decision'`) returning deterministic **`200 application/json`** `{ operation, hydratedMessages, outcome }`. `ConciergeDrawer` updates `pendingApprovalOperations` and calls `setMessages(toUiMessages(hydratedMessages))`.

### 10.2 Complete SSE & Hydration Allowlist Boundary (`SEC-SSE-01`)

`[Verified]` In `packages/domain/src/ai-guardrails/pii-scrubber.ts:183`, `scrubAiStream` currently yields unknown/unhandled `@ag-ui/core@1.0.0` events raw. v9 replaces this with **`sanitizeConciergeSseStream` (fail-closed allowlist)** maintaining a per-stream `Map<toolCallId, toolCallName>` populated from `TOOL_CALL_START`:

| `@ag-ui/core@1.0.0` Event Type | v9 Stream Boundary Action |
| :--- | :--- |
| `RUN_STARTED`, `RUN_FINISHED`, `STEP_STARTED`, `STEP_FINISHED`, `TEXT_MESSAGE_START`, `TEXT_MESSAGE_END`, `TOOL_CALL_START` | Allowlisted metadata only (`runId`, `threadId`, `messageId`, `toolCallId`, `toolCallName`, `finishReason`); strip arbitrary `metadata`/`rawEvent`. |
| `TEXT_MESSAGE_CONTENT`, `TEXT_MESSAGE_CHUNK` | Streamed through `createStreamingPiiScrubber` (`CONCIERGE_STREAM_SCRUB_HOLDBACK_CHARS`). |
| `TOOL_CALL_ARGS`, `TOOL_CALL_CHUNK` | Look up `toolCallName` via `toolCallId` (fail closed if unknown). **Redact** (`delta: '{"redacted":true}'` or drop) for approval/sensitive tools; run per-`toolCallId` `createStreamingPiiScrubber` for read-only catalog tools (preventing split-chunk PII leaks). |
| `TOOL_CALL_END` | Strip `input`/`args`/`metadata`; scrub `output`/`result` via `scrubJsonValue` (and strip `canonicalArgs` if ever present). |
| `TOOL_CALL_RESULT` | Scrub `content` via `scrubPiiText`; strip internal stack traces/metadata. |
| `CUSTOM` | **Allowlist by `name`:** only `ensu:approval_requested` (`ApprovalOperationDto` scrubbed via `scrubJsonValue`, zero `canonicalArgs`) and allowlisted `structured-output.*` (scrubbed); **drop all other `CUSTOM` events**. |
| `RUN_ERROR` | Map to safe error `{ code, message }` (`PERSISTENCE_UNAVAILABLE`, `STREAM_INTERRUPTED`, `AI_PROVIDER_UNAVAILABLE`); zero SQL/stack traces/PII. |
| `RAW`, `STATE_*`, `ACTIVITY_*`, `MESSAGES_SNAPSHOT`, `REASONING_*`, `SUBAGENT_*`, **any unknown `type`** | **Dropped (fail-closed)** and logged as security telemetry (without payload). |

* **Hydration & Persistence:** `ai_messages.partsJson` stores sanitized display-only parts (approval `tool-call` parts store `{ type: 'tool-call', id, name, displaySummary }` with zero `arguments`/`input`). `GET /api/concierge/thread` returns allowlisted `MessageDto` and `ApprovalOperationDto` only.

### 10.3 Sequential Tool Batch & Per-Turn Gate (`AI-BATCH-01`)

`[Verified]` `@tanstack/ai@1.8.0` executes tools in parallel by default (`tool-calls.js:560, 762-768`), and `applyToolCallDecision` (`tool-calls.js:354-386`) only skips when `onBeforeToolCall` returns `BeforeToolCallDecision` `{ type: 'skip', result }`.
* **v9 Rule:** Set `toolExecution: 'sequential'`. In `onBeforeToolCall`, check `hasRequestedApprovalInRun`: once an approval operation is created in a turn, return **`{ type: 'skip', result: { status: 'TURN_APPROVAL_GATE_CLOSED' } }`** for **all subsequent tool calls in the same batch**, reinforced at the DB level by `UNIQUE (thread_id, turn_id)` on `ai_approval_operations`.

---

## 11. Approval Operation and Message/Lease State Machines

### 11.1 Split `decisionStatus` & `executionStatus` (`TX-APPROVAL-01`)

* **`decisionStatus`:** `'pending' | 'approved' | 'rejected' | 'expired'` (`expiresAt` expires **only** `'pending'`).
* **`executionStatus`:** `'not_started' | 'running' | 'retryable_failed' | 'completed' | 'terminal_failed'`.
* **`recoveryAttemptCount`:** `0` on `G+1` (initial approval execution), `1` on `G+2`, `2` on `G+3`, `3` on `G+4`. All four (`G+1..G+4`) are allowed to execute `Tx 2`. Only **after** `G+4` fails (`recoveryAttemptCount >= MAX_APPROVAL_RECOVERY_RETRIES` = `3`) does `Tx 3` transition `executionStatus = 'terminal_failed'`, and any subsequent `G+5` request is rejected in `Tx 1` with `409 APPROVAL_RECOVERY_EXHAUSTED`.
* **Tool Lifecycle Distinction:**
  * `create_booking_request`: requires `authUserId !== null`, `Admission Tx` (`booking_request_confirm`), price/policy integrity check, and `bookings.ai_approval_operation_id` uniqueness.
  * `request_human_assistance`: allowed for authenticated or anonymous Class 4 threads (disabled on Class 3 pre-ZDR), skips `Admission Tx` (no booking rate limit), and inserts `ai_escalations` (`UNIQUE(ai_approval_operation_id) WHERE ai_approval_operation_id IS NOT NULL`).

### 11.2 Canonical User Row & Assistant Lease (`G`, `G+1..G+4`)

* **Lease Notation Definition:** For a given `(thread_id, turn_id)`, **`G`** denotes the assistant message row (`lease_generation = 1`) created during the initial `chat` turn that proposed the approval (`status: 'pending' -> 'awaiting_approval'`). **`G+1`** denotes the assistant execution row (`lease_generation = 2`) created when `Tx 1` approves the operation; **`G+2..G+4`** (`lease_generation = 3..5`) denote retry-recovery assistant rows created after failed/expired execution attempts.
* **`ai_messages` (`role = 'user'`):** `'pending'` -> `'completed'` (assistant turn finishes, approval rejected, or `Tx 2` reaches terminal outcome) | `'failed'` (retryable failure, recovery exhausted, or expired) | `'aborted'` (client disconnect/abort).
  * On a **chat-turn retry**, `'failed'|'aborted'` -> `'pending'` iff `payloadSha256` matches (`409 TURN_ID_CONFLICT` otherwise).
  * On an **`approval_decision` retry (`G+2..G+4`)**, `Tx 1` transitions `user.status` from `'failed'|'aborted'` -> `'pending'` (no `payloadSha256` re-check needed). During `'awaiting_approval'`, `user.status` remains `'pending'` (not terminal until decision/execution completes or fails).
* **`ai_messages` (`role = 'assistant'`):** `'pending'` (`lease_owner_token` + `lease_expires_at = clock_timestamp() + 90s`) -> `'awaiting_approval'` (preserved by `onFinish`) -> `'completed' | 'failed' | 'aborted'`.
* **Invariant:** At most one active `'pending'` assistant lease per `(thread_id, turn_id)` enforced by `UNIQUE (thread_id, turn_id) WHERE role = 'assistant' AND status = 'pending'`. Expired `'pending'` leases are explicitly transitioned to `'aborted'` inside `Tx 1` before inserting `G+k+1`.
* **Disconnect Policy:** Client disconnect / SSE abort after an `ai_approval_operations` row is committed **never** invalidates or cancels the approval operation; hydration restores it from PostgreSQL even if `CUSTOM('ensu:approval_requested')` was lost in transit.

---

## 12. Transaction, Idempotency, Admission, and Recovery Contract (`TX-APPROVAL-01`)

### 12.1 Approval Operation Uniqueness & Proposal Price Integrity

* **DB Unique Constraints on `ai_approval_operations`:**
  * `UNIQUE (thread_id, turn_id)` — enforces max 1 approval operation per turn.
  * `UNIQUE (thread_id, turn_id, tool_call_id)` — prevents duplicate tool-call events.
  * `canonical_args_hash text NOT NULL` — replay with different args fails with `409 APPROVAL_ARGS_CONFLICT`.
* **Price & Policy Binding:** At proposal time, server computes `quoted_total_idr`, `quoted_currency = 'IDR'`, and `quoted_policy_version` from PostgreSQL and stores them on `ai_approval_operations` + `displaySummaryJson`. In `Tx 2`, `createBookingRequestCoreTx` verifies `exp.policyVersion === quoted_policy_version` and `financialSnapshot.netPayableIdr === quoted_total_idr`; if changed, `Tx 2` aborts booking creation and sets `executionStatus = 'terminal_failed'` (`lastErrorCode = 'BOOKING_TERMS_CHANGED'`), requiring renewed traveler consent.

### 12.2 DB-Verifiable Admission Receipt & `Tx 1` / `Admission Tx` / `Tx 2` / `Tx 3`

`Admission Tx`, `Tx 2`, and `Tx 3` are **distinct PostgreSQL transactions** orchestrated sequentially by the server handler's TypeScript `try/catch` block (`Tx 3` is a compensation/fencing DB transaction invoked on `catch`, **not** an outer SQL transaction wrapping `Admission Tx`):

1. **`Tx 1` (Decision Commit):** Locks `(0) ai_threads -> (1) user -> (2) latest assistant -> (3) ai_approval_operations`.
   * **Terminal check first:** If `executionStatus IN ('completed', 'terminal_failed')` (or `bookings`/`ai_escalations` row already exists for `ai_approval_operation_id`), finalize any lingering `'pending'` lease to `'completed'` and replay persisted outcome immediately (never blocked by a stale `'pending'` lease after a lost-ACK commit!).
   * **Cross-decision conflict:** If `decision === 'reject'` arrives when `decisionStatus === 'approved'` (or vice versa), return `409 APPROVAL_DECISION_CONFLICT`.
   * **Expiry (`decisionStatus === 'pending' && expiresAt <= clock_timestamp()`):** Set `decisionStatus = 'expired'`, transition `G` (`'awaiting_approval'`) -> `'failed'`, `user` -> `'failed'`, commit, return `410 APPROVAL_EXPIRED`.
   * **Fresh Rejection (`decision === 'reject'`):** Insert `ai_tool_audit_logs` (`REJECTED`), set `decisionStatus = 'rejected'`, `G` (`'awaiting_approval'`) -> `'completed'`, `user` -> `'completed'`, commit, return `200 application/json` (no `G+1`).
   * **Fresh Approval (`decision === 'approve'`):** Set `decisionStatus = 'approved'`, `executionStatus = 'running'`, `recoveryAttemptCount = 0`, `G` (`'awaiting_approval'`) -> `'completed'`, insert `G+1` (`'pending'`), commit.
   * **Crash / Retry Recovery (`decisionStatus === 'approved' && executionStatus IN ('not_started', 'running', 'retryable_failed')`):** If `latestAssistant` is live `'pending'` (`lease_expires_at > clock_timestamp()`), return `409 TURN_IN_PROGRESS`. If `latestAssistant` is `'failed'`, `'aborted'`, or expired `'pending'`: if `recoveryAttemptCount >= MAX_APPROVAL_RECOVERY_RETRIES` (`3`), transition `executionStatus = 'terminal_failed'`, `user` -> `'failed'`, commit, return `409 APPROVAL_RECOVERY_EXHAUSTED`. Otherwise increment `recoveryAttemptCount = recoveryAttemptCount + 1`, transition expired `'pending'` lease -> `'aborted'`, set `executionStatus = 'running'`, `user` -> `'pending'`, insert `G+k+1` (`'pending'`), commit.
2. **`Admission Tx` (`create_booking_request` only, when `rate_limit_admitted_at IS NULL`):** Runs in its own committed DB transaction locking `(0)->(1)->(2) G+k->(3) approvalOp`, calls `consumePgRateLimitTx(tx, 'booking_request_confirm:' + authUserId, ...)`, sets `rate_limit_admitted_at = clock_timestamp()` and `rate_limit_admission_id = randomUUID()`, and commits. On `!rate.allowed`, fences `G+k` -> `'failed'`, `executionStatus = 'retryable_failed'`, `lastErrorCode = 'RATE_LIMITED'`, `user` -> `'failed'`, decrements `recoveryAttemptCount` if retry, commits, and returns `429 RATE_LIMITED`.
3. **`Tx 2` (Deterministic Execution & Outbox):** Locks `(0)->(1)->(2) G+k (lease_owner_token & 'pending')->(3) approvalOp`.
   * For `create_booking_request`: **re-verifies `rate_limit_admitted_at IS NOT NULL AND rate_limit_admission_id IS NOT NULL AND user_id = $authUserId` directly from PostgreSQL**; runs `createBookingRequestCoreTx` (`bookings.ai_approval_operation_id UNIQUE WHERE NOT NULL`, `bookingStatusAuditLogs`, `notificationsOutbox`, `enqueueJobInTx`). Commits `BOOKING_CREATED` or domain refusals (`INELIGIBLE`, `UNAVAILABLE`, `INVALID_INPUT` -> `executionStatus = 'completed'`; `BOOKING_EVALUATION_INCOMPLETE` or `BOOKING_TERMS_CHANGED` -> `executionStatus = 'terminal_failed'`), with `G+k` -> `'completed'`, `user` -> `'completed'`.
   * For `request_human_assistance`: inserts `ai_escalations` (`UNIQUE(ai_approval_operation_id)`), sets `executionStatus = 'completed'`, `G+k` -> `'completed'`, `user` -> `'completed'`, commits, and returns `outcome: { type: 'escalation_created', escalationId, queueStatus }`.
4. **`Tx 3` (Ambiguous-Commit Read-Back + Failure Fencing):** Runs on thrown transient error from `Admission Tx` or `Tx 2`. Locks `(0)->(1)->(2)->(3)` and **reads back** `ai_approval_operations`, `bookings WHERE ai_approval_operation_id = $1`, and `ai_escalations WHERE ai_approval_operation_id = $1`.
   * If `bookings`, `ai_escalations`, `resulting_audit_log_id IS NOT NULL`, or `execution_status = 'completed'` is already committed: **never** downgrade to `retryable_failed`; finalize `G+k` and `user` -> `'completed'` and return the committed outcome.
   * Otherwise: fence `G+k` -> `'failed'`, `user` -> `'failed'`, set `executionStatus = (recoveryAttemptCount >= MAX_APPROVAL_RECOVERY_RETRIES ? 'terminal_failed' : 'retryable_failed')`, commit, and return `503 BOOKING_EXECUTION_FAILED`.

### 12.3 Global Lock Graph

All AI concierge transactions (`Tx 1`, `Admission Tx`, `Tx 2`, `Tx 3`, `thread/claim`, `PATCH /planner-state`, turn-init) acquire `(0) ai_threads FOR UPDATE -> (1) ai_messages(user) -> (2) ai_messages(assistant) -> (3) ai_approval_operations` **before** touching `rate_limit_buckets`, `bookings`, `availability_schedules`, `booking_status_audit_logs`, `notifications_outbox`, `pgboss.job`, `ai_escalations`, `ai_planner_states`, or `ai_safety_acknowledgments`. Standard non-AI booking routes never lock `ai_*` tables, so the global lock graph is acyclic.

---

## 13. Thread Ownership, Cookie Security, and Cross-Device Recovery (`SEC-COOKIE-01`)

* **Startup Secret Enforcement:** `ANON_AI_COOKIE_SECRET` (`>= 32` bytes UTF-8) is validated **eagerly at server startup** whenever `APP_DEPLOYMENT_ENVIRONMENT IN ('production', 'preview')` **OR `NODE_ENV === 'production'`**. Zero fallback to `BETTER_AUTH_SECRET` or `'dev-anon-ai-secret'`. Optional `ANON_AI_COOKIE_SECRET_PREVIOUS` (`>= 32` bytes) enables zero-downtime key rotation.
* **Token & Constant-Time Verification:** Format `${visitorId}.${issuedAtEpochSec}.${hmacHex}` (rollout note: switching from pre-v9 2-part `${visitorId}.${hmacHex}` and `HMAC('hash:' + visitorId)` to 3-part + `sha256Hex(visitorId)` cleanly invalidates pre-v9 ephemeral anonymous cookies). `verifyVisitorToken` validates UUIDv4/v7, `issuedAt <= 30d`, `/^[0-9a-f]{64}$/i`, and `sigBuf.length === expectedBuf.length` **before** `crypto.timingSafeEqual`.
* **Cookie Flags & Origin Check:** `HttpOnly; Path=/; SameSite=Lax; Max-Age=2592000`, plus `; Secure` whenever `APP_DEPLOYMENT_ENVIRONMENT IN ('production', 'preview') OR NODE_ENV === 'production'`. Mutating routes (`POST`, `PATCH`) enforce strict `Origin` matching trusted app origin behind Cloudflare/Nginx (missing/untrusted `Origin` -> `403`).
* **Original-Device Claim & Multi-Device Authenticated Recovery:** Anonymous threads are claimed **only on the original device** possessing `ensu_ai_anon` via `POST /api/concierge/thread/claim` (locking `(0) ai_threads FOR UPDATE`, setting `user_id = $authUserId` and clearing `visitor_session_hash = NULL` `WHERE user_id IS NULL AND visitor_session_hash = $hash`). Once claimed, signing in on a second device recovers the thread via `GET /api/concierge/thread`.

---

## 14. Database Schema and Migration Design (`DB-SCHEMA-01`)

Migration `0009_ai_concierge_planner_rls.sql` (preceded by `bootstrap-ai-usage-role.sql` executed by a superuser/migration-owner role):

| Table | Key Columns / Alterations | Constraints & Indexes |
| :--- | :--- | :--- |
| `ai_threads` | Add `summary_text text`, `summary_revision int NOT NULL DEFAULT 0`, `compacted_through_message_id uuid REFERENCES ai_messages(id) ON DELETE SET NULL`, `compaction_status text NOT NULL DEFAULT 'idle'`, `compaction_lease_expires_at timestamptz`, `is_synthetic_fixture boolean NOT NULL DEFAULT false` | `user_id` remains `TEXT`; `CHECK (compaction_status IN ('idle','running','failed'))`. |
| `ai_messages` | `id uuid PK DEFAULT uuidv7()`; add `turn_id text NOT NULL`, `status ai_message_status NOT NULL` (`'pending'\|'awaiting_approval'\|'completed'\|'failed'\|'aborted'`), `parts_json jsonb`, `payload_sha256 text`, `is_fallback boolean NOT NULL DEFAULT false`, `lease_owner_token uuid`, `lease_generation bigint`, `lease_expires_at timestamptz`, `updated_at timestamptz` | `UNIQUE (thread_id, turn_id) WHERE role='user'`; `UNIQUE (thread_id, turn_id, lease_generation) WHERE role='assistant'`; `UNIQUE (thread_id, turn_id) WHERE role='assistant' AND status='pending'`. |
| `ai_approval_operations` | `id uuid PK DEFAULT uuidv7()`, `thread_id uuid FK`, `turn_id text NOT NULL`, `tool_call_id text NOT NULL`, `tool_name text NOT NULL`, `user_id text`, `visitor_session_hash text`, `decision_status text NOT NULL`, `execution_status text NOT NULL`, `recovery_attempt_count int NOT NULL DEFAULT 0`, `last_error_code text`, `canonical_args_json jsonb NOT NULL`, `canonical_args_hash text NOT NULL`, `display_summary_json jsonb NOT NULL`, `quoted_total_idr bigint`, `quoted_currency char(3) DEFAULT 'IDR'`, `quoted_policy_version int`, `lease_generation bigint NOT NULL`, `decision_idempotency_key text`, `rate_limit_admitted_at timestamptz`, `rate_limit_admission_id uuid`, `resulting_audit_log_id uuid FK`, `expires_at timestamptz NOT NULL`, `created_at timestamptz NOT NULL DEFAULT now()`, `updated_at timestamptz NOT NULL DEFAULT now()` | `UNIQUE (thread_id, turn_id)`; `UNIQUE (thread_id, turn_id, tool_call_id)`; `CHECK` on `decision_status` & `execution_status`. |
| `bookings` | Add `ai_approval_operation_id uuid REFERENCES ai_approval_operations(id) ON DELETE SET NULL` | `UNIQUE (ai_approval_operation_id) WHERE ai_approval_operation_id IS NOT NULL`. |
| `ai_escalations` | Add `ai_approval_operation_id uuid REFERENCES ai_approval_operations(id) ON DELETE SET NULL` | `UNIQUE (ai_approval_operation_id) WHERE ai_approval_operation_id IS NOT NULL`. |
| `ai_planner_states` | `thread_id uuid PK FK`, `state_revision int NOT NULL DEFAULT 1`, `plan_revision int NOT NULL DEFAULT 1`, `plan_hash text`, `active_mode text NOT NULL`, `current_step text NOT NULL`, `preferences_json jsonb`, `draft_itinerary_json jsonb`, `updated_at timestamptz NOT NULL DEFAULT now()` | `CHECK (state_revision >= 1 AND plan_revision >= 1)`. |
| `ai_safety_acknowledgments` | `id uuid PK DEFAULT uuidv7()`, `thread_id uuid FK`, `plan_hash text NOT NULL`, `plan_revision int NOT NULL`, `warning_code text NOT NULL`, `stop_slug text NOT NULL`, `safety_status_snapshot text NOT NULL`, `safety_record_version int NOT NULL`, `safety_verified_at_snapshot timestamptz NOT NULL`, `created_at timestamptz NOT NULL DEFAULT now()` | `UNIQUE (thread_id, plan_hash, plan_revision, warning_code, stop_slug)`. |
| `tourist_destinations`, `travel_interests`, `destination_interests`, `experience_interests` | Catalog & safety tables (`safety_status` in `'open'\|'caution_ordinary'\|'caution_confirmation_required'\|'closed'\|'unknown'`, `safety_record_version int`, `safety_verified_at timestamptz`, `safety_expires_at timestamptz`, `requires_h_minus_1 boolean`) | Public read; staff/worker write. |
| `curated_route_corridors` | *(Isolated migration if Gate #4 selects Option B)* `id uuid PK DEFAULT uuidv7()`, `origin_slug text NOT NULL`, `destination_slug text NOT NULL`, `drive_hours numeric(4,1) NOT NULL`, `verified_at timestamptz NOT NULL`, `expires_at timestamptz NOT NULL` | `UNIQUE (origin_slug, destination_slug)`. |
| `ai_daily_usage`, `ai_monthly_usage` | `ai_daily_usage` (`usage_date date PK`, add `pdf_ms_reserved bigint`, `pdf_ms_used bigint`, `pdf_budget_uncertain_count int`); `ai_monthly_usage` (`usage_month text PK`, `pdf_ms_reserved bigint`, `pdf_ms_used bigint`, `pdf_budget_uncertain_count int`, `pdf_breaker_open_until timestamptz`) | Accessed exclusively via `ai_usage_definer` RPCs. |
| `ai_knowledge_chunks` | Add `editorial_status`, `content_verified_at`, `superseded_at` | Partial HNSW/GIN (`WHERE editorial_status='approved' AND superseded_at IS NULL`) + B-tree `LIMIT 501` probe index. |

* **Migration `0009` `ai_messages` Ordering & Legacy Backfill:** (1) `ADD COLUMN` nullable (`turn_id`, `status`, `parts_json`, etc.), (2) run backfill `UPDATE` setting `turn_id = 'legacy-' || id::text`, `status = 'completed'`, `parts_json = jsonb_build_array(jsonb_build_object('type','text','text',content_scrubbed))`, `lease_generation = CASE WHEN role='assistant' THEN 1 ELSE NULL END`, `lease_expires_at = NULL`, (3) `ALTER COLUMN turn_id SET NOT NULL, ALTER COLUMN status SET NOT NULL`, (4) create partial unique indexes. Legacy rows are read-only and cannot trigger lease recovery.

---

## 15. RLS, Roles, `SECURITY DEFINER`, and Database Security (`DB-RLS-01`)

* **Runtime Role & Context:** `app_runtime` (`NOSUPERUSER NOBYPASSRLS`) with `ENABLE` + `FORCE ROW LEVEL SECURITY` on every table. `TenantContext` and `withTenantContext` (`packages/db/src/index.ts:18-22, 86-97`) add `visitorSessionHash?: string | null` and `set_config('app.visitor_session_hash', ctx.visitorSessionHash ?? '', true)`.
* **Complete RLS Policy Matrix:**
  * `ai_threads`:
    * `traveler`: `SELECT`/`INSERT`/`UPDATE` where `user_id = NULLIF(current_setting('app.current_user_id', true), '')` (`TEXT`, no `::uuid`) AND `is_synthetic_fixture = false`.
    * `traveler_claim_anon`: `SELECT` & `UPDATE` where `user_id IS NULL AND visitor_session_hash = NULLIF(current_setting('app.visitor_session_hash', true), '')` (`WITH CHECK (user_id = NULLIF(current_setting('app.current_user_id', true), '') AND is_synthetic_fixture = false)`).
    * `anonymous`: `SELECT`/`INSERT`/`UPDATE` where `user_id IS NULL AND visitor_session_hash = NULLIF(current_setting('app.visitor_session_hash', true), '')` (`WITH CHECK (user_id IS NULL AND is_synthetic_fixture = false)`). *(Note: `user_id IS NULL` prevents post-claim anonymous cookie hijacks!)*
    * `staff/worker`: `ALL` (`admin|cs|travel_ops|worker`).
  * Child tables (`ai_messages`, `ai_approval_operations`, `ai_planner_states`, `ai_safety_acknowledgments`, `ai_tool_audit_logs`):
    * `traveler` / `anonymous`: `SELECT`/`INSERT`/`UPDATE` (no `DELETE` on audit/safety tables) via `EXISTS (SELECT 1 FROM public.ai_threads t WHERE t.id = thread_id AND (...owner predicate with user_id IS NULL for anonymous...))`.
  * `tourist_destinations`, `travel_interests`, `destination_interests`, `experience_interests`, `curated_route_corridors`, `ai_knowledge_chunks` (`approved` only for public): `SELECT` for `anonymous|traveler`, `ALL` for `admin|travel_ops|worker`.
  * `ai_daily_usage`, `ai_monthly_usage`: `REVOKE ALL ON public.ai_daily_usage, public.ai_monthly_usage FROM PUBLIC, app_runtime;` (overriding `0002`'s `ALTER DEFAULT PRIVILEGES`); `GRANT SELECT, INSERT, UPDATE ON public.ai_daily_usage, public.ai_monthly_usage TO ai_usage_definer;`; `CREATE POLICY ... FOR ALL TO ai_usage_definer;` with **zero `app_runtime` policy**.
* **`SECURITY DEFINER` Hardening (`ai_usage_definer`):**
  * `bootstrap-ai-usage-role.sql`: `CREATE ROLE ai_usage_definer NOLOGIN NOSUPERUSER NOBYPASSRLS;`.
  * Functions owned by `ai_usage_definer`, `SET search_path = pg_catalog, public`, schema-qualified names, `REVOKE ALL ON FUNCTION ... FROM PUBLIC; GRANT EXECUTE ON FUNCTION ... TO app_runtime;`:
    * `public.cf_pdf_account_rate(p_limit int, p_window_ms int) RETURNS TABLE(allowed boolean, retry_after_sec int)`
    * `public.reserve_pdf_budget(p_reserve_ms int, p_daily_cap_ms bigint, p_monthly_cap_ms bigint, p_reserve_ttl_ms int) RETURNS TABLE(allowed boolean, reason text, breaker_open_until timestamptz)`
    * `public.settle_pdf_budget(p_reserved_ms int, p_actual_ms int, p_uncertain boolean, p_trip_breaker boolean) RETURNS void`

---

## 16. Planner Revision and Safety Acknowledgment Contract (`SAFE-ACK-01`)

* **Separated Revisions:**
  * `stateRevision`: incremented on **every** `PATCH /api/concierge/planner-state` (`activeMode`, `currentStep`, `preferencesJson`, `draftItineraryJson`) for concurrency CAS (`expectedRevision`).
  * `planRevision`: incremented **only** when `draftItineraryJson` changes (UI tab/step switches and pre-generation `preferencesJson` edits do **not** invalidate active draft acknowledgments).
  * `planHash`: SHA-256 hex of recursively key-sorted `draftItineraryJson` (null/absent normalized, ISO `YYYY-MM-DD` dates).
* **Acknowledgment Binding & Enforcement:** `ai_safety_acknowledgments` binds to `(thread_id, plan_hash, plan_revision, warning_code, stop_slug, safety_status_snapshot, safety_record_version, safety_verified_at_snapshot)`. Only `'caution_confirmation_required'` and `'caution_ordinary'` can be acknowledged; `'closed'`, `'unknown'`, or expired (`safety_expires_at <= now()`) remain hard-blocked (`422 SAFETY_BLOCKED`). Enforced at `validate_itinerary`, `create_booking_request`, and `POST /api/concierge/pdf`.

---

## 17. H-1 and Road Routing (`ROUTE-H1-01`)

* **Server-Derived Mentawai H-1 (`Asia/Jakarta`, WIB UTC+7):** `validateItineraryWithDb` ignores any client/LLM `hasPadangHMinus1Buffer`. For every Mentawai stop starting on date `S`, `stops[]` must include a qualifying Padang staging stop on **`serviceDate === subtractDaysWib(S, 1)`**. Missing dates fail closed.
  * *Operational Gap:* Date-only `S-1` validation is supported by current schema; exact ferry departure/check-in cutoff validation requires authoritative ferry schedule data (`[Requires Approval]` / `[Assumption]`).
* **`RoadRoutingProvider` (Gate #4):** Interface `estimateRoute({ originSlug, destinationSlug, paxProfile }) -> { status: 'verified_api' | 'curated_planning' | 'unavailable' | 'unknown' | 'stale', driveHours: number | null, verifiedAt: string | null }`. Missing/stale routes fail closed and **never** fall back to `ST_Distance`. Note: `curated_route_corridors` (Option B) is an isolated additive table and can be split into its own migration if desired so non-routing Phase 2 tables are not unnecessarily coupled.

---

## 18. RAG, Editorial Workflow, and Compaction

* **RAG Ingestion & Retrieval:** `handleRagSyncJob` generates `vector(1024)` embeddings via `@cf/baai/bge-m3`. `content_verified_at` is separated from `updated_at`. Retrieval filters `editorial_status = 'approved' AND superseded_at IS NULL` using Stage 1 (partial HNSW/GIN) + Stage 2 (`RAG_FALLBACK_PROBE_LIMIT = 501` B-tree fallback retaining `500` rows + overflow flag).
* **Worker Compaction CAS:** Worker (`actorRole: 'worker'`) compacts completed turns older than `CONCIERGE_CONTEXT_MAX_RECENT_TURNS` only when thread is Class 1–3 (`is_synthetic_fixture = true` in dev, or post-ZDR/DPA in prod). Uses atomic CAS `WHERE id = $threadId AND summary_revision = $expected` + `compacted_through_message_id` (UUIDv7), preserving concurrent newer messages.

---

## 19. Cloudflare PDF, Privacy, Quota, and Metering (`PDF-METER-01`)

* **Endpoint & Cache Gate:** `renderPdfViaCloudflareBrowserRun` sends `?cacheTTL=0` and `AbortSignal.timeout(CONCIERGE_PDF_TIMEOUT_MS)`. Endpoint discrepancy (`/browser-rendering/pdf` vs `/browser-run/pdf`) is **`[Blocked]` on authorized synthetic smoke test `T-PRB-02`**.
* **4-Layer Controls:** (1) Per-user/session `RATE_LIMIT_POLICIES.ai_pdf_*`, (2) Process semaphore (`CONCIERGE_PDF_MAX_CONCURRENT_RENDERS`) + `CONCIERGE_PDF_MAX_INSTANCES=1` (`Option A` single `ensu-web.service`; `> 1` requires `Option B` DB leases), (3) Global account-wide `cf_pdf_account_rate` RPC (`CF_PDF_ACCOUNT_RATE`), (4) Atomic `reserve_pdf_budget` / `settle_pdf_budget` RPCs across `ai_daily_usage` + `ai_monthly_usage` (with `pdf_breaker_open_until` stored on `ai_monthly_usage` so UTC midnight never resets an active breaker, and `CONCIERGE_PDF_RESERVE_TTL_MS = 60000` reclaiming crashed reservations).
* **Streaming Size Guard & Privacy:** Stream response chunks and abort immediately if cumulative bytes exceed `CONCIERGE_PDF_MAX_BYTES` (`10 MB`) before buffering `Uint8Array` (preventing VPS OOM). Self-contained escaped HTML (`<= 256 KB`), `application/pdf`, `Cache-Control: no-store`, zero R2 persistence. Personalized PDF HTML is Class 4 and requires separate Cloudflare DPA/data-processing sign-off (Gate #3).

---

## 20. API and DTO Contracts

### 20.1 Canonical DTOs

```ts
export interface MessageDto {
  id: string
  turnId: string
  role: 'user' | 'assistant'
  status: 'pending' | 'awaiting_approval' | 'completed' | 'failed' | 'aborted'
  parts: Array<
    | { type: 'text'; text: string }
    | { type: 'tool-call'; id: string; name: string; displaySummary?: ApprovalOperationDisplaySummary }
    | { type: 'tool-result'; toolCallId: string; status: string; message?: string }
  >
  createdAt: string
}

export interface ApprovalOperationDto {
  approvalOperationId: string
  turnId: string
  toolCallId: string
  toolName: 'create_booking_request' | 'request_human_assistance'
  leaseGeneration: number
  decisionStatus: 'pending' | 'approved' | 'rejected' | 'expired'
  executionStatus: 'not_started' | 'running' | 'retryable_failed' | 'completed' | 'terminal_failed'
  recoveryAttemptCount: number
  decisionIdempotencyKey: string | null
  lastErrorCode: string | null
  expiresAt: string
  lastUpdatedAt: string
  displaySummary: ApprovalOperationDisplaySummary // zero canonicalArgs!
}

export interface PlannerStateDto {
  threadId: string
  stateRevision: number
  planRevision: number
  planHash: string | null
  activeMode: 'guided' | 'chat'
  currentStep: string
  preferences: Record<string, unknown> | null
  draftItinerary: Record<string, unknown> | null
  activeAcknowledgments: Array<{ warningCode: string; stopSlug: string; safetyRecordVersion: number }>
}
```

### 20.2 Endpoints

* **`GET /api/concierge/thread?threadId=<optional uuid>`:** Zero SQL writes; Nginx `NGINX_CONCIERGE_READ_RATE`; `Cache-Control: no-store, private`; sets `ensu_ai_anon` on first visit if missing. If caller has no persisted thread yet, returns `threadId: null` (lazy thread creation happens on first `POST /api/concierge` or `PATCH /api/concierge/planner-state`). If authenticated and holding an unclaimed `ensu_ai_anon` thread, returns `claimableAnonymousThreadId`.
* **`POST /api/concierge/thread/claim`:** Origin-checked; original-device `ensu_ai_anon` + Better Auth required; `{ threadId }` -> `200 { claimed: true, threadId }` (idempotent `200` if already owned by same `authUserId`; `403` if owned by another user or `visitorSessionHash` mismatch).
* **`PATCH /api/concierge/planner-state`:** Origin-checked; locks `(0) ai_threads FOR UPDATE`; `{ threadId, expectedRevision?, activeMode?, currentStep?, preferencesJson?, acknowledgment?: { warningCode, stopSlug } }` -> `200 { plannerState: PlannerStateDto }` (`409 PLANNER_REVISION_CONFLICT` on `expectedRevision` mismatch; `400 EXPECTED_REVISION_REQUIRED` on updates to existing state without `expectedRevision`).
* **`POST /api/concierge`:** Origin-checked; validates `action` before `chatParamsFromRequestBody`:
  * `action: 'chat' | 'generate_plan' | 'refine_plan'` -> sanitized SSE (`SEC-SSE-01`).
  * `action: 'approval_decision'` (`{ threadId, turnId, approvalOperationId, decision: 'approve' | 'reject' | 'retry', expectedLeaseGeneration, decisionIdempotencyKey }`) -> `200 application/json` `{ operation: ApprovalOperationDto | null, hydratedMessages: MessageDto[], outcome: { type: 'booking_created' | 'escalation_created' | 'rejected' | 'domain_refusal', bookingId?: string, escalationId?: string, reason?: string } }`.
* **`POST /api/concierge/pdf`:** Origin-checked; `{ threadId }` -> `application/pdf`, `Cache-Control: no-store` (`400 NO_ACTIVE_DRAFT` if missing draft; `422 SAFETY_BLOCKED` / `ACK_REQUIRED` on safety failure; `422 PDF_TOO_COMPLEX` if `> 20` stops; `413 PAYLOAD_TOO_LARGE` if HTML `> 256 KB`; `503 PDF_CIRCUIT_OPEN` / `PDF_CONCURRENCY_BUSY`).

---

## 21. Nginx, Deployment, and Distributed Concurrency

* Preserve `real_ip_header CF-Connecting-IP;` + `set_real_ip_from` CIDRs in `deploy/nginx/ensu.conf`.
* `proxy_buffering off` + `proxy_read_timeout 120s` strictly on `location = /api/concierge`; `proxy_buffering on` on `/thread`, `/thread/claim`, `/planner-state`, `/pdf` (`45s` read timeout on `/pdf`).
* Single-instance semaphore (`CONCIERGE_PDF_MAX_INSTANCES=1`) relies on `ensu-web.service` running 1 process on `127.0.0.1:3000`; multi-instance scaling requires Option B DB leases.

---

## 22. Product Roadmap vs Engineering Implementation Phases

* **Product Roadmap:** `Product Phase 1` (Core Marketplace + AI Concierge Dual-Mode Travel Planner + Free Personalized PDF), `Product Phase 2` (Paid Ready-Made Itinerary Marketplace Catalog `itinerary_products` / `itinerary_orders`), `Product Phase 3` (Automated Multi-Service Booking Orchestration & React Native Mobile).
* **Engineering Implementation (Current Scope = Product Phase 1 only):**
  * **Engineering Phase 1:** Domain Ports, Constants, Policies & AI Router Isolation (`packages/shared`, `packages/domain`, `packages/integrations`).
  * **Engineering Phase 2:** Database Schema, Migration `0009`, RLS, RPCs & CI Harness (`packages/db`, `bootstrap-ai-usage-role.sql`).
  * **Engineering Phase 3:** Worker RAG Ingestion, Editorial Approval & Thread Compaction (`apps/worker`).
  * **Engineering Phase 4:** Web Adapters, Approval Execution, Cookie Security & PDF (`apps/web/src/server/*`, `routes/api/concierge*.ts`, `deploy/*`).
  * **Engineering Phase 5:** Frontend Dual-Mode UI & E2E Verification (`ConciergeDrawer.tsx`, `ApprovalInterruptCard.tsx`).

---

## 23. Acceptance and Verification Matrix

*(All tests use mocked/synthetic fixtures with `Live Creds: Prohibited` except `T-PRB-01..02`.)*

| Test ID | Group | Level | Fixture / Action | Expected Result & Persistence | Invariant / Contract |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **T-SSE-01..05** | SSE & Tool Security | Integration | Inspect raw SSE bytes + `GET /thread` hydration for `TOOL_CALL_ARGS` (including split-chunk PII), `TOOL_CALL_END`, `CUSTOM`, `RUN_ERROR`, unknown event types | Zero `canonicalArgsJson`, raw PII, or stack traces in SSE bytes, `partsJson`, logs, or `MessageDto`; unknown chunk types dropped | `SEC-SSE-01` |
| **T-BATCH-01..04** | Tool Batch Safety | Integration (real `executeToolCalls`) | Model emits `[create_booking_request, create_booking_request]` or `[create_booking_request, search_experiences]` in one response | `toolExecution: 'sequential'`; `onBeforeToolCall` returns `{ type: 'skip' }`; max 1 `ai_approval_operations` row per `(thread_id, turn_id)` | `AI-BATCH-01` |
| **T-TX-01..15** | Approval & Transactions | Integration / Concurrency | Duplicate approve, approve/reject & cross-decision race, disconnect before/after commit & before `CUSTOM`, `Admission Tx` crash, `RATE_LIMITED` + retry, `Tx 2` lost-ACK commit + `Tx 3` failure reconciliation, crash in `'running'` + expired lease recovery, `G+1..G+5`, price/policy change before `Tx 2`, `request_human_assistance` (`ai_escalations`) | Max 1 `bookings`/`ai_escalations` row; `RATE_LIMITED` doesn't burn retries; lost-ACK `Tx 2` reconciled to `'completed'` before lease check; `'running'` + expired lease recovers; `G+5` -> `409 APPROVAL_RECOVERY_EXHAUSTED`; price change -> `terminal_failed` (`BOOKING_TERMS_CHANGED`) | `TX-APPROVAL-01`, `AI-APPROVAL-01` |
| **T-CONC-01..08** | Concurrency & Ownership | Concurrency | Same/different `turnId`s, multi-tab, `Chat` during pending approval, original-device claim race, second-device auth recovery, expired/tampered cookie, secret rotation, missing/untrusted `Origin`, `GET /thread` SQL audit | `409 TURN_IN_PROGRESS`/`THREAD_TURN_IN_PROGRESS`; `Chat` allowed during pending approval; zero-write `GET /thread`; invalid `Origin` -> `403`; length-checked `timingSafeEqual` | `SEC-COOKIE-01`, `TX-APPROVAL-01` |
| **T-RLS-01..09** | RLS & DB Security | Integration (`app_runtime`) | Cross-user/anon reads & writes, post-claim anonymous cookie access denial (`user_id IS NOT NULL`), claim visibility & theft attempt, `ai_usage_definer` direct table block, `PUBLIC` execute revoke, `search_path` test, clean-DB migration order | `app_runtime` denied cross-tenant, denied claimed thread via old anon cookie, & denied direct `ai_daily_usage`/`ai_monthly_usage`; `PUBLIC` cannot call RPCs; clean bootstrap + `0009` passes | `DB-RLS-01`, `DB-SCHEMA-01` |
| **T-CMP-01..05** | Compaction & Legacy | Integration | Synthetic `is_synthetic_fixture=true` compaction in dev, Class 4 prod block, worker CAS conflict, message arriving during compaction, legacy `ai_messages` backfill | Concurrent messages preserved (`> compacted_through_message_id`); legacy rows cannot become active leases | `DB-SCHEMA-01`, `PRIV-CLASS-01` |
| **T-PRIV-01..09** | Classification & Isolation | Unit / Integration | Public FAQ, synthetic fixture, real anon/auth planner, PII text, booking args, PDF HTML, Class 5 secrets, Class 3 `request_human_assistance` block, failover, `unknown` capability, `NODE_ENV=production` + `AI_ENVIRONMENT=development`, `openrouter/free` tool block, CI | Class 4 & Class 3 mutating tools blocked in pre-ZDR prod; zero live calls in CI; `openrouter/free` never receives tools | `PRIV-CLASS-01` |
| **T-PDF-01..10** | Cloudflare PDF | Integration | `?cacheTTL=0`, `X-Browser-Ms-Used` settlement, missing/malformed header, upstream `429`, timeout/ambiguous POST, orphaned reservation TTL reclamation, streaming `CONCIERGE_PDF_MAX_BYTES` OOM guard, parallel account reservations, UTC daily + Paid monthly cap, circuit breaker (survives UTC midnight), `Cache-Control: no-store`, no R2 | Ambiguous POST retains reserve + trips breaker (`503 PDF_CIRCUIT_OPEN`), zero blind retry; stale reservations reclaimed; >10MB aborted before buffering; atomic `ai_usage_definer` RPCs | `PDF-METER-01` |
| **T-SAF-01..09** | Planner, Safety, H-1 & Routing | Unit / Integration | `stateRevision` vs `planRevision` (tab switch & pre-regen preference edit preserve ack), `computePlanHash` key order, safety version bump/expired/`closed`/`unknown`, Mentawai `S-1` vs `S-2` vs non-Padang, missing date, stale/unavailable road route | Tab switch preserves valid ack; `hasPadangHMinus1Buffer` ignored; no `ST_Distance` fallback | `SAFE-ACK-01`, `ROUTE-H1-01` |
| **T-PRB-01..02** | Live Probes (Authorized) | Manual Probe | `AI_LIVE_PROBE=1` + synthetic `/pdf` (`T-PRB-02`) | Verifies model capabilities & `/browser-rendering/pdf` vs `/browser-run/pdf` + `?cacheTTL=0` + `X-Browser-Ms-Used` | **Live Creds: Required** |

---

## 24. Risk Register and Approval Gates

1. **Gate #1 (`[Requires Approval]` — Owner / Legal / Ops):** Alibaba `qwen3.7-flash` model-specific Class 4 ZDR & DPA (or approved switch to `qwen3.8-flash`).
2. **Gate #2 (`[Requires Approval]` — Owner / Legal / Ops):** Xiaomi `mimo-v2.6-pro` billing, Singapore endpoint, retention, and signed DPA.
3. **Gate #3 (`[Requires Approval]` / `[Blocked]` — Owner / Ops / Finance / Legal):** Cloudflare Browser Run plan tier (Free vs Paid), monthly budget, Option A vs B concurrency, separate Cloudflare Class 4 data-processing approval, and synthetic smoke test `T-PRB-02`.
4. **Gate #4 (`[Requires Approval]` — Owner / Ops):** `RoadRoutingProvider` Option A vs Option B (**gates `curated_route_corridors` in Engineering Phase 2**).
5. **Gate #5 (`[Requires Approval]` — Owner / Ops / Editorial / Safety):** Operational quotas, token budgets, failover policy, `preview` profile, RAG TTLs, initial catalog/corridor/RAG datasets, ferry schedule data for Mentawai H-1 cutoff time, and p95 SLOs.
6. **Gate #6 (`[Requires Approval]` — Product / Legal):** Retention & deletion policy (`ai_safety_acknowledgments`, `ai_approval_operations`).

---

## 25. v8-to-v9 Reconciliation Register

| Issue ID | v8 Location | Exact Problem | Evidence | Disposition | Affected Contracts & Phase |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **R9-01** | v8 Tech Plan §3 & `pii-scrubber.ts:183` | `scrubAiStream` passed `TOOL_CALL_ARGS`, `TOOL_CALL_END`, `CUSTOM`, `RAW`, and unknown events un-scrubbed. | `pii-scrubber.ts:123-184`, `@ag-ui/core@1.0.0` (`31` event types) | **Resolved — v9 Design** (`sanitizeConciergeSseStream` fail-closed allowlist + `toolCallId -> toolCallName` map + split-chunk scrubbing) | `SEC-SSE-01`, `T-SSE-01..05` (Phases 1, 4) |
| **R9-02** | v8 Tech Plan §3 | `@tanstack/ai@1.8.0` executes tools in parallel by default (`toolExecution = 'parallel'`), and `onBeforeToolCall` requires `{ type: 'skip' }` (not `{ proceed: false }`); `ChatMiddleware` uses `onFinish`/`onAbort`/`onError` (not `onRunFinished`); `generateItineraryPdfDef.outputSchema` needed update. | `tool-calls.js:354-386, 560, 762-768`, `middleware/types.d.ts:323-338, 721-731`, `tools-registry.ts:222-234` | **Resolved — v9 Design** (`toolExecution: 'sequential'`, `{ type: 'skip' }`, `onFinish`/`onAbort`/`onError`, updated `generateItineraryPdfDef.outputSchema`, `UNIQUE(thread_id, turn_id)`) | `AI-BATCH-01`, `AI-APPROVAL-01`, `T-BATCH-01..04` (Phases 1, 4) |
| **R9-03** | v8 Tech Plan §5 | `RateLimitAdmissionReceipt` was a TypeScript-only brand; `Admission Tx` vs `Tx 3` wording was contradictory; `G+4` had off-by-one; `'running'` crash + lost-ACK + `ai_escalations` read-back + `G` rejection/expiry transitions were incomplete; price change before `Tx 2` wasn't checked. | `booking-request.server.ts:190-366` | **Resolved — v9 Design** (DB-verified `rate_limit_admitted_at`/`rate_limit_admission_id`, explicit `Tx 1`/`Admission Tx`/`Tx 2`/`Tx 3` separation, `G+4` allowed to run `Tx 2`, `'running'` recovery, `Tx 3` read-back for both `bookings` & `ai_escalations`, `quoted_total_idr`/`quoted_policy_version` check) | `TX-APPROVAL-01`, `T-TX-01..15` (Phases 2, 4) |
| **R9-04** | v8 CUJ 1 & §6 | CUJ 1 assumed a second device could claim an anonymous thread without possessing the device-1 cookie; anonymous RLS lacked `user_id IS NULL`; `withTenantContext` lacked `visitorSessionHash`. | `concierge.ts:81-97`, `packages/db/src/index.ts:18-22, 86-97` | **Resolved — v9 Design** (Original-device claim + multi-device authenticated recovery, `user_id IS NULL` on anon RLS, `traveler_claim_anon` `SELECT`+`UPDATE`, `visitorSessionHash` in `withTenantContext`) | `SEC-COOKIE-01`, `DB-RLS-01`, `T-CONC-05..06`, `T-RLS-01..09` (Phases 2, 4, 5) |
| **R9-05** | v8 Tech Plan §10 & §8 | `summaryText`/CAS columns, `ai_approval_operations` audit/ownership columns, `0009` `NOT NULL`/backfill ordering, `ai_usage_definer` `GRANT`/`REVOKE` (overriding `0002` `ALTER DEFAULT PRIVILEGES`), and RPC signatures were missing; PDF lacked reservation TTL & streaming byte cap. | `packages/db/src/schema/ai.ts`, `0002_rls_and_indexes.sql:19`, `cloudflare-pdf/index.ts:46` | **Resolved — v9 Design** (Complete §14/§15/§19 contracts + `ai_monthly_usage` breaker persistence) | `DB-SCHEMA-01`, `DB-RLS-01`, `PDF-METER-01`, `T-PDF-01..10` (Phases 2, 4) |
| **R9-06** | v8 Tech Plan §8 | Synthetic dev fixtures conflicted with Class 4 rule; Class 3 allowed `request_human_assistance`. | v8 §8 | **Resolved — v9 Design** (`ai_threads.is_synthetic_fixture` in `development`/`ci` only; Class 3 read-only tools only) | `PRIV-CLASS-01`, `T-PRIV-01..09` (Phases 1, 2) |
| **R9-07** | v8 Tech Plan §7 | Single `plannerRevision` invalidated safety acks on UI tab/step switches & preference edits; Mentawai ferry cutoff time gap unstated. | v8 §7 | **Resolved — v9 Design** (Split `stateRevision` vs `planRevision` on `draftItineraryJson` only; ferry schedule data gap flagged `[Requires Approval]`) | `SAFE-ACK-01`, `ROUTE-H1-01`, `T-SAF-01..09` (Phases 1, 2, 4) |
| **R9-08** | v8 Tech Plan §12 | "Phase 2" overloaded Ready-Made catalog expansion and Engineering DB migration. | v8 Non-Goals vs §12 | **Resolved — v9 Design** (`Product Phase 1..3` vs `Engineering Phase 1..5`) | §22 |

---

## 26. Redundancy and Contradiction Resolution Register

1. **Removed Redundancies:** Eliminated repeated inline state-transition prose across Overview, CUJs, Tech Plan, API contracts, and Readiness reports; consolidated all numeric limits into `CONST-01` (Section 6); merged duplicate approval/error tables into Sections 11 and 20.
2. **Intentional Cross-References:** CUJs (Section 7) and Acceptance Tests (Section 23) reference contract IDs (`SEC-SSE-01`, `TX-APPROVAL-01`, etc.) without redefining normative rules.
3. **Contradictions Resolved:** R9-01 through R9-08 above.
4. **Unchanged Decisions:** All immutable product/provider decisions in Section 4 and Open Approval Gates #1–#6.

---

## 27. Five-Perspective Review Results

All five EGM reviewers ran independently against the v9 candidate (`2026-12-04`):

| Perspective | Conversation ID | Key Findings Surfaced | Disposition in Final v9 |
| :--- | :--- | :--- | :--- |
| **Zoom Out** (`egm-zoom-out`) | `7ece03da` | 2 Blockers (`Admission Tx` wrapped in `Tx 3` wording; missing `G` transitions on reject/expire), 4 Majors (simplify `G+1..G+4` dual state machine; defer worker compaction & `is_synthetic_fixture`; simplify `ai_usage_definer`/ms metering; decouple `curated_route_corridors` from Phase 2), 2 Minors (`planRevision` on `preferencesJson`; implementation weeds). | **2 Blockers & Minor #1 reconciled.** 4 architectural simplification Majors recorded as **Unresolved Scope/Design Disagreements** below. |
| **Comprehension** (`egm-comprehension`) | `c898ffca` | 2 Blockers (`Tx 3`/`Admission Tx` & `user` row transitions; `request_human_assistance` in `Tx 2`/`Tx 3`), 7 Majors (`G`/`G+1` notation, §20 DTOs, `ai_usage_definer` RPCs, `user_id IS NULL` on anon RLS, concurrent `Chat` vs pending approval, `ai_messages` UUIDv7 & token budget, `RoadRoutingProvider` I/O), 3 Minors. | **All 12 findings reconciled** in §1, §6, §11, §12, §14, §15, §17, §20. |
| **Design Critic** (`egm-design`) | `81e0e81d` | 4 Blockers (`onBeforeToolCall` `{ type: 'skip' }`, post-claim anon RLS hijack + `withTenantContext`, `ai_usage_definer` missing `GRANT`/`REVOKE`, `'running'` crash wedge + `ai_escalations` + lost-ACK `Tx 3`), 5 Majors (split-chunk `TOOL_CALL_ARGS`, PDF reservation TTL/OOM/midnight breaker, Class 3 `request_human_assistance`, `PATCH` lock order, missing tests), 3 Minors. | **All 12 findings reconciled** in §9.2, §10.2–10.3, §12.2–12.3, §13, §15, §16, §19, §20, §23. |
| **Implementation Readiness** (`d778720d`) | `d778720d` | 3 Blockers (DTO/endpoint schemas, `G+4` off-by-one + `'running'` recovery + `ai_escalations` + reject/refusal commits, missing `ai_approval_operations` columns/enums/RPCs), 4 Majors (`0009` `NOT NULL`/backfill order, full RLS matrix, missing `CONST-01` values, grouped tests), 3 Minors. | **All technical Blockers, Majors & Minors reconciled** in §6, §11, §12, §14, §15, §20, §23. |
| **Codebase Details** (`fc333813`) | `fc333813` | 1 Blocker (`onBeforeToolCall` must return `{ type: 'skip', result }` per `tool-calls.js:354-386`), 3 Majors (`onFinish`/`onAbort`/`onError` instead of `onRunFinished`, `generateItineraryPdfDef.outputSchema` update, `withTenantContext` `visitorSessionHash`), 2 Nits (3-part cookie rollout note, `geo.ts` `provinces`). | **All 6 findings reconciled** in §3.2, §7, §10.1, §10.3, §13, §15. |

### Unresolved Reviewer Disagreements (`egm-zoom-out`)

1. **Dual Lease (`G+1..G+4`) vs. Single `ai_approval_operations` Row:** `egm-zoom-out` recommends eliminating `G+1..G+4` assistant message rows and DB-persisted admission receipt columns; v9 retains them to preserve a single unified `ai_messages` turn/lease audit trail and DB-verifiable admission proof across `chat` and `approval_decision` (`[Requires Approval]` if Owner wishes to simplify).
2. **Worker Compaction & `is_synthetic_fixture` Timing:** `egm-zoom-out` recommends deferring worker compaction and `is_synthetic_fixture` until Gates #1–#2 pass; v9 retains Engineering Phase 3 as the spec target while keeping production Class 4 compaction gated on Gates #1–#2.
3. **`ai_usage_definer` + `X-Browser-Ms-Used` Metering vs. Simple Daily Count:** `egm-zoom-out` recommends deferring `ai_usage_definer` and ms-level metering until `T-PRB-02` passes; v9 retains the full metering design pending Owner/Ops/Finance Gate #3.
4. **Migration `0009` Coupling to Gate #4:** `egm-zoom-out` notes `curated_route_corridors` has no FKs to `ai_*` tables and can be split into its own migration; v9 notes this option in §17 while keeping Gate #4 as the routing selection gate.

---

## 28. Per-Phase Implementation Readiness

| Engineering Phase | Completeness | Predecessors | Blocking Gates / Dependencies | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Engineering Phase 1** | Complete | None | Zero live creds; local mocked tests | **Ready for Local Dev Only** |
| **Engineering Phase 2** | Complete | Phase 1 | **Gate #4** (`RoadRoutingProvider` Option A vs B) | **Blocked** |
| **Engineering Phase 3** | Complete | Phase 2 | **Gates #1 & #2** for prod Class 4 compaction | **Blocked (Prod Class 4)** |
| **Engineering Phase 4** | Complete | Phases 1–3 | **Gates #1, #2, #3** (`T-PRB-02` + Cloudflare DPA) | **Blocked** |
| **Engineering Phase 5** | Complete | Phases 1–4 | Phases 1–4 | **Blocked** |

---

## 29. Unresolved Questions and Required Owner Decisions

See Approval Gates #1–#6 in Section 24 and `T-PRB-01..02` in Section 23.

---

## 30. Final Technical Readiness Decision

**`NOT READY FOR IMPLEMENTATION`** — The v9 specification is technically self-consistent, security-hardened across all 5 EGM perspectives, and ready for independent senior review, but implementation of Phases 2–5 remains gated on Owner/Ops/Finance/Legal approvals (Gates #1–#6) and authorized live probes (`T-PRB-01..02`).
