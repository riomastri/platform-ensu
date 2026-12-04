# AI Concierge — Dual-Mode Travel Planner

*   **Author:** riomastri
*   **Status:** Proposed
*   **Date:** 2026-12-04
*   **Version:** v8 (Self-Contained Pre-Implementation Reconciliation: Application-Owned Approval State for `@tanstack/ai@1.8.0`, Server-Only Canonical Args, Split Decision/Execution Lifecycle, Durable Rate-Limit Admission, Thread-Level Locking, Server-Derived H-1 & Revision-Bound Safety, Fail-Closed Cookie & Class 4 Enforcement, Cloudflare Browser-Time Metering)
*   **Baseline Platform PRD:** [encounter-sumatra-mvp-marketplace.md](file:///D:/Website/Projects/EncounterSumatra/platform-ensu/docs/designs/encounter-sumatra-mvp-marketplace.md) (`ED-08`, `OP-01`–`OP-14`)

> **Evidence Tagging Convention:** Every material technical claim is tagged as **`[Verified]`** (confirmed in active repository source, installed package declarations/implementation, or authoritative provider documentation with source URL and verification date), **`[Proposed]`** (new architectural design not yet implemented), **`[Assumption]`** (behavior not yet verified at runtime), or **`[Requires Approval]`** (requires explicit Owner, Ops, Editorial, Safety, Product, Finance, or Legal authorization).

--------------------------------------------------------------------------------

## Overview

Encounter AI Concierge extends the existing `ConciergeDrawer` and `/api/concierge` stack in `platform-ensu` into a dual-mode travel planner available across public pages. It combines two primary conversation modes—**Guided** (deterministic progressive preferences, conditional branching, and structured itinerary assembly) and **Chat** (free-form travel questions, itinerary explanations, and follow-up refinements)—with a **Plan** workspace/presentation state that displays the active itinerary draft, safety notices, verified-vs-unverified labels, and on-demand PDF export. **Plan** is a workspace view inside the drawer, not a third conversation mode.

The planner grounds factual claims in `platform-ensu` PostgreSQL data and approved `ai_knowledge_chunks`, persists full-turn conversation transcripts alongside canonical structured planner state, enforces database-authoritative safety status checks and server-authoritative road-routing estimates separately from operational verification protocols and explicit-intent product availability checks, delivers free personalized itinerary PDFs on demand via Cloudflare Browser Run without R2 (Cloudflare object storage) persistence, and keeps paid Ready-Made Itinerary PDFs (`itinerary_products` / `itinerary_orders`) separate for Phase 2 catalog expansion.

## The Problem

`[Verified]` The active repository already ships `ConciergeDrawer` (`apps/web/src/components/ai/ConciergeDrawer.tsx`), `/api/concierge` (`apps/web/src/routes/api/concierge.ts`, `@tanstack/ai@1.8.0` + 13 controlled tools), `ApprovalInterruptCard` (`apps/web/src/components/ai/ApprovalInterruptCard.tsx`), `ai_threads`, `ai_messages`, `ai_knowledge_chunks`, `ai_daily_usage`, and `renderPdfViaCloudflareBrowserRun` (`packages/integrations/src/cloudflare-pdf/index.ts`), but six architectural gaps prevent it from serving safely as the dual-mode travel planner:

1. **No structured guided planning or durable recovery:** `ConciergeDrawer` generates an ephemeral `crypto.randomUUID()` `threadId` on mount, has no `GET /api/concierge/thread` hydration endpoint, and `/api/concierge` only inserts the latest user message with `modelProvider: 'pending'` without persisting assistant responses, durable approval operations, or structured planner state. `concierge.ts` (lines 582–604) pre-inserts `aiToolAuditLogs` in a separate transaction before calling `createBookingRequestCore` (`apps/web/src/server/booking-request.server.ts`), which itself consumes `RATE_LIMIT_POLICIES.booking_request_confirm` inside the booking transaction.
2. **Lifetime session cap from request limits:** `/api/concierge` rejects requests exceeding `MAX_MESSAGES = 30` or `MAX_TOTAL_CHARS = 24000` with HTTP 400, conflating per-request model context limits with lifetime conversation history.
3. **Caller-trusted and hardcoded safety/routing checks:** `validateItinerary` (`packages/domain/src/ai-guardrails/validate-itinerary.ts`) trusts caller/LLM-supplied `isFrozenSafety` and `hasPadangHMinus1Buffer`, and relies on a hardcoded Gunung Marapi block in `packages/domain/src/safety/index.ts`, while `isPacuJawiDateValidWib` only checks Saturday WIB (Western Indonesian Time, `Asia/Jakarta`, UTC+7) calendar eligibility without distinguishing operational event availability. `calculateRouteDef` and `generateItineraryDraftDef` in `concierge.ts` (lines 508, 555) return hardcoded placeholder `estimatedDriveHours` (`3.5` / `4.5`).
4. **Disconnected RAG and conflated freshness timestamps:** `handleRagSyncJob` (`apps/worker/src/jobs/rag-sync.ts`) writes `ZERO_EMBEDDING_1024` placeholders with `onConflictDoNothing()`, `ai_knowledge_chunks.updatedAt` auto-updates on any technical DB write, and no retrieval tool is wired into `/api/concierge`.
5. **No free personalized PDF export or destination/interest domain entities:** `generate_itinerary_pdf` redirects to paid Ready-Made checkout, `regions` (`packages/db/src/schema/geo.ts`) only models administrative `kabupaten`/`kota` (Indonesian regencies/cities, not tourist attractions), and `experience_category` is a 5-value operational enum unsuitable for traveler interests or styles.
6. **Weak anonymous cookie secret handling & non-constant-time verification:** `concierge.ts` (lines 99–127) falls back from `ANON_AI_COOKIE_SECRET` to `BETTER_AUTH_SECRET` or `'dev-anon-ai-secret'` and compares HMAC signatures with `===` instead of `crypto.timingSafeEqual`.

## Goals

*   **Dual-Mode UX with Plan Workspace:** Extend `ConciergeDrawer.tsx` (desktop floating panel; mobile bottom-sheet/full-screen) with `Guided` and `Chat` primary modes plus a `Plan` workspace tab, preserving non-locking route `contextHint` seeding and existing explicit-intent `check_product_availability` and approval-gated `create_booking_request` (`ApprovalInterruptCard` backed by durable `ai_approval_operations`).
*   **Application-Owned Durable Approval & Zero-Write Hydration:** Persist canonical user turns (with immutable `payloadSha256`), completed assistant responses (`partsJson`), real `modelProvider`, idempotency keys, and durable `ai_approval_operations` (separating `decisionStatus` and `executionStatus`, keeping `canonicalArgsJson` strictly server-side), paired with `ai_planner_states` (`expectedRevision >= 1` for all mutations on existing state), strictly zero-write `GET /api/concierge/thread` (Nginx rate-limited, zero `rate_limit_buckets` writes), and explicit `POST /api/concierge/thread/claim` for cross-device recovery under `evaluateThreadOwnership`.
*   **Transcript vs. Context Separation:** Keep the full conversation in `ai_messages` and canonical preferences/draft in `ai_planner_states` while constructing bounded LLM context windows server-side so sessions exceeding 30 messages and 24,000 characters continue without HTTP 400 truncation errors.
*   **Database-Authoritative Safety, Server-Authoritative Road Routing, Server-Derived H-1 & Revision-Bound Acknowledgments:** Introduce `tourist_destinations`, `travel_interests`, and `RoadRoutingProvider` (curated corridor DB or approved road-network routing service—never straight-line `ST_Distance` heuristics), derive Mentawai `H-1` (arriving in Padang 1 calendar day prior to ferry departure in `Asia/Jakarta`) solely from authoritative itinerary stops/dates, and bind `ai_safety_acknowledgments` to `(threadId, planHash, plannerRevision, warningCode, stopSlug, safetyStatusSnapshot, safetyRecordVersion, safetyVerifiedAtSnapshot)`.
*   **Grounded Hybrid RAG with Bounded Candidate Fallback:** Replace placeholder zero vectors in `handleRagSyncJob` with `@cf/baai/bge-m3` embeddings, separate `contentVerifiedAt` from technical indexing timestamps, wire locale-aware hybrid retrieval (`rankHybridRagChunks`) into `/api/concierge` with Stage 1 (partial approved HNSW/GIN index match) + Stage 2 (bounded `LIMIT 501` B-tree probe retaining `500` rows to detect `> 500` overflow) fallback semantics, and surface explicit evidence gaps instead of LLM guesswork.
*   **Cost-Controlled On-Demand Free PDFs:** Deliver free personalized itinerary PDFs on demand via Cloudflare Browser Run without R2 storage, guarded by strict HTML escaping, self-contained HTML templates, complexity/size caps, timeouts, per-user/session `RATE_LIMIT_POLICIES`, distributed account-wide Quick Actions rate limiting, atomic `X-Browser-Ms-Used` browser-time reservation/settlement, single-instance guard (`CONCIERGE_PDF_MAX_INSTANCES=1`), and plan-tier concurrency semaphore.

## Non-Goals

*   Replacing `ConciergeDrawer` or `/api/concierge` with a separate application or standalone chatbot page.
*   Permanent R2 storage for free personalized itinerary PDFs.
*   Shareable public session URLs or email-link save-progress without signing in.
*   Unrestricted web search or retrieval from unapproved external sources.
*   Auto-invoking `check_product_availability`, `create_booking_request`, or `generate_itinerary_pdf` during itinerary generation.
*   Executing server tools or structured planner mutations on dynamic `openrouter/free` fallback.
*   Phase 2 Ready-Made Itinerary Marketplace expansion and Phase 3 multi-service automated booking orchestration.

## Verified Repository Baseline & Open Questions

### Verified Repository Facts

*   **`@tanstack/ai` (`1.8.0`), `@tanstack/ai-client` (`1.2.1`), `@tanstack/ai-react` (`1.1.1`) & `@ag-ui/core` (`1.0.0`):** `[Verified]` in `bun.lock`, `node_modules/@tanstack/ai/dist/esm/types.d.ts`, `node_modules/@tanstack/ai/dist/esm/activities/chat/tools/tool-calls.js`, `node_modules/@tanstack/ai/dist/esm/activities/chat/agent-loop-strategies.js`, `node_modules/.bun/@tanstack+ai-client@1.2.1+90150040609affc9/node_modules/@tanstack/ai-client/dist/esm/interrupt-manager.js`, `chat-client.js`, and `apps/web/node_modules/@tanstack/ai-react/dist/esm/use-chat.js`:
    *   `RunFinishedEvent.finishReason` is strictly `'stop' | 'length' | 'content_filter' | 'tool_calls' | null` (no `'interrupt'` `finishReason`).
    *   `executeToolCalls` (`tool-calls.js:599–601, 652–653, 715–723`) intercepts any tool with `needsApproval: true` before `tool.execute()` runs and emits a native interrupt. Therefore, Architecture B requires removing `needsApproval: true` from `createBookingRequestDef` and `requestHumanAssistanceDef` (or stripping it in `serverTools`), updating both `outputSchema`s (`tool-calls.js:442`), and halting the loop via `agentLoopStrategy`.
    *   `InterruptManager.hydrateInterrupt` (`interrupt-manager.js:356–378`) classifies any interrupt lacking `metadata['tanstack:interruptBinding']` as `kind: 'unbound'` (`canResolve: false`, `resumable: false`). `useChat.cancelInterrupts()` -> `InterruptManager.cancel()` skips `unbound` items and submits a continuation for bound items. `ChatClient.setMessagesManually(messages)` (`chat-client.js:2268–2271`) does **not** reset `InterruptManager`.
    *   `ChatClient` (`chat-client.js:552–556`) and `@tanstack/ai` (`EventType.CUSTOM`) natively deliver `CUSTOM` events via `onCustomEvent(eventType, data, context)` without mutating `InterruptManager` or `lastResume`.
*   **Existing AI Router, Deployment Units & Model Invocation Sites:** `[Verified]` `packages/integrations/src/ai-router/index.ts` (lines 14–180) currently defines `cloudflare_glm_4_7_flash` and OpenRouter/Alibaba failover; `.env.example` (lines 60–66) documents `AI_MODE` and `ALIBABA_MODEL_STUDIO_*`; `deploy/systemd/ensu-web.service` (single `127.0.0.1:3000` Node process) and `deploy/systemd/ensu-worker.service` run on a single 4 GB VPS with `Environment=NODE_ENV=production` and `EnvironmentFile=/etc/ensu/ensu.env`.
*   **Nginx Real-IP & Rate Limiting:** `[Verified]` `deploy/nginx/ensu.conf` (lines 53–102) configures `real_ip_header CF-Connecting-IP;` with trusted Cloudflare `set_real_ip_from` CIDRs, `limit_req_zone $binary_remote_addr zone=ensu_concierge:10m rate=12r/m;`, `limit_req_status 429;`, and `proxy_buffering off` on `location = /api/concierge`.
*   **Rate Limiter & Booking Request Core:** `[Verified]` `packages/domain/src/rate-limit/index.ts` (lines 128–178) `consumePgRateLimitTx` writes to `rate_limit_buckets`. `apps/web/src/server/booking-request.server.ts` (lines 129–367) runs `consumePgRateLimitTx(tx, 'booking_request_confirm:' + userId, ...)` inside `runWithTenantContext` together with `evaluateProductAvailabilityTx`, `bookings` insert (`packages/db/src/schema/bookings.ts`, which has `userId: text('user_id')` and no `aiApprovalOperationId` column), `bookingStatusAuditLogs`, `notificationsOutbox`, and `enqueueJob`.
*   **Anonymous Cookie Handling & PII Scrubber:** `[Verified]` `apps/web/src/routes/api/concierge.ts` (lines 99–127) falls back to `BETTER_AUTH_SECRET` / `'dev-anon-ai-secret'` and uses `sig === expected`. `packages/domain/src/ai-guardrails/pii-scrubber.ts` (`scrubAiStream`) passes `CUSTOM` chunks through un-scrubbed (`line 183`).
*   **PostgreSQL, PostGIS, `pgvector` & RLS:** `[Verified]` `docker/postgres/Dockerfile` uses `postgis/postgis:18-3.7` + `postgresql-18-pgvector`. `packages/db/src/schema/geo.ts` defines `regions` and `transit_hubs`. `packages/db/src/schema/ai.ts` defines `aiThreads.userId` as **`text('user_id')`** (not `uuid`!). `packages/db/drizzle/0004_rls_remaining_tables.sql` enables `FORCE ROW LEVEL SECURITY` on `ai_threads`, `ai_messages`, `ai_tool_audit_logs`, `ai_escalations`, and `rate_limit_buckets` (comparing `"user_id" = NULLIF(current_setting('app.current_user_id', true), '')` as `text`), omitting `ai_daily_usage`. `packages/db/src/index.ts` `TenantContext` lacks `visitorSessionHash`.
*   **Cloudflare Browser Run Limits, Pricing, Cache & Endpoint Discrepancy:** `[Verified 2026-12-04]`
    *   Limits & Pricing (`https://developers.cloudflare.com/browser-run/limits/`, `https://developers.cloudflare.com/browser-run/pricing/`): **Workers Free** = `1 req / 10s` Quick Actions, `10 minutes/UTC day` browser time, `3` concurrent browsers (Browser Sessions only), `1` new instance / `20s`. **Workers Paid** = `30 req/s` Quick Actions default, `10 hours/month` included browser time (`$0.09/hour` overage), `10` included concurrent browsers / `200` default limit (Browser Sessions). Quick Actions (`/pdf`) are billed by browser duration (`X-Browser-Ms-Used` header).
    *   Cache (`https://developers.cloudflare.com/browser-run/quick-actions/`): Default generated-content cache is **5 seconds**; `cacheTTL=0` disables caching. Customer-submitted HTML itself is not cached.
    *   Endpoint discrepancy (`https://developers.cloudflare.com/browser-run/quick-actions/pdf-endpoint/` vs `https://developers.cloudflare.com/api/resources/browser_rendering/subresources/pdf/methods/create/`): Browser Run docs show `/browser-run/pdf`; API Reference, Cloudflare TS SDK, and `packages/integrations/src/cloudflare-pdf/index.ts` use `/browser-rendering/pdf`.
*   **Alibaba & Xiaomi Privacy:** `[Verified 2026-12-03]` Alibaba Cloud Model Studio Singapore (`dashscope-intl.aliyuncs.com/compatible-mode/v1`) ZDR (Zero Data Retention) documentation lists `qwen-flash` ZDR support starting from `qwen3.8-flash` (standard non-ZDR retention up to 30 days, zero model training). Xiaomi MiMo (`api.xiaomimimo.com/v1` / `token-plan-sgp.xiaomimimo.com/v1`) acts as Data Processor with no verified ZDR or signed DPA (Data Processing Addendum) for `mimo-v2.6-pro`.

### Open Questions & Owner Approval Gates

1. **Alibaba `qwen3.7-flash` Model-Specific ZDR & DPA `[Verified 2026-12-03 / Requires Approval — Owner / Legal / Ops]`:** Class 4 personal traveler data transmission through `qwen3.7-flash` is **blocked** until Owner/Legal/Ops confirm model-specific ZDR & DPA coverage (or explicitly approve switching to ZDR-covered `qwen3.8-flash`).
2. **Xiaomi MiMo Billing Plan, Endpoint, Retention & DPA `[Verified 2026-12-03 / Requires Approval — Owner / Legal / Ops]`:** Class 4 data transmission through `mimo-v2.6-pro` is **blocked** until billing plan, Singapore endpoint, retention terms, and signed DPA are confirmed.
3. **Cloudflare Browser Run Endpoint Smoke Test, Plan Tier & Budget `[Requires Approval — Owner / Ops / Finance]`:** Confirm Workers Free vs. Workers Paid, approve monthly spend cap (`$0.09/hr` overage beyond 10h/mo on Paid) or simplified daily cap, authorize synthetic smoke test (`T-PRB-02`) for `/browser-rendering/pdf` vs `/browser-run/pdf` + `?cacheTTL=0` + `X-Browser-Ms-Used`, and confirm single-unit Option A vs. multi-instance Option B (`pdf_concurrency_leases`).
4. **Authoritative Road-Routing Source Selection `[Requires Approval — Owner / Ops]`:** Choose **Option A** (approved road-network routing API) vs. **Option B** (curated `curated_route_corridors` DB table—recommended MVP default). **Gates Phase 2 migration `0009`.**
5. **Operational Quotas, Token Budgets, Failover, Preview Profile, Catalog & SLOs `[Requires Approval — Owner / Ops / Editorial / Safety]`:** Approve `CONCIERGE_*` limits, `AI_PROVIDER_TOKEN_BUDGETS`, production failover policy, `preview` profile, RAG TTLs, initial destination/interest/corridor/RAG datasets, and p95 latency SLOs.
6. **Retention & Deletion Windows `[Requires Approval — Product / Legal]`:** Approve anonymous/authenticated retention windows and purge/anonymization policy for `ai_safety_acknowledgments` (`ON DELETE RESTRICT` vs `ON DELETE SET NULL`) and `ai_approval_operations`.
7. **Unverified Live Model Endpoint Capabilities `[Assumption]`:** OpenRouter, Alibaba, and Xiaomi live endpoints remain `unknown` under `CapabilityStatus` until authorized `AI_LIVE_PROBE=1` execution.

## Critical User Journeys (CUJs)

### CUJ 1: Guided Itinerary Creation, Reload Recovery, and Cross-Device Claim

*   **Given**: An anonymous traveler browses a public page (`apps/web/src/routes/$locale._public.tsx`, optionally carrying a route `contextHint`) with an existing `ensu_ai_anon` cookie or no prior thread.
*   **When**: The traveler opens `ConciergeDrawer` in `Guided` mode, selects a destination from `tourist_destinations`, completes progressive/conditional steps, edits an earlier step, confirms itinerary generation (`expectedRevision >= 1`) into the `Plan` workspace, reloads the browser, and later signs in on a second device.
*   **Then**: Guided steps mutate `ai_planner_states` via `PATCH /api/concierge/planner-state` (`expectedRevision: 0` or omitted on initial creation; `expectedRevision >= 1` on updates); `POST /api/concierge` (`action: 'generate_plan'`, `expectedRevision >= 1`) generates the draft and switches to `Plan` (in `production`, Class 4 generation fails closed with `503 PERSONALIZED_AI_UNAVAILABLE` until ZDR/DPA approvals are obtained, while local `Guided` state editing remains functional); reload calls zero-write `GET /api/concierge/thread`; and sign-in triggers explicit `POST /api/concierge/thread/claim`.

### CUJ 2: Long-Session Follow-Up Chat and Application-Owned Approval Booking

*   **Given**: A traveler has an active thread whose `ai_messages` history exceeds 30 messages and 24,000 characters.
*   **When**: The traveler switches to `Chat` mode, asks follow-up questions, and explicitly requests availability and booking for an experience.
*   **Then**: The server constructs a bounded LLM context from `ai_planner_states`, worker-compacted `summaryText`, and recent completed turns; `create_booking_request` (only on verified tool-capable primary models—never on `openrouter/free`, and requiring `authUserId !== null` pre-operation) persists `ai_approval_operations` (`decisionStatus = 'pending'`, `executionStatus = 'not_started'`, server-only `canonicalArgsJson`) and transitions assistant lease `G` to `'awaiting_approval'` before emitting `CUSTOM('ensu:approval_requested', ApprovalOperationDto)` + `RUN_FINISHED` (`outcome: { type: 'success' }`); and clicking Approve/Reject on `ApprovalInterruptCard` submits `POST /api/concierge` (`action: 'approval_decision'`, nested `approvalContinuation`) returning deterministic `application/json` to execute or reject the server-persisted booking args atomically and idempotently without re-running the LLM or calling `useChat.resolveInterrupts()`.

### CUJ 3: Safety-Blocked / Unknown-Route / Expired-Data Handling and On-Demand Free PDF Export

*   **Given**: A traveler includes a closed/frozen/missing/expired stop, `unknown`/`unavailable`/expired road route, or Mentawai stop without a qualifying Padang stop on `serviceDate === subtractDaysWib(S, 1)`, or requests a free PDF export of a valid `Plan`.
*   **When**: `validateItineraryWithDb` evaluates the draft, or the traveler acknowledges a caution warning (`PATCH /api/concierge/planner-state` with `acknowledgment`), or clicks Export PDF (`POST /api/concierge/pdf`) / explicitly asks the concierge (`generate_itinerary_pdf`).
*   **Then**: The server derives H-1 strictly from `stops[]` in `Asia/Jakarta` (ignoring any caller/LLM `hasPadangHMinus1Buffer`), blocks closed/frozen/missing/expired items and missing/expired road routes (never fabricating drive hours from `ST_Distance`), and verifies `ai_safety_acknowledgments` against `(threadId, planHash, plannerRevision, warningCode, stopSlug, safetyStatusSnapshot, safetyRecordVersion, safetyVerifiedAtSnapshot)`. For valid plans, `POST /api/concierge/pdf` enforces per-user `RATE_LIMIT_POLICIES`, distributed account-wide Quick Actions rate limiting, atomic `X-Browser-Ms-Used` browser-time reservation/settlement, and plan-tier concurrency semaphore before returning an A4 PDF with `Cache-Control: no-store` and zero R2 persistence.

## Technical Plan (Architecture)

### 1. System Architecture & Data Flow

```mermaid
flowchart LR
  UI["ConciergeDrawer (Guided | Chat + Plan Workspace)"] -->|GET /thread (0 DB writes)| API_T["GET /api/concierge/thread"]
  UI -->|POST /thread/claim| API_CLM["POST /api/concierge/thread/claim"]
  UI -->|PATCH /planner-state| API_P["PATCH /api/concierge/planner-state"]
  UI -->|POST /api/concierge (chat SSE / approval_decision JSON)| API_C["POST /api/concierge"]
  UI -->|POST /api/concierge/pdf| API_PDF["POST /api/concierge/pdf"]

  API_T --> AUTH["evaluateThreadOwnership (constant-time ensu_ai_anon / Better Auth)"]
  API_CLM --> AUTH
  API_P --> AUTH
  API_C --> AUTH
  API_PDF --> AUTH

  API_C --> CTX["concierge-context.server.ts + classifyAiPayloadDataClass (Classes 1-5)"]
  CTX --> LLM["ai-router (dev=OpenRouter Free | prod=Alibaba qwen3.7-flash / Xiaomi mimo-v2.6-pro)"]
  API_C --> TOOLS["Tools: search_knowledge, validateItineraryWithDb, RoadRoutingProvider, check_product_availability, create_booking_request"]

  TOOLS --> PG[("PostgreSQL (ai_threads, ai_messages, ai_approval_operations, ai_planner_states, ai_safety_acknowledgments, bookings, ai_daily_usage, ai_monthly_usage)")]
  API_PDF --> PDF["renderPdfViaCloudflareBrowserRun (?cacheTTL=0 + X-Browser-Ms-Used + Global Limiter)"]
  WORKER_RAG["apps/worker handleRagSyncJob (@cf/baai/bge-m3)"] --> PG
  WORKER_CMP["apps/worker ai-thread-compact (CAS summaryText)"] --> PG
```

### 2. Interaction Model (`Guided` + `Chat` + `Plan` Workspace) & PDF Tool vs. Direct Export

*   **Drawer Modes (`apps/web/src/components/ai/ConciergeDrawer.tsx`):** Two primary conversation modes—**`Guided`** (default when `CONCIERGE_GUIDED_ENABLED === 'true'` and plan is incomplete) and **`Chat`** (free-form Q&A)—plus a **`Plan`** workspace tab rendering the active itinerary draft, safety notices, verified-vs-unverified labels, and direct Export PDF button.
*   **Tool Registry Updates (`packages/domain/src/ai-guardrails/tools-registry.ts`):**
    *   *Catalog tools:* `search_destinations`, `search_experiences`, `search_itinerary_products`, `get_product_details`.
    *   *Operational/booking tools:* `validate_itinerary` (`validateItineraryWithDb`), `calculate_route` (`RoadRoutingProvider`), `calculate_trip_budget`, `get_supplier_information`, `request_human_assistance` (**remove `needsApproval: true`**; update `outputSchema` to allow `{ status: 'APPROVAL_REQUIRED', approvalOperationId, displaySummary }` or `{ escalationId, queueStatus }`), `check_product_availability` (explicit intent only), `create_booking_request` (**remove `needsApproval: true`**; update `outputSchema` to add `'APPROVAL_REQUIRED'`, `approvalOperationId`, `displaySummary`).
    *   *New retrieval tool:* `search_knowledge` (approved descriptive knowledge only; never authoritative for IDs, prices, or availability).
*   **Direct Export vs. `generate_itinerary_pdf` Tool:**
    *   **Direct UI Export (`PlanWorkspace`):** Calls `POST /api/concierge/pdf` directly using `{ threadId }`.
    *   **LLM-Callable `generate_itinerary_pdf` Tool:** Never auto-invoked during `generate_plan` or `refine_plan`; invoked only on explicit traveler intent. `generateItineraryPdfDef.outputSchema` is updated in Phase 1 to a discriminated union on `action`:
        *   `itineraryProductId` omitted -> validates `ai_planner_states.draftItineraryJson` via `validateItineraryWithDb`, returning `{ action: 'TRIGGER_FREE_PDF_EXPORT', endpoint: '/api/concierge/pdf', threadId }` so `ConciergeDrawer` triggers `POST /api/concierge/pdf`.
        *   `itineraryProductId` specified -> returns `{ action: 'REDIRECT_READY_MADE_CHECKOUT', checkoutUrl: '/{locale}/itineraries/{slugOrId}' }`.
*   **Guided Step Flow:** (1) Destination (`tourist_destinations` + `'open_to_suggestions'`), (2) Duration (`GUIDED_DURATION_TIERS`), (3) Travel Interests (`travel_interests`), (4) Travel Style (`TRAVEL_STYLE_KEYS`), (5) Companions (`COMPANION_TYPES`), (6) Budget (`BUDGET_TIER_KEYS`), (7) Conditional Questions, (8) Preference Review & Generate (`PATCH /api/concierge/planner-state` + `POST /api/concierge` `action: 'generate_plan'`, `expectedRevision >= 1` -> switches UI to `Plan`).

### 3. Reconciled TanStack AI 1.8.0 Approval Architecture (Architecture B — Fully Application-Owned) `[Proposed]`

*   **Architecture Selection (Architecture B vs. Rejected Architecture A):** Architecture A (native TanStack `tool-approval` / `generic` interrupt with `resolveInterrupts()`) is rejected because `useChat.resolveInterrupts()` re-submits a `RunAgentInput` `resume` payload into `chat()`, `InterruptManager.cancel()` submits network continuations on bound interrupts and no-ops on `unbound` interrupts, and `setMessagesManually()` does not reset `InterruptManager`. **Architecture B (Fully Application-Owned Approval State)** is selected cleanly without mixing Architecture A:
    1. **Client Wire Injection (`useChat`):** `ConciergeDrawer` configures `fetchServerSentEvents('/api/concierge', { fetchClient })` with a thin `fetchClient` wrapper that injects top-level `action: 'chat'` and a stable per-turn client `turnId` (reused on retry of the same failed message) into the `RunAgentInput` JSON body so `POST /api/concierge` can validate `action` and `turnId` before `chatParamsFromRequestBody(body)`.
    2. **Server Persistence & Loop Termination (`POST /api/concierge`):** `chat()` passes an `agentLoopStrategy` (`({ messages, iterationCount }) => !hasRequestedApprovalInRun && iterationCount < maxIterations`) and sets `needsApproval` disabled on `serverTools`. When `create_booking_request` (requiring `authUserId !== null`; if `null`, returns `AUTH_REQUIRED` tool output without creating `ai_approval_operations`) or `request_human_assistance` executes:
       * Validates args via Zod, persists `ai_approval_operations` (`decisionStatus = 'pending'`, `executionStatus = 'not_started'`, server-only `canonicalArgsJson`, scrubbed allowlisted `displaySummaryJson`, `leaseGeneration = G`, `expiresAt = clock_timestamp() + 15m`), and transitions assistant lease `G` to `'awaiting_approval'` **before** emitting anything to the client.
       * Emits `CUSTOM` event (`name: 'ensu:approval_requested'`, `value: ApprovalOperationDto` with `displaySummary` scrubbed via `scrubJsonValue` and **zero `canonicalArgs`**) and returns `{ status: 'APPROVAL_REQUIRED', approvalOperationId, displaySummary }`.
       * `agentLoopStrategy` returns `false`, halting the LLM loop with zero post-tool LLM turns. `onRunFinished` checks whether lease `G` is already `'awaiting_approval'` and preserves `'awaiting_approval'` instead of overwriting it to `'completed'`, emitting `RUN_FINISHED` (`outcome: { type: 'success' }`). `InterruptManager` and `lastResume` stay empty.
    3. **Single-Source UI Rendering (`ConciergeDrawer`):** `ConciergeDrawer` handles `onCustomEvent('ensu:approval_requested', dto)` by upserting `dto` into `pendingApprovalOperations` (deduplicated by `approvalOperationId`). On reload, `GET /api/concierge/thread` returns `pendingApprovalOperations: ApprovalOperationDto[]` from PostgreSQL. `ApprovalInterruptCard` renders **exclusively** from `pendingApprovalOperations` (`decisionStatus === 'pending'` -> Approve/Reject; `decisionStatus === 'approved' && executionStatus IN ('not_started', 'running', 'retryable_failed')` -> Processing / Retry Recovery card with a **"Retry Booking Submission"** button and **no** Approve/Reject buttons; `terminal_failed` -> Permanent failure notice).
    4. **Deterministic JSON Decision Submission (`POST /api/concierge` `action: 'approval_decision'`):** Clicking Approve, Reject, or Retry Booking Submission sends a standard `fetch` `POST /api/concierge` (`action: 'approval_decision'`, nested `approvalContinuation`) expecting **`200 application/json`** `{ operation: ApprovalOperationDto | null, hydratedMessages: MessageDto[], outcome: ApprovalDecisionOutcome }` (zero synthetic SSE stream and zero redundant second `GET /api/concierge/thread` call!). Once `!isLoading`, `ConciergeDrawer` updates `pendingApprovalOperations` and calls `setMessages(toUiMessages(hydratedMessages))` (`ChatClient.setMessagesManually`), leaving `useChat.sendMessage()` immediately ready for subsequent `Chat` turns.
    5. **Failed Continuation Recovery:** If the network drops after Tx 2 commits, `approvalOp.executionStatus === 'completed'` and `resultingAuditLogId !== null` in PostgreSQL; reloading calls `GET /api/concierge/thread` and restores the completed booking message without reviving any pending approval card.

```mermaid
sequenceDiagram
  autonumber
  participant U as Traveler UI (ConciergeDrawer)
  participant API as POST /api/concierge
  participant DB as PostgreSQL (withTenantContext)

  U->>API: POST /api/concierge (action:'chat', turnId)
  API->>DB: Lock ai_threads (FOR UPDATE) -> Insert user row + lease G ('pending')
  Note over API,DB: LLM invokes create_booking_request (needsApproval removed; agentLoopStrategy halts)
  API->>DB: Verify authUserId != null; Insert ai_approval_operations (pending/not_started, canonicalArgsJson); G -> 'awaiting_approval'
  API-->>U: SSE CUSTOM('ensu:approval_requested', ApprovalOperationDto [no canonicalArgs])
  API-->>U: SSE RUN_FINISHED (outcome:'success', lastResume=null)
  Note over U: Reload? GET /api/concierge/thread returns pendingApprovalOperations[]

  U->>API: POST /api/concierge (action:'approval_decision', approvalContinuation)
  API->>DB: Tx 1: Lock ai_threads -> user -> G -> approvalOp; set decisionStatus='approved', executionStatus='running', lease G+1 ('pending')
  API->>DB: Admission Tx (if rateLimitAdmittedAt IS NULL): Lock G+1 + approvalOp; consumePgRateLimitTx + set rateLimitAdmittedAt
  API->>DB: Tx 2: Lock ai_threads -> user -> G+1 -> approvalOp; createBookingRequestCoreTx (UNIQUE ai_approval_operation_id) + audit + resultingAuditLogId + G+1 'completed' + user 'completed'
  API-->>U: 200 application/json { operation, hydratedMessages, outcome }
  U->>U: Update pendingApprovalOperations + setMessages(toUiMessages(hydratedMessages))
```

### 4. Server-Only Canonical Args & Split Approval State Machine `[Proposed]`

*   **Strict Exclusion of `canonicalArgs`:** `ApprovalOperationDto`, `GET /api/concierge/thread`, SSE `CUSTOM` events, browser state, logs, telemetry, and error messages **never** expose `canonicalArgsJson`. They expose only allowlisted `displaySummary`:
    ```ts
    export interface ApprovalOperationDisplaySummary {
      experienceTitle?: string
      serviceStartDate?: string
      serviceEndDate?: string
      paxCount?: number
      unitCount?: number
      category?: string
      summaryPreview?: string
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
      decisionIdempotencyKey: string | null // exposed only when decisionStatus === 'approved' for reload retry
      lastErrorCode: string | null
      expiresAt: string
      lastUpdatedAt: string
      displaySummary: ApprovalOperationDisplaySummary
    }
    ```
    During Tx 2, the server executes **exclusively** `ai_approval_operations.canonicalArgsJson` and ignores any browser-supplied booking arguments.

*   **Separated `decisionStatus` & `executionStatus` State Machine:**
    *   `decisionStatus`: `'pending' | 'approved' | 'rejected' | 'expired'` (`expiresAt` expires **only** `decisionStatus === 'pending'`; an already-`'approved'` operation in recovery never becomes `410 APPROVAL_EXPIRED`).
    *   `executionStatus`: `'not_started' | 'running' | 'retryable_failed' | 'completed' | 'terminal_failed'` (`'completed'` denotes terminal tool execution, including deterministic domain refusals such as `INELIGIBLE`/`UNAVAILABLE`/`INVALID_INPUT`).
    *   `recoveryAttemptCount`: `integer NOT NULL DEFAULT 0` (`0` on `G+1` initial run, `1` on `G+2`, `2` on `G+3`, `3` on `G+4`; `>= 3` transitions `executionStatus = 'terminal_failed'` with a `FAILED` audit log and rejects `G+5` with `409 APPROVAL_RECOVERY_EXHAUSTED`; duplicate requests for the active lease do **not** increment it).

| `decisionStatus` | `executionStatus` | Terminal? | In `pendingApprovalOperations`? | UI Rendering | Staff Audit / Manual Reconciliation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `'pending'` | `'not_started'` | No | Yes | `ApprovalInterruptCard` (Approve / Reject) | Visible in `ai_approval_operations` |
| `'approved'` | `'not_started' \| 'running' \| 'retryable_failed'` | No | Yes | Processing / Retry Recovery card (**Retry Booking Submission**, NO Approve/Reject) | Visible if stuck `> CONCIERGE_TURN_LEASE_MS` |
| `'approved'` | `'terminal_failed'` | Yes | Yes (dismissible) | Permanent failure notice + support contact | Flagged for manual reconciliation |
| `'approved'` | `'completed'` | Yes | No | Transcript tool-result + assistant message | Linked via `resultingAuditLogId` |
| `'rejected'` | `'not_started'` | Yes | No | Transcript rejection result | Linked via `resultingAuditLogId` |
| `'expired'` | `'not_started'` | Yes | No | Transcript expiry notice (`410 APPROVAL_EXPIRED`) | Visible in `ai_approval_operations` |

### 5. Transactional Approval, Booking Idempotency & Durable Rate-Limit Admission `[Proposed]`

Every `POST /api/concierge` validates `action` before `chatParamsFromRequestBody(body)`. Every turn/claim/approval/planner-state transaction executes `INSERT INTO ai_threads ... ON CONFLICT (id) DO NOTHING` (on init) and locks in **one uniform lock order across ALL transactions (`Tx 1`, `Admission Tx`, `Tx 2`, `Tx 3`, `thread/claim`)**:
**(0) `ai_threads` (`WHERE id = $threadId FOR UPDATE`) -> (1) canonical `user` row (`WHERE thread_id = $1 AND turn_id = $2 AND role = 'user' FOR UPDATE`) -> (2) latest `assistant` lease row (`WHERE thread_id = $1 AND turn_id = $2 AND role = 'assistant' ORDER BY lease_generation DESC LIMIT 1 FOR UPDATE`) -> (3) `ai_approval_operations` (`WHERE id = $approvalOperationId FOR UPDATE`)**.

1. **Thread-Level Concurrency Policy:**
   * After locking `(0) ai_threads FOR UPDATE`, `chat` / `generate_plan` / `refine_plan` checks `EXISTS (SELECT 1 FROM ai_messages WHERE thread_id = $threadId AND role = 'assistant' AND status = 'pending' AND lease_expires_at > clock_timestamp() AND turn_id <> $turnId)`. If true, returns `409 THREAD_TURN_IN_PROGRESS` (server-enforced across tabs/APIs). Concurrent retry on the *same* `turnId` with a live `'pending'` lease returns `409 TURN_IN_PROGRESS`.
   * A new `Chat` turn on a new `turnId` **is permitted** while an `ai_approval_operations` row is `'pending'` or awaiting manual retry (`executionStatus = 'retryable_failed'` with no active `'pending'` lease).
   * Stream abort (`request.signal.aborted`) executes a short cleanup transaction fencing the active lease and `user` row to `'aborted'`.
2. **Tx 1 — Decision Commit (`action === 'approval_decision'`):**
   * Lock `(0) ai_threads -> (1) user -> (2) latest assistant on turnId -> (3) ai_approval_operations`. Check `clock_timestamp()` after acquiring locks.
   * Verify immutable `approvalOp.leaseGeneration === expectedLeaseGeneration` (`409 APPROVAL_GENERATION_CONFLICT`; `ai_approval_operations.lease_generation` stays `G` while `ai_messages.lease_generation` increments `G+1..G+4`).
   * **Terminal replay:** If `decisionIdempotencyKey` matches AND `(decisionStatus === 'rejected' && decision === 'rejected')` OR `(decisionStatus === 'approved' && executionStatus IN ('completed', 'terminal_failed'))`, commit and replay persisted outcome without re-running `createBookingRequestCoreTx`.
   * **Crash / retry recovery (`decisionStatus === 'approved' && executionStatus IN ('not_started', 'running', 'retryable_failed') && resultingAuditLogId === null`):**
     * Require `decisionIdempotencyKey` match and `decision === 'approved'` (`409 APPROVAL_DECISION_CONFLICT`).
     * If `latestAssistant?.status === 'pending' && latestAssistant.leaseExpiresAt > clock_timestamp()`: return `409 TURN_IN_PROGRESS` (do **not** increment `recoveryAttemptCount`).
     * If `latestAssistant` is `'failed'`, `'aborted'`, or expired `'pending'`: if `approvalOp.recoveryAttemptCount >= MAX_APPROVAL_RECOVERY_RETRIES` (`3`), insert `FAILED` `ai_tool_audit_logs`, set `resultingAuditLogId`, `executionStatus = 'terminal_failed'`, `user` row `'failed'`, commit, and return `409 APPROVAL_RECOVERY_EXHAUSTED`. Otherwise increment `recoveryAttemptCount = recoveryAttemptCount + 1`, set `executionStatus = 'running'`, insert `G+1..G+4` (`modelProvider: 'system-approval'`, `status: 'pending'`, `leaseOwnerToken = randomUUID()`, `leaseExpiresAt = clock_timestamp() + CONCIERGE_TURN_LEASE_MS`), set `user` row `'pending'`, commit Tx 1.
   * **Expired (`decisionStatus === 'pending' && expiresAt <= clock_timestamp()`):** Set `decisionStatus = 'expired'`, `latestAssistant` `'awaiting_approval'` -> `'failed'`, `user` row `'failed'`, commit, return `410 APPROVAL_EXPIRED`.
   * **Fresh decision (`decisionStatus === 'pending' && latestAssistant?.status === 'awaiting_approval'`):**
     * If `toolName === 'create_booking_request' && authUserId === null`: return `401`/`403` `AUTH_REQUIRED` without mutating `decisionStatus`.
     * Set `decisionStatus = decision`, `decisionIdempotencyKey`, `decidedAt = clock_timestamp()`, `decidedByActorType`, `decidedByActorIdOrHash`.
     * If `'rejected'`: insert `ai_tool_audit_logs` (`REJECTED`), update `resultingAuditLogId`, `G` -> `'completed'` (append `tool-result` + cancellation text to `partsJson`), `user` row -> `'completed'`, commit Tx 1, return `200 application/json`.
     * If `'approved'`: set `executionStatus = 'running'`, `G` -> `'completed'`, insert `G+1` (`modelProvider: 'system-approval'`, `status: 'pending'`, `leaseOwnerToken`, `leaseExpiresAt`), commit Tx 1.
3. **Committed Rate-Limit Admission Boundary (Wrapped in `Tx 3` Error Fence, for `create_booking_request`):**
   * Executed **only when `approvalOp.rateLimitAdmittedAt IS NULL`** inside its own short committed transaction locking `(0) ai_threads -> (1) user -> (2) G+1 (lease_owner_token & 'pending') -> (3) approvalOp`:
     * Calls `consumePgRateLimitTx(tx, 'booking_request_confirm:' + authUserId, RATE_LIMIT_POLICIES.booking_request_confirm)` (`5 req / 60s`).
     * If allowed: sets `rateLimitAdmittedAt = clock_timestamp()` and commits (a later Tx 2 rollback cannot undo quota consumption, and retries `G+2..G+4` do not re-consume quota).
     * If denied (`!rate.allowed`): fences `G+1` to `'failed'`, sets `executionStatus = 'retryable_failed'`, `lastErrorCode = 'RATE_LIMITED'`, `user` row `'failed'`, decrements `recoveryAttemptCount` if this was a retry (rate-limit denial does **not** burn retry budget), commits, and returns `429 RATE_LIMITED`.
   * Passes a branded `RateLimitAdmissionReceipt` (constructible only when `rateLimitAdmittedAt !== null`) into `createBookingRequestCoreTx`.
4. **Tx 2 — Deterministic Execution & Outbox:**
   * Lock `(0) ai_threads -> (1) user -> (2) G+1 (lease_owner_token & 'pending') -> (3) approvalOp (decisionStatus === 'approved' && resultingAuditLogId === null)`.
   * Dispatch by `toolName`: `'create_booking_request'` -> `createBookingRequestCoreTx(tx, canonicalArgs, { userId: authUserId, aiApprovalOperationId: approvalOp.id, admissionReceipt })` (`bookings` enforces `UNIQUE(ai_approval_operation_id) WHERE ai_approval_operation_id IS NOT NULL`, `bookingStatusAuditLogs`, `notificationsOutbox`, and `enqueueJobInTx` with `singletonKey: "review-timeout:${booking.id}"`); `'request_human_assistance'` -> inserts `ai_escalations`.
   * On `BOOKING_CREATED`, escalation created, or terminal non-retryable domain outcome (`INELIGIBLE`, `UNAVAILABLE`, `AUTH_REQUIRED`, `INVALID_INPUT`, or `BOOKING_EVALUATION_INCOMPLETE`): insert `ai_tool_audit_logs`, set `resultingAuditLogId`, `executionStatus = (BOOKING_EVALUATION_INCOMPLETE ? 'terminal_failed' : 'completed')`, `G+1` -> `'completed'` (`partsJson` tool-result + confirmation/refusal text), `user` row -> `'completed'`, commit Tx 2, return `200 application/json`.
5. **Tx 3 — Failure Fencing (Covers both `Admission Tx` and `Tx 2`):**
   * On thrown transient DB/infra error: failed tx rolls back (`bookings` has zero row). Tx 3 locks `(0) ai_threads -> (1) user -> (2) G+1 -> (3) approvalOp`, fences `G+1` to `'failed'`, sets `executionStatus = 'retryable_failed'`, `lastErrorCode`, `user` row -> `'failed'`, and returns `503 BOOKING_EXECUTION_FAILED`.
   * If Tx 3 itself fails: `G+1` remains `'pending'` until `leaseExpiresAt <= clock_timestamp()`, after which recovery transitions expired `G+1` -> `'aborted'` and creates `G+2`. A failed Tx 3 can never permit a duplicate booking because `bookings.ai_approval_operation_id` is `UNIQUE`.

### 6. Canonical User Row Transitions, Anonymous Cookie Security & Zero-Write `GET` `[Proposed]`

*   **Canonical User Row (`ai_messages` `role = 'user'`) Deterministic Terminal Status:** Starts `'pending'`; transitions to `'completed'` when assistant turn finishes, approval is rejected, or Tx 2 reaches any terminal outcome; `'failed'` on retryable failure, recovery exhaustion, or approval expiry; `'aborted'` on disconnect/abort; resets `'failed'`/`'aborted'` -> `'pending'` on valid retry (`payloadSha256` must match, else `409 TURN_ID_CONFLICT`).
*   **Anonymous Cookie Security (`ensu_ai_anon`):**
    *   `ANON_AI_COOKIE_SECRET` (`Buffer.byteLength(secret, 'utf8') >= 32`) is validated **eagerly at server startup** whenever `APP_DEPLOYMENT_ENVIRONMENT IN ('production', 'preview')` **OR `NODE_ENV === 'production'`** (startup fails closed with `AiCookieConfigError` if missing/short; never falls back to `BETTER_AUTH_SECRET` or `'dev-anon-ai-secret'`). Optional `ANON_AI_COOKIE_SECRET_PREVIOUS` supports zero-downtime rotation.
    *   Token format: `${visitorId}.${issuedAtEpochSec}.${hmacHex}`. `verifyVisitorToken` validates UUID, `issuedAt <= 30d`, `/^[0-9a-f]{64}$/i`, and `sigBuf.length === expectedBuf.length` **before** calling `crypto.timingSafeEqual` (preventing `RangeError` 500s).
    *   `visitorSessionHash = sha256Hex(visitorId)` (stable across cookie renewals). Mutating concierge routes enforce strict `Origin` validation. Cookie flags: `HttpOnly; Path=/; SameSite=Lax; Max-Age=2592000` + `; Secure` in `production` / `preview`.
*   **Zero-Write `GET /api/concierge/thread` & Explicit `POST /api/concierge/thread/claim`:** `GET /api/concierge/thread` executes zero SQL writes (no `consumePgRateLimitTx`, no auto-claim), protected by Nginx `limit_req zone=ensu_concierge_read`, returns `Cache-Control: no-store, private` (may set initial `ensu_ai_anon` cookie on first visit). `POST /api/concierge/thread/claim` locks `(0) ai_threads FOR UPDATE` and sets `user_id = authUserId WHERE user_id IS NULL`.

### 7. Safety Validation, Server-Derived H-1 & Revision-Bound Acknowledgments `[Proposed]`

*   **Server-Derived Mentawai H-1 (`Asia/Jakarta`):** `validateItineraryWithDb` ignores any client/LLM/JSON-supplied `hasPadangHMinus1Buffer` boolean. For every Mentawai leg starting on date `S` (`YYYY-MM-DD` where `tourist_destinations.requiresHMinus1 === true`), `stops[]` must contain a qualifying Padang staging stop (`slug === 'padang'` or `transit_hubs` with `city = 'Padang'`) on **`serviceDate === subtractDaysWib(S, 1)`** (the calendar day immediately preceding `S` in `Asia/Jakarta`). Missing/unknown arrival dates fail closed (`operational_ineligible`).
*   **`SafetyDataProvider` & Deterministic `planHash`:**
    *   `computePlanHash(draftItineraryJson)` uses recursive lexicographical key sorting + SHA-256 hex so PostgreSQL `jsonb` key reordering never causes hash drift.
    *   `SafetyDataProvider.getActiveAcknowledgments(threadId: string, planHash: string, plannerRevision: number)` queries `WHERE thread_id = $1 AND plan_hash = $2 AND planner_revision = $3`, returning `{ warningCode, stopSlug, safetyStatusSnapshot, safetyRecordVersion, safetyVerifiedAtSnapshot }`.
    *   **Acknowledgment Write Path:** Submitted via `PATCH /api/concierge/planner-state` (`acknowledgment: { warningCode, stopSlug }`, mutually exclusive with `preferencesJson`/`activeMode`/`currentStep`, requiring `expectedRevision >= 1`, revision-neutral). Only `'caution'` statuses (`caution_confirmation_required`, `caution_ordinary`) are acknowledgeable; `'closed'`/`'unknown'`/`expired` remain hard-blocked (`422 SAFETY_BLOCKED`).

### 8. Privacy, Data Classification (Classes 1–5) & Pre-Approval Production Behavior `[Proposed]`

| Data Class | Definition & Examples | Allowed in `development` (`OpenRouter Free`)? | Allowed in `production` (Pre-ZDR/DPA)? | Allowed in `production` (Post-ZDR/DPA)? |
| :--- | :--- | :--- | :--- | :--- |
| **Class 1 (Public Catalog)** | `tourist_destinations`, `experiences`, `travel_interests`, `SUMATRA_SAFETY_POLICIES` | Yes | Yes | Yes |
| **Class 2 (Synthetic Dev)** | Synthetic prompts, test fixtures | Yes | No (test-only) | No |
| **Class 3 (Non-Sensitive Ops)** | Ephemeral public FAQ Q&A, WIB calendar checks, de-identified route hours | Yes | Yes | Yes |
| **Class 4 (Personal Traveler)** | Preferences, itinerary drafts, multi-turn transcripts, `summaryText`, booking/escalation args | **Blocked** | **Blocked (`503 PERSONALIZED_AI_UNAVAILABLE`)** | Yes (if model ZDR/DPA approved) |
| **Class 5 (Confidential/Secrets)** | Passports/IDs, payment/card data, auth tokens, supplier contracts | **Blocked** | **Blocked** | **Blocked** |

*   **`classifyAiPayloadDataClass` Deterministic Rules:** Evaluates user text, recent messages, `summaryText`, preferences, draft, tool args, approval/refinement context, and worker compaction input. Any authenticated thread, any thread with `ai_planner_states !== null` or `messageCount > 0`, or any `userText` failing strict public-FAQ/PII-free classification is **Class 4**. PII scrubbing does **not** downgrade Class 4 to Class 3.
*   **Environment Isolation & Pre-Approval Behavior:** `AI_ENVIRONMENT=development` (`local`) uses OpenRouter Free (`nvidia/nemotron-3-ultra-550b-a55b:free`, `baidu/ernie-5.5-flash-preview:free`, `openrouter/free`); `AI_ENVIRONMENT=production` (`production`) uses direct Alibaba (`qwen3.7-flash`) and Xiaomi (`mimo-v2.6-pro`), replacing `cloudflare_glm_4_7_flash` in `ai-router/index.ts`. (`APP_DEPLOYMENT_ENVIRONMENT=preview` requires Gate #5 approval.) Pre-ZDR/DPA in `production`, stateless single-turn public `Chat` (Classes 1–3) works; all Class 4 operations fail closed with `503 PERSONALIZED_AI_UNAVAILABLE` while local `Guided` editing (`PATCH /api/concierge/planner-state`) remains functional.
*   **Semantic `openrouter/free` & `CapabilityStatus`:** `AiOperationClass` (`pure_conversational_chat | thread_compaction | catalog_grounded_chat | rag_grounded_chat | safety_validation | planner_generation | planner_refinement | product_availability | booking_request`) is computed before capability stripping (`openrouter/free` limited to `pure_conversational_chat` & `thread_compaction`, `tools: []`, `onBeforeToolCall` hard-block, `wrapFetch` pre-flush `response.model` check buffering downstream SSE headers until first chunk validates `chunk.model`). `CapabilityStatus = 'verified_supported' | 'verified_unsupported' | 'unknown'`.

### 9. Cloudflare Browser Run PDF Controls, Accounting & Endpoint Gate `[Proposed]`

*   **Four Distinct Controls:**
    1. **Per-user/session:** `RATE_LIMIT_POLICIES.ai_pdf_*` (`anon: 2/min, 5/day`; `auth: 5/min, 20/day`).
    2. **Application semaphore:** `CONCIERGE_PDF_MAX_CONCURRENT_RENDERS` (`1` Free / `3` Paid) + `CONCIERGE_PDF_MAX_INSTANCES=1` (`Option A` single `ensu-web.service`; `> 1` requires `Option B` DB leases).
    3. **Global account-wide Quick Actions limiter:** `ai_usage_definer` `SECURITY DEFINER` RPC `cf_pdf_account_rate` (`1 req / 20s` Free / `30 req / 1s` Paid—not `$binary_remote_addr`).
    4. **Browser-Time Metering (`X-Browser-Ms-Used`):** `ai_daily_usage` (UTC date) + `ai_monthly_usage` (`usage_month text PRIMARY KEY` for atomic Paid monthly cap `36,000,000 ms` + approved `$0.09/hr` overage) accessed exclusively via `ai_usage_definer` `SECURITY DEFINER` RPCs (`SET search_path = pg_catalog, public`). `CONCIERGE_PDF_TIMEOUT_MS = 25000` (`AbortSignal.timeout(25000)`), `CONCIERGE_PDF_RESERVE_MS = 25000`, `CONCIERGE_PDF_MAX_HTML_BYTES = 262144`, `CONCIERGE_PDF_MAX_BYTES = 10485760`, `CONCIERGE_MAX_ITINERARY_STOPS = 20`. Missing/malformed `X-Browser-Ms-Used` or ambiguous timeout retains reservation, increments `pdfBudgetUncertainCount`, and opens circuit breaker (`3` failures/uncertainties in `5 min` -> `503 PDF_CIRCUIT_OPEN` for `60s`).
*   **Endpoint Path & `cacheTTL=0` Gate:** `renderPdfViaCloudflareBrowserRun` returns `{ pdf: Uint8Array; browserMsUsed: number | null }`, sends `?cacheTTL=0`, and retains `/browser-rendering/pdf` pending blocking synthetic smoke test `T-PRB-02` (if `/browser-rendering/pdf` lacks `?cacheTTL=0` or `X-Browser-Ms-Used`, switch to `/browser-run/pdf`; if neither supports them, prod PDF stays disabled).

### 10. Complete API Contracts, Drizzle Schema & RLS Matrix `[Proposed]`

*   **Endpoints:**
    *   `GET /api/concierge/thread` (zero SQL writes, `Cache-Control: no-store, private`) -> `{ threadId, claimableAnonymousThreadId, activeMode, guidedEnabled, messages: MessageDto[], pendingApprovalOperations: ApprovalOperationDto[], plannerState: PlannerStateDto | null }`.
    *   `POST /api/concierge/thread/claim` (`{ threadId }`) -> `{ claimed: true, threadId }`.
    *   `PATCH /api/concierge/planner-state` (`{ threadId, expectedRevision?, activeMode?, currentStep?, preferencesJson?, acknowledgment? }`) -> `{ plannerState: PlannerStateDto }`.
    *   `POST /api/concierge` (`{ threadId, turnId, action, expectedRevision?, approvalContinuation?, messages?, forwardedProps? }`) -> SSE (`chat | generate_plan | refine_plan`) or JSON (`approval_decision`).
    *   `POST /api/concierge/pdf` (`{ threadId }`) -> `application/pdf`, `Cache-Control: no-store`.
*   **Schema (`0009_ai_concierge_planner_rls.sql` after `bootstrap-ai-usage-role.sql`):**
    *   `bookings`: add nullable `aiApprovalOperationId uuid REFERENCES ai_approval_operations(id) ON DELETE SET NULL` + `UNIQUE(ai_approval_operation_id) WHERE ai_approval_operation_id IS NOT NULL`.
    *   `ai_messages`: add `turnId text`, `status ai_message_status`, `partsJson jsonb`, `payloadSha256 text`, `isFallback boolean NOT NULL DEFAULT false`, `leaseOwnerToken uuid`, `leaseGeneration bigint`, `leaseExpiresAt timestamptz`, `updatedAt timestamptz`; partial unique indexes `(thread_id, turn_id) WHERE role='user'` & `(thread_id, turn_id, lease_generation) WHERE role='assistant'`.
    *   `ai_approval_operations`, `ai_planner_states`, `ai_safety_acknowledgments` (`plannerRevision integer NOT NULL`), `tourist_destinations`, `travel_interests`, `destination_interests`, `experience_interests`, `curated_route_corridors` *(if Option B approved)*, `ai_daily_usage` (new PDF columns), `ai_monthly_usage`, `ai_knowledge_chunks` (partial approved HNSW/GIN + partial B-tree `LIMIT 501` probe).
*   **RLS (`ENABLE` + `FORCE ROW LEVEL SECURITY` tested with `app_runtime`):** `TenantContext` adds `visitorSessionHash`. `ai_threads` `traveler_claim_anon` uses `WITH CHECK ("user_id" = NULLIF(current_setting('app.current_user_id', true), ''))` (`TEXT`, no `::uuid`). `ai_daily_usage` & `ai_monthly_usage` grant `FOR ALL TO ai_usage_definer` with zero `app_runtime` policy.

### 11. HTTP Error Model & Nginx Route Config `[Proposed]`

*   **Pre-Stream JSON Errors:** `400` (`INVALID_JSON`, `INVALID_ACTION`, `EXPECTED_REVISION_REQUIRED`, `INVALID_ACKNOWLEDGMENT`), `401/403` (`AUTH_REQUIRED`, `THREAD_FORBIDDEN`, `GUIDED_CONCIERGE_DISABLED`), `404` (`TURN_NOT_FOUND`, `APPROVAL_OPERATION_NOT_FOUND`, `PLANNER_STATE_NOT_FOUND`), `409` (`TURN_ID_CONFLICT`, `TURN_IN_PROGRESS`, `THREAD_TURN_IN_PROGRESS`, `APPROVAL_PENDING`, `APPROVAL_GENERATION_CONFLICT`, `APPROVAL_DECISION_CONFLICT`, `APPROVAL_RECOVERY_EXHAUSTED`, `PLANNER_REVISION_CONFLICT`), `410` (`APPROVAL_EXPIRED`), `413` (`PAYLOAD_TOO_LARGE`), `422` (`SAFETY_BLOCKED`, `ACK_REQUIRED`), `429` (`RATE_LIMITED`), `503` (`AI_PROVIDER_UNAVAILABLE`, `PERSONALIZED_AI_UNAVAILABLE`, `BOOKING_EXECUTION_FAILED`, `PDF_CONCURRENCY_BUSY`, `PDF_CIRCUIT_OPEN`).
*   **Post-Flush In-Stream `RUN_ERROR`:** `PERSISTENCE_UNAVAILABLE`, `STREAM_INTERRUPTED` (never exposing SQL, stack traces, secrets, raw PII, or `canonicalArgsJson`).
*   **`deploy/nginx/ensu.conf`:** Preserve `real_ip_header CF-Connecting-IP;` + `set_real_ip_from`; define `ensu_concierge_read` (`30r/m`) and `ensu_concierge_pdf` (`6r/m`); enforce `limit_req_status 429` on all 5 concierge routes; apply `proxy_buffering off` + `proxy_read_timeout 120s` strictly to `location = /api/concierge` (`proxy_buffering on` on `/thread`, `/thread/claim`, `/planner-state`, `/pdf` with `45s` read timeout on `/pdf`).

### 12. 5-Phase Implementation Plan `[Proposed]`

1. **Phase 1 — Domain Ports, Constants, Policies & AI Router Isolation:** `packages/shared`, `packages/domain` (including `tools-registry.ts` `needsApproval` removal + `outputSchema` updates and `generateItineraryPdfDef` discriminated union), `packages/integrations`, `.env.example`. *Local mocked gate:* `bun run typecheck && bun --filter @encounter/domain test && bun --filter @encounter/integrations test`.
2. **Phase 2 — Database Schema, Migration `0009`, RLS, RPCs & CI Harness:** *Gated on Road-Routing Option A vs B.* `packages/db`, `bootstrap-ai-usage-role.sql`, `0009_ai_concierge_planner_rls.sql`, `.github/workflows/ci.yml` (`docker/postgres/Dockerfile` PostGIS 18 + `pgvector`).
3. **Phase 3 — Worker RAG Ingestion, Editorial Approval & Thread Compaction:** `apps/worker`, `approve-rag-chunks.ts`.
4. **Phase 4 — Web Server Adapters, Approval Execution, Cookie Security & PDF:** *Gated on ZDR/DPA for Class 4, Cloudflare PDF tier/smoke test, and `/etc/ensu/ensu.env` cutover.* `apps/web/src/server/*`, `apps/web/src/routes/api/concierge*.ts`, `deploy/nginx/ensu.conf`, `deploy/systemd/ensu-web.service`.
5. **Phase 5 — Frontend Dual-Mode UI & E2E Verification:** `ConciergeDrawer.tsx`, `ApprovalInterruptCard.tsx`, `$locale._public.tsx`.

--------------------------------------------------------------------------------

## Acceptance Criteria & Verification Matrix

| Test ID | Requirement | Level | Preconditions | Action | Expected Outcome | Invariants Checked | DB Role | Live Creds |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **T-INT-01..05** | Architecture B Approval Card & Dedupe | Integration / E2E | Auth traveler; `needsApproval` removed | Emit `CUSTOM('ensu:approval_requested')` + `RUN_FINISHED(success)`, reload `GET /thread` | 1 `ai_approval_operations` committed before `CUSTOM`; 0 post-tool LLM turns; 1 UI card live & reload | No `canonicalArgs`; `displaySummary` scrubbed; `InterruptManager` empty | `app_runtime` | Prohibited |
| **T-INT-06..13** | JSON Decision, No Double Booking, Normal Chat | Integration / E2E | Pending `approvalOp` | Click Approve (`action: 'approval_decision'`), fail network after Tx 2, reload, send `Chat` | `200 application/json` (`hydratedMessages`), 1 booking row, 0 LLM calls, `sendMessage` works | `decisionStatus='approved'`, `executionStatus='completed'` | `app_runtime` | Prohibited |
| **T-TX-01..10** | Tx 1 / Admission / Tx 2 / Tx 3 & `G+1..G+5` | Integration / Concurrency | Seeded `ai_approval_operations` | Duplicate clicks, approve/reject race, `RATE_LIMITED` + retry, `Admission Tx` crash, `BOOKING_EVALUATION_INCOMPLETE`, `G+2..G+5` | `RATE_LIMITED` doesn't burn retries; `Admission Tx` crash fenced by Tx 3; `G+5` -> `409 APPROVAL_RECOVERY_EXHAUSTED` | `bookings` count <= 1; lock order `(0)->(1)->(2)->(3)` | `app_runtime` | Prohibited |
| **T-CONC-01..07** | Thread-Level & Planner Concurrency | Concurrency | Brand-new & existing threads | Concurrent same `turnId`, different `turnId`s, stale `expectedRevision`, `Chat` during pending approval, claim race | `409 TURN_IN_PROGRESS` / `THREAD_TURN_IN_PROGRESS` / `PLANNER_REVISION_CONFLICT`; `Chat` allowed during pending approval | `(0) ai_threads FOR UPDATE` serializes; user row terminal | `app_runtime` | Prohibited |
| **T-SAF-01..08** | Server-Derived H-1 & Revision-Bound Ack | Unit / Integration | Mentawai draft + `ai_safety_acknowledgments` | LLM sends `hasPadangHMinus1Buffer: true` without Padang on `S-1`; Padang on `S-3` then Bukittinggi `S-1`; bump `safetyRecordVersion` | Blocked (`operational_ineligible`); `computePlanHash` stable across `jsonb`; stale ack rejected | `getActiveAcknowledgments` filters `plannerRevision` | `app_runtime` | Prohibited |
| **T-PRIV-01..05** | Class 4 Gate & Cookie Security | Unit / Integration | Prod/`NODE_ENV=production` without secret/ZDR | Send Class 4 `generate_plan`; tamper `hmacHex` (odd/short/non-hex); boot without `ANON_AI_COOKIE_SECRET` | `503 PERSONALIZED_AI_UNAVAILABLE`; malformed cookie returns `null` (no `RangeError`); startup fails closed | Zero Class 4 dispatch; zero `BETTER_AUTH_SECRET` fallback | `app_runtime` | Prohibited |
| **T-PDF-01..06** | Cloudflare PDF Metering & Zero-Write GET | Integration | Seeded `ai_daily_usage` + `ai_monthly_usage` | Concurrent Paid monthly reservations, missing `X-Browser-Ms-Used`, `429` upstream, repeated `GET /thread` | Atomic monthly cap via `ai_usage_definer`; missing header retains reservation + trips breaker; `GET /thread` = 0 writes | Global limiter; `?cacheTTL=0`; no R2 | `app_runtime` | Prohibited |
| **T-PRB-01..02** | Live Model & Cloudflare PDF Smoke Probes | Manual Probe | Owner/Ops authorization + synthetic data | Run `AI_LIVE_PROBE=1` and synthetic `/pdf` smoke check | Confirm `CapabilityStatus`, `/browser-rendering/pdf` vs `/browser-run/pdf`, `?cacheTTL=0`, `X-Browser-Ms-Used` | Zero real traveler data | N/A | Required |

## Risks & Mitigations

| Risk | Impact | Mitigation |
| :--- | :--- | :--- |
| **Class 4 ZDR/DPA gap on `qwen3.7-flash` & `mimo-v2.6-pro`** | Core planner returns `503` in prod until approved | `classifyAiPayloadDataClass` fails closed (`503 PERSONALIZED_AI_UNAVAILABLE`) until Owner/Legal/Ops sign-off (or `qwen3.8-flash` switch approved). |
| **Cloudflare PDF endpoint discrepancy & missing `X-Browser-Ms-Used`** | Broken PDF route or unbilled browser-time overshoot | Blocking authorized synthetic smoke test (`T-PRB-02`); atomic `ai_monthly_usage`/`ai_daily_usage` reservation + circuit breaker. |
| **Tx 2 rollback undoing `booking_request_confirm` rate limit** | Quota bypass or repeated consumption on retries | Separate committed `Admission Tx` (`RateLimitAdmissionReceipt`) wrapped in Tx 3 + `UNIQUE(ai_approval_operation_id)` on `bookings`. |
| **Weak cookie secret fallback in production** | Forged anonymous session ownership | Eager startup fail-closed check on `ANON_AI_COOKIE_SECRET` (`>= 32` bytes) + length-checked `crypto.timingSafeEqual`. |
