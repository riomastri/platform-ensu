# AI Concierge — Dual-Mode Travel Planner

*   **Author:** riomastri
*   **Status:** Proposed
*   **Date:** 2026-12-03
*   **Version:** v7 (Self-Contained Pre-Implementation Reconciliation: Interrupt Contract, Transaction Atomicity, Fallback Semantics, ZDR/PDF Limits, Read-Only GET & Nginx)
*   **Baseline Platform PRD:** [encounter-sumatra-mvp-marketplace.md](file:///D:/Website/Projects/EncounterSumatra/platform-ensu/docs/designs/encounter-sumatra-mvp-marketplace.md) (`ED-08`, `OP-01`–`OP-14`)

> **Evidence Tagging Convention:** Claims in this specification are tagged as **`[Verified]`** (confirmed in repository source/migrations/packages or authoritative provider docs), **`[Proposed]`** (new design not yet implemented), **`[Assumption]`** (unverified runtime/external behavior), or **`[Requires Approval]`** (requires Owner, Ops, Editorial, Safety, Product, or Legal sign-off).

--------------------------------------------------------------------------------

## Overview

Encounter AI Concierge extends the existing `ConciergeDrawer` and `/api/concierge` stack in `platform-ensu` into a dual-mode travel planner available across public pages. It combines two primary conversation modes—**Guided** (deterministic progressive preferences, conditional branching, and structured itinerary assembly) and **Chat** (free-form travel questions, itinerary explanations, and follow-up refinements)—with a **Plan** workspace/presentation state that displays the active itinerary draft, safety notices, verified-vs-unverified labels, and on-demand PDF export. **Plan** is a workspace view inside the drawer, not a third conversation mode.

The planner grounds factual claims in `platform-ensu` PostgreSQL data and approved `ai_knowledge_chunks`, persists full-turn conversation transcripts alongside canonical structured planner state, enforces database-authoritative safety status checks and server-authoritative road-routing estimates separately from operational verification protocols and explicit-intent product availability checks, delivers free personalized itinerary PDFs on demand via Cloudflare Browser Run without R2 storage, and keeps paid Ready-Made Itinerary PDFs (`itinerary_products` / `itinerary_orders`) separate for Phase 2 catalog expansion.

## The Problem

`[Verified]` The repository already ships `ConciergeDrawer` (`apps/web/src/components/ai/ConciergeDrawer.tsx`), `/api/concierge` (`apps/web/src/routes/api/concierge.ts`, `@tanstack/ai ^1.8.0` + 13 controlled tools), `ApprovalInterruptCard` (`apps/web/src/components/ai/ApprovalInterruptCard.tsx`), `ai_threads`, `ai_messages`, `ai_knowledge_chunks`, `ai_daily_usage`, and `renderPdfViaCloudflareBrowserRun` (`packages/integrations/src/cloudflare-pdf/index.ts`), but five architectural gaps prevent it from serving as the dual-mode travel planner:

1. **No structured guided planning or durable recovery:** `ConciergeDrawer` generates an ephemeral `crypto.randomUUID()` `threadId` on mount, has no `GET /api/concierge/thread` hydration endpoint, and `/api/concierge` only inserts the latest user message with `modelProvider: 'pending'` without persisting assistant responses, durable approval-operation identities, or structured planner state. Additionally, `concierge.ts` (lines 582–604) pre-inserts `aiToolAuditLogs` in a separate transaction before calling `createBookingRequestCore` (`apps/web/src/server/booking-request.server.ts`), and reads/writes `aiDailyUsage` directly under `{ actorRole: 'worker' }` (lines 268–368, 731–754).
2. **Lifetime session cap from request limits:** `/api/concierge` rejects requests exceeding `MAX_MESSAGES = 30` or `MAX_TOTAL_CHARS = 24000` with HTTP 400, conflating per-request model context limits with lifetime conversation history.
3. **Caller-trusted and hardcoded safety/routing checks:** `validateItinerary` (`packages/domain/src/ai-guardrails/validate-itinerary.ts`) trusts caller/LLM-supplied `isFrozenSafety` and relies on a hardcoded Gunung Marapi block in `packages/domain/src/safety/index.ts`, while `isPacuJawiDateValidWib` only checks Saturday WIB calendar eligibility (West Sumatra's traditional bull-racing cultural event, whose actual operation depends on local seasonal confirmation) without distinguishing operational event availability. Additionally, `calculateRouteDef` and `generateItineraryDraftDef` in `concierge.ts` (lines 508, 555) return hardcoded placeholder `estimatedDriveHours` (`3.5` / `4.5`).
4. **Disconnected RAG and conflated freshness timestamps:** `handleRagSyncJob` (`apps/worker/src/jobs/rag-sync.ts`) writes `ZERO_EMBEDDING_1024` placeholders with `onConflictDoNothing()`, `ai_knowledge_chunks.updatedAt` auto-updates on any technical DB write, and no retrieval tool is wired into `/api/concierge`.
5. **No free personalized PDF export or destination/interest domain entities:** `generate_itinerary_pdf` redirects to paid Ready-Made checkout, `regions` (`packages/db/src/schema/geo.ts`) only models administrative `kabupaten`/`kota` (not tourist attractions), and `experience_category` is a 5-value operational enum unsuitable for traveler interests or styles.

## Goals

*   **Dual-Mode UX with Plan Workspace:** Extend `ConciergeDrawer.tsx` (desktop floating panel; mobile bottom-sheet/full-screen) with `Guided` and `Chat` primary modes plus a `Plan` workspace tab, preserving non-locking route `contextHint` seeding (optional page-route context used to pre-suggest a starting topic/destination without restricting the traveler) and existing explicit-intent `check_product_availability` and approval-gated `create_booking_request` (`ApprovalInterruptCard` backed by durable `ai_approval_operations`).
*   **Durable Persistence, Optimistic Concurrency & Zero-Write Hydration:** Persist canonical user turns (with immutable `payloadSha256`), completed assistant responses (`partsJson`), real `modelProvider`, idempotency keys, durable approval operations, and interrupted-turn statuses in PostgreSQL, paired with `ai_planner_states` (`expectedRevision >= 1` for all mutations on existing state), strictly zero-write `GET /api/concierge/thread` (Nginx rate-limited, zero `rate_limit_buckets` writes), and explicit `POST /api/concierge/thread/claim` for cross-device recovery under `evaluateThreadOwnership`.
*   **Transcript vs. Context Separation:** Keep the full conversation in `ai_messages` and canonical preferences/draft in `ai_planner_states` while constructing bounded LLM context windows server-side so sessions exceeding 30 messages and 24,000 characters continue without HTTP 400 truncation errors.
*   **Database-Authoritative Safety, Server-Authoritative Road Routing, Operational Verification & Product Availability Separation:** Introduce `tourist_destinations`, `travel_interests`, and `RoadRoutingProvider` (with curated corridor DB or approved road-network routing service—never straight-line `ST_Distance` heuristics), and distinguish three verification layers:
    *   *Safety status & road routing:* Resolved server-side from PostgreSQL by `validateItineraryWithDb` (with provenance, `safetyVerifiedAt`, `safetyExpiresAt`, and route freshness), failing closed when verification, route data, or expiry timestamps are missing or expired.
    *   *Operational verification & eligibility:* Time-sensitive or calendar-dependent conditions (Pacu Jawi Saturday WIB eligibility vs. operational event confirmation; Mentawai `H-1` Padang arrival buffer—requiring arrival in Padang at least 1 calendar day before Mentawai ferry departure; Syahbandar harbor authority permits; BMKG meteorological sea-state clearance; and `ORANGUTAN_BIOSECURITY_PROTOCOL`, requiring >=10m distance, zero contact/feeding, and surgical mask if symptomatic in Bukit Lawang/Ketambe) surfaced via explicit classifications and confirmation protocols.
    *   *Product availability:* Actual bookable inventory checked only on explicit user intent through `check_product_availability`.
*   **Grounded Hybrid RAG with Bounded Candidate Fallback:** Replace placeholder zero vectors in `handleRagSyncJob` with `@cf/baai/bge-m3` embeddings, separate `contentVerifiedAt` from technical indexing timestamps, wire locale-aware hybrid retrieval (`rankHybridRagChunks`) into `/api/concierge` with explicit Stage 1 partial-index + Stage 2 bounded (`LIMIT 501` probe, `500` retained) fallback semantics, and surface explicit evidence gaps instead of LLM guesswork.
*   **Cost-Controlled On-Demand Free PDFs:** Deliver free personalized itinerary PDFs on demand via Cloudflare Browser Run without R2 storage, guarded by strict HTML escaping, self-contained HTML templates, complexity/size caps, timeouts, per-session/user `RATE_LIMIT_POLICIES`, single-instance deployment guard (`CONCIERGE_PDF_MAX_INSTANCES=1`), plan-tier concurrency semaphore, and a global `ai_daily_usage` circuit breaker.

## Non-Goals

*   Replacing `ConciergeDrawer` or `/api/concierge` with a separate application or standalone chatbot page.
*   Permanent R2 storage for free personalized itinerary PDFs.
*   Shareable public session URLs or email-link save-progress without signing in.
*   Unrestricted web search or retrieval from unapproved external sources.
*   Auto-invoking `check_product_availability`, `create_booking_request`, or `generate_itinerary_pdf` during itinerary generation.
*   Executing server tools or structured planner mutations on dynamic `openrouter/free` fallback.
*   Phase 2 Ready-Made Itinerary Marketplace expansion (`itinerary_products` metadata, compatibility ranking, daily preview pages) and Phase 3 multi-service automated booking orchestration.

## Verified Repository Baseline & Open Questions

### Verified Repository Facts

*   **`@tanstack/ai` (`1.8.0`) & OpenAI-Compatible Adapters:** `[Verified]` in `bun.lock`, `packages/integrations/package.json`, `node_modules/@tanstack/ai/dist/esm/types.d.ts`, `node_modules/@tanstack/ai/dist/esm/activities/chat/tools/tool-calls.d.ts`, `node_modules/@tanstack/ai/dist/esm/interrupts.d.ts`, `node_modules/.bun/@ag-ui+core@1.0.0+.../dist/schemas.d.ts`, `node_modules/.bun/@tanstack+ai-client@1.2.1+.../dist/esm/chat-client.js`, and `apps/web/node_modules/@tanstack/ai-react/dist/esm/types.d.ts` that `@tanstack/ai@1.8.0`, `@tanstack/ai-react@1.1.1`, `@tanstack/ai-client@1.2.1`, `@tanstack/ai-openai@1.2.0`, `@tanstack/openai-base@1.1.0`, `openai@7.65.0`, and `@tanstack/ai-cloudflare@1.2.1` are installed:
    *   `RunFinishedEvent.finishReason` is strictly `'stop' | 'length' | 'content_filter' | 'tool_calls' | null` (there is **no** `'interrupt'` `finishReason`).
    *   Interrupts in `@tanstack/ai@1.8.0` use `RunFinishedEvent.outcome` (`RunFinishedInterruptOutcome`: `outcome.type === 'interrupt'` with `outcome.interrupts: Array<Interrupt>`), while `finishReason` stays `'tool_calls'` (or `null`).
    *   `ToolExecutionMiddlewareHooks` provides `onBeforeToolCall` and `onGuardToolCall`.
    *   Reasoning chunks are `REASONING_START`, `REASONING_MESSAGE_START`, `REASONING_MESSAGE_CONTENT`, `REASONING_MESSAGE_END`, `REASONING_END`, `REASONING_MESSAGE_CHUNK`.
    *   `ChatClient.observeInterruptState` hydrates `useChat.interrupts` on live `RUN_FINISHED` (`outcome.type === 'interrupt'`), and `useChat.resolveInterrupts` sends a `RunAgentInput` `resume` payload back through `connection` to re-enter `chat()`.
*   **Existing AI Router, Deployment Units & Model Invocation Sites:** `[Verified]` `packages/integrations/src/ai-router/index.ts` (lines 14–180) defines `AiProviderRoute`, routes via `decideAiProviderRoute`, and embeds `@cf/baai/bge-m3` via `createCloudflareEmbeddingAdapter`. `.env.example` (lines 60–66) currently documents `AI_MODE`, `ALIBABA_MODEL_STUDIO_API_KEY`, `ALIBABA_MODEL_STUDIO_BASE_URL`, `OPENROUTER_API_KEY`, and `OPENROUTER_BASE_URL`. `deploy/systemd/ensu-web.service` (single `127.0.0.1:3000` Node process behind `deploy/nginx/ensu.conf`) and `deploy/systemd/ensu-worker.service` run on a single 4 GB VPS with `EnvironmentFile=/etc/ensu/ensu.env` and `Environment=NODE_ENV=production`. `deploy/nginx/ensu.conf` defines `limit_req_zone ... zone=ensu_concierge:10m rate=12r/m;` and `location = /api/concierge` with `proxy_buffering off`.
*   **Rate Limiter Writes to PostgreSQL:** `[Verified]` `packages/domain/src/rate-limit/index.ts` (lines 128–178) `consumePgRateLimitTx` executes `INSERT INTO rate_limit_buckets ... ON CONFLICT DO UPDATE`. Therefore, `GET /api/concierge/thread` must **not** call `consumePgRateLimitTx`.
*   **Booking Request Core:** `[Verified]` `apps/web/src/server/booking-request.server.ts` (lines 46–77, 121–367) accepts `BookingRequestDeps`, executes inside `runWithTenantContext`, consumes `RATE_LIMIT_POLICIES.booking_request_confirm`, and returns `{ ok: true, status: 'BOOKING_CREATED', ... }` or `{ ok: false, status: 'AUTH_REQUIRED' | 'INVALID_INPUT' | 'INELIGIBLE' | 'UNAVAILABLE' | 'RATE_LIMITED' | 'INTERNAL_ERROR', ... }`.
*   **Cloudflare Browser Run & Runtime:** `[Verified 2026-12-03]` `apps/web/package.json` specifies `"engines": { "node": ">=26.0.0" }`. `packages/integrations/src/cloudflare-pdf/index.ts` posts `{ html, pdfOptions: { format: 'A4', printBackground: true } }` to `/browser-rendering/pdf` and buffers `await response.arrayBuffer()`. Official Cloudflare Browser Rendering / Browser Run documentation confirms:
    *   **Workers Free:** Quick Actions (`/pdf`) limit = **1 request every 10 seconds** (`6 req/min`), **10 minutes/day** browser time, **3 concurrent browsers**, **1 new browser instance every 20 seconds**.
    *   **Workers Paid:** Quick Actions (`/pdf`) default = **30 requests/second**, no hard daily browser-time cap (billed by active browser duration), **200 default concurrent browsers**, **3 new browser instances/second**.
*   **PostgreSQL, PostGIS & `pgvector`:** `[Verified]` `docker/postgres/Dockerfile` uses `postgis/postgis:18-3.7` and installs `postgresql-18-pgvector`. `packages/db/src/schema/geo.ts` defines `regions` (no geometry column) and `transit_hubs` (`geom: geography(Point, 4326)`). `packages/db/drizzle/0002_rls_and_indexes.sql` defines `ai_knowledge_chunks_embedding_hnsw_idx` (`hnsw (embedding vector_cosine_ops)`) and `ai_knowledge_chunks_fts_gin_idx`. `packages/db/drizzle/0004_rls_remaining_tables.sql` enables `FORCE ROW LEVEL SECURITY` on `ai_threads`, `ai_messages`, `ai_tool_audit_logs`, `ai_escalations`, and `rate_limit_buckets` (**not** on `ai_daily_usage`), and defines only `staff_worker_all` and `traveler_own` policies on `ai_threads`/`ai_messages` (no `anonymous` policy).
*   **Ownership, Approval & Safety Constants:** `[Verified]` `evaluateThreadOwnership` and `claim_for_user` in `apps/web/src/routes/api/concierge.ts`; `ApprovalInterruptCard` in `apps/web/src/components/ai/ApprovalInterruptCard.tsx`; `expansionWave` (`1..4`); `FAMILY_MAX_DRIVE_HOURS_PER_DAY = 4.5` in `packages/shared/src/index.ts`; `ORANGUTAN_BIOSECURITY_PROTOCOL` (currently module-private `const` in `packages/domain/src/ai-guardrails/validate-itinerary.ts`).
*   **Test & CI Baseline:** `[Verified]` `packages/integrations/package.json`, `packages/db/package.json`, and `apps/worker/package.json` currently lack `vitest` and `"test"` scripts; `packages/db/drizzle/meta/_journal.json` ends at `0008`; `.github/workflows/ci.yml` does not exist.

### Open Questions & Owner Approval Gates

1. **Alibaba `qwen3.7-flash` Model-Specific ZDR & DPA `[Verified 2026-12-03 / Requires Approval — Owner / Legal / Ops]`:** Official Alibaba Cloud Model Studio ZDR documentation lists `qwen-flash` ZDR support from `qwen3.8-flash` under enterprise workspace enablement, while standard non-ZDR retention is up to 30 days (with zero model training). **Class 4 personal traveler data transmission through `qwen3.7-flash` is marked unavailable until Owner/Legal/Ops confirm model-specific ZDR & DPA coverage for `qwen3.7-flash` in the selected Singapore workspace.**
2. **Xiaomi MiMo Billing Plan, Endpoint, Retention & DPA `[Verified 2026-12-03 / Requires Approval — Owner / Legal / Ops]`:** Xiaomi MiMo acts as Data Processor with Singapore regional routing (`api.xiaomimimo.com/v1` vs `token-plan-sgp.xiaomimimo.com/v1`), but ZDR and signed DPA coverage for `mimo-v2.6-pro` are unverified and must not be assumed; Class 4 data requires Owner/Legal/Ops sign-off.
3. **Cloudflare Browser Run Plan Tier & Deployment Invariant `[Requires Approval — Owner / Ops]`:** Confirm Workers Free (`1 req / 10s`, `10 min/day`) vs. Workers Paid (`30 req/s`, duration-billed) and approve PDF caps/timeouts. If deployment ever runs `> 1` `ensu-web` replica or overlapping rolling deploys, Option B (`pdf_concurrency_leases` in PostgreSQL) is mandatory before enabling PDF production.
4. **Authoritative Road-Routing Source Selection `[Requires Approval — Owner / Ops]`:** Choose **Option A** (approved road-network routing API) vs. **Option B** (curated `curated_route_corridors` DB table—recommended MVP default). **Must be decided before Phase 2 migration `0009` is finalized** so `curated_route_corridors` is included only if Option B is approved (or Option A cache table if Option A is chosen).
5. **Operational Quotas, Budgets, Failover, Preview Profile, Catalog & SLOs `[Requires Approval — Owner / Ops / Editorial / Safety]`:** Approve token budgets, rate limits, production failover policy, `preview` profile binding, Cloudflare `bge-m3` / PDF budgets, RAG TTLs, initial destination/interest/corridor/RAG datasets, and p95 latency SLOs.
6. **Retention & Deletion Windows `[Requires Approval — Product / Legal]`:** Approve anonymous/authenticated retention windows and administrative purge/anonymization policy for `ai_safety_acknowledgments` and `ai_approval_operations`.
7. **Unverified Live Model Endpoint Capabilities `[Assumption]`:** OpenRouter, Alibaba, and Xiaomi live endpoints remain unprobed (`unknown` under `CapabilityStatus`) until authorized `AI_LIVE_PROBE=1` execution.

## Critical User Journeys (CUJs)

### CUJ 1: Guided Itinerary Creation, Reload Recovery, and Cross-Device Claim

*   **Given**: An anonymous traveler browses a public page (`apps/web/src/routes/$locale._public.tsx`, optionally carrying a route `contextHint`) with an existing `ensu_ai_anon` cookie or no prior thread.
*   **When**: The traveler opens `ConciergeDrawer` in `Guided` mode (seeing `contextHint` as a dismissible starting suggestion), selects a destination from official `tourist_destinations` data, completes progressive/conditional steps, edits an earlier step, confirms itinerary generation (`expectedRevision >= 1`) into the `Plan` workspace, reloads the browser, and later signs in before opening the session on a second device.
*   **Then**: Guided steps mutate `ai_planner_states` via `PATCH /api/concierge/planner-state` (`expectedRevision: 0` or omitted on initial creation; `expectedRevision >= 1` on all updates); confirming generation calls `POST /api/concierge` (`action: 'generate_plan'`, `expectedRevision >= 1`) and switches to `Plan`; reloading calls zero-write `GET /api/concierge/thread`; and signing in triggers explicit `POST /api/concierge/thread/claim` under `evaluateThreadOwnership` for cross-device recovery.

### CUJ 2: Long-Session Follow-Up Chat and Explicit Approval-Gated Booking

*   **Given**: A traveler has an active thread whose `ai_messages` history exceeds 30 messages and 24,000 characters.
*   **When**: The traveler switches to `Chat` mode, asks follow-up questions, and explicitly requests availability and booking for an experience.
*   **Then**: The server constructs a bounded LLM context from `ai_planner_states`, worker-compacted `summaryText`, and recent completed turns; `create_booking_request` (only on verified tool-capable primary models—never on `openrouter/free`, and requiring `authUserId !== null` before persisting an approval operation) persists `ai_approval_operations` (`status = 'pending'`) and transitions the assistant lease `G` to `'awaiting_approval'` before emitting `RUN_FINISHED` (`finishReason: 'tool_calls'`, `outcome: { type: 'interrupt', ... }`); and confirming/denying `ApprovalInterruptCard` submits `POST /api/concierge` (`action: 'approval_decision'`, nested `approvalContinuation`) to execute or reject the server-persisted booking args atomically and idempotently without re-running the LLM.

### CUJ 3: Safety-Blocked / Unknown-Route / Expired-Data Handling and On-Demand Free PDF Export

*   **Given**: A traveler includes a closed/frozen/missing/expired stop or `unknown`/`unavailable`/expired road route, or requests a free PDF export of a valid `Plan`.
*   **When**: `validateItineraryWithDb` evaluates the draft, or the traveler clicks Export PDF (`POST /api/concierge/pdf`) or explicitly asks the concierge to export their personalized PDF (`generate_itinerary_pdf`).
*   **Then**: The validator blocks closed/frozen/missing/expired items and missing/expired road routes (never fabricating drive hours from `ST_Distance`), flags calendar-ineligible stops separately from safety closures, and surfaces manual confirmation protocols; for valid plans, `POST /api/concierge/pdf` enforces `rate_limit_buckets`, plan-tier concurrency semaphore (`1` Free / `3` Paid), and `ai_daily_usage` circuit breakers, escapes HTML, and delivers an A4 PDF with zero R2 persistence.

## Technical Plan (Architecture)

### 1. System Architecture & Data Flow

```mermaid
flowchart LR
  UI["ConciergeDrawer (Guided | Chat + Plan Workspace)"] -->|GET /thread (0 DB writes)| API_T["GET /api/concierge/thread"]
  UI -->|POST /thread/claim| API_CLM["POST /api/concierge/thread/claim"]
  UI -->|PATCH /planner-state| API_P["PATCH /api/concierge/planner-state"]
  UI -->|POST /api/concierge| API_C["POST /api/concierge (SSE + Terminal Persist + Approval)"]
  UI -->|POST /api/concierge/pdf| API_PDF["POST /api/concierge/pdf"]

  API_T --> AUTH["evaluateThreadOwnership (ensu_ai_anon / Better Auth)"]
  API_CLM --> AUTH
  API_P --> AUTH
  API_C --> AUTH
  API_PDF --> AUTH

  API_C --> CTX["concierge-context.server.ts (ai_planner_states + summary + recent window)"]
  CTX --> LLM["ai-router (AI_ENVIRONMENT: dev=OpenRouter Free | prod=Alibaba qwen3.7-flash / Xiaomi mimo-v2.6-pro)"]
  API_C --> TOOLS["Tools: search_knowledge, validateItineraryWithDb, RoadRoutingProvider, check_product_availability, create_booking_request"]

  TOOLS --> PG[("PostgreSQL (ai_threads, ai_messages, ai_approval_operations, ai_planner_states, ai_safety_acknowledgments, tourist_destinations, travel_interests, curated_route_corridors, ai_knowledge_chunks, rate_limit_buckets, ai_daily_usage)")]
  API_PDF --> PDF["renderPdfViaCloudflareBrowserRun (AbortSignal + Single-Instance Guard + Circuit Breaker)"]
  WORKER_RAG["apps/worker handleRagSyncJob (@cf/baai/bge-m3)"] --> PG
  WORKER_CMP["apps/worker ai-thread-compact (CAS summaryText)"] --> PG
```

### 2. Interaction Model (`Guided` + `Chat` + `Plan` Workspace) & PDF Tool vs. Direct Export

*   **Drawer Modes (`apps/web/src/components/ai/ConciergeDrawer.tsx`):** Two primary conversation modes—**`Guided`** (default when `CONCIERGE_GUIDED_ENABLED === 'true'` and plan is incomplete) and **`Chat`** (free-form Q&A)—plus a **`Plan`** workspace tab rendering the active itinerary draft, safety notices, verified-vs-unverified labels, and direct Export PDF button.
*   **Existing vs. New Tools (`packages/domain/src/ai-guardrails/tools-registry.ts`):**
    *   *Catalog tools:* `search_destinations` (extended to `tourist_destinations` + `regions`/`transit_hubs`), `search_experiences`, `search_itinerary_products`, `get_product_details`.
    *   *Operational/booking tools:* `validate_itinerary` (upgraded to `validateItineraryWithDb`), `calculate_route` (upgraded to `RoadRoutingProvider`), `calculate_trip_budget`, `get_supplier_information`, `request_human_assistance` (`needsApproval: true`), `check_product_availability` (explicit intent only), `create_booking_request` (`needsApproval: true`, explicit intent + `ai_approval_operations` only).
    *   *New retrieval tool:* `search_knowledge` (approved descriptive knowledge only; never authoritative for IDs, prices, or availability).
*   **Direct Export vs. `generate_itinerary_pdf` Tool:**
    *   **Direct UI Export (`PlanWorkspace`):** Calls `POST /api/concierge/pdf` directly using `{ threadId }`; authorized by thread ownership, `ai_planner_states` validation, and `ai_safety_acknowledgments`.
    *   **LLM-Callable `generate_itinerary_pdf` Tool:** **Never** auto-invoked during `generate_plan` or `refine_plan`. Invoked only on explicit traveler request to download/export their itinerary. `generateItineraryPdfDef.outputSchema` is updated in Phase 1 to a discriminated union on `action`:
        *   When `itineraryProductId` is omitted: validates `ai_planner_states.draftItineraryJson` via `validateItineraryWithDb`, returning `{ action: 'TRIGGER_FREE_PDF_EXPORT', endpoint: '/api/concierge/pdf', threadId }` so `ConciergeDrawer` triggers `POST /api/concierge/pdf`.
        *   When `itineraryProductId` is explicitly specified (Phase 2 Ready-Made catalog): returns `{ action: 'REDIRECT_READY_MADE_CHECKOUT', checkoutUrl: '/{locale}/itineraries/{slugOrId}' }`.
*   **Non-Locking `contextHint`:** `apps/web/src/routes/$locale._public.tsx` derives `contextHint` from route match/params and passes it to `<ConciergeDrawer />` as a dismissible starting suggestion.
*   **Guided Step Flow:** (1) Destination (`tourist_destinations` + `'open_to_suggestions'`), (2) Duration (`GUIDED_DURATION_TIERS`), (3) Travel Interests (`travel_interests`), (4) Travel Style (`TRAVEL_STYLE_KEYS`), (5) Companions (`COMPANION_TYPES`), (6) Budget (`BUDGET_TIER_KEYS`), (7) Conditional Questions, (8) Preference Review & Generate (`PATCH /api/concierge/planner-state` + `POST /api/concierge` with `action: 'generate_plan'` & `expectedRevision >= 1` -> switches UI to `Plan` workspace).

### 3. TanStack AI 1.8.0 Interrupt Contract, Durable Approval Continuation & Zero-Write Hydration `[Proposed]`

*   **Assistant Lease Model (`G`, `G+1`, `lease_owner_token`):** Each user turn (`turnId`) has one canonical `user` row (`leaseGeneration = 0`, immutable `payloadSha256`) and one `assistant` lease row per execution attempt (`leaseGeneration = 1, 2, ...`, denoted `G`, `G+1`). Every `'pending'` assistant row is fenced by a per-request UUID `leaseOwnerToken` and `leaseExpiresAt = clock_timestamp() + CONCIERGE_TURN_LEASE_MS` (`90s`), renewed every `30s` (`WHERE id = $id AND lease_owner_token = $token AND status = 'pending'`).
*   **Reconciling `@tanstack/ai@1.8.0` Interrupts with Application-Owned Durable Approvals:**
    *   `@tanstack/ai@1.8.0` emits `RUN_FINISHED` with `finishReason: 'tool_calls'` (never `'interrupt'`) and `outcome: { type: 'interrupt', interrupts: [{ id, reason: 'tool-approval', toolCallId, expiresAt, metadata }] }`.
    *   Because `useChat.resolveInterrupts()` sends a `RunAgentInput` `resume` payload expecting `chat()` to re-run the LLM loop—whereas our booking flow requires **server-authoritative `canonicalArgsJson`**, **zero LLM re-execution on approval/recovery**, and **reload durability**—`ConciergeDrawer` uses an **application-owned approval resolution path** coexisting cleanly with `useChat`:
        1. **Server Persistence Before Interrupt Exposure:** When `create_booking_request` (requiring `authUserId !== null`; if `authUserId === null`, return `AUTH_REQUIRED` immediately without creating `ai_approval_operations`) or `request_human_assistance` is invoked during `chat()`, the server validates tool args via Zod, persists `ai_approval_operations` (`status = 'pending'`, `canonicalArgsJson`, `leaseGeneration`, `expiresAt = clock_timestamp() + 15m`), and transitions assistant lease `G` to `'awaiting_approval'` **before** emitting `RUN_FINISHED` (`finishReason: 'tool_calls'`, `outcome: { type: 'interrupt', interrupts: [{ id: approvalOperationId, reason: 'tool-approval', toolCallId, expiresAt, metadata: { approvalOperationId, toolName, canonicalArgs, leaseGeneration, turnId } }] }`).
        2. **Live & Reload Rendering in `ConciergeDrawer`:** `ConciergeDrawer` renders `ApprovalInterruptCard` **exclusively** from `pendingApprovalOperations` state (keyed by `approvalOperationId`, suppressing duplicate `part.state === 'approval-requested'` cards in the message list). On live streams, `ConciergeDrawer` populates `pendingApprovalOperations` from `useChat.interrupts` (`interrupt.metadata`). On page reload, `GET /api/concierge/thread` returns `pendingApprovalOperations: ApprovalOperationDto[]` directly from PostgreSQL.
        3. **Explicit Decision Submission (`POST /api/concierge`):** Clicking Approve or Reject on `ApprovalInterruptCard` does **not** call `useChat.resolveInterrupts()`. Instead, `ConciergeDrawer` sends `POST /api/concierge` with `{ threadId, turnId: approvalOp.turnId, action: 'approval_decision', approvalContinuation: { approvalOperationId, toolCallId, decision, decisionIdempotencyKey, expectedLeaseGeneration } }`, reads the returned SSE stream (`TOOL_CALL_RESULT`, `TEXT_MESSAGE_*`, `RUN_FINISHED` with `outcome: { type: 'success' }`, or `RUN_ERROR`), removes the resolved operation from `pendingApprovalOperations`, calls `useChat.cancelInterrupts()` (if any in-memory interrupt remains), and calls `setMessages(toUiMessages(hydrated.messages))` after re-fetching `GET /api/concierge/thread` so `useChat` and PostgreSQL remain synchronized. While any `ai_approval_operations` row is `'pending'` on a turn, a new `chat` request on that `turnId` returns `409 APPROVAL_PENDING`.
*   **Deterministic Lock Order:** Every turn/claim/approval transaction locks in one order: **(1) canonical `user` row (`FOR UPDATE`) -> (2) latest `assistant` lease row (`ORDER BY lease_generation DESC LIMIT 1 FOR UPDATE`) -> (3) `ai_approval_operations` row (`FOR UPDATE`)**.
*   **Anonymous Session Mapping, Zero-Write `GET /api/concierge/thread` & Explicit `POST /api/concierge/thread/claim`:**
    *   `ensu_ai_anon` is an HMAC-SHA256 signed `HttpOnly` cookie carrying `visitorId`; `hashVisitorId` (`'hash:' + visitorId`) produces `visitorSessionHash`. `evaluateThreadOwnership(thread, { authUserId, visitorSessionHash })` returns `'allowed'` (matching `userId` or unclaimed matching `visitorSessionHash`), `'claim_for_user'` (`authUserId` present, `thread.userId === null`, matching `visitorSessionHash`), or `'denied'`.
    *   `GET /api/concierge/thread` executes **zero PostgreSQL mutations** (no `INSERT`/`UPDATE`/`DELETE`, no `claim_for_user`, and **no** `consumePgRateLimitTx` / `rate_limit_buckets` writes). Protected by Nginx `limit_req zone=ensu_concierge_read`, returns `Cache-Control: no-store, private`, may issue a signed `ensu_ai_anon` cookie if absent (with zero DB writes), and returns `claimableAnonymousThreadId` if a signed-in user has a newer unclaimed `ensu_ai_anon` thread.
    *   `ConciergeDrawer` calls `POST /api/concierge/thread/claim` (`{ threadId: claimableAnonymousThreadId }`) after auth hydration and re-fetches `GET /api/concierge/thread`.

### 4. Three-Way State Separation & Worker Compaction `[Proposed]`

*   **1. Persistent Transcript (`ai_messages`):** Complete, recoverable conversation history without truncation.
*   **2. Canonical Planner State (`ai_planner_states`):** One row per thread (`threadId` unique FK) with `schemaVersion`, optimistic-locking `revision` (`409 PLANNER_REVISION_CONFLICT` on stale `expectedRevision`), `activeMode`, `currentStep`, `preferencesJson`, `draftItineraryJson`, `validationResultJson`, and `planHash`.
*   **3. Bounded LLM Context & Async `apps/worker` Compaction:** `POST /api/concierge` builds a per-model (`AiModelRegistryEntry.tokenBudget`) context from system safety rules, `ai_planner_states`, `ai_threads.summaryText`, and recent `status = 'completed'` turns (keeping tool-call/result pairs atomic). When uncompacted completed turns exceed `12`, `POST /api/concierge` enqueues `WORKER_QUEUES.AI_THREAD_COMPACT` (`apps/worker/src/jobs/ai-thread-compact.ts`, `singletonKey: "ai-compact:${threadId}"`), updating `summaryText` with CAS (`WHERE summary_up_to_message_id IS NOT DISTINCT FROM $expectedCursor`).

### 5. Destinations, Taxonomies, Road Routing, RLS & Three-Layer Verification `[Proposed]`

*   **Domain Entities:** `tourist_destinations` (FKs to `regions.id` and `transit_hubs.id`, `expansionWave` `1..4`, `requiresHMinus1`, `safetyStatus`, `safetyRequiresAck`, `safetySource`, `safetyVerifiedAt`, `safetyExpiresAt`, `safetyRecordVersion`), `travel_interests`, `destination_interests`, `experience_interests`, `curated_route_corridors` (if Option B road routing is approved), and typed `TRAVEL_STYLE_KEYS` / `BUDGET_TIER_KEYS` in `@encounter/shared`.
*   **RLS & Role Boundaries (`app_runtime` = non-superuser application DB role subject to `FORCE ROW LEVEL SECURITY`):**
    *   Extend `TenantContext` (`packages/db/src/index.ts`) with `visitorSessionHash?: string | null` setting `app.current_visitor_session_hash`.
    *   Every `traveler_own` policy requires `app.actor_role = 'traveler'` and non-empty `app.current_user_id`; every `anonymous_own` policy requires `app.actor_role = 'anonymous'` and non-empty `NULLIF(current_setting('app.current_visitor_session_hash', true), '')`, with `WITH CHECK (user_id IS NULL)` on `ai_threads`.
    *   `ai_threads` adds `traveler_claim_anon_select` (`FOR SELECT` where `user_id IS NULL AND visitor_session_hash = NULLIF(...)`) and `traveler_claim_anon` (`FOR UPDATE` with `USING (user_id IS NULL AND visitor_session_hash = NULLIF(...))` and `WITH CHECK (user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid)`).
    *   `ai_approval_operations` and `ai_planner_states` enforce `FORCE ROW LEVEL SECURITY` scoped to owning `traveler`/`anonymous` session and `staff_worker_all`.
    *   Migration `0009` enables `ENABLE` + `FORCE ROW LEVEL SECURITY` on `ai_daily_usage` with `staff_worker_all` + **explicit `CREATE POLICY ai_usage_definer_rw ON public.ai_daily_usage FOR ALL TO ai_usage_definer USING (true) WITH CHECK (true)`** (required because `FORCE ROW LEVEL SECURITY` applies even to the table owner when `NOBYPASSRLS` is set).
    *   `ai_safety_acknowledgments` allows `SELECT`/`INSERT` only for thread-owning `traveler`/`anonymous` (`SELECT`-only for staff), with `ON DELETE RESTRICT` on `thread_id`.

### 6. Hybrid RAG & Bounded Candidate Fallback `[Proposed]`

*   **Ingestion (`apps/worker/src/jobs/rag-sync.ts`):** Indexes `tourist_destinations`, `experiences`, `itinerary_products`, and `safety_policy` (`packages/domain/src/safety/policies.ts`) using `@cf/baai/bge-m3`, keying versioned chunks by `(locale, source_type, source_id, chunk_index, source_content_hash)` so `'approved'` chunks remain live while new hashes are reviewed as `'draft'`.
*   **Retrieval (`search_knowledge`):** Stage 1 partial `approved` HNSW/GIN indexes (`limit * 8`, capped at `80`). Stage 2 bounded candidate fallback executes with `SET LOCAL statement_timeout = '150ms'` using the partial B-tree index `(locale, content_verified_at DESC, id ASC) WHERE approval_status = 'approved' AND content_verified_at IS NOT NULL`, fetches **`LIMIT 501`** rows over `(approval_status = 'approved', locale, source_type, source_id, content_verified_at IS NOT NULL, content_expires_at > now())`, retains the first `500` rows for hybrid scoring (`0.65` vector + `0.35` FTS RRF via `rankHybridRagChunks`), and sets `candidatePoolCapped = (rows.length > 500)`—so `candidatePoolCapped: true` strictly proves `> 500` eligible rows existed.

### 7. On-Demand Free PDF Streaming & Single-Instance Concurrency `[Proposed]`

*   **Delivery (`packages/integrations/src/cloudflare-pdf/index.ts`):** `renderPdfViaCloudflareBrowserRun` accepts `signal?: AbortSignal` (`AbortSignal.any`), enforces `CONCIERGE_PDF_MAX_BYTES` bounded-buffer cap on `arrayBuffer()` (not assuming incremental `response.body` streaming), and maps HTTP `429` + `Retry-After` cleanly.
*   **Deployment Invariant:** `CONCIERGE_PDF_MAX_INSTANCES=1` & `CONCIERGE_PDF_ALLOW_MULTI_INSTANCE='false'` enforce Option A for the single `ensu-web.service` (`127.0.0.1:3000`) systemd unit, while `CONCIERGE_PDF_MAX_CONCURRENT_RENDERS` (`1` on Workers Free, `3` on Workers Paid) caps account-wide concurrent Browser Run requests. Scaling to `> 1` active instance or overlapping rolling deploys requires Option B (`pdf_concurrency_leases` in PostgreSQL).

### 8. Acceptance Criteria & Verification Matrix

*   **Catalog vs. RAG:** LLM tools resolve IDs and IDR prices solely from PostgreSQL catalog queries; `search_knowledge` supplies approved descriptive guidance with provenance.
*   **RLS, Claiming & RPC Isolation:** `app_runtime` integration tests under `FORCE ROW LEVEL SECURITY` verify `traveler_own`, `anonymous_own`, `traveler_claim_anon_select` + `traveler_claim_anon`, `ai_approval_operations`, immutable `ai_safety_acknowledgments`, and `ai_usage_definer` UTC-date-scoped RPCs; `GET /api/concierge/thread` performs zero DB writes under prefetch/hydration; `POST /api/concierge/thread/claim` handles concurrent claim races atomically.
*   **TanStack AI 1.8.0 Interrupt Contract:** Integration tests verify `RUN_FINISHED.outcome.type === 'interrupt'` (`finishReason: 'tool_calls'`), reload recovery via `GET /api/concierge/thread` `pendingApprovalOperations`, and `POST /api/concierge` (`action: 'approval_decision'`) with nested `approvalContinuation` synchronizing `useChat` (`cancelInterrupts()` + `setMessages(toUiMessages(...))`) without `resolveInterrupts()` LLM re-runs.
*   **Approval Transaction Atomicity & 10 Recovery Scenarios:** Integration tests with `app_runtime` verify: (1) duplicate approval submissions, (2) duplicate rejection submissions, (3) concurrent approve-vs-reject (`409 APPROVAL_DECISION_CONFLICT`), (4) stale `expectedLeaseGeneration` (`409 APPROVAL_GENERATION_CONFLICT`), (5) different `decisionIdempotencyKey` (`409 APPROVAL_DECISION_CONFLICT`), (6) expired pending approval (`410 APPROVAL_EXPIRED`), (7) crash after Tx 1 approval commit (`resultingAuditLogId IS NULL`), (8) crash or `RATE_LIMITED`/`INTERNAL_ERROR` during Tx 2 booking execution (atomic rollback, bounded recovery up to `MAX_APPROVAL_RECOVERY_ATTEMPTS = 3` retries `G+1 .. G+4`), (9) Tx 2 committed but client disconnected (idempotent replay via `resultingAuditLogId`), (10) retry after terminal non-retryable or successful booking, plus `request_human_assistance` approval/rejection and anonymous pre-interrupt `AUTH_REQUIRED`.
*   **Semantic Fallback Classification:** Tests verify `AiOperationClass` is computed *before* capability stripping so `catalog_grounded_chat`, `rag_grounded_chat`, `planner_generation`, `planner_refinement`, `product_availability`, and `booking_request` never fall back to `openrouter/free` even when `tools.length === 0` after stripping.
*   **Zero-Write `GET /api/concierge/thread`:** Integration test asserts zero `INSERT`/`UPDATE`/`DELETE` queries (including `rate_limit_buckets`) across repeated `GET` hydration and prefetch calls.
*   **Planner Optimistic Concurrency, Safety Fail-Closed, Road Routing, RAG & PDF Concurrency:** All v6 criteria preserved (`expectedRevision: 0` initial creation, `>= 1` updates, `RoadRoutingProvider`, `LIMIT 501` probe, single-instance + plan-tier PDF semaphore).

### 9. Mapping to Original Product Brief Design Questions

Baseline requirements map to [encounter-sumatra-mvp-marketplace.md](file:///D:/Website/Projects/EncounterSumatra/platform-ensu/docs/designs/encounter-sumatra-mvp-marketplace.md) (`ED-01`–`ED-10`, `OP-01`–`OP-14`).

## Risks & Mitigations

| Risk | Impact | Mitigation |
| :--- | :--- | :--- |
| **Dynamic `openrouter/free` selects weak/unexpected model** | Uncontrolled tool execution or invalid itinerary mutation | Pre-stripping `AiOperationClass` restricts `openrouter/free` to `pure_conversational_chat` & `thread_compaction` (`tools: []`, `onBeforeToolCall` hard-block, `wrapFetch` + pre-flush SSE `response.model` validation). |
| **Approval race, duplicate click, or Tx 1/Tx 2 split** | Double booking or stuck `'approved'` operation | Single atomic Tx 2 (`createBookingRequestCoreTx` / `ai_escalations` + `ai_tool_audit_logs` + `resultingAuditLogId` + `G+1` `'completed'`), deterministic lock order, bounded recovery (`<= 3` retries), terminal non-retryable handling. |
| **Alibaba `qwen3.7-flash` ZDR gap** | Unapproved 30-day retention of Class 4 PII | Class 4 data via `qwen3.7-flash` marked unavailable until Owner/Legal/Ops verify model-specific ZDR & DPA on Singapore workspace. |
| **Multi-instance PDF overlap or Free-tier `429`** | Exceeding Cloudflare account limits | `CONCIERGE_PDF_MAX_INSTANCES=1` + plan-tier `CONCIERGE_PDF_MAX_CONCURRENT_RENDERS` (`1` Free / `3` Paid); multi-instance/rolling deploy requires Option B DB `pdf_concurrency_leases`. |
| **GET hydration writing `rate_limit_buckets`** | Broken read-only invariant & prefetch DB bloat | `GET /api/concierge/thread` uses Nginx rate limiting only; zero SQL writes. |

## Alternatives Considered

*   **Alternative A (Standalone Chatbot App):** Rejected; extends `ConciergeDrawer.tsx` and `/api/concierge`.
*   **Alternative B (`useChat.resolveInterrupts()` for Booking Approval):** Rejected; `resolveInterrupts()` re-enters `chat()` and the LLM loop, whereas booking execution must run deterministically from server-persisted `canonicalArgsJson` without LLM re-execution.
*   **Alternative C (`ST_Distance / 35 * 1.35` Heuristic):** Rejected; `RoadRoutingProvider` required.
*   **Alternative D (Global `proxy_buffering off` in Nginx):** Rejected; applied strictly to SSE `location = /api/concierge`.

--------------------------------------------------------------------------------

## Non-Functional Requirements

### Security & Privacy

*   **Data Classification Policy (Classes 1–5):**
    *   **Class 1 (Public Catalog):** `tourist_destinations`, public `experiences`, `travel_interests`, `SUMATRA_SAFETY_POLICIES`. Allowed everywhere (including `rag-sync` `@cf/baai/bge-m3`).
    *   **Class 2 (Synthetic Dev Data):** Fabricated prompts, synthetic itineraries, test fixtures. Allowed in `development` (OpenRouter Free) and manual tests.
    *   **Class 3 (Non-Sensitive Ops):** De-identified route drive hours, WIB calendar checks, aggregate counts. Allowed in `development` (de-identified), `production`, and PDFs.
    *   **Class 4 (Personal Traveler Data):** Names, emails, phones, personal preference histories, real traveler transcripts. **Strictly Forbidden** in `AI_ENVIRONMENT=development` (even if `OPENROUTER_REQUIRE_ZDR=true`); **Blocked** in `production` until Owner/Legal/Ops confirm model-specific ZDR & DPA (`qwen3.7-flash` and `mimo-v2.6-pro`); allowed for owning-session PDF (`Cache-Control: no-store`, zero R2 storage) `[Requires Approval]`.
    *   **Class 5 (Sensitive / Confidential):** Passports/IDs, payment/card data, auth tokens, supplier confidential contracts. **Strictly Forbidden** from all LLMs, embeddings, and PDFs (scrubbed/blocked pre-LLM).
*   **Isolation & Least Privilege:** User-owned AI tables enforce `FORCE ROW LEVEL SECURITY` scoped to `app.actor_role`, `app.current_user_id`, and `app.current_visitor_session_hash`. `ai_daily_usage` is metered solely via `SECURITY DEFINER` RPCs owned by `ai_usage_definer`.
*   **Session Cookies & PDF Handling:** `ensu_ai_anon` remains HMAC-SHA256 signed (`signVisitorToken` / `hashVisitorId`), `HttpOnly`, `SameSite=Lax`, `Max-Age=2592000`, adding `Secure` in production. Free PDF HTML templates are self-contained with HTML escaping, and `POST /api/concierge/pdf` returns `Cache-Control: no-store`.
*   **Retention & Deletion `[Requires Approval — Product / Legal]`:** `ai_safety_acknowledgments` is `SELECT`/`INSERT`-only with `ON DELETE RESTRICT` on `thread_id`. Exact retention windows require Product/Legal approval.

### Performance & Scalability

*   **Guided UI & State Updates:** `Guided` steps execute client-side without LLM calls; `PATCH /api/concierge/planner-state` and catalog lookups run indexed PostgreSQL operations (target p95 `< 150 ms`, `[Requires Approval — Ops]`).
*   **LLM Context & Token Estimation:** Retain `MAX_REQUEST_BYTES = 64 KB` and `24,000`-char turn safeguard while bounding server-constructed context per `(provider, modelId)` (`AiModelRegistryEntry.tokenBudget`).
*   **Hybrid RAG & PDF Caps:** Stage 1 partial HNSW/GIN + Stage 2 bounded `501`-probe/`500`-retained fallback (`150ms` query timeout, target p95 `< 200 ms`, `[Requires Approval — Ops]`); `POST /api/concierge/pdf` enforces stop/HTML/byte caps, `AbortSignal.any`, plan-tier concurrency, and global daily caps.

### Reliability & Resilience

*   **Provider Failover & SSE Disconnect:** Strict `APP_DEPLOYMENT_ENVIRONMENT` + `AI_ENVIRONMENT` isolation (`development` -> OpenRouter free-only; `production` -> direct Alibaba `qwen3.7-flash` / Xiaomi `mimo-v2.6-pro`). Transient 429/5xx failures use router-owned bounded exponential backoff + jitter (`maxRetries: 0` in adapter/SDK), circuit breakers, immediate halt on OpenRouter Requests Per Day (RPD) exhaustion, and `503 AI_PROVIDER_UNAVAILABLE` when all permitted routes fail.
*   **DB Outage & PDF Degradation:** DB unavailability during terminal persistence emits `RUN_ERROR` (`PERSISTENCE_UNAVAILABLE`). `ai_approval_operations` + atomic Tx 2 guarantee committed bookings are never duplicated on retry.

### Accessibility, Internationalization, Observability & Rollout

*   **Accessibility:** `aria-expanded`, `aria-label`, `<aside>` landmarks, WCAG AA contrast, focus trap/return, `aria-live="polite"`, `prefers-reduced-motion`, and `>= 44x44px` mobile touch targets.
*   **Localization & Timezone:** `$locale` (`en` default at `/`, `id` via `/id`), fallback to `en`, and all operational/date-only rules evaluated in `Asia/Jakarta` (WIB, UTC+7).
*   **Observability:** Scrubbed telemetry for `AI_ENVIRONMENT`, route (`concierge`/`advanced`/`fallback`), provider, resolved `modelId` (persisted to `ai_messages.modelProvider`), fallback flag, latency, estimated tokens, SSE outcomes, `ai_approval_operations` / `ai_tool_audit_logs` hits, RAG `retrievalMode` / `candidatePoolCapped` / `evidenceGap`, and PDF duration/429/circuit-breaker trips.
*   **Rollout & Rollback:** Additive DB migrations -> `apps/worker` -> API routes -> frontend UI. `CONCIERGE_GUIDED_ENABLED` enforces Guided/PDF availability server-side; disabling it returns `403 GUIDED_CONCIERGE_DISABLED` on `/planner-state`, `/pdf`, `generate_plan`, and `refine_plan`, while `GET /api/concierge/thread` continues hydrating free-form `Chat`.

--------------------------------------------------------------------------------

## AI Provider Architecture — Development Free-Only and Production Multi-Provider Isolation

`[Proposed]` All generative AI routing retains `packages/integrations/src/ai-router/index.ts` as the single integration point, backed by `@tanstack/ai-openai@1.2.0` (`openaiCompatible` / `openaiCompatibleText`, targeting `{baseURL}/chat/completions`).

### 1. Trusted Deployment Environment Guard (`APP_DEPLOYMENT_ENVIRONMENT`) & Startup Snapshot

*   `AI_ENVIRONMENT` (`'development' | 'production' | 'test'`) is the sole provider-profile selector (`NODE_ENV` ignored).
*   `APP_DEPLOYMENT_ENVIRONMENT` (`'local' | 'preview' | 'ci' | 'production'`) is pinned in `deploy/systemd/ensu-web.service` and `deploy/systemd/ensu-worker.service` (`production` requires `AI_ENVIRONMENT=production` and rejects OpenRouter; `ci` requires `AI_ENVIRONMENT=test`; `local` allows `development`/`test`; `preview` requires explicit approval).
*   `initializeAiRouterConfig(env?)` validates once at startup and freezes `ValidatedAiRouterConfig` (`Object.freeze`). Legacy `AI_MODE` and `ALIBABA_MODEL_STUDIO_*` are **hard-removed** in Phase 1 (`.env.example`) and `/etc/ensu/ensu.env` (Phase 4): contradictory `AI_MODE` or missing `ALIBABA_API_KEY`/`ALIBABA_BASE_URL` fails closed (`AiRouterConfigError`).

### 2. Provider Privacy and Data Classification

*   **Development (`AI_ENVIRONMENT=development`):** OpenRouter Free-only (`OPENROUTER_REQUIRE_ZDR` defaults `'false'`; even `'true'` never authorizes Class 4 real traveler data). Strictly synthetic/de-identified data (Classes 1–3).
*   **Alibaba Cloud Model Studio (`qwen3.7-flash`, Singapore) `[Verified 2026-12-03]`:** Never trains on API inputs/outputs; default retention is up to 30 days; ZDR documentation lists `qwen-flash` ZDR support from `qwen3.8-flash` under enterprise workspace enablement. **Class 4 transmission through `qwen3.7-flash` is unavailable/blocked until Owner/Legal/Ops confirm model-specific ZDR & DPA coverage for `qwen3.7-flash` on the Singapore workspace.**
*   **Xiaomi MiMo (`mimo-v2.6-pro`, Singapore) `[Verified 2026-12-03]`:** Xiaomi acts as Data Processor (`api.xiaomimimo.com/v1` or `token-plan-sgp.xiaomimimo.com/v1`), with general retention/deletion principles, but **no assumed ZDR or signed DPA**; Class 4 data requires Owner/Legal/Ops approval.
*   **Cloudflare (`@cf/baai/bge-m3` & Browser Run `/pdf`):** Zero data retention & no model training on standard execution `[Verified]`.

### 3. Exact Provider Endpoint and Credential Profiles

Every `baseURL` is validated via `assertApprovedProviderBaseUrl` (HTTPS only, no port/userinfo/query/hash, exact hostname + exact base path, `redirect: 'error'`):
*   **OpenRouter (`dev`):** `openrouter.ai`, `/api/v1`.
*   **Alibaba (`prod`):** `dashscope-intl.aliyuncs.com` (when `ALIBABA_WORKSPACE_ID` empty) or `${ALIBABA_WORKSPACE_ID}.ap-southeast-1.maas.aliyuncs.com`, `/compatible-mode/v1`.
*   **Xiaomi MiMo (`prod`):** `api.xiaomimimo.com` (`sk-`) or `token-plan-sgp.xiaomimimo.com` (`tp-`/`ttp-`), `/v1` (`token-plan-cn.xiaomimimo.com` excluded).

```env
# Profile A: Development — Strict OpenRouter Free-Only (Owner-Supplied)
APP_DEPLOYMENT_ENVIRONMENT=local
AI_ENVIRONMENT=development
CONCIERGE_GUIDED_ENABLED=true
OPENROUTER_REQUIRE_ZDR=false

OPENROUTER_BASE_URL=https://openrouter.ai/api/v1
OPENROUTER_API_KEY=
OPENROUTER_MODEL_CONCIERGE=nvidia/nemotron-3-ultra-550b-a55b:free
OPENROUTER_MODEL_ADVANCED=baidu/ernie-5.5-flash-preview:free
OPENROUTER_MODEL=openrouter/free
```

```env
# Profile B: Production — Direct Provider APIs (Never via OpenRouter)
APP_DEPLOYMENT_ENVIRONMENT=production
AI_ENVIRONMENT=production

ALIBABA_API_KEY=
ALIBABA_WORKSPACE_ID=
ALIBABA_BASE_URL=https://dashscope-intl.aliyuncs.com/compatible-mode/v1
ALIBABA_MODEL_CONCIERGE=qwen3.7-flash

MIMO_API_KEY=
MIMO_BASE_URL=https://api.xiaomimimo.com/v1
MIMO_MODEL_ADVANCED=mimo-v2.6-pro
```

```env
# Profile C: Test / CI — Mocked Adapters Only (Zero Live Network)
APP_DEPLOYMENT_ENVIRONMENT=ci
AI_ENVIRONMENT=test
```

### 4. Semantic Fallback Classification & `openrouter/free` Interception

*   **Pre-Capability Semantic Classification (`AiOperationClass`):** Computed **before** `AiModelCapabilities` tool stripping using deterministic server rules:
    *   `action === 'generate_plan'` -> `planner_generation` (never fallback).
    *   `action === 'refine_plan'` -> `planner_refinement` (never fallback).
    *   `action === 'approval_decision'` -> deterministic DB execution (no LLM).
    *   Worker `ai-thread-compact` -> `thread_compaction` (**eligible** for `openrouter/free` text-only fallback in `development`).
    *   `action === 'chat'`:
        *   If the turn carries catalog, RAG, safety, availability, or booking intent/tools (detected server-side before capability stripping) -> `catalog_grounded_chat` | `rag_grounded_chat` | `safety_validation` | `product_availability` | `booking_request` (**NEVER eligible** for `openrouter/free`, even if capability filtering strips `tools` to `[]`).
        *   Otherwise (pure conversational Q&A requiring zero server tools) -> `pure_conversational_chat` (**eligible** for `openrouter/free` text-only fallback in `development` at Step 0).
*   **`response.model` Pre-Exposure Validation:**
    *   *Non-streaming (`stream: false`):* `wrapFetch` clones and parses the JSON body before returning to `@tanstack/ai`; if `response.model` is missing, equals `'openrouter/free'`, lacks `:free`, or matches a paid/prod pattern, throws `AiFallbackModelRejectedError` (`503 AI_PROVIDER_UNAVAILABLE`) before any text is exposed.
    *   *Streaming (`stream: true`):* `wrapFetch` inspects raw OpenAI SSE `data:` lines for the first `model` field and validates it (`:free`, not `'openrouter/free'`, not paid/prod) before yielding any chunk to `@tanstack/ai-openai`, while `POST /api/concierge` holds HTTP `200` headers / buffers outbound `toServerSentEventsResponse()` until the `wrapFetch` model-validation promise resolves—enabling true HTTP `503 AI_PROVIDER_UNAVAILABLE` pre-flush if validation fails.

### 5. Deterministic Model Routing & Tri-State Capability Registry

*   `CapabilityStatus = 'verified_supported' | 'verified_unsupported' | 'unknown'` (`only 'verified_supported'` grants runtime capability).
*   `createAiChatOptions` sets `stream: false` when `tools.length > 0 && streamingToolCalls !== 'verified_supported'`, `tools: []` on `fallback`, `toolExecution: 'sequential'`, `onBeforeToolCall` middleware (hard-blocking tools on `fallback` and validating Zod args), and suppresses `REASONING_*` deltas + `<think>` blocks.
*   All unprobed models default to `'unknown'` (`openrouter/free` tools/structured-output permanently `'verified_unsupported'`) until authorized `AI_LIVE_PROBE=1` verification (30-day expiry; failed probe downgrades to `'verified_unsupported'`).

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### 1. Configuration, Quotas & Approximate Token Budgets `[Requires Approval]`

| Key / Env Variable | Proposed Default | Unit / Range | Enforcement Location | Runtime Safe? | Approval Owner |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `CONCIERGE_GUIDED_ENABLED` | `'false'` (dev `'true'`) | `'true' \| 'false'` | `apps/web/src/lib/concierge-config.server.ts` | Yes | Ops |
| `CONCIERGE_PDF_TIMEOUT_MS` | `25000` | ms (`5000–60000`) | `concierge-config.server.ts` -> `cloudflare-pdf/index.ts` | Yes | Ops |
| `CONCIERGE_PDF_MAX_HTML_BYTES` | `262144` (256 KB) | bytes (`32768–1048576`) | `concierge-pdf.server.ts` | Yes | Ops |
| `CONCIERGE_PDF_MAX_BYTES` | `10485760` (10 MB) | bytes (`1048576–26214400`) | `cloudflare-pdf/index.ts` | Yes | Ops |
| `CONCIERGE_MAX_ITINERARY_STOPS` | `20` | count (`1–50`) | `concierge-pdf.server.ts`, `concierge.planner-state.ts` | Yes | Product / Ops |
| `CONCIERGE_PDF_MAX_INSTANCES` | `1` | count (`1` for Option A) | `concierge-pdf.server.ts` (startup deployment guard) | Deploy | Ops |
| `CONCIERGE_PDF_ALLOW_MULTI_INSTANCE` | `'false'` | `'true' \| 'false'` | `concierge-pdf.server.ts` (requires Option B DB lease if `'true'`) | Deploy | Ops |
| `CONCIERGE_PDF_MAX_CONCURRENT_RENDERS` | `1` (Free) / `3` (Paid) | count (`1–10`) | `concierge-pdf.server.ts` (plan-tier semaphore) | Yes | Owner / Ops |
| `CONCIERGE_PDF_DAILY_CAP` | `500` | renders/UTC day (`50–10000`) | `check_and_increment_ai_daily_usage` RPC | Yes | Owner / Ops |
| `CONCIERGE_PDF_DAILY_FAILURE_CAP` | `50` | failures/UTC day (`10–1000`) | `check_and_increment_ai_daily_usage` RPC | Yes | Owner / Ops |
| `CONCIERGE_TURN_LEASE_MS` | `90000` | ms (`30000–300000`) | `concierge.ts` | Yes | Engineering |
| `CONCIERGE_TURN_LEASE_RENEW_MS` | `30000` | ms (`10000–60000`, `< lease/2`) | `concierge.ts` | Yes | Engineering |
| `CONCIERGE_APPROVAL_TTL_MS` | `900000` (15 min) | ms (`60000–1800000`) | `concierge.ts` (`ai_approval_operations.expiresAt`) | Yes | Product / Ops |
| `MAX_APPROVAL_RECOVERY_ATTEMPTS` | `3` | retries (`G+1` initial + `G+2..G+4` retries) | `concierge.ts` | Yes | Engineering |
| `CONCIERGE_ROUTE_CACHE_TTL_HOURS` | `24` (Option A) / `30d` review (Option B) | hours / days | `packages/domain/src/ai-guardrails/road-routing.ts` | Yes | Owner / Ops |
| `RAG_TTL_STABLE_EDITORIAL_DAYS` | `180` | days (`30–365`) | `packages/domain/src/ai-guardrails/rag-freshness.server.ts` | Yes | Editorial / Ops |
| `RAG_TTL_ACCESS_SCHEDULE_DAYS` | `30` | days (`1–90`) | `rag-freshness.server.ts` | Yes | Ops |
| `RAG_TTL_OPERATIONAL_NOTICE_DAYS` | `7` | days (`1–30`) | `rag-freshness.server.ts` | Yes | Safety / Ops |
| `RATE_LIMIT_POLICIES.ai_concierge_*` (`[Verified]` existing) | `anon: 5/min, 15/day`; `auth: 10/min, 60/day` | req/window | `packages/domain/src/rate-limit/index.ts` (mutations only) | Deploy | Ops |
| `RATE_LIMIT_POLICIES.ai_pdf_*` | `anon: 2/min, 5/day`; `auth: 5/min, 20/day` | req/window | `packages/domain/src/rate-limit/index.ts` | Deploy | Ops |
| `AI_PROVIDER_TOKEN_BUDGETS` (`nemotron:free`) `[Assumption]` | `contextWindowTokens: 262144`, `maxInputTokens: 24000`, `maxOutputTokens: 4096`, `timeoutMs: 30000` | tokens / ms | `packages/integrations/src/ai-router/index.ts` | Deploy | Owner / Ops |
| `AI_PROVIDER_TOKEN_BUDGETS` (`openrouter/free`) `[Assumption]` | `contextWindowTokens: 32768`, `maxInputTokens: 12000`, `maxOutputTokens: 2048`, `timeoutMs: 30000` | tokens / ms | `packages/integrations/src/ai-router/index.ts` | Deploy | Owner / Ops |
| `AI_PROVIDER_TOKEN_BUDGETS` (`ernie:free`) `[Assumption]` | `contextWindowTokens: 1024000`, `maxInputTokens: 32000`, `maxOutputTokens: 4096`, `timeoutMs: 45000` | tokens / ms | `packages/integrations/src/ai-router/index.ts` | Deploy | Owner / Ops |
| `AI_PROVIDER_TOKEN_BUDGETS` (`qwen3.7-flash`) `[Assumption]` | `contextWindowTokens: 1000000`, `maxInputTokens: 32000`, `maxOutputTokens: 4096`, `timeoutMs: 30000` | tokens / ms | `packages/integrations/src/ai-router/index.ts` | Deploy | Owner / Ops |
| `AI_PROVIDER_TOKEN_BUDGETS` (`mimo-v2.6-pro`) `[Assumption]` | `contextWindowTokens: 1048576`, `maxInputTokens: 32000`, `maxOutputTokens: 4096`, `timeoutMs: 45000` | tokens / ms | `packages/integrations/src/ai-router/index.ts` | Deploy | Owner / Ops |

### 2. First-Turn Initialization, Approval Continuation, Lease Transitions & Daily Usage RPCs

#### 2.1 Atomic Turn Initialization, Normal Turns & Approval Continuation (`Tx 1` / `Tx 2` / `Tx 3`)
Every `POST /api/concierge` request validates `action` **before** calling `chatParamsFromRequestBody(body)`, then executes inside `withTenantContext`:
1. Ensure parent `ai_threads` exists (`INSERT ... ON CONFLICT (id) DO NOTHING`) and verify ownership via `evaluateThreadOwnership` (`403 THREAD_FORBIDDEN` on denial; if `claim_for_user` applies on authenticated `POST`, claim atomically `WHERE user_id IS NULL`).
2. **If `action !== 'approval_decision'` (`'chat' | 'generate_plan' | 'refine_plan'`):**
   * Atomically insert canonical `user` row (`INSERT ... ON CONFLICT (thread_id, turn_id) WHERE turn_id IS NOT NULL AND role = 'user' DO NOTHING`, `payloadSha256` hashing canonical user turn content/intent only).
   * Lock canonical `user` row (`FOR UPDATE`) and validate `userRow.payload_sha256 === $payloadSha256` (`409 TURN_ID_CONFLICT` on mismatch).
   * Lock latest `assistant` lease row (`ORDER BY lease_generation DESC LIMIT 1 FOR UPDATE`).
   * If `status === 'completed'`: commit and replay `parts_json` via SSE (checked before `expectedRevision`).
   * If `status === 'awaiting_approval'`: return `409 APPROVAL_PENDING`.
   * If `status === 'pending' && leaseExpiresAt > clock_timestamp()`: return `409 TURN_IN_PROGRESS`.
   * Otherwise (no row or `'failed'`/`'aborted'`/expired `'pending'`): for `generate_plan` / `refine_plan`, verify `state.revision === expectedRevision` (`409 PLANNER_REVISION_CONFLICT`), insert `lease_generation = latest + 1` (or `1`, `status = 'pending'`, `leaseOwnerToken`, `leaseExpiresAt`, `contentScrubbed: ''`), commit, stream LLM response with `30s` lease renewal, and finalize `'completed'` (or `'failed'`/`'aborted'` on disconnect/error).
3. **If `action === 'approval_decision'` (with nested `approvalContinuation`):**
   * **Tx 1 (Decision Commit):**
     * Lock canonical `user` row (`FOR UPDATE`, `404 TURN_NOT_FOUND` if missing) -> latest `assistant` lease row (`FOR UPDATE`) -> `ai_approval_operations` (`FOR UPDATE`, `404 APPROVAL_OPERATION_NOT_FOUND`).
     * Verify `approvalOp.leaseGeneration === approvalContinuation.expectedLeaseGeneration` (`409 APPROVAL_GENERATION_CONFLICT`).
     * **Terminal idempotent replay:** If `approvalOp.decisionIdempotencyKey === decisionIdempotencyKey` AND (`(status === 'rejected' && decision === 'rejected')` OR `(status === 'approved' && decision === 'approved' && resultingAuditLogId !== null)`), commit and emit the committed outcome without re-executing `createBookingRequestCoreTx`.
     * **In-flight or crashed recovery (`status === 'approved' && resultingAuditLogId === null`):**
       * Require `approvalOp.decisionIdempotencyKey === decisionIdempotencyKey && decision === 'approved'` (`409 APPROVAL_DECISION_CONFLICT` otherwise).
       * If `latestAssistant?.status === 'pending' && latestAssistant.leaseExpiresAt > clock_timestamp()`, return `409 TURN_IN_PROGRESS`.
       * If `latestAssistant` is `'failed'`, `'aborted'`, or expired `'pending'` AND `latestAssistant.leaseGeneration - approvalOp.leaseGeneration <= MAX_APPROVAL_RECOVERY_ATTEMPTS` (`1` initial `G+1` + up to `3` retries `G+2..G+4`): insert `lease_generation = latest.lease_generation + 1` (`status = 'pending'`, `leaseOwnerToken`, `contentScrubbed: ''`), commit Tx 1, and proceed to Tx 2 recovery using `approvalOp.canonicalArgsJson` (never re-running the LLM). Otherwise return `409 APPROVAL_RECOVERY_EXHAUSTED`.
     * **Expired (`status === 'expired' || expiresAt <= clock_timestamp()`):** atomically set `approvalOp.status = 'expired'`, transition `latestAssistant` `'awaiting_approval'` -> `'failed'`, commit, and return `410 APPROVAL_EXPIRED`.
     * **Fresh decision (`status === 'pending'` & `latestAssistant?.status === 'awaiting_approval'`):**
       * If `approvalOp.toolName === 'create_booking_request' && authUserId === null`: return `401`/`403` `AUTH_REQUIRED` without mutating `status = 'approved'`.
       * Update `ai_approval_operations` (`status = decision`, `decisionIdempotencyKey`, `decidedAt = clock_timestamp()`, `decidedByActorType`, `decidedByActorIdOrHash`).
       * If `'rejected'`: insert `ai_tool_audit_logs` (`REJECTED`), append `tool-result` (`REJECTED`) + cancellation text to `G.partsJson` / `G.contentScrubbed`, transition `G` `'awaiting_approval'` -> `'completed'`, commit Tx 1, and emit SSE `TOOL_CALL_RESULT` + `TEXT_MESSAGE_*` + `RUN_FINISHED` (`outcome: { type: 'success' }`).
       * If `'approved'`: transition `G` `'awaiting_approval'` -> `'completed'`, insert `G+1` (`status = 'pending'`, `leaseOwnerToken`, `contentScrubbed: ''`), commit Tx 1, and proceed to Tx 2.
   * **Tx 2 (Atomic Tool Execution + Audit + Link + Finalize):**
     * Re-lock `G+1` (`FOR UPDATE`, verifying `lease_owner_token` & `status === 'pending'`) and `ai_approval_operations` (`FOR UPDATE`, verifying `status === 'approved' && resultingAuditLogId === null`).
     * Dispatch by `approvalOp.toolName`:
       * `'create_booking_request'` -> `createBookingRequestCoreTx(tx, canonicalArgs, { userId: authUserId })` (post-commit notifications enqueued after Tx 2 commits or via `notificationsOutbox` inside `tx`).
       * `'request_human_assistance'` -> insert `ai_escalations` inside `tx`.
     * On `BOOKING_CREATED`, escalation created, **or terminal non-retryable domain outcome** (`INELIGIBLE`, `UNAVAILABLE`, `AUTH_REQUIRED`, `INVALID_INPUT`): insert `ai_tool_audit_logs` (`APPROVED` or `FAILED`/`AUTH_REQUIRED`), set `ai_approval_operations.resultingAuditLogId = auditLog.id`, update `G+1` to `'completed'` (`partsJson` + `contentScrubbed`), commit Tx 2 atomically, and emit SSE `TOOL_CALL_RESULT` + `TEXT_MESSAGE_*` + `RUN_FINISHED` (`outcome: { type: 'success' }`).
     * On **`RATE_LIMITED`**, **`INTERNAL_ERROR`**, or **thrown retryable DB/infrastructure error**: explicitly roll back Tx 2 (`resultingAuditLogId` remains `NULL`), execute **Tx 3** to fence `G+1` to `'failed'` (`WHERE lease_owner_token = $token AND status = 'pending'`), and emit `RUN_ERROR` (`BOOKING_EXECUTION_FAILED` / `RATE_LIMITED`, recoverable via bounded recovery).

#### 2.2 Message, Lease & Approval Status Transitions

| Entity | Initial Status | Allowed Transitions | Crash / Expiry Recovery |
| :--- | :--- | :--- | :--- |
| **`ai_messages` (`user`)** | `'pending'` | `'pending'` -> `'completed'` \| `'failed'` \| `'aborted'`; `'failed'`/`'aborted'` -> `'pending'` on retry | Reused across retries; `payloadSha256` immutable |
| **`ai_messages` (`assistant` lease `G`)** | `'pending'` (`contentScrubbed: ''`) | `'pending'` -> `'completed'` \| `'awaiting_approval'` \| `'failed'` \| `'aborted'` (fenced on `lease_owner_token` + `lease_generation`); `'awaiting_approval'` -> `'completed'` \| `'failed'` (on expiry) | Left `'pending'` until `lease_expires_at <= clock_timestamp()`; next retry marks `'aborted'` and creates `G + 1` |
| **`ai_approval_operations`** | `'pending'` (`expiresAt = +15m`) | `'pending'` -> `'approved'` \| `'rejected'` \| `'expired'` (terminal; one-way only) | Expired or rejected operations can **never** be revived by lease takeover |

#### 2.3 Definitive `ai_daily_usage` RPC Contract
`check_and_increment_ai_daily_usage(p_category text, p_delta integer, p_daily_limit integer, p_failure_cap integer DEFAULT NULL)` and `record_ai_daily_usage(p_category text, p_delta integer)` are owned by `ai_usage_definer` (`NOLOGIN NOSUPERUSER NOBYPASSRLS`, `SET search_path = pg_catalog, public, pg_temp`, `REVOKE ALL FROM PUBLIC`, `GRANT EXECUTE TO app_runtime`), supporting `'pdf_render'`, `'pdf_failure'`, `'cf_neurons'`, `'cf_request'`, `'alibaba_failover'`, with `FOR UPDATE` atomic UTC-date checks.

### 3. Canonical `planHash`, Authoritative Road Routing, TypeScript Contracts & Safety Verification

#### 3.1 Core TypeScript Interfaces (`RoadRoutingProvider`, `SafetyDataProvider` & `validateItineraryWithDb`)
```ts
// packages/domain/src/ai-guardrails/road-routing.ts (Phase 1 — zero DB/LLM dependency)
export type RoadRouteEstimate = {
  status: 'verified' | 'unavailable' | 'unknown'
  distanceMeters: number | null
  driveDurationSeconds: number | null
  source: string | null
  sourceVersion: string | null
  calculatedAt: string | null
  expiresAt: string | null
}

export interface RoadRoutingProvider {
  calculateRoute(input: {
    originSlug: string
    destinationSlug: string
    departureTime?: string
  }): Promise<RoadRouteEstimate>
}
```
*   **Authoritative Source Options (`[Requires Approval — Owner / Ops]`):** Option A (approved road-network routing API) vs. Option B (`curated_route_corridors` DB table—recommended MVP default; symmetric lookup, `0` drive seconds when `originSlug === destinationSlug`, `'unknown'` vs `'unavailable'`).
*   **`validateItineraryWithDb` (`packages/domain/src/ai-guardrails/validate-itinerary.ts`):** Accepts `(draft, safetyDataProvider: SafetyDataProvider, roadRoutingProvider: RoadRoutingProvider)` in `packages/domain` (backed by `concierge-safety.server.ts` in `apps/web`). Legacy `validateItinerary` is retained only for pure unit-test backward compatibility and never called by `/api/concierge` or `/api/concierge/pdf`. `ORANGUTAN_BIOSECURITY_PROTOCOL` is exported from `validate-itinerary.ts`.
*   **Hard Safety Rules:** Client-supplied and LLM-generated drive times are ignored; missing/expired/`unknown`/`unavailable` routes fail closed (`unknown_or_expired`); `FAMILY_MAX_DRIVE_HOURS_PER_DAY = 4.5` sums `driveDurationSeconds / 3600` grouped by `serviceDate` in `Asia/Jakarta`, excluding ferry, boat, waiting, and transfer time.

```ts
// packages/domain/src/ai-guardrails/validate-itinerary.ts (Phase 1)
export interface SafetyDataProvider {
  getDestinationsBySlugs(slugs: readonly string[]): Promise<Record<string, DestinationSafetyRecord>>
  getExperiencesBySlugs(slugs: readonly string[]): Promise<Record<string, ExperienceSafetyRecord>>
  getActiveAcknowledgments(threadId: string, planHash: string): Promise<ReadonlyArray<{
    warningCode: string
    stopSlug: string
    safetyStatusSnapshot: string
    safetyRecordVersion: number
    safetyVerifiedAtSnapshot: string | null
  }>>
}
```

#### 3.2 Canonical `planHash` Inputs & Acknowledgment Interaction
`calculatePlanHash(input)` hashes `schemaVersion`, normalized `preferences`, and sorted `stops` (omitting `undefined`, preserving `null`, sorted keys, SHA-256 hex). `PATCH /api/concierge/planner-state` makes `acknowledgment` mutually exclusive with `preferencesJson`, `activeMode`, and `currentStep` (`400 INVALID_ACKNOWLEDGMENT`), requires `expectedRevision >= 1`, does **not** increment `state.revision` on acknowledgment-only requests, and binds `ai_safety_acknowledgments` to `(threadId, serverPlanHash, state.revision, warningCode, stopSlug, safetyRecordVersion, safetyVerifiedAtSnapshot)`.

### 4. Complete HTTP & SSE Contracts

#### 4.1 Shared DTO, Guided Constants & Approval Schemas (`packages/shared/src/index.ts`)

Canonical DTOs (one shape used across `packages/shared`, Zod, frontend, `/api/concierge`, and tests):
```ts
export const GUIDED_DURATION_TIERS = ['1-2', '3-4', '5-7', '8-14', '15+', 'undecided'] as const
export const TRAVEL_STYLE_KEYS = ['adventure', 'cultural', 'nature_wildlife', 'culinary', 'relaxed', 'photography'] as const
export const BUDGET_TIER_KEYS = ['budget', 'moderate', 'comfort', 'luxury', 'flexible'] as const
export const COMPANION_TYPES = ['solo', 'couple', 'family_children', 'friends', 'group', 'business'] as const

export function mapCompanionToPaxProfile(
  companion: (typeof COMPANION_TYPES)[number],
): 'family' | 'couple' | 'solo' | 'group' {
  if (companion === 'family_children') return 'family'
  if (companion === 'solo') return 'solo'
  if (companion === 'couple') return 'couple'
  return 'group'
}

export type AiMessagePart =
  | { type: 'text'; content: string }
  | { type: 'tool-call'; id: string; name: string; arguments: string }
  | { type: 'tool-result'; toolCallId: string; content: string }

export interface ApprovalContinuationInput {
  approvalOperationId: string
  toolCallId: string
  decision: 'approved' | 'rejected'
  decisionIdempotencyKey: string
  expectedLeaseGeneration: number
}

export interface ApprovalOperationDto {
  approvalOperationId: string
  turnId: string
  toolCallId: string
  toolName: string
  canonicalArgs: Record<string, unknown>
  leaseGeneration: number
  status: 'pending' | 'approved' | 'rejected' | 'expired'
  expiresAt: string
}

export interface MessageDto {
  id: string
  role: 'user' | 'assistant'
  turnId: string | null
  contentScrubbed: string
  parts: AiMessagePart[] | null
  modelProvider: string
  isFallback: boolean
  createdAt: string
}

export interface PlannerStateDto {
  threadId: string
  schemaVersion: number
  revision: number
  activeMode: 'guided' | 'chat'
  currentStep: string
  preferencesJson: Record<string, unknown>
  draftItineraryJson: Record<string, unknown> | null
  validationResultJson: Record<string, unknown> | null
  planHash: string | null
  updatedAt: string
}
```
Client adapter `toUiMessages(messages: MessageDto[]): UIMessage[]` in `ConciergeDrawer.tsx` maps `MessageDto` into `@tanstack/ai-react` `UIMessage` objects cleanly on hydration and post-approval sync.

#### 4.2 `GET /api/concierge/thread` (Strictly Zero-Write Read-Only)
*   **Auth / Ownership / Rate Limit:** Optional Better Auth or `ensu_ai_anon`; `traveler` or `anonymous` `withTenantContext`. **Zero PostgreSQL writes** (protected by Nginx `limit_req zone=ensu_concierge_read`, never `consumePgRateLimitTx`). May issue a signed `ensu_ai_anon` `Set-Cookie` (`Secure` in prod) if absent.
*   **Query:** `{ threadId?: uuid, locale?: 'en' | 'id' }` (if `threadId` omitted, selects latest thread `ORDER BY updated_at DESC, id DESC LIMIT 1`).
*   **Response (`200`, `Cache-Control: no-store, private`):** `{ threadId: string | null, claimableAnonymousThreadId: string | null, activeMode: 'guided' | 'chat', guidedEnabled: boolean, messages: MessageDto[], pendingApprovalOperations: ApprovalOperationDto[], plannerState: PlannerStateDto | null }`.
*   **Errors:** `403 THREAD_FORBIDDEN`, `429 RATE_LIMITED`.

#### 4.3 `POST /api/concierge/thread/claim` (Explicit Ownership Claim Mutation)
*   **Auth / Ownership:** Requires authenticated Better Auth user + valid `ensu_ai_anon` cookie; `RATE_LIMIT_POLICIES` (`ai_concierge_*`).
*   **Request:** `{ threadId: uuid }`.
*   **Behavior:** Executes `withTenantContext` (`traveler` + `visitorSessionHash`), locks `ai_threads` `FOR UPDATE` (`404 THREAD_NOT_FOUND`), verifies `evaluateThreadOwnership === 'claim_for_user'`, atomically sets `user_id = authUserId WHERE user_id IS NULL`, and returns `200 { claimed: true, threadId }` (idempotent `200` if already owned by same `authUserId`; `403 THREAD_FORBIDDEN` if owned by another user).

#### 4.4 `PATCH /api/concierge/planner-state`
*   **Auth / Flag:** Requires `CONCIERGE_GUIDED_ENABLED === 'true'`; `RATE_LIMIT_POLICIES` (`ai_concierge_*`).
*   **Request:** `{ threadId: uuid, expectedRevision?: int, activeMode?: 'guided' | 'chat', currentStep?: string, preferencesJson?: PreferencesV1Input, acknowledgment?: { warningCode: string, stopSlug: string } }`.
*   **Concurrency:** Initial row creation allows `expectedRevision: 0` or omitted (`INSERT ... ON CONFLICT (thread_id) DO NOTHING`, creating `revision = 1`; `409 PLANNER_REVISION_CONFLICT` if raced). All updates/acknowledgments on existing rows **require `expectedRevision >= 1`** (`400 EXPECTED_REVISION_REQUIRED`, `409 PLANNER_REVISION_CONFLICT` with `{ latestState, latestRevision }`).
*   **Response (`200`):** `{ plannerState: PlannerStateDto }`.
*   **Errors:** `400 INVALID_PLANNER_INPUT | EXPECTED_REVISION_REQUIRED | INVALID_ACKNOWLEDGMENT`, `403 GUIDED_CONCIERGE_DISABLED | THREAD_FORBIDDEN`, `404 PLANNER_STATE_NOT_FOUND`, `409 PLANNER_REVISION_CONFLICT`, `422 SAFETY_BLOCKED`, `429 RATE_LIMITED`.

#### 4.5 `POST /api/concierge`
*   **Request:** `{ threadId: uuid, turnId: string, action?: 'chat' | 'generate_plan' | 'refine_plan' | 'approval_decision', expectedRevision?: int, approvalContinuation?: ApprovalContinuationInput, messages?: Array<{ role: 'user' | 'assistant', content?: string, parts?: AiMessagePart[] }>, forwardedProps?: { locale?: 'en' | 'id', contextHint?: string } }`. (`action` validated before `chatParamsFromRequestBody(body)`.)
*   **Pre-Stream JSON Errors vs In-Stream `RUN_ERROR`:** Validation, auth, ownership, rate-limit, revision conflict, `APPROVAL_*`, and pre-flush `503 AI_PROVIDER_UNAVAILABLE` return JSON HTTP error responses (`400`, `401`/`403`, `404`, `409`, `410`, `413`, `429`, `503`). Failures occurring *after* SSE headers flush emit `RUN_ERROR` (`{ type: 'RUN_ERROR', message, code, error: { message, code } }`).
*   **SSE Events (`text/event-stream`):** `RUN_STARTED`, `TEXT_MESSAGE_START`, `TEXT_MESSAGE_CONTENT`, `TEXT_MESSAGE_END`, `TOOL_CALL_START`, `TOOL_CALL_ARGS`, `TOOL_CALL_END`, `TOOL_CALL_RESULT`, `RUN_FINISHED` (when `'awaiting_approval'`: `finishReason: 'tool_calls'` and `outcome: { type: 'interrupt', interrupts: [{ id: approvalOperationId, reason: 'tool-approval', toolCallId, expiresAt, metadata: { approvalOperationId, toolName, canonicalArgs, leaseGeneration, turnId } }] }`; when completed: `outcome: { type: 'success' }`), `RUN_ERROR`.

#### 4.6 `POST /api/concierge/pdf`
*   **Execution Order:** (1) ownership + `RATE_LIMIT_POLICIES.ai_pdf_*`, (2) load `ai_planner_states` (`404`), (3) `validateItineraryWithDb` + `ai_safety_acknowledgments` (`422 SAFETY_BLOCKED` / `422 ACK_REQUIRED`), (4) self-contained HTML + `CONCIERGE_PDF_MAX_HTML_BYTES` check, (5) single-instance guard + plan-tier semaphore (`503 PDF_CONCURRENCY_BUSY`), (6) `check_and_increment_ai_daily_usage('pdf_render', ...)` (`503 PDF_CIRCUIT_OPEN`), (7) `renderPdfViaCloudflareBrowserRun` (`record_ai_daily_usage('pdf_failure', 1)` on error; `429` + `Retry-After` propagated if upstream throttles).
*   **Response (`200`):** `application/pdf`, `Cache-Control: no-store`, `Content-Disposition: inline; filename="itinerary-plan.pdf"`.

### 5. Complete Drizzle / PostgreSQL Schema & RLS Policy Matrix

#### 5.1 Enums (`packages/db/src/schema/enums.ts`)
*   `aiMessageStatusEnum`: `'pending' | 'awaiting_approval' | 'completed' | 'failed' | 'aborted' | 'incomplete_legacy'`
*   `aiApprovalOperationStatusEnum`: `'pending' | 'approved' | 'rejected' | 'expired'`
*   `destinationSafetyStatusEnum`: `'safe' | 'caution' | 'closed' | 'unknown'`
*   `ragApprovalStatusEnum`: `'draft' | 'approved' | 'archived'`
*   `ragContentClassEnum`: `'stable_editorial' | 'access_schedule' | 'operational_notice'`

#### 5.2 Complete Table & Column Specifications

| Table | Column | PG / Drizzle Type | Null / Default / Constraint |
| :--- | :--- | :--- | :--- |
| **`tourist_destinations`** | `id`, `regionId`, `transitHubId`, `slug`, `nameId`, `nameEn`, `expansionWave`, `requiresHMinus1`, `safetyStatus`, `safetyRequiresAck`, `safetyReason`, `safetySource`, `safetyVerifiedAt`, `safetyExpiresAt`, `safetyRecordVersion`, `isActive`, `createdAt`, `updatedAt` | `uuid`, `text`, `smallint`, `boolean`, `destination_safety_status`, `integer`, `timestamptz` | PK `uuidv7()`, `UNIQUE(slug)`, `CHECK(expansion_wave BETWEEN 1 AND 4)`, trigger `manage_safety_record_version()` |
| **`curated_route_corridors`** *(if Option B approved)* | `id`, `originSlug`, `destinationSlug`, `distanceMeters`, `driveDurationSeconds`, `source`, `sourceVersion`, `verificationStatus`, `reviewedByUserId`, `reviewedAt`, `expiresAt` | `uuid`, `text`, `integer` (`NULL` allowed only when `unknown`), `text`, `timestamptz` | PK `uuidv7()`, `UNIQUE(origin_slug, destination_slug)`, `CHECK(verification_status != 'verified' OR (distance_meters IS NOT NULL AND drive_duration_seconds IS NOT NULL AND expires_at IS NOT NULL))` |
| **`travel_interests` / `destination_interests` / `experience_interests`** | `id`, `slug`, `nameId`, `nameEn`, `isActive`, `sortOrder`, join FKs | `uuid`, `text`, `boolean`, `integer` | `UNIQUE(slug)`, composite PKs with `ON DELETE CASCADE` |
| **`experiences` (add)** | `safetyRequiresAck`, `safetySource`, `safetyVerifiedAt`, `safetyExpiresAt`, `safetyRecordVersion` | `boolean`, `text`, `timestamptz`, `integer` | Trigger `manage_safety_record_version()` |
| **`ai_threads` (mod)** | `locale`, `summaryText`, `summaryUpToMessageId`, `updatedAt` | `ai_locale`, `text`, `uuid`, `timestamptz` | Migration `0009` alters `locale` `DEFAULT 'en'` / `now()` |
| **`ai_messages` (mod)** | `turnId`, `status`, `partsJson`, `payloadSha256`, `isFallback`, `leaseOwnerToken`, `leaseGeneration`, `leaseExpiresAt`, `updatedAt` | `text`, `ai_message_status`, `jsonb`, `text`, `boolean`, `uuid`, `bigint`, `timestamptz` | `isFallback NOT NULL DEFAULT false`; partial unique: `(thread_id, turn_id) WHERE role='user'`; `(thread_id, turn_id, lease_generation) WHERE role='assistant'` |
| **`ai_approval_operations`** | `id`, `threadId`, `turnId`, `assistantMessageId`, `leaseGeneration`, `toolCallId`, `toolName`, `canonicalArgsJson`, `status`, `decisionIdempotencyKey`, `decidedByActorType`, `decidedByActorIdOrHash`, `decidedAt`, `expiresAt`, `resultingAuditLogId`, `createdAt` | `uuid`, `text`, `bigint`, `jsonb`, `ai_approval_operation_status`, `timestamptz` | PK `uuidv7()`, `UNIQUE(thread_id, turn_id, tool_call_id)`, `UNIQUE(thread_id, decision_idempotency_key) WHERE decision_idempotency_key IS NOT NULL`, FK -> `ai_threads.id` (`ON DELETE CASCADE`) |
| **`ai_planner_states`** | `id`, `threadId`, `schemaVersion`, `revision`, `activeMode`, `currentStep`, `preferencesJson`, `draftItineraryJson`, `validationResultJson`, `planHash`, `updatedAt` | `uuid`, `integer`, `text` (`activeMode`, `currentStep` `NOT NULL DEFAULT 'destination'`), `jsonb`, `timestamptz` | PK `uuidv7()`, `UNIQUE(thread_id)`, `revision >= 1` |
| **`ai_safety_acknowledgments`** | `id`, `threadId`, `actorType`, `actorIdOrHash`, `planHash`, `plannerRevision`, `warningCode`, `stopSlug`, `safetyStatusSnapshot`, `safetyRecordVersion`, `safetyVerifiedAtSnapshot`, `acknowledgedAt` | `uuid`, `text`, `integer`, `timestamptz` | `ON DELETE RESTRICT` on `thread_id`, index `(thread_id, plan_hash, warning_code, stop_slug)` |
| **`ai_tool_audit_logs` (mod)** | `turnId`, `toolCallId`, `idempotencyKey`, `resultScrubbedJson` | `text`, `jsonb` | `UNIQUE(idempotency_key) WHERE idempotency_key IS NOT NULL`, index `(thread_id, turn_id, tool_name, execution_status)` |
| **`ai_daily_usage` (mod)** | `pdfRenderCount`, `pdfFailureCount` | `integer` | `NOT NULL DEFAULT 0` |
| **`ai_knowledge_chunks` (mod)** | `chunkIndex`, `sourceContentHash`, `approvalStatus`, `contentClass`, `sourceAttribution`, `sourceUrl`, `contentVerifiedAt`, `contentExpiresAt` | `integer`, `text`, `rag_approval_status`, `rag_content_class`, `timestamptz` | Partial HNSW/GIN `WHERE approval_status = 'approved'`, partial B-tree `(locale, content_verified_at DESC, id ASC) WHERE approval_status = 'approved' AND content_verified_at IS NOT NULL`, partial unique `(locale, source_type, source_id, chunk_index) WHERE approval_status = 'approved'` / `'draft'` |

#### 5.3 Bootstrap Ordering & RLS Policy Matrix (`ENABLE` + `FORCE ROW LEVEL SECURITY`)
*   **Mandatory Ordering:** `packages/db/scripts/bootstrap-ai-usage-role.sql` (creating `ai_usage_definer` `NOLOGIN NOSUPERUSER NOBYPASSRLS` and `app_runtime`) **must execute before** `0009_ai_concierge_planner_rls.sql` in `setup-test-db.ts`, `.github/workflows/ci.yml`, and production deploy runbooks.
*   `ai_threads`: `staff_worker_all`, `traveler_select/insert/update`, `anonymous_select/insert/update` (`WITH CHECK (user_id IS NULL)`), `traveler_claim_anon_select` (`FOR SELECT`), `traveler_claim_anon` (`FOR UPDATE`).
*   `ai_messages`, `ai_approval_operations`, `ai_planner_states`, `ai_tool_audit_logs`: `staff_worker_all`, `traveler_own`, `anonymous_own` scoped via `ai_threads`.
*   `ai_safety_acknowledgments`: `SELECT`/`INSERT` only for owning `traveler`/`anonymous`, `SELECT`-only for staff, zero `UPDATE`/`DELETE`.
*   `tourist_destinations`, `curated_route_corridors`, `travel_interests`, `destination_interests`, `experience_interests`: `public_read` (`FOR SELECT`, active records), `staff_worker_all`.
*   `ai_daily_usage`: `ENABLE` + `FORCE ROW LEVEL SECURITY` with `staff_worker_all` + `ai_usage_definer_rw` (`TO ai_usage_definer`, zero `app_runtime` policy).

### 6. Safety Validation Rules & 7. Hybrid RAG (`LIMIT 501` Probe)

1. **Fail-Closed Verification & Expiry:** `safetyVerifiedAt IS NULL OR safetyExpiresAt IS NULL OR safetyExpiresAt <= now()`, or missing/expired/`unknown`/`unavailable` `RoadRouteEstimate`, evaluates to `unknown_or_expired` (`valid: false`, `pdfAllowed: false`).
2. **Precedence:** `closed_or_frozen` > `unknown_or_expired` > `operational_ineligible` > `caution_confirmation_required` > `caution_ordinary` > `unverified_external_ops` > `safe`.
3. **Padang H-1 Arrival Buffer & WIB:** `stops[]` earlier Padang stop (`serviceDate <= subtractDaysWib(S, 1)`) OR `hasPadangHMinus1Buffer === true`. All `YYYY-MM-DD` dates evaluate at `12:00:00+07:00` (`Asia/Jakarta`).
4. **Hybrid RAG Stage 2 (`LIMIT 501` Probe):** Queries `LIMIT 501` ordered by `(content_verified_at DESC, id ASC)` (`150ms` timeout), retains `500` rows, merges `0.65` vector + `0.35` FTS RRF via `rankHybridRagChunks`, and sets `candidatePoolCapped = (rows.length > 500)`.

### 8. PDF Concurrency, Nginx Route-Specific Config & Rollout

*   **`deploy/nginx/ensu.conf` Route-Specific Blocks:**
    *   `limit_req_zone $binary_remote_addr zone=ensu_concierge_read:10m rate=30r/m;`
    *   `limit_req_zone $binary_remote_addr zone=ensu_concierge_pdf:10m rate=6r/m;`
    *   `location = /api/concierge`: `limit_req zone=ensu_concierge burst=5 nodelay`, `client_max_body_size 64k`, `proxy_buffering off`, `proxy_cache off`, `proxy_read_timeout 120s`.
    *   `location = /api/concierge/thread`: `limit_req zone=ensu_concierge_read burst=20 nodelay`, normal `proxy_buffering on`, `proxy_read_timeout 15s`.
    *   `location = /api/concierge/thread/claim`: `limit_req zone=ensu_concierge burst=5 nodelay`, `client_max_body_size 16k`, normal `proxy_buffering on`, `proxy_read_timeout 15s`.
    *   `location = /api/concierge/planner-state`: `limit_req zone=ensu_concierge burst=10 nodelay`, `client_max_body_size 64k`, normal `proxy_buffering on`, `proxy_read_timeout 15s`.
    *   `location = /api/concierge/pdf`: `limit_req zone=ensu_concierge_pdf burst=1 nodelay` (Workers Free) / `burst=3 nodelay` (Workers Paid), `client_max_body_size 16k`, normal `proxy_buffering on`, `proxy_read_timeout 45s`.

### 9. Executable RAG Editorial Approval Workflow

`SUMATRA_SAFETY_POLICIES`, content classes (`operational_notice` 7d, `access_schedule` 30d, `stable_editorial` 180d), `sourceContentHash` `'draft'` insertion leaving `'approved'` live, `packages/db/scripts/approve-rag-chunks.ts` transactional approval/rollback (`--approve-drafts` / `--archive-expired`), and 30-day `'archived'`/orphan cleanup.

### 10. Buildable 5-Phase Implementation Plan

*   **Phase 1 — Domain Ports, Constants, Policies & AI Router Isolation Contract:**
    *   `Modify`: `packages/shared/src/index.ts` (`mapCompanionToPaxProfile`, DTOs), `packages/domain/src/safety/index.ts`, `packages/domain/src/ai-guardrails/validate-itinerary.ts` (`validateItineraryWithDb`, export `ORANGUTAN_BIOSECURITY_PROTOCOL`), `packages/domain/src/ai-guardrails/rag-retrieval.ts`, `packages/domain/src/ai-guardrails/tools-registry.ts` (`generateItineraryPdfDef` discriminated union), `packages/domain/src/ai-guardrails/index.ts`, `packages/domain/src/rate-limit/index.ts`, `packages/domain/package.json`, `packages/integrations/package.json`, `packages/integrations/src/cloudflare-pdf/index.ts`, `packages/integrations/src/ai-router/index.ts`, `.env.example` (hard cutover to `AI_ENVIRONMENT`, `ALIBABA_*`, `MIMO_*`).
    *   `Create`: `packages/domain/src/safety/policies.ts`, `packages/domain/src/ai-guardrails/road-routing.ts`, `packages/domain/src/ai-guardrails/rag-freshness.server.ts`, `apps/web/src/lib/concierge-config.server.ts`, `packages/integrations/src/cloudflare-embeddings/index.ts`, `packages/integrations/src/ai-router/index.test.ts`, `packages/integrations/src/ai-router/live-probe.ts`.
    *   *Gate:* `bun run typecheck && bun --filter @encounter/domain test && bun --filter @encounter/integrations test`.
*   **Phase 2 — Database Schema, Migration `0009`, RLS, RPCs & Test Harness (Gated on Road-Routing Option A vs B Approval):**
    *   `Modify`: `packages/db/src/index.ts` (`visitorSessionHash` in `TenantContext`), `packages/db/src/schema/enums.ts`, `packages/db/src/schema/ai.ts`, `packages/db/src/schema/catalog.ts`, `packages/db/src/schema.ts`, `packages/db/package.json`, `bun.lock`.
    *   `Create`: `packages/db/src/schema/destinations.ts`, `packages/db/drizzle/0009_ai_concierge_planner_rls.sql`, `packages/db/scripts/bootstrap-ai-usage-role.sql`, `packages/db/drizzle.test.config.ts`, `packages/db/vitest.config.ts`, `packages/db/src/__tests__/setup-test-db.ts`, `packages/db/src/__tests__/ai-rls-and-triggers.test.ts`, `.github/workflows/ci.yml` (must build/use `docker/postgres/Dockerfile` for PostGIS 18 + `pgvector` and run `bootstrap-ai-usage-role.sql` before `db:migrate:test`).
    *   *Gate:* `bun --filter @encounter/db db:migrate:test && bun --filter @encounter/db test && bun run typecheck`.
*   **Phase 3 — Worker RAG Sync, Editorial Approval Script & Async Thread Compaction:**
    *   `Modify`: `apps/worker/package.json`, `apps/worker/src/boss.ts`, `apps/worker/src/index.ts`, `apps/worker/src/jobs/rag-sync.ts`, `deploy/systemd/ensu-worker.service`.
    *   `Create`: `apps/worker/vitest.config.ts`, `apps/worker/src/jobs/ai-thread-compact.ts`, `apps/worker/src/jobs/rag-sync.test.ts`, `apps/worker/src/jobs/ai-thread-compact.test.ts`, `packages/db/scripts/approve-rag-chunks.ts`.
    *   *Gate:* `bun --filter @encounter/worker test && bun run typecheck && bun run build`.
*   **Phase 4 — Web Server Adapters, `concierge.ts` Alignment & API Routes (Gated on ZDR/DPA & PDF Plan Approvals + `/etc/ensu/ensu.env` Cutover):**
    *   `Modify`: `apps/web/src/server/booking-request.server.ts` (`createBookingRequestCoreTx`), `apps/web/src/server/destination-search.server.ts`, `apps/web/src/routes/api/concierge.ts`, `apps/web/src/routes/api/concierge.test.ts`, `apps/web/src/server/booking-request.test.ts`, `deploy/systemd/ensu-web.service`, `deploy/nginx/ensu.conf`.
    *   `Create`: `apps/web/src/server/concierge-safety.server.ts`, `apps/web/src/server/concierge-context.server.ts`, `apps/web/src/server/concierge-pdf.server.ts`, `apps/web/src/routes/api/concierge.thread.ts`, `apps/web/src/routes/api/concierge.thread.claim.ts`, `apps/web/src/routes/api/concierge.planner-state.ts`, `apps/web/src/routes/api/concierge.pdf.ts`.
    *   *Gate:* `bun --filter @encounter/web test && bun run typecheck && bun run build`.
*   **Phase 5 — Frontend Dual-Mode UI & E2E Verification:**
    *   `Modify`: `apps/web/src/components/ai/ConciergeDrawer.tsx`, `apps/web/src/components/ai/ApprovalInterruptCard.tsx`, `apps/web/src/routes/$locale._public.tsx`, `apps/web/tests/e2e/cuj7-ai-concierge.spec.ts`.
    *   `Create`: `apps/web/src/components/ai/GuidedPlanner.tsx`, `apps/web/src/components/ai/PlanWorkspace.tsx`, `apps/web/tests/e2e/concierge-dual-mode.spec.ts`.
    *   *Gate:* `bun run build && bun run typecheck && bun run lint && bun run check && bun run test && bun run ai:eval && bun run test:e2e`.
