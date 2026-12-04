# AI Concierge — Dual-Mode Travel Planner

*   **Author:** riomastri
*   **Status:** Proposed
*   **Date:** 2026-12-03
*   **Version:** v6 (Final Transaction, Safety, Retrieval & Provider-Routing Hardening)
*   **Baseline Platform PRD:** [encounter-sumatra-mvp-marketplace.md](file:///D:/Website/Projects/EncounterSumatra/platform-ensu/docs/designs/encounter-sumatra-mvp-marketplace.md) (`ED-08`, `OP-01`–`OP-14`)

> **Evidence Tagging Convention:** Claims in this specification are tagged as **`[Verified]`** (confirmed in repository source/migrations/packages or authoritative provider docs), **`[Proposed]`** (new design not yet implemented), **`[Assumption]`** (unverified runtime/external behavior), or **`[Requires Approval]`** (requires Owner, Ops, Editorial, Safety, Product, or Legal sign-off).

--------------------------------------------------------------------------------

## Overview

Encounter AI Concierge extends the existing `ConciergeDrawer` and `/api/concierge` stack in `platform-ensu` into a dual-mode travel planner available across public pages. It combines two primary conversation modes—**Guided** (deterministic progressive preferences, conditional branching, and structured itinerary assembly) and **Chat** (free-form travel questions, itinerary explanations, and follow-up refinements)—with a **Plan** workspace/presentation state that displays the active itinerary draft, safety notices, verified-vs-unverified labels, and on-demand PDF export. **Plan** is a workspace view inside the drawer, not a third conversation mode.

The planner grounds factual claims in `platform-ensu` PostgreSQL data and approved `ai_knowledge_chunks`, persists full-turn conversation transcripts alongside canonical structured planner state, enforces database-authoritative safety status checks and server-authoritative road-routing estimates separately from operational verification protocols and explicit-intent product availability checks, delivers free personalized itinerary PDFs on demand via Cloudflare Browser Run without R2 storage, and keeps paid Ready-Made Itinerary PDFs (`itinerary_products` / `itinerary_orders`) separate for Phase 2 catalog expansion.

## The Problem

`[Verified]` The repository already ships `ConciergeDrawer` (`apps/web/src/components/ai/ConciergeDrawer.tsx`), `/api/concierge` (`apps/web/src/routes/api/concierge.ts`, `@tanstack/ai ^1.8.0` + 13 controlled tools), `ApprovalInterruptCard` (`apps/web/src/components/ai/ApprovalInterruptCard.tsx`), `ai_threads`, `ai_messages`, `ai_knowledge_chunks`, `ai_daily_usage`, and `renderPdfViaCloudflareBrowserRun` (`packages/integrations/src/cloudflare-pdf/index.ts`), but five architectural gaps prevent it from serving as the dual-mode travel planner:

1. **No structured guided planning or durable recovery:** `ConciergeDrawer` generates an ephemeral `crypto.randomUUID()` `threadId` on mount, has no `GET /api/concierge/thread` hydration endpoint, and `/api/concierge` only inserts the latest user message with `modelProvider: 'pending'` without persisting assistant responses, durable approval-operation identities, or structured planner state. Additionally, `concierge.ts` (lines 582–604) currently pre-inserts `aiToolAuditLogs` in a separate transaction before calling `createBookingRequestCore` (`apps/web/src/server/booking-request.server.ts`), and reads/writes `aiDailyUsage` directly under `{ actorRole: 'worker' }` (lines 268–368, 731–754).
2. **Lifetime session cap from request limits:** `/api/concierge` rejects requests exceeding `MAX_MESSAGES = 30` or `MAX_TOTAL_CHARS = 24000` with HTTP 400, conflating per-request model context limits with lifetime conversation history.
3. **Caller-trusted and hardcoded safety/routing checks:** `validateItinerary` (`packages/domain/src/ai-guardrails/validate-itinerary.ts`) trusts caller/LLM-supplied `isFrozenSafety` and relies on a hardcoded Gunung Marapi block in `packages/domain/src/safety/index.ts`, while `isPacuJawiDateValidWib` only checks Saturday WIB calendar eligibility without distinguishing operational event availability. Additionally, `calculateRouteDef` and `generateItineraryDraftDef` in `concierge.ts` (lines 508, 555) currently return hardcoded placeholder `estimatedDriveHours` (`3.5` / `4.5`).
4. **Disconnected RAG and conflated freshness timestamps:** `handleRagSyncJob` (`apps/worker/src/jobs/rag-sync.ts`) writes `ZERO_EMBEDDING_1024` placeholders with `onConflictDoNothing()`, `ai_knowledge_chunks.updatedAt` auto-updates on any technical DB write, and no retrieval tool is wired into `/api/concierge`.
5. **No free personalized PDF export or destination/interest domain entities:** `generate_itinerary_pdf` redirects to paid Ready-Made checkout, `regions` (`packages/db/src/schema/geo.ts`) only models administrative `kabupaten`/`kota` (not tourist attractions), and `experience_category` is a 5-value operational enum unsuitable for traveler interests or styles.

## Goals

*   **Dual-Mode UX with Plan Workspace:** Extend `ConciergeDrawer.tsx` (desktop floating panel; mobile bottom-sheet/full-screen) with `Guided` and `Chat` primary modes plus a `Plan` workspace tab, preserving non-locking route `contextHint` seeding and existing explicit-intent `check_product_availability` and approval-gated `create_booking_request` (`ApprovalInterruptCard` backed by durable `ai_approval_operations`).
*   **Durable Persistence, Optimistic Concurrency & Side-Effect-Free Hydration:** Persist canonical user turns (with immutable `payloadSha256`), completed assistant responses (`partsJson`), real `modelProvider`, idempotency keys, durable approval operations, and interrupted-turn statuses in PostgreSQL, paired with `ai_planner_states` (`expectedRevision >= 1` for all mutations on existing state), read-only `GET /api/concierge/thread`, and explicit `POST /api/concierge/thread/claim` for cross-device recovery under `evaluateThreadOwnership`.
*   **Transcript vs. Context Separation:** Keep the full conversation in `ai_messages` and canonical preferences/draft in `ai_planner_states` while constructing bounded LLM context windows server-side so sessions exceeding 30 messages and 24,000 characters continue without HTTP 400 truncation errors.
*   **Database-Authoritative Safety, Server-Authoritative Road Routing, Operational Verification & Product Availability Separation:** Introduce `tourist_destinations`, `travel_interests`, and `RoadRoutingProvider` (with curated corridor DB or approved road-network routing service—never straight-line `ST_Distance` heuristics), and distinguish three verification layers:
    *   *Safety status & road routing:* Resolved server-side from PostgreSQL by `validateItineraryWithDb` (with provenance, `safetyVerifiedAt`, `safetyExpiresAt`, and route freshness), failing closed when verification, route data, or expiry timestamps are missing or expired.
    *   *Operational verification & eligibility:* Time-sensitive or calendar-dependent conditions (such as Pacu Jawi Saturday WIB eligibility vs. operational event confirmation, Mentawai H-1 Padang arrival buffer, Syahbandar harbor permits, and BMKG sea-state clearance) surfaced via explicit classifications and confirmation protocols.
    *   *Product availability:* Actual bookable inventory checked only on explicit user intent through `check_product_availability`.
*   **Grounded Hybrid RAG with Bounded Candidate Fallback:** Replace placeholder zero vectors in `handleRagSyncJob` with `@cf/baai/bge-m3` embeddings, separate `contentVerifiedAt` from technical indexing timestamps, wire locale-aware hybrid retrieval (`rankHybridRagChunks`) into `/api/concierge` with explicit Stage 1 partial-index + Stage 2 bounded (`LIMIT 500`) fallback semantics, and surface explicit evidence gaps instead of LLM guesswork.
*   **Cost-Controlled On-Demand Free PDFs:** Deliver free personalized itinerary PDFs on demand via Cloudflare Browser Run without R2 storage, guarded by strict HTML escaping, self-contained HTML templates, complexity/size caps, timeouts, per-session/user `RATE_LIMIT_POLICIES`, single-instance concurrency enforcement (`CONCIERGE_PDF_MAX_INSTANCES=1` guard), and a global `ai_daily_usage` circuit breaker.

## Non-Goals

*   Replacing `ConciergeDrawer` or `/api/concierge` with a separate application or standalone chatbot page.
*   Permanent R2 storage for free personalized itinerary PDFs.
*   Shareable public session URLs or email-link save-progress without signing in.
*   Unrestricted web search or retrieval from unapproved external sources.
*   Auto-invoking `check_product_availability` or `create_booking_request` during itinerary generation.
*   Executing server tools or structured planner mutations on dynamic `openrouter/free` fallback.
*   Phase 2 Ready-Made Itinerary Marketplace expansion (`itinerary_products` metadata, compatibility ranking, daily preview pages) and Phase 3 multi-service automated booking orchestration.

## Verified Repository Baseline & Open Questions

### Verified Repository Facts

*   **`@tanstack/ai` (`^1.8.0`) & OpenAI-Compatible Adapters:** `[Verified]` in `bun.lock`, `packages/integrations/package.json`, `node_modules/@tanstack/ai/dist/esm/activities/chat/index.d.ts`, `node_modules/@tanstack/ai/dist/esm/stream-to-response.d.ts`, `packages/integrations/node_modules/@tanstack/ai-openai/dist/esm/compatible/index.d.ts`, and `apps/web/src/routes/api/concierge.ts` that `@tanstack/ai@1.8.0`, `@tanstack/ai-openai@1.2.0`, `@tanstack/openai-base@1.1.0`, `openai@7.65.0`, and `@tanstack/ai-cloudflare@1.2.1` are installed. `chat()` accepts `TextActivityOptions` (`modelOptions`, `toolExecution`, `repairToolInput`, `retry`, `toolChoice`, `wrapFetch`, `outputSchema`, `stream`, `middleware`), `toServerSentEventsResponse()` / `toServerSentEventsStream(stream, abortController)` exist, `StreamChunk` emits `RUN_STARTED`, `TEXT_MESSAGE_*`, `TOOL_CALL_*`, `RUN_FINISHED`, and `RUN_ERROR`, and `OpenAICompatibleChatAdapter` (`openaiCompatible` / `openaiCompatibleText`) targets `{baseURL}/chat/completions` with `maxTokensKey = "max_tokens"` and extracts `delta.reasoning_content` / `delta.reasoning` / `delta.reasoning_text`.
*   **Existing AI Router, Deployment Units & Model Invocation Sites:** `[Verified]` `packages/integrations/src/ai-router/index.ts` (lines 14–180) currently defines `AiProviderRoute` as `'cloudflare_glm_4_7_flash' | 'alibaba_sg_qwen3_7_flash' | 'alibaba_sg_qwen3_7_plus' | 'openrouter_byok_zdr'`, routes via `decideAiProviderRoute({ cfNeuronsEstimatedToday, complexityTier })`, and embeds `@cf/baai/bge-m3` via `createCloudflareEmbeddingAdapter`. `.env.example` (lines 60–66) currently documents `AI_MODE`, `ALIBABA_MODEL_STUDIO_API_KEY`, `ALIBABA_MODEL_STUDIO_BASE_URL`, `OPENROUTER_API_KEY`, and `OPENROUTER_BASE_URL`. `apps/web/src/routes/api/concierge.ts` calls `resolveAiTextAdapter` (line 379), inserts user messages with `modelProvider: 'pending'` (line 353), and records `cfNeuronsEstimated`/`cfRequestCount`/`alibabaFailoverCount` in `aiDailyUsage` (lines 726–754). `deploy/systemd/ensu-web.service` (single `127.0.0.1:3000` Node process behind `deploy/nginx/ensu.conf`) and `deploy/systemd/ensu-worker.service` run on a single 4 GB VPS with `EnvironmentFile=/etc/ensu/ensu.env` and `Environment=NODE_ENV=production`. `v6` replaces this generative routing with strict `APP_DEPLOYMENT_ENVIRONMENT` + `AI_ENVIRONMENT` isolation while retaining `@cf/baai/bge-m3` for RAG embeddings and `renderPdfViaCloudflareBrowserRun` for PDFs.
*   **Cloudflare Browser Run & Runtime:** `[Verified]` `apps/web/package.json` specifies `"engines": { "node": ">=26.0.0" }` (`@types/node: ^26.6.11`), supporting `AbortSignal.any(...)` and `AbortSignal.timeout(...)`. `packages/integrations/src/cloudflare-pdf/index.ts` exports `renderPdfViaCloudflareBrowserRun`, which posts `{ html, pdfOptions: { format: 'A4', printBackground: true } }` to `/browser-rendering/pdf` and buffers `await response.arrayBuffer()`. Official Cloudflare Browser Rendering docs confirm Workers Free allows `10 min/day` browser hours (`3` concurrent browser sessions), while Workers Paid allows `10 req/s` (`600/min`) on `/browser-rendering/pdf` REST Quick Actions (billed by duration) and `200` default concurrent browser sessions.
*   **PostgreSQL, PostGIS & `pgvector`:** `[Verified]` `docker/postgres/Dockerfile` uses `postgis/postgis:18-3.7` and installs `postgresql-18-pgvector`. `packages/db/src/schema/geo.ts` defines `regions` (no geometry column) and `transit_hubs` (`geom: geography(Point, 4326)`). `packages/db/drizzle/0002_rls_and_indexes.sql` defines `ai_knowledge_chunks_embedding_hnsw_idx` (`hnsw (embedding vector_cosine_ops)`) and `ai_knowledge_chunks_fts_gin_idx`. `packages/db/drizzle/0004_rls_remaining_tables.sql` enables `FORCE ROW LEVEL SECURITY` on `ai_threads`, `ai_messages`, `ai_tool_audit_logs`, `ai_escalations`, and `rate_limit_buckets` (**not** on `ai_daily_usage`).
*   **Ownership, Approval & Safety Constants:** `[Verified]` `evaluateThreadOwnership` and `claim_for_user` in `apps/web/src/routes/api/concierge.ts` (lines 76–97, 275–294); `ApprovalInterruptCard` in `apps/web/src/components/ai/ApprovalInterruptCard.tsx` (props: `toolCallId`, `toolName`, `input`, `onApprove`, `onDeny`, `isSubmitting`); `expansionWave` (`1..4` smallint in `packages/db/src/schema/geo.ts`, where Wave 1 = core West Sumatra + 1P Mentawai per PRD `ED-04`); `FAMILY_MAX_DRIVE_HOURS_PER_DAY = 4.5` in `packages/shared/src/index.ts`; and `ORANGUTAN_BIOSECURITY_PROTOCOL` (currently module-private `const` at line 30 of `packages/domain/src/ai-guardrails/validate-itinerary.ts`).
*   **Test & CI Baseline:** `[Verified]` `packages/integrations/package.json`, `packages/db/package.json`, and `apps/worker/package.json` currently lack `vitest` and `"test"` scripts; `packages/db/drizzle/meta/_journal.json` ends at `0008`; `.github/workflows/ci.yml` does not exist.

### Open Questions & Owner Approval Gates

1. **Cloudflare Browser Run Plan Tier & Streaming Behavior `[Assumption]`:** Unverified whether the project's Cloudflare account uses Workers Free (`10 min/day`) or Workers Paid (`10 req/s` on `/pdf`) and whether `/browser-rendering/pdf` streams `response.body` incrementally or buffers upstream; design supports `response.body` pass-through when non-null with a bounded `Uint8Array` fallback (`CONCIERGE_PDF_MAX_BYTES`), and requires Owner/Ops confirmation of account plan before production launch.
2. **pgvector Minor Version `[Assumption]`:** `docker/postgres/Dockerfile` installs `postgresql-18-pgvector` without pinning `>= 0.8.0`. Therefore, RAG retrieval does **not** assume `hnsw.iterative_scan` support and uses partial `approved` indexes + explicitly bounded Stage 2 candidate fallback (`LIMIT 500`).
3. **Authoritative Road-Routing Source Selection `[Requires Approval — Owner / Ops]`:** Choosing between **Option A** (an approved road-network routing API with West Sumatra coverage, attribution compliance, and budget) and **Option B** (curated `curated_route_corridors` DB table operationally reviewed by Travel Ops—recommended MVP default) requires Owner/Ops approval before Phase 4 implementation.
4. **Operational Quotas, Latency Targets, Provider Accounts, Privacy, Budgets & Failover `[Requires Approval — Owner / Ops / Editorial / Safety / Legal]`:** PDF timeout/size/stop/concurrency/daily caps, rate-limit policies, production Alibaba workspace ID / generic Singapore endpoint (`ALIBABA_BASE_URL`), Xiaomi MiMo billing plan and regional Singapore endpoint (`MIMO_BASE_URL`), provider credentials and quotas, provider token budgets, approved production failover behavior, OpenRouter `:free` / Alibaba / Xiaomi / Cloudflare privacy & ZDR terms, preview/staging profile binding (`APP_DEPLOYMENT_ENVIRONMENT=preview`), Cloudflare embedding & Browser Run PDF operating costs, p95 latency targets (`< 150 ms` state/catalog, `< 200 ms` RAG), and RAG TTLs require explicit sign-off before implementation.
5. **Retention & Deletion Windows `[Requires Approval — Product / Legal]`:** Unclaimed anonymous thread cleanup, authenticated transcript retention, and privileged administrative purge/anonymization of `ai_safety_acknowledgments` and `ai_approval_operations` require Product/Legal approval before implementation.
6. **Unverified Live Model Endpoint Capabilities `[Assumption]`:** OpenRouter web metadata indicates `nvidia/nemotron-3-ultra-550b-a55b` and `baidu/ernie-5.5-flash-preview` list `tools`, `tool_choice`, `response_format`, and `structured_outputs`, and Alibaba `qwen3.7-flash` and Xiaomi `mimo-v2.6-pro` document OpenAI-compatible `tools` and `response_format`; however, live endpoint parameter enforcement, streaming `tool_calls` chunking, and exact production rate/output caps have not been runtime-probed against live API keys. Under v6's tri-state capability model (`verified_supported | verified_unsupported | unknown`), unprobed capabilities default to `unknown` (treated as unavailable at runtime except where explicitly documented for probe-gated design) and remain `[Assumption]` until authorized `AI_LIVE_PROBE=1` verification.

## Critical User Journeys (CUJs)

### CUJ 1: Guided Itinerary Creation, Reload Recovery, and Cross-Device Claim

*   **Given**: An anonymous traveler browses a public page (`apps/web/src/routes/$locale._public.tsx`, optionally carrying a route `contextHint`) with an existing `ensu_ai_anon` cookie or no prior thread.
*   **When**: The traveler opens `ConciergeDrawer` in `Guided` mode (seeing `contextHint` as a non-locking suggestion), selects a destination from official `tourist_destinations` data, answers progressive and conditional steps, uses Back navigation to edit an earlier answer, reviews the preference summary, confirms itinerary generation (`expectedRevision >= 1`) into the `Plan` workspace, reloads the browser, and later signs in on the original device before opening the session on a second device.
*   **Then**: Guided steps mutate canonical `ai_planner_states` deterministically via `PATCH /api/concierge/planner-state` (initial creation allows omitted/`0` `expectedRevision`; subsequent edits require `expectedRevision >= 1`); confirming generation invokes `POST /api/concierge` (`action: 'generate_plan'`, `expectedRevision >= 1`) to assemble and validate the draft via `validateItineraryWithDb` and switch to the `Plan` workspace; reloading calls read-only `GET /api/concierge/thread` to restore the full transcript, guided progress, and `Plan` state; and signing in triggers explicit `POST /api/concierge/thread/claim` under `evaluateThreadOwnership` so the session is recoverable on the second device without GET side effects.

### CUJ 2: Long-Session Follow-Up Chat and Explicit Approval-Gated Booking

*   **Given**: A traveler has an active thread whose `ai_messages` history exceeds 30 messages and 24,000 characters.
*   **When**: The traveler switches to `Chat` mode to ask follow-up questions about an itinerary stop and explicitly asks to check availability and request a booking for a specific experience.
*   **Then**: The server constructs a bounded LLM context from `ai_planner_states`, a worker-compacted rolling summary of older turns, and recent completed messages without rejecting the request or mutating `ai_planner_states`; hybrid RAG cites provenance-backed chunks; `create_booking_request` (only on verified tool-capable primary models—never on `openrouter/free`) persists an `ai_approval_operations` row and transitions the turn to `'awaiting_approval'`; and confirming/denying `ApprovalInterruptCard` submits `action: 'approval_decision'` with `approvalOperationId`, `toolCallId`, `decision`, `decisionIdempotencyKey`, and `expectedLeaseGeneration` to execute or reject the server-persisted booking args idempotently.

### CUJ 3: Safety-Blocked / Unknown-Route / Expired-Data Handling and On-Demand Free PDF Export

*   **Given**: A traveler includes a destination or experience whose DB safety record is closed, frozen, missing, or expired, whose road-route estimate is `unknown`/`unavailable`/expired, or requests a free PDF export of a valid `Plan`.
*   **When**: `validateItineraryWithDb` evaluates the draft, or the traveler clicks Export PDF (`POST /api/concierge/pdf`).
*   **Then**: The validator blocks closed/frozen/missing/expired items and missing/expired road routes (never fabricating drive hours from `ST_Distance`), flags calendar-ineligible stops separately from safety closures, and surfaces manual confirmation protocols for unverified external operations (Pacu Jawi event operation, Syahbandar/BMKG clearance); for valid plans, `POST /api/concierge/pdf` enforces `rate_limit_buckets`, single-instance concurrency (`3`), and `ai_daily_usage` circuit breakers, escapes HTML, and delivers an A4 PDF with zero R2 persistence.

## Technical Plan (Architecture)

### 1. System Architecture & Data Flow

```mermaid
flowchart LR
  UI["ConciergeDrawer (Guided | Chat + Plan Workspace)"] -->|GET /thread (read-only)| API_T["GET /api/concierge/thread"]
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

### 2. Interaction Model (`Guided` + `Chat` + `Plan` Workspace) & Catalog vs. RAG Separation

*   **Drawer Modes (`apps/web/src/components/ai/ConciergeDrawer.tsx`):** Two primary conversation modes—**`Guided`** (default when `isGuidedConciergeEnabled()` is true and plan is incomplete) and **`Chat`** (free-form Q&A)—plus a **`Plan`** workspace tab rendering the active itinerary draft, safety notices, verified-vs-unverified labels, and PDF export.
*   **Existing vs. New Tools:**
    *   *Existing catalog tools (`packages/domain/src/ai-guardrails/tools-registry.ts`):* `search_destinations` (extended to `tourist_destinations` + `regions`/`transit_hubs`), `search_experiences`, `search_itinerary_products`, `get_product_details`.
    *   *Existing operational/booking tools:* `validate_itinerary` (upgraded to server-side `validateItineraryWithDb`), `calculate_route` (upgraded to `RoadRoutingProvider`), `calculate_trip_budget`, `get_supplier_information`, `request_human_assistance`, `check_product_availability` (explicit intent only), `create_booking_request` (explicit intent + durable `ai_approval_operations` + `ApprovalInterruptCard` only).
    *   *New retrieval tool:* `search_knowledge` (approved descriptive knowledge only; never authoritative for IDs, prices, or availability).
    *   *Updated PDF tool:* `generate_itinerary_pdf` (points to free on-demand `POST /api/concierge/pdf` while keeping paid Ready-Made `itinerary_products` separate).
*   **Non-Locking `contextHint`:** `apps/web/src/routes/$locale._public.tsx` derives `contextHint` from route match/params and passes it to `<ConciergeDrawer />` as a dismissible starting suggestion.
*   **Guided Step Flow:** (1) Destination (`tourist_destinations` + `'open_to_suggestions'`), (2) Duration (`GUIDED_DURATION_TIERS`), (3) Travel Interests (`travel_interests`), (4) Travel Style (`TRAVEL_STYLES`), (5) Companions, (6) Budget (`BUDGET_TIERS`), (7) Conditional Questions, (8) Preference Review & Generate (`PATCH /api/concierge/planner-state` + `POST /api/concierge` with `action: 'generate_plan'` & `expectedRevision >= 1` -> switches UI to `Plan` workspace).

### 3. Durable Turn Persistence, Approval Continuation Identity, Fenced Leases & Read-Only Hydration `[Proposed]`

*   **Single Assistant Lease Row per Attempt (`partsJson`):** Each new turn persists **one canonical `user` row** (`role = 'user'`, immutable `payloadSha256`) and **one `assistant` row per attempt** (`role = 'assistant'`, `leaseGeneration = 1, 2, ...`) storing ordered scrubbed text blocks, tool-call invocations, and tool results in `partsJson`.
*   **Atomic First-Turn Initialization & Deterministic Lock Order:** Every claim, retry, takeover, booking revalidation, and terminal write ensures `ai_threads` exists (`INSERT ... ON CONFLICT DO NOTHING` + `evaluateThreadOwnership`), then locks in one deterministic order: **(1) canonical `user` row (`FOR UPDATE`)**, then **(2) latest `assistant` lease row (`ORDER BY lease_generation DESC LIMIT 1 FOR UPDATE`)**, and for approval continuations **(3) `ai_approval_operations` row (`FOR UPDATE`)**. Because `SELECT ... FOR UPDATE` cannot lock a non-existent row, step (1) always executes `INSERT ... ON CONFLICT ... DO NOTHING` on `(thread_id, turn_id)` first so all contenders serialize before reading or creating `lease_generation = 1`, and the transaction commits *before* opening the LLM/SSE stream.
*   **Durable Approval Continuation (`ai_approval_operations`):**
    1. When `create_booking_request` triggers `ApprovalInterruptCard`, the server validates the tool arguments via Zod, persists an `ai_approval_operations` row (`id = approvalOperationId`, `threadId`, `turnId`, `assistantMessageId`, `leaseGeneration`, `toolCallId`, `toolName`, `canonicalArgsJson`, `status = 'pending'`, `expiresAt = clock_timestamp() + interval '15 minutes'`), and transitions the active assistant lease row to `'awaiting_approval'` before emitting `@tanstack/ai`'s `RUN_FINISHED` (`finishReason: 'interrupt'`) with the approval continuation descriptor.
    2. When the traveler clicks Approve or Reject on `ApprovalInterruptCard`, `ConciergeDrawer` submits `POST /api/concierge` with `action: 'approval_decision'` and `{ approvalOperationId, toolCallId, decision: 'approved' | 'rejected', decisionIdempotencyKey, expectedLeaseGeneration }`—**never** modifying the canonical `user` message or its `payloadSha256`, and **never** supplying authoritative booking arguments from the browser.
    3. The server locks `(user row) -> (latest assistant lease row) -> (ai_approval_operations row)` in deterministic order, verifies ownership, `expectedLeaseGeneration`, and `expiresAt > clock_timestamp()` **after** acquiring locks:
       * **Idempotent replay (terminal completion only):** If `approvalOp.decisionIdempotencyKey === $decisionIdempotencyKey && approvalOp.status === 'rejected'`, or `approvalOp.status === 'approved' && approvalOp.resultingAuditLogId IS NOT NULL`, return the committed outcome idempotently without re-executing the booking. If `approvalOp.status === 'approved' && approvalOp.resultingAuditLogId IS NULL`: return `409 TURN_IN_PROGRESS` while continuation lease `G+1` is active (`'pending'` and `lease_expires_at > clock_timestamp()`), or deterministically recover `createBookingRequestCore` on `G+1` if the prior continuation lease `'failed'` or expired.
       * **Conflicting decision (`status IN ('approved', 'rejected')` with different decision/key):** returns `409 APPROVAL_DECISION_CONFLICT`.
       * **Expired (`status = 'expired'` or `expiresAt <= clock_timestamp()`):** atomically marks `approvalOp.status = 'expired'` and transitions `latestAssistant` `'awaiting_approval'` -> `'failed'`, then returns `410 APPROVAL_EXPIRED`. Lease expiry or takeover can **never** revive an `'expired'` or `'rejected'` approval.
       * **Rejected:** records `ai_tool_audit_logs` (`executionStatus: 'REJECTED'`), marks the `'awaiting_approval'` lease `'completed'` with a cancellation summary, and returns SSE `RUN_FINISHED`.
       * **Approved:** marks the `'awaiting_approval'` lease `'completed'`, creates continuation `lease_generation = latest + 1` (`status = 'pending'`, `contentScrubbed: ''`), commits Tx 1, and executes `createBookingRequestCore` (Tx 2) solely from `approvalOp.canonicalArgsJson` while revalidating the active lease + `approvalOp.status === 'approved'` `FOR UPDATE` inside Tx 2, linking `resultingAuditLogId`, and finalizing `G+1` to `'completed'` (`TOOL_CALL_RESULT` + booking summary `TEXT_MESSAGE_*` + `RUN_FINISHED`) or `'failed'` (`RUN_ERROR`) on error.
*   **Read-Only Hydration (`GET /api/concierge/thread`) & Explicit Claim (`POST /api/concierge/thread/claim`):**
    *   `GET /api/concierge/thread` is **strictly read-only** (`Cache-Control: no-store, private`), performs **zero** `INSERT`/`UPDATE` mutations, and never executes `claim_for_user`—eliminating browser prefetch, crawler, or `<Link prefetch>` side effects. It selects the most recently active thread (`ORDER BY updated_at DESC, id DESC LIMIT 1`), filters out `'aborted'`/superseded lease attempts from `messages`, and returns `pendingApprovalOperations` so `ApprovalInterruptCard` re-hydrates on reload.
    *   If a signed-in user has an unclaimed `ensu_ai_anon` thread matching their cookie with activity newer than their latest authenticated thread, `GET /api/concierge/thread` returns `claimableAnonymousThreadId` alongside their current `plannerState`/`messages`.
    *   `ConciergeDrawer` invokes explicit `POST /api/concierge/thread/claim` (`{ threadId: claimableAnonymousThreadId }`) after user-session hydration and re-fetches `GET /api/concierge/thread` (or `POST /api/concierge` claims it atomically in its mutation transaction under `FOR UPDATE` + `WHERE user_id IS NULL`).

### 4. Three-Way State Separation & Worker Compaction `[Proposed]`

*   **1. Persistent Transcript (`ai_messages`):** Complete, recoverable conversation history without truncation.
*   **2. Canonical Planner State (`ai_planner_states`):** One row per thread (`threadId` unique FK) with `schemaVersion`, optimistic-locking `revision` (`409 PLANNER_REVISION_CONFLICT` on stale `expectedRevision`), `activeMode`, `currentStep`, `preferencesJson`, `draftItineraryJson`, `validationResultJson`, and `planHash`.
*   **3. Bounded LLM Context & Async `apps/worker` Compaction:** `POST /api/concierge` builds a per-model (`AiModelRegistryEntry.tokenBudget`) context from system safety rules, `ai_planner_states`, `ai_threads.summaryText`, and recent `status = 'completed'` turns (keeping tool-call/result pairs atomic). When uncompacted completed turns exceed `12`, `POST /api/concierge` enqueues `WORKER_QUEUES.AI_THREAD_COMPACT` (`apps/worker/src/jobs/ai-thread-compact.ts`, `singletonKey: "ai-compact:${threadId}"`), updating `summaryText` with CAS (`WHERE summary_up_to_message_id IS NOT DISTINCT FROM $expectedCursor`).

### 5. Destinations, Taxonomies, Road Routing, RLS & Three-Layer Verification `[Proposed]`

*   **Domain Entities:** `tourist_destinations` (FKs to `regions.id` and `transit_hubs.id`, `expansionWave` `1..4`, `requiresHMinus1`, `safetyStatus`, `safetyRequiresAck`, `safetySource`, `safetyVerifiedAt`, `safetyExpiresAt`, `safetyRecordVersion`), `travel_interests`, `destination_interests`, `experience_interests`, `curated_route_corridors` (if Option B road routing is approved), and typed `TRAVEL_STYLES` / `BUDGET_TIERS` in `@encounter/shared`.
*   **RLS & Role Boundaries:** Extend `withTenantContext` (`packages/db/src/index.ts`) with `visitorSessionHash?: string | null` setting `app.current_visitor_session_hash`. Every `traveler_own` policy requires `app.actor_role = 'traveler'` and non-empty `app.current_user_id`; every `anonymous_own` policy requires `app.actor_role = 'anonymous'` and non-empty `app.current_visitor_session_hash`. `ai_threads` adds `traveler_claim_anon_select` (`FOR SELECT`) and `traveler_claim_anon` (`FOR UPDATE`). `ai_approval_operations` enforces `FORCE ROW LEVEL SECURITY` scoped to owning `traveler`/`anonymous` session and `staff_worker_all`. Migration `0009` **newly enables** `ENABLE` + `FORCE ROW LEVEL SECURITY` on `ai_daily_usage` with `ai_usage_definer` (`NOLOGIN`, `NOSUPERUSER`, `NOBYPASSRLS`) and hardened `SECURITY DEFINER` RPCs. `tourist_destinations` and `experiences` use trigger `manage_safety_record_version()` to auto-increment `safetyRecordVersion`. `ai_safety_acknowledgments` allows `SELECT` and `INSERT` only for thread-owning `traveler` or `anonymous` sessions (`SELECT`-only for staff), with `ON DELETE RESTRICT` on `thread_id`.
*   **Three-Layer Verification Split (`validateItineraryWithDb`):** Separates DB safety status & authoritative `RoadRoutingProvider` estimates (fail-closed on `NULL`, `unknown`, `unavailable`, or expired timestamps), operational eligibility/clearances (Pacu Jawi non-Saturday `operational_ineligible` vs. Saturday `unverified_external_ops`; Mentawai H-1 Padang buffer + Syahbandar/BMKG; `FAMILY_MAX_DRIVE_HOURS_PER_DAY = 4.5` evaluated in `Asia/Jakarta` excluding ferry/boat/waiting/transfer time; Orangutan biosecurity), and explicit-intent product availability.

### 6. Hybrid RAG & Bounded Candidate Fallback `[Proposed]`

*   **Ingestion (`apps/worker/src/jobs/rag-sync.ts`):** Indexes `tourist_destinations`, `experiences`, `itinerary_products`, and `safety_policy` (`packages/domain/src/safety/policies.ts`) using `@cf/baai/bge-m3`, keying versioned chunks by `(locale, source_type, source_id, chunk_index, source_content_hash)` so `'approved'` chunks remain live while new hashes are reviewed as `'draft'`.
*   **Retrieval (`search_knowledge`):** Uses partial `approved` HNSW/GIN indexes (`WHERE approval_status = 'approved'`) in **Stage 1** (`limit * 8`, capped at `80`), and if fewer than `limit` eligible chunks remain, executes **Stage 2: Bounded Candidate Fallback** (`MATERIALIZED` CTE over approved, locale-matched, non-expired chunks ordered deterministically by `(content_verified_at DESC, id ASC) LIMIT 500`, `150ms` query budget), returning explicit `{ retrievalMode, candidatePoolCapped, evidenceGap }` metadata without claiming exhaustive scan completeness past `500` approved chunks per locale.

### 7. On-Demand Free PDF Streaming & Single-Instance Concurrency `[Proposed]`

*   **Delivery (`packages/integrations/src/cloudflare-pdf/index.ts`):** `renderPdfViaCloudflareBrowserRun` accepts `signal?: AbortSignal` and safely composes only defined signals (`AbortSignal.any(...)`).
*   **Endpoint (`POST /api/concierge/pdf`):** Validates ownership, `RATE_LIMIT_POLICIES`, loads `ai_planner_states`, reruns `validateItineraryWithDb`, verifies `ai_safety_acknowledgments` by RLS-enforced `threadId` + server-computed `planHash`/`plannerRevision`, builds strictly self-contained HTML (inline CSS, zero external URLs, full HTML escaping), acquires the **single-instance-guarded** semaphore (`CONCIERGE_PDF_MAX_CONCURRENT_PER_INSTANCE = 3`, requiring `CONCIERGE_PDF_ALLOW_MULTI_INSTANCE='false'` and `CONCIERGE_PDF_MAX_INSTANCES=1`), checks `ai_daily_usage` circuit-breaker RPC, and returns `application/pdf` (`Cache-Control: no-store`, `Content-Disposition: inline; filename="itinerary-plan.pdf"`).

### 8. Acceptance Criteria & Verification Matrix

*   **Catalog vs. RAG:** LLM tools resolve IDs and IDR prices solely from PostgreSQL catalog queries; `search_knowledge` supplies approved descriptive guidance with provenance.
*   **RLS, Claiming & RPC Isolation:** `app_runtime` integration tests under `FORCE ROW LEVEL SECURITY` verify `traveler_own`, `anonymous_own`, `traveler_claim_anon_select` + `traveler_claim_anon`, `ai_approval_operations`, immutable `ai_safety_acknowledgments`, and `ai_usage_definer` UTC-date-scoped RPCs; `GET /api/concierge/thread` performs zero DB writes under prefetch/hydration; `POST /api/concierge/thread/claim` handles concurrent claim races atomically.
*   **First-Turn Lock, Approval Continuation & Booking Idempotency:** Concurrent first-turn requests serialize on canonical `user` row `FOR UPDATE`; `ai_approval_operations` enforces stable operation identity, duplicate-click idempotency, `409 APPROVAL_DECISION_CONFLICT` on approve-vs-reject races, `410 APPROVAL_EXPIRED` on expired approvals, immutable `user.payloadSha256`, and server-canonical booking args; committed `create_booking_request` results in `ai_tool_audit_logs` are never duplicated on recovery; DB failure at finalization emits `RUN_ERROR`.
*   **Planner Optimistic Concurrency:** `PATCH /api/concierge/planner-state` (existing state) and `POST /api/concierge` (`generate_plan`, `refine_plan`) require `expectedRevision >= 1` (`400 EXPECTED_REVISION_REQUIRED`), increment `revision` once on canonical mutation, return `409 PLANNER_REVISION_CONFLICT` on stale updates, and keep acknowledgment-only updates revision-neutral while binding to `(planHash, plannerRevision)`.
*   **Safety Fail-Closed & Authoritative Road Routing:** `NULL` or expired `safetyVerifiedAt`/`safetyExpiresAt` fails closed (`unknown_or_expired`); `RoadRoutingProvider` rejects client/LLM drive times and missing/expired route estimates (`unknown`/`unavailable`—never straight-line `ST_Distance`), separates ferry/waiting time from driving time, and enforces `FAMILY_MAX_DRIVE_HOURS_PER_DAY = 4.5` in `Asia/Jakarta`.
*   **RAG & PDF Concurrency:** Stage 1 partial indexes + Stage 2 bounded (`LIMIT 500`) fallback handles sparse/stale/locale-filtered corpora and query timeouts deterministically without false exact-scan claims; PDF export enforces single-instance guard (`CONCIERGE_PDF_MAX_INSTANCES=1`), semaphore saturation (`503 PDF_CONCURRENCY_BUSY`), cancellation, crash cleanup, and `ai_daily_usage` circuit breaker.
*   **AI Provider Isolation, Dynamic Fallback Safety, Privacy & Tri-State Capabilities (`packages/integrations/src/ai-router/index.test.ts` & `apps/web/src/routes/api/concierge.test.ts`):**
    *   *Deployment Guard & Development Isolation (1–12):* (1) `APP_DEPLOYMENT_ENVIRONMENT=production` fails closed if `AI_ENVIRONMENT !== 'production'` or OpenRouter is configured; (2) `AI_ENVIRONMENT=development` (`local`) selects only OpenRouter; (3) `concierge` -> `nvidia/nemotron-3-ultra-550b-a55b:free`; (4) `advanced` -> `baidu/ernie-5.5-flash-preview:free`; (5) `openrouter/free` fallback triggers for `concierge` conversational text-only at Step 0 (zero tools, zero booking/planner mutation, never `advanced`, never tool-required operations); (6) paid OpenRouter model ID rejected; (7) Alibaba and Xiaomi adapters never registered even if env keys exist; (8) Cloudflare generative AI never invoked; (9) `CapabilityStatus` tri-state (`verified_supported` only grants capability; `unknown` and `verified_unsupported` strip/disable params); (10) `OPENROUTER_REQUIRE_ZDR` defaults `'false'` and never authorizes Class 4 real traveler data even when `'true'`; (11) sentinel Class 4/5 fixtures blocked before provider calls; (12) OpenRouter account RPD exhaustion (`429`) halts retries/fallback immediately via `rate_limit_buckets`.
    *   *Production Isolation & Endpoint Security (13–20):* (13) `AI_ENVIRONMENT=production` selects direct adapters; (14) `concierge` -> Alibaba `qwen3.7-flash`; (15) `advanced` -> Xiaomi `mimo-v2.6-pro`; (16) OpenRouter and `:free` / `openrouter/free` rejected; (17) substring-spoofed hostnames, HTTP, embedded credentials, wrong base paths, and `token-plan-cn.xiaomimimo.com` rejected; (18) Alibaba/Xiaomi failures follow only approved 5-gate same-env failover policy or return `503`; (19) credentials remain server-only; (20) `NODE_ENV` never overrides `AI_ENVIRONMENT`.
    *   *Cross-Cutting, CI & Manual Live Probe Separation (21–28):* (21) `stream: false` when `tools.length > 0 && capabilities.streamingToolCalls !== 'verified_supported'`; (22) deterministic server-side `concierge` vs `advanced` selection fixed for entire turn; (23) Zod validation + bounded single-turn repair before `ai_planner_states` persistence, with `<think>` suppression; (24) `onBeforeToolCall` middleware rejects unallowlisted/malformed tool calls and blocks all tools on `fallback` route; (25) `ai_approval_operations` prevents duplicate bookings on interrupted streams; (26) Step-0-only fallback never switches providers after content or tool execution; (27) resolved provider/model recorded in `ai_messages.modelProvider` and `openrouter/free` output tagged as fallback; (28) CI (`APP_DEPLOYMENT_ENVIRONMENT=ci`, `AI_ENVIRONMENT=test`) uses mocked adapters only, while manual `AI_LIVE_PROBE=1` runs synthetic-only checks with capability downgrade on failure and 30-day expiry.

### 9. Mapping to Original Product Brief Design Questions

Baseline requirements map to [encounter-sumatra-mvp-marketplace.md](file:///D:/Website/Projects/EncounterSumatra/platform-ensu/docs/designs/encounter-sumatra-mvp-marketplace.md) (`ED-01`–`ED-10`, `OP-01`–`OP-14`). All 25 planner design questions are addressed across Tech Plan §§2–7 and Detailed Implementation Plan §§1–12.

## Risks & Mitigations

| Risk | Impact | Mitigation |
| :--- | :--- | :--- |
| **Dynamic `openrouter/free` selects weak/unexpected model** | Uncontrolled tool execution or invalid itinerary mutation | `openrouter/free` is strictly text-only (`tools: []`, `onBeforeToolCall` hard-block, `concierge` chat-only); tool-required/planner turns fail closed with `503`. |
| **Approval race, duplicate click, or expired-approval revival** | Double booking or bypassing traveler denial | Durable `ai_approval_operations` locked `FOR UPDATE` after user/lease locks, `decisionIdempotencyKey`, `expectedLeaseGeneration`, post-lock `clock_timestamp()` expiry, terminal `'rejected'`/`'expired'`. |
| **Concurrent tab/generate/refine overwrite** | Silent loss of traveler edits or safety state | Mandatory `expectedRevision >= 1` on all existing `ai_planner_states` mutations (`409 PLANNER_REVISION_CONFLICT`); acknowledgments bind to `(planHash, plannerRevision)`. |
| **Unverified `ST_Distance` or LLM drive-time hallucination** | Unsafe family driving schedules (`> 4.5h/day`) | `RoadRoutingProvider` requires authoritative road-corridor/routing data; missing/expired estimates return `unknown`/`unavailable` and fail closed. |
| **GET prefetch claiming anonymous threads** | Unintended session capture or broken reload | `GET /api/concierge/thread` is strictly read-only (`Cache-Control: no-store`); claiming happens via explicit `POST /api/concierge/thread/claim`. |
| **PDF multi-instance bypass of local semaphore** | Exceeding Cloudflare account concurrency/rate limits | `CONCIERGE_PDF_MAX_INSTANCES=1` deployment guard on Option A; scaling to `> 1` instance requires Option B PostgreSQL `pdf_concurrency_leases`. |

## Alternatives Considered

*   **Alternative A (Standalone Chatbot App):** Rejected because platform scope requires extending `ConciergeDrawer.tsx` and `/api/concierge`.
*   **Alternative B (`response.model` Post-Check for `openrouter/free` Tools):** Rejected because `@tanstack/ai` executes server tools before the caller inspects `response.model`; text-only `tools: []` + `onBeforeToolCall` hard-block guarantees zero unverified side effects.
*   **Alternative C (`ST_Distance / 35 * 1.35` Heuristic):** Rejected because straight-line geometry does not reflect West Sumatra mountain/coastal road networks.
*   **Alternative D (Claiming Exhaustive Exact Scan over `LIMIT 500`):** Rejected because `LIMIT 500` caps the pool; Stage 2 is explicitly documented as a deterministic bounded candidate fallback with `candidatePoolCapped` metadata.
*   **Alternative E (Dedicated `/api/concierge/approve` Route vs. `POST /api/concierge`):** Retained `POST /api/concierge` with explicit `action: 'approval_decision'` + `ai_approval_operations` so turn-lease serialization, SSE streaming, and ownership stay in one unified turn handler without breaking `useChat` integration.

--------------------------------------------------------------------------------

## Non-Functional Requirements

### Security & Privacy

*   **Isolation & Least Privilege:** User-owned AI tables (`ai_threads`, `ai_messages`, `ai_approval_operations`, `ai_planner_states`, `ai_tool_audit_logs`, `ai_safety_acknowledgments`) enforce `FORCE ROW LEVEL SECURITY` scoped to `app.actor_role`, `app.current_user_id`, and `app.current_visitor_session_hash`. `ai_daily_usage` is metered solely via `SECURITY DEFINER` RPCs owned by `ai_usage_definer`.
*   **Data Minimization, PII & Synthetic-Only Dev:** Bidirectional PII scrubbing (`scrubPiiText` / `scrubAiStream` / `scrubJsonValue`) runs before LLM calls, `ai_messages` writes, and `ai_tool_audit_logs` writes. **`AI_ENVIRONMENT=development` (OpenRouter Free) is strictly synthetic/de-identified-only (Classes 1–3) regardless of `OPENROUTER_REQUIRE_ZDR`.**
*   **Session Cookies & PDF Handling:** `ensu_ai_anon` remains HMAC-SHA256 signed (`signVisitorToken` signs `visitorId` `[Verified]`, `hashVisitorId` hashes `'hash:' + visitorId` `[Verified]`), `HttpOnly`, `SameSite=Lax`, `Max-Age=2592000`, adding `Secure` in production (`[Proposed]`). Free PDF HTML templates are self-contained with HTML escaping, and `POST /api/concierge/pdf` returns `Cache-Control: no-store`.
*   **Retention & Deletion `[Requires Approval — Product / Legal]`:** `ai_safety_acknowledgments` is `SELECT`/`INSERT`-only with `ON DELETE RESTRICT` on `thread_id`. Exact retention windows for anonymous threads, transcripts, and `ai_approval_operations` require Product/Legal approval.

### Performance & Scalability

*   **Guided UI & State Updates:** `Guided` steps execute client-side without LLM calls; `PATCH /api/concierge/planner-state` and catalog lookups run indexed PostgreSQL operations (target p95 `< 150 ms`, `[Requires Approval — Ops]`).
*   **LLM Context & Token Estimation:** Retain `MAX_REQUEST_BYTES = 64 KB` and `24,000`-char turn safeguard while bounding server-constructed context per `(provider, modelId)` (`AiModelRegistryEntry.tokenBudget`) using an approximate heuristic + 15% safety margin.
*   **Hybrid RAG & PDF Caps:** Stage 1 partial HNSW/GIN retrieval + Stage 2 bounded `500`-row fallback (`150ms` query timeout, target p95 `< 200 ms`, `[Requires Approval — Ops]`); `POST /api/concierge/pdf` enforces stop/HTML/byte caps, `AbortSignal.any`, single-instance concurrency (`3`), and global daily caps.

### Reliability & Resilience

*   **Provider Failover & SSE Disconnect:** `packages/integrations/src/ai-router/index.ts` enforces strict `APP_DEPLOYMENT_ENVIRONMENT` + `AI_ENVIRONMENT` isolation (`development` -> OpenRouter free-only with `concierge` conversational text-only `openrouter/free` Step-0 fallback; `production` -> direct Alibaba `qwen3.7-flash` / Xiaomi `mimo-v2.6-pro` with approved 5-gate same-env failover only). Transient 429/5xx failures use router-owned bounded exponential backoff + jitter (`maxRetries: 0` in adapter/SDK), circuit breakers, immediate halt on OpenRouter account RPD exhaustion, and `503 AI_PROVIDER_UNAVAILABLE` when all permitted routes fail.
*   **DB Outage & PDF Degradation:** DB unavailability during terminal persistence emits `RUN_ERROR` (`PERSISTENCE_UNAVAILABLE`) and never `RUN_FINISHED`. If Browser Run or its circuit breaker fails, `Plan` workspace remains usable as HTML/JSON; `ai_approval_operations` + `ai_tool_audit_logs.idempotencyKey` guarantee committed bookings are never duplicated on retry.

### Accessibility, Internationalization, Observability & Rollout

*   **Accessibility:** `aria-expanded`, `aria-label`, `<aside>` landmarks, WCAG AA contrast, focus trap/return, `aria-live="polite"`, `prefers-reduced-motion`, and `>= 44x44px` mobile touch targets.
*   **Localization & Timezone:** `$locale` (`en` default at `/`, `id` via `/id`), fallback to `en`, and all operational/date-only rules evaluated in `Asia/Jakarta` (WIB, UTC+7).
*   **Observability:** Scrubbed telemetry for `AI_ENVIRONMENT`, route (`concierge`/`advanced`/`fallback`), provider, resolved `modelId` (persisted to `ai_messages.modelProvider`), fallback flag, latency, estimated tokens, SSE outcomes, `ai_approval_operations` / `ai_tool_audit_logs` hits, RAG `retrievalMode` / `candidatePoolCapped` / `evidenceGap`, and PDF duration/429/circuit-breaker trips.
*   **Rollout & Rollback:** Additive DB migrations -> `apps/worker` -> API routes -> frontend UI. `CONCIERGE_GUIDED_ENABLED` enforces Guided/PDF availability server-side; disabling it returns `403 GUIDED_CONCIERGE_DISABLED` on `/planner-state`, `/pdf`, `generate_plan`, and `refine_plan`, while `GET /api/concierge/thread` continues hydrating free-form `Chat`.

--------------------------------------------------------------------------------

## AI Provider Architecture — Development Free-Only and Production Multi-Provider Isolation

`[Proposed]` All generative AI routing for AI Concierge retains `packages/integrations/src/ai-router/index.ts` as the single integration point, replacing the legacy Cloudflare-primary / cross-provider failover design with a startup-validated, `APP_DEPLOYMENT_ENVIRONMENT` + `AI_ENVIRONMENT`-isolated router backed by `@tanstack/ai-openai@1.2.0` (`openaiCompatible` / `openaiCompatibleText`, targeting `{baseURL}/chat/completions`).

```text
                    APP_DEPLOYMENT_ENVIRONMENT (local | preview | ci | production)
                                                 +
                          AI_ENVIRONMENT (development | production | test)
                                                 |
                        +------------------------+------------------------+
                        |                        |                        |
                   development               production                 test
                  (local/preview)           (production)             (ci/local)
                        |                        |                        |
             OpenRouter Free-Only      Direct Provider APIs      Mocked Test Adapters
            (openrouter.ai/api/v1)   (Never routes via OpenRouter) (Zero live network)
                        |                        |
           +------------+------------+      +----+----+
           |            |            |      |         |
       concierge     advanced    fallback concierge  advanced
     Nemotron 3     ERNIE 5.5   openrouter Alibaba   Xiaomi
     Ultra :free   Flash :free    /free   qwen3.7   mimo-v2.6
                                (concierge -flash     -pro
                                 TEXT-ONLY
                                 no tools)
```

### 1. Trusted Deployment Environment Guard (`APP_DEPLOYMENT_ENVIRONMENT`) & Startup Snapshot

*   **Two-Key Defense Against Deployment Misconfiguration:**
    *   `AI_ENVIRONMENT` (`'development' | 'production' | 'test'`) remains the sole selector for which AI provider profile is registered and invoked. `NODE_ENV` is **completely ignored** by `ai-router` and must never select or replace `AI_ENVIRONMENT`.
    *   `APP_DEPLOYMENT_ENVIRONMENT` (`'local' | 'preview' | 'ci' | 'production'`) is a **trusted server-side deployment guard**—**not** a replacement provider selector. `[Proposed]` On production VPS hosts (`deploy/systemd/ensu-web.service`, `deploy/systemd/ensu-worker.service`), `Environment=APP_DEPLOYMENT_ENVIRONMENT=production` will be pinned directly inside each systemd unit **after** `EnvironmentFile=/etc/ensu/ensu.env`, so even if a `.env` containing `AI_ENVIRONMENT=development` were accidentally deployed, the process fails closed at startup.

| Trusted Deployment Target (`APP_DEPLOYMENT_ENVIRONMENT`) | Allowed `AI_ENVIRONMENT` | Registered Providers | Fail-Closed Invariant |
| :--- | :--- | :--- | :--- |
| `local` | `development` (or `test` during local unit tests) | OpenRouter `:free` only (or `mock` under `test`) | Rejects Alibaba/Xiaomi registration; fails if `AI_ENVIRONMENT=production` |
| `ci` | `test` **only** | `mock` adapters **only** | Fails closed on `development` or `production`; zero live network calls |
| `preview` | Explicitly approved profile (`development` with `PREVIEW_SYNTHETIC_DB_ONLY=true` only, or `production` `[Requires Approval — Owner/Ops]`) | Matches approved `AI_ENVIRONMENT` | Fails closed if `AI_ENVIRONMENT` is missing, or if `AI_ENVIRONMENT=development` without `PREVIEW_SYNTHETIC_DB_ONLY=true` |
| `production` | `production` **only** | Direct Alibaba & Xiaomi **only** | Fails closed if `AI_ENVIRONMENT !== 'production'` or OpenRouter is configured |

*   **Startup Snapshot & Non-Overridability:**
    1. `initializeAiRouterConfig(env?)` runs **once at process startup**, validates `APP_DEPLOYMENT_ENVIRONMENT` + `AI_ENVIRONMENT` + endpoints + models + keys, and freezes an immutable `ValidatedAiRouterConfig` snapshot (`Object.freeze`).
    2. Browser requests, URL params, `forwardedProps`, and LLM outputs can **never** set or override `APP_DEPLOYMENT_ENVIRONMENT`, `AI_ENVIRONMENT`, `provider`, `baseURL`, or `modelId`.
    3. Missing or contradictory `APP_DEPLOYMENT_ENVIRONMENT` / `AI_ENVIRONMENT` / legacy `AI_MODE` throws `AiRouterConfigError` (`500` startup failure / `503 AI_PROVIDER_UNAVAILABLE` if resolved via DI).
    4. Automated tests use explicit `env` and `mockAdapter` injection seams on `validateAiRouterConfig(env)` and `resolveAiTextAdapter(input)`—**never** mutating global `process.env`.

### 2. Provider Privacy and Data Classification

**Strict Default Rule: OpenRouter Free development (`AI_ENVIRONMENT=development`) remains synthetic/de-identified-only (Classes 1–3), regardless of the value of `OPENROUTER_REQUIRE_ZDR`.**

*   **`OPENROUTER_REQUIRE_ZDR=true` Is Not Data Authorization:**
    *   OpenRouter's gateway applies zero prompt/completion logging by default unless opt-in prompt logging is enabled `[Verified via OpenRouter docs]`, but `:free` requests route to third-party upstream providers whose retention/training terms vary and are **not guaranteed** to support ZDR or `data_collection: 'deny'`.
    *   `OPENROUTER_REQUIRE_ZDR` defaults to `'false'` for local synthetic development. Setting `OPENROUTER_REQUIRE_ZDR='true'` injects `provider: { data_collection: 'deny', zdr: true, allow_fallbacks: false, require_parameters: true }` via `wrapFetch` (failing closed with `503` if zero free providers match), **but does not authorize sending Class 4 real traveler data, does not establish an upstream DPA, and cannot override the development data-classification policy**.
    *   Development OpenRouter Free requests may include only public catalog data, fabricated/synthetic traveler profiles, synthetic itinerary examples, and non-identifying operational aggregates—**never** real customer transcripts, names, emails, phones, personal preference histories, real booking details, confidential supplier info, auth secrets, or payment/identity data (and PII scrubbing is never treated as permission to submit real customer data).
*   **Production & Non-Generative Provider Privacy Baseline (Separate Policies):**
    *   *Alibaba Cloud Model Studio (`ap-southeast-1` Singapore):* Prompts/responses are never used to train models; default API retention is up to 30 days; workspace-level ZDR is configurable in Singapore `[Verified via Alibaba Cloud docs]`. Production requires workspace ZDR & DPA verification `[Requires Approval — Owner / Legal / Ops]`.
    *   *Xiaomi MiMo:* Xiaomi acts as Data Processor and routes non-Mainland services to Singapore/Europe clusters (`token-plan-sgp`) `[Verified via Xiaomi MiMo docs]`. Model-training opt-out and DPA/retention terms for `mimo-v2.6-pro` require confirmation `[Requires Approval — Owner / Legal]`.
    *   *Cloudflare Workers AI (`@cf/baai/bge-m3`) & Browser Rendering (`/pdf`):* Enforce **zero data retention** of inputs/outputs and **never train models on customer content** on standard execution `[Verified via Cloudflare docs]`. **Note:** Live Cloudflare embeddings and Browser Run PDF calls are **not zero-cost** in development if invoked against real Cloudflare accounts.

| Data Class | Description | OpenRouter Free (`dev`) | Alibaba SG / Xiaomi (`prod`) | Cloudflare `bge-m3` (`rag-sync`) | Cloudflare Browser Run (`/pdf`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1. Public catalog** | `tourist_destinations`, public `experiences`, `travel_interests`, safety policies | Allowed | Allowed | Allowed (sole input to `rag-sync`) | Allowed |
| **2. Synthetic dev data** | Fabricated prompts, synthetic itineraries, test fixtures | Allowed (primary dev input) | N/A (`test` uses mocks) | Allowed in manual test | Allowed in manual test |
| **3. Non-sensitive ops** | De-identified route drive hours, WIB calendar checks, aggregate counts | Allowed (de-identified) | Allowed | Forbidden (not indexed) | Allowed (in itinerary draft) |
| **4. Personal traveler data** | Names, emails, phones, personal preferences, real transcripts | **Strictly Forbidden** (even if `OPENROUTER_REQUIRE_ZDR=true`) | Allowed only after Legal/Ops ZDR & DPA sign-off `[Requires Approval]` | **Forbidden** (`rag-sync` indexes catalog only) | Allowed for authenticated/owning session PDF (`Cache-Control: no-store`, zero R2 storage) `[Requires Approval — Privacy/Ops]` |
| **5. Sensitive / confidential** | Passports/IDs, payment/card data, auth tokens, supplier confidential contracts | **Strictly Forbidden** (scrubbed/blocked pre-LLM) | **Strictly Forbidden** (never sent to LLMs) | **Strictly Forbidden** | **Strictly Forbidden** |

### 3. Exact Provider Endpoint and Credential Profiles

#### 3.1 Strict URL Validation Algorithm
Every provider `baseURL` is validated at startup and pre-invocation via `assertApprovedProviderBaseUrl(provider, rawUrl, env)`:
1. Parse with `new URL(rawUrl)`. Reject on parse error, `url.protocol !== 'https:'`, non-empty `url.port`, non-empty `url.username` or `url.password`, `url.search`, or `url.hash`.
2. Normalize `hostname = url.hostname.toLowerCase()` and `pathname = url.pathname.replace(/\/+$/, '')`.
3. **Exact Hostname Membership Only (Zero Wildcards / Substring Matching):** `ALLOWED_HOSTS[provider].includes(hostname)`.
4. **Exact Base Path Check:** `pathname === ALLOWED_BASE_PATH[provider]`.
5. **Network Hardening:** All adapters wrap `fetch` via `OpenAICompatibleAdapterOptions.fetch` + `chat({ wrapFetch })` `[Verified]` passing `redirect: 'error'` and ignoring user/frontend-supplied `baseURL`s.

| Provider | Exact Hostname Allowlist | Exact Required Base Path | Credential & Endpoint Selection Rules |
| :--- | :--- | :--- | :--- |
| **OpenRouter (`dev`)** | `openrouter.ai` | `/api/v1` | `OPENROUTER_BASE_URL=https://openrouter.ai/api/v1`, `OPENROUTER_API_KEY` |
| **Alibaba Model Studio (`prod`)** | `['dashscope-intl.aliyuncs.com']` **or** exact `['${ALIBABA_WORKSPACE_ID}.ap-southeast-1.maas.aliyuncs.com']` when `ALIBABA_WORKSPACE_ID` matches `/^[a-z0-9-]+$/` | `/compatible-mode/v1` | **Production prefers workspace-specific Singapore endpoint.** If `ALIBABA_WORKSPACE_ID` is non-empty, `ALIBABA_BASE_URL` must match `${ALIBABA_WORKSPACE_ID}.ap-southeast-1.maas.aliyuncs.com`; generic `dashscope-intl.aliyuncs.com/compatible-mode/v1` is allowed only when `ALIBABA_WORKSPACE_ID` is empty `[Requires Approval — Owner/Ops]`. |
| **Xiaomi MiMo (`prod`)** | `['api.xiaomimimo.com', 'token-plan-sgp.xiaomimimo.com']` | `/v1` | Pay-as-you-go (`https://api.xiaomimimo.com/v1`, `sk-` prefix) or Singapore Token Plan (`https://token-plan-sgp.xiaomimimo.com/v1`, `tp-`/`ttp-` prefix). **China endpoint (`token-plan-cn.xiaomimimo.com/v1`) is excluded.** Final billing plan & endpoint `[Requires Approval — Owner/Ops]`. |

#### 3.2 Independent Environment Configuration Reference (No Secrets)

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

> **Legacy `.env.example` Migration Rule `[Verified]`:** `.env.example` (lines 62–66) currently defines `AI_MODE`, `ALIBABA_MODEL_STUDIO_API_KEY`, and `ALIBABA_MODEL_STUDIO_BASE_URL`. Phase 1 migrates `.env.example` to `APP_DEPLOYMENT_ENVIRONMENT`, `AI_ENVIRONMENT`, `ALIBABA_API_KEY`, `ALIBABA_WORKSPACE_ID`, `ALIBABA_BASE_URL`, `ALIBABA_MODEL_CONCIERGE`, `MIMO_*`, and `OPENROUTER_MODEL_*`. At runtime, contradictory `AI_MODE` or incomplete `ALIBABA_MODEL_STUDIO_*` in `production` fails closed (`AiRouterConfigError`).

### 4. OpenRouter Free Quota, Dynamic Fallback Trust Boundary & Error Classification

*   **Dynamic `openrouter/free` Trust Boundary (Conversational Text-Only Fallback):**
    *   `openrouter/free` dynamically selects an upstream free model whose identity is only returned in `response.model` *after* dispatch, whereas `@tanstack/ai` `chat()` can invoke server tools internally before the caller inspects `response.model`.
    *   Therefore, **`openrouter/free` is strictly a conversational text-only fallback for `concierge` (`action: 'chat'` with `tools.length === 0`, i.e., pure conversational turns without catalog/RAG/booking tools attached, or `ai-thread-compact`) at Step 0.** Whenever catalog, RAG, safety, or booking tools are attached to the turn (`tools.length > 0`), `openrouter/free` is **not** eligible and primary failure returns `503 AI_PROVIDER_UNAVAILABLE` so ungrounded safety/pricing answers are never fabricated.
    *   `openrouter/free` **must never**: (1) execute `check_product_availability`, `create_booking_request`, or any server tool (`tools` is always `[]`, `toolChoice` is `undefined`, and `onBeforeToolCall` middleware unconditionally aborts any attempted tool call), (2) mutate `ai_planner_states`, (3) produce an unvalidated canonical itinerary (`action: 'generate_plan'` / `'refine_plan'`), or (4) trigger a paid-provider fallback.
    *   If `response.model` captured by `wrapFetch` is missing, equals `'openrouter/free'`, lacks `:free`, or matches a paid/prod pattern, the router **blocks/rejects the response pre-flush (`503 AI_PROVIDER_UNAVAILABLE`)** (or finalizes `'failed'` + `RUN_ERROR` if post-flush). Validated fallback output is scrubbed via `scrubAiStream`, persisted with `isFallback = true` and `modelProvider = "openrouter:openrouter/free:${resolvedModel}"`, and surfaced in UI with a fallback-notice banner.
*   **Production Same-Environment Failover:** Disabled by default (`503 AI_PROVIDER_UNAVAILABLE`); permitted only when all **5 gates** hold `[Requires Approval — Owner/Ops]` (config flag, `AiModelCapabilities` superset of `verified_supported` flags, `ai:eval` parity, identical tool/safety/auth semantics, and telemetry/DB audit).
*   **Account-Level Quota Pooling `[Verified via OpenRouter docs]`:** OpenRouter free-tier limits (`20 RPM`, `50 RPD < $10` or `1,000 RPD >= $10` resetting `00:00 UTC`, subject to OpenRouter policy `[Assumption]`) apply across all `:free` models and `openrouter/free`. Daily RPD exhaustion persists `openrouter_rpd_exhausted_until` in `rate_limit_buckets` until `00:00 UTC` so `apps/web` and `apps/worker` (`ai-thread-compact`) skip futile probes.

| Error Class | Detection Signal | Expected Treatment |
| :--- | :--- | :--- |
| **OpenRouter account/workspace RPM limit** | HTTP `429` with `Retry-After <= 10s` or per-minute gateway header/body (`rate limit` / `RPM`) | Honor `Retry-After` if within `10s` total retry budget; otherwise return `503 AI_PROVIDER_UNAVAILABLE` |
| **OpenRouter free daily RPD quota exhausted** | HTTP `429` with daily-limit message (`free-models-per-day` / `daily limit`) or `X-RateLimit-Remaining: 0` with reset `>= 60s` | **Halt immediately**: zero retries, zero fallback to `openrouter/free`, set shared `rate_limit_buckets` cooldown until `00:00 UTC`, return `503 AI_PROVIDER_UNAVAILABLE` |
| **Upstream model-provider rate limit / `5xx` / timeout / `404`** | HTTP `429` (non-RPD), `500`–`504`, `AbortError`/`ETIMEDOUT`, or `404` before Step-0 flush | Bounded retry (`maxRetries: 2` except `404`); if `concierge` conversational chat (no tools required) still fails at Step 0, allow text-only `openrouter/free` fallback (dev); tool/planner turns return `503` |
| **Invalid API key (`401`/`403`) or `402`** | HTTP `401` / `403` / `402` | **Fail immediately** (`503 AI_PROVIDER_UNAVAILABLE`, sanitized alert); zero retries, zero fallback |
| **Unsupported request parameter (`400`)** | HTTP `400` matching parameter/schema rejection | **Zero blind retries**; return controlled `503 AI_PROVIDER_UNAVAILABLE` and log capability mismatch |
| **Context-length error** | HTTP `400` matching `context_length_exceeded` / `too many tokens` | Run one tighter `concierge-context.server.ts` trim retry if droppable turns remain, else return `400 CONTEXT_TOO_LARGE` |
| **Invalid structured output** | Malformed JSON or Zod failure | Bounded single-turn repair prompt (`max 1` repair) on same route (never switch provider mid-turn); return `RUN_ERROR` (`INVALID_STRUCTURED_OUTPUT`) if repair fails |

*   **Strict Step-0-Only Fallback Boundary & HTTP `200` vs `503` Flush Rule:** `POST /api/concierge` holds HTTP `200 text/event-stream` headers (buffering `RUN_STARTED` and `TEXT_MESSAGE_START`) until the first provider-dependent chunk (`TEXT_MESSAGE_CONTENT` or `TOOL_CALL_START`) arrives—or for `stream: false`, until Step-0 completes. Once any content, tool call, or booking occurs, fallback is strictly forbidden.
*   **Router Execution Wrapper & Turn-Level Timeout Budget:** `executeAiTurnWithRouter(...)` owns all retries (`maxRetries: 2`, `500ms * 2^attempt` + full jitter, capped at `10,000ms`), single-turn JSON repair, and a single `AbortSignal.timeout(CONCIERGE_TURN_LEASE_MS)` (`90,000ms`). `@tanstack/ai` `chat()` runs with `retry: { maxRetries: 0 }` and `repairToolInput: false`. A process-local circuit breaker opens per `(provider, modelId)` after `3` consecutive `429`/`5xx`/timeout failures (`30s` cooldown).

### 5. Deterministic Model Routing & Tri-State Capability Registry

#### 5.1 Deterministic Operation-to-Route Mapping (Server-Side Only)
Route selection executes **deterministically on the server before SSE output begins** and remains **fixed for the entire turn**.

| AI Operation | Deterministic Route / Mechanism | Exact Selection Rule |
| :--- | :--- | :--- |
| **Free-form Chat (`POST /api/concierge`, `action: 'chat'`)** | `concierge` (`nemotron` dev / `qwen3.7-flash` prod) | Always `concierge`; text-only `openrouter/free` fallback allowed in dev only when no tool execution is required |
| **Guided planner steps (`PATCH /api/concierge/planner-state`)** | **Deterministic app logic (no LLM)** | Zero LLM calls; Zod validation + `ai_planner_states` update (`expectedRevision >= 1` on existing state) |
| **Itinerary generation (`action: 'generate_plan'`)** | `concierge` **or** `advanced` (deterministic server rule) | Requires `expectedRevision >= 1`; uses **`advanced`** iff `destinationSlug === 'open_to_suggestions'`, OR `durationTier` in `['5-7', '8-14', '15+']`, OR `requiresHMinus1 === true`, OR `companionType === 'family_children'`; otherwise `concierge`. Never falls back to `openrouter/free`. |
| **Complex itinerary refinement (`action: 'refine_plan'`)** | `advanced` (`ernie` dev / `mimo-v2.6-pro` prod) | Requires `expectedRevision >= 1`; fixed for the turn; never falls back to `openrouter/free` |
| **Approval continuation (`action: 'approval_decision'`)** | **Deterministic DB/booking execution (no LLM on reject; direct `createBookingRequestCore` on approve)** | Validates `ai_approval_operations` + executes/rejects server-persisted args |
| **Tool selection & execution** | Active `concierge` or `advanced` route only | Requires `capabilities.toolCalling === 'verified_supported'` + `onBeforeToolCall` Zod validation; **blocked** on `fallback` (tools-required turns fail closed `503` if `toolCalling !== 'verified_supported'`) |
| **Conversation compaction (`ai-thread-compact`)** | `concierge` (`512`-token output cap) | Background `apps/worker` job; pauses in dev if OpenRouter RPD exhausted |
| **Safety validation & road routing (`validateItineraryWithDb`)** | **Deterministic domain/DB/RoadRoutingProvider logic (no LLM)** | Authoritative DB safety, WIB, H-1, `RoadRoutingProvider` drive hours |
| **RAG retrieval (`search_knowledge`)** | **Deterministic PG hybrid search (no LLM)** | Stage 1 partial HNSW/GIN + Stage 2 bounded `LIMIT 500` fallback |
| **PDF rendering (`POST /api/concierge/pdf`)** | **Cloudflare Browser Run (no LLM)** | Deterministic HTML-to-PDF rendering |

#### 5.2 Tri-State `CapabilityStatus`, `AiModelCapabilities` & Evidence Contract
```ts
// packages/integrations/src/ai-router/index.ts [Proposed]
export type AppDeploymentEnvironment = 'local' | 'preview' | 'ci' | 'production'
export type AiEnvironment = 'development' | 'production' | 'test'
export type AiRouteName = 'concierge' | 'advanced' | 'fallback'
export type AiProviderId = 'openrouter' | 'alibaba' | 'mimo' | 'mock'

export type CapabilityStatus =
  | 'verified_supported'
  | 'verified_unsupported'
  | 'unknown'

export type AiModelCapabilities = {
  streaming: CapabilityStatus
  streamingToolCalls: CapabilityStatus
  toolCalling: CapabilityStatus
  toolChoice: CapabilityStatus
  parallelToolCalling: CapabilityStatus
  responseFormat: CapabilityStatus
  jsonObjectMode: CapabilityStatus
  jsonSchemaConstrainedOutput: CapabilityStatus
  strictJsonSchema: CapabilityStatus
  reasoningDelta: CapabilityStatus
}

export type CapabilityVerificationEvidence = {
  provider: AiProviderId
  modelId: string
  endpointOrRegion: string
  planTier: string
  adapterVersion: string
  verifiedAt: string | null
  probeRunId: string | null
  evidenceSource: 'ai_live_probe' | 'provider_docs_unprobed' | 'dynamic_router_policy'
  expiresAt: string | null
}
```
*   **Runtime Permission Rule:** **Only `verified_supported` grants a capability at runtime.** Both `unknown` and `verified_unsupported` are treated as unavailable (`false`) for routing and parameter emission.
*   **Evidence Invalidation & Expiry SLA:** Changing `modelId`, OpenRouter upstream provider, endpoint/region, subscription/free-plan tier, or `@tanstack/ai-openai` adapter version invalidates `verified_supported` and reverts the capability to `unknown` until re-probed. Evidence metadata is stored alongside `AI_MODEL_CAPABILITIES` in `packages/integrations/src/ai-router/index.ts`; approaching `expiresAt` triggers a 7-day pre-expiry ops health-check warning for scheduled `AI_LIVE_PROBE=1` renewal (never silently breaking production mid-day without an ops alert, while any *failed* probe immediately downgrades to `'verified_unsupported'`).
*   **Pre-Probe Baseline Matrix:** Until `AI_LIVE_PROBE=1` runs against authorized endpoints, all unprobed capabilities remain `unknown` (or `verified_unsupported` where excluded by policy, such as `openrouter/free` tool calling and structured output):

| Model ID | Env | `streaming` | `streamingToolCalls` | `toolCalling` | `toolChoice` | `parallelToolCalling` | `responseFormat` | `jsonObjectMode` | `jsonSchemaConstrainedOutput` | `strictJsonSchema` | `reasoningDelta` | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `nvidia/nemotron-3-ultra-550b-a55b:free` | `dev` | `unknown` | `unknown` | `unknown` | `unknown` | `unknown` | `unknown` | `unknown` | `unknown` | `unknown` | `unknown` | Docs list `tools` & `response_format`; unprobed -> `unknown` until `AI_LIVE_PROBE=1` |
| `baidu/ernie-5.5-flash-preview:free` | `dev` | `unknown` | `unknown` | `unknown` | `unknown` | `unknown` | `unknown` | `unknown` | `unknown` | `unknown` | `unknown` | Docs list `tools` & `structured_outputs`; unprobed -> `unknown` until `AI_LIVE_PROBE=1` |
| `openrouter/free` | `dev` | `unknown` | `verified_unsupported` | `verified_unsupported` | `verified_unsupported` | `verified_unsupported` | `verified_unsupported` | `verified_unsupported` | `verified_unsupported` | `verified_unsupported` | `unknown` | Dynamic router: text-only fallback; tools & structured outputs permanently disabled |
| `qwen3.7-flash` | `prod` | `unknown` | `unknown` | `unknown` | `unknown` | `unknown` | `unknown` | `unknown` | `unknown` | `unknown` | `unknown` | Docs list OpenAI-compatible `tools` & `response_format`; requires `AI_LIVE_PROBE=1` on SG workspace |
| `mimo-v2.6-pro` | `prod` | `unknown` | `unknown` | `unknown` | `unknown` | `unknown` | `unknown` | `unknown` | `unknown` | `unknown` | `unknown` | Docs list `tools` & `json_object`; requires `AI_LIVE_PROBE=1` on SG endpoint |

> **Pre-Probe Consequence:** Because only `verified_supported` grants a capability at runtime, **Phase 4/5 live tool calling and structured-output modes remain gated on running authorized `AI_LIVE_PROBE=1` checks** to promote verified flags to `'verified_supported'` (and downgrade failed flags to `'verified_unsupported'`). Automated CI (`AI_ENVIRONMENT=test`) uses injected mock capabilities (`'verified_supported'` on test fixtures).

#### 5.3 Model-Specific Request Construction & Structured Output Safety
`createAiChatOptions(resolvedAdapter, request)` maps `AiModelCapabilities` onto `@tanstack/ai@1.8.0` `TextActivityOptions` + `OpenAICompatibleAdapterOptions`:
*   **`stream`:** Set to `false` whenever `tools.length > 0 && capabilities.streamingToolCalls !== 'verified_supported'` (synthesizing SSE events after Step-0 succeeds), or when `capabilities.streaming !== 'verified_supported'`.
*   **`tools` & `toolChoice`:** `tools` is `[]` on `route === 'fallback'` or when `capabilities.toolCalling !== 'verified_supported'`; `toolChoice` is omitted unless `capabilities.toolChoice === 'verified_supported'`.
*   **`modelOptions` & `wrapFetch`:** Sets `max_tokens: budget.maxOutputTokens` and `temperature`; `wrapFetch` strips `parallel_tool_calls` unless `parallelToolCalling === 'verified_supported'`, strips `response_format` unless `responseFormat === 'verified_supported'`, injects OpenRouter `provider` routing when `OPENROUTER_REQUIRE_ZDR='true'`, enforces `redirect: 'error'`, and captures `response.model`.
*   **`outputSchema`:** Passed only when `capabilities.jsonSchemaConstrainedOutput === 'verified_supported'` (`strictJsonSchema` only if `'verified_supported'`). Otherwise uses prompt-only JSON + markdown-fence stripping + Zod validation + max 1 bounded repair turn.
*   **`middleware` (`onBeforeToolCall`) & `toolExecution: 'sequential'`:** Verifies `route !== 'fallback'`, tool name allowlisting, and `JSON.parse` + Zod argument validation *before* any server tool executes.
*   **Reasoning Suppression (`<think>`):** Always suppresses `REASONING_*` (`REASONING_START`, `REASONING_MESSAGE_START`, `REASONING_MESSAGE_CONTENT`, `REASONING_MESSAGE_END`, `REASONING_END`, `REASONING_MESSAGE_CHUNK`) deltas from traveler-facing `TEXT_MESSAGE_CONTENT` and strips inline `<think>...</think>` blocks in `scrubAiStream`.

### 6. Separation of Generative AI, Embedding, and PDF Services

1. **Generative AI (`packages/integrations/src/ai-router/index.ts`):** `openrouter` (`:free`-only) in `development`; direct `alibaba` + `mimo` in `production`; mocked in `test`. Cloudflare `@cf/zai-org/glm-4.7-flash` is removed.
2. **RAG Embeddings (`packages/integrations/src/cloudflare-embeddings/index.ts`):** `[Proposed]` `@cf/baai/bge-m3` (`vector(1024)`), deterministic 1024-dim mocks under `AI_ENVIRONMENT=test`. Inputs are strictly Class 1 public catalog/safety-policy text. Priced separately (`$0.0118 / 1M input tokens` `[Verified]`); requires independent quota/cost sign-off `[Requires Approval — Owner/Ops]`.
3. **PDF Rendering (`renderPdfViaCloudflareBrowserRun`):** Uses Cloudflare `/browser-rendering/pdf` with `Cache-Control: no-store`, zero R2 storage, ZDR on standard execution `[Verified]`, and Workers Free/Paid billing `[Verified]`.

### 7. Live Probe (`AI_LIVE_PROBE=1`) and Mocked CI Verification

| Dimension | Automated CI (`APP_DEPLOYMENT_ENVIRONMENT=ci`, `AI_ENVIRONMENT=test`) | Authorized Manual Live Probe (`AI_LIVE_PROBE=1`) |
| :--- | :--- | :--- |
| **Execution Mode** | Automated on every PR/push (`vitest run`) | Manual developer/ops script only with Owner-supplied credentials |
| **Credentials & Network** | Zero provider API keys; zero live external HTTP calls | Server-only dev/prod keys (`AI_LIVE_PROBE === '1' && APP_DEPLOYMENT_ENVIRONMENT !== 'ci' && AI_ENVIRONMENT !== 'test'`); **synthetic prompts only**; zero customer data; **zero real booking tools or supplier side effects** |
| **Budget & Guardrails** | Unlimited deterministic mock runs | Max `14` requests per model probe run, `maxOutputTokens <= 256`, `15,000ms` timeout per call, zero DB persistence (`ai_threads`/`bookings` untouched) |
| **Verification Scope** | All unit/integration/concurrency tests via `env`/`mockAdapter` DI | 14 live checks per model recording actual `response.model`, endpoint/region, adapter version, streaming, tool calls, JSON modes, `<think>` suppression, and OpenRouter privacy filter |
| **Failure & Expiry Policy** | Any failure blocks merge | Failed probe fails script with a downgrade report (`'verified_unsupported'` or `'unknown'`) for manual TS registry update—never fabricating success. Verification expires after **30 days** or any model/endpoint/tier/adapter change. |

### 8. Secrets, Runtime Isolation & Cross-Environment Threat Model

*   `OPENROUTER_API_KEY`, `ALIBABA_API_KEY`, `MIMO_API_KEY`, and `CLOUDFLARE_API_TOKEN` are server-only env vars—never returned in API/SSE payloads, DB rows, logs, or client bundles.
*   Threats mitigated: (1) prod VPS receiving `AI_ENVIRONMENT=development` -> systemd `APP_DEPLOYMENT_ENVIRONMENT=production` fails closed; (2) local dev with prod keys in shell -> `AI_ENVIRONMENT=development` ignores `ALIBABA_*`/`MIMO_*`; (3) substring-spoofed `baseURL` -> exact hostname + path + `redirect: 'error'` rejects; (4) `openrouter/free` tool/paid escalation -> `tools: []`, `onBeforeToolCall` block, `:free` allowlist, RPD halt; (5) mid-turn fallback -> Step-0-only boundary + fenced lease + `ai_approval_operations`.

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
| `CONCIERGE_PDF_MAX_CONCURRENT_PER_INSTANCE` | `3` | count (`1–10`) | `concierge-pdf.server.ts` (single-instance semaphore) | Yes | Ops |
| `CONCIERGE_PDF_DAILY_CAP` | `500` | renders/UTC day (`50–10000`) | `check_and_increment_ai_daily_usage` RPC | Yes | Owner / Ops |
| `CONCIERGE_PDF_DAILY_FAILURE_CAP` | `50` | failures/UTC day (`10–1000`) | `check_and_increment_ai_daily_usage` RPC | Yes | Owner / Ops |
| `CONCIERGE_TURN_LEASE_MS` | `90000` | ms (`30000–300000`) | `concierge.ts` | Yes | Engineering |
| `CONCIERGE_TURN_LEASE_RENEW_MS` | `30000` | ms (`10000–60000`, `< lease/2`) | `concierge.ts` | Yes | Engineering |
| `CONCIERGE_APPROVAL_TTL_MS` | `900000` (15 min) | ms (`60000–1800000`) | `concierge.ts` (`ai_approval_operations.expiresAt`) | Yes | Product / Ops |
| `CONCIERGE_ROUTE_CACHE_TTL_HOURS` | `24` (Option A) / `30d` review (Option B) | hours / days | `packages/domain/src/ai-guardrails/road-routing.ts` | Yes | Owner / Ops |
| `RAG_TTL_STABLE_EDITORIAL_DAYS` | `180` | days (`30–365`) | `packages/domain/src/ai-guardrails/rag-freshness.server.ts` | Yes | Editorial / Ops |
| `RAG_TTL_ACCESS_SCHEDULE_DAYS` | `30` | days (`1–90`) | `rag-freshness.server.ts` | Yes | Ops |
| `RAG_TTL_OPERATIONAL_NOTICE_DAYS` | `7` | days (`1–30`) | `rag-freshness.server.ts` | Yes | Safety / Ops |
| `RATE_LIMIT_POLICIES.ai_concierge_*` (`[Verified]` existing) | `anon: 5/min, 15/day`; `auth: 10/min, 60/day` | req/window | `packages/domain/src/rate-limit/index.ts` | Deploy | Ops |
| `RATE_LIMIT_POLICIES.ai_pdf_*` | `anon: 2/min, 5/day`; `auth: 5/min, 20/day` | req/window | `packages/domain/src/rate-limit/index.ts` | Deploy | Ops |
| `AI_PROVIDER_TOKEN_BUDGETS` (`nemotron:free`) `[Assumption]` | `contextWindowTokens: 262144`, `maxInputTokens: 24000` (`effectiveInputBudget: 16304`), `maxOutputTokens: 4096`, `timeoutMs: 30000`, `maxRetries: 2`, `concurrencyLimit: 4`, `maxRequestBytes: 65536` | tokens / ms | `packages/integrations/src/ai-router/index.ts` | Deploy | Owner / Ops |
| `AI_PROVIDER_TOKEN_BUDGETS` (`openrouter/free`) `[Assumption]` | `contextWindowTokens: 32768`, `maxInputTokens: 12000` (`effectiveInputBudget: 8152`), `maxOutputTokens: 2048`, `timeoutMs: 30000`, `maxRetries: 0`, `concurrencyLimit: 2`, `maxRequestBytes: 65536` | tokens / ms | `packages/integrations/src/ai-router/index.ts` | Deploy | Owner / Ops |
| `AI_PROVIDER_TOKEN_BUDGETS` (`ernie:free`) `[Assumption]` | `contextWindowTokens: 1024000`, `maxInputTokens: 32000` (`effectiveInputBudget: 23104`), `maxOutputTokens: 4096`, `timeoutMs: 45000`, `maxRetries: 2`, `concurrencyLimit: 2`, `maxRequestBytes: 65536` | tokens / ms | `packages/integrations/src/ai-router/index.ts` | Deploy | Owner / Ops |
| `AI_PROVIDER_TOKEN_BUDGETS` (`qwen3.7-flash`) `[Assumption]` | `contextWindowTokens: 1000000`, `maxInputTokens: 32000` (`effectiveInputBudget: 23104`), `maxOutputTokens: 4096`, `timeoutMs: 30000`, `maxRetries: 2`, `concurrencyLimit: 10`, `maxRequestBytes: 65536` | tokens / ms | `packages/integrations/src/ai-router/index.ts` | Deploy | Owner / Ops |
| `AI_PROVIDER_TOKEN_BUDGETS` (`mimo-v2.6-pro`) `[Assumption]` | `contextWindowTokens: 1048576`, `maxInputTokens: 32000` (`effectiveInputBudget: 23104`), `maxOutputTokens: 4096`, `timeoutMs: 45000`, `maxRetries: 2`, `concurrencyLimit: 5`, `maxRequestBytes: 65536` | tokens / ms | `packages/integrations/src/ai-router/index.ts` | Deploy | Owner / Ops |

*   **Approximate Token Estimation & Deterministic Overflow Trimming:** `estimateApproxTokens(text)` uses `Math.ceil(Buffer.byteLength(text, 'utf8') / 3)` with a 15% safety margin (`effectiveInputBudget`). Overflow trimming drops: (1) oldest completed turns (keeping tool-call/result pairs atomic), (2) oldest `summaryText` sentences, (3) non-essential `draftItineraryJson` fields, returning `400 CONTEXT_TOO_LARGE` if fixed prompt + current turn still exceeds budget.

### 2. First-Turn Initialization, Approval Continuation, Lease Transitions & Daily Usage RPCs

#### 2.1 Atomic First-Turn Initialization & Deterministic Lock Order
Every `POST /api/concierge` request with `(threadId, turnId)` executes inside `withTenantContext`:
1. Ensure parent `ai_threads` exists (`INSERT ... ON CONFLICT (id) DO NOTHING`) and verify ownership via `evaluateThreadOwnership` (`403 THREAD_FORBIDDEN` on denial; if `claim_for_user` applies on authenticated `POST`, claim atomically `WHERE user_id IS NULL`).
2. **If `action !== 'approval_decision'` (normal user turn / `generate_plan` / `refine_plan`):**
   * Atomically insert canonical user row (`INSERT INTO public.ai_messages (id, thread_id, role, turn_id, status, content_scrubbed, model_provider, payload_sha256, lease_generation) VALUES (uuidv7(), $1, 'user', $2, 'pending', $3, 'user', $4, 0) ON CONFLICT (thread_id, turn_id) WHERE turn_id IS NOT NULL AND role = 'user' DO NOTHING`). (`payloadSha256` hashes canonical user turn content/intent only, excluding `expectedRevision` and transport metadata.)
   * Lock canonical user row (`SELECT id, status, payload_sha256 FROM public.ai_messages WHERE thread_id = $1 AND turn_id = $2 AND role = 'user' FOR UPDATE`).
   * Validate `userRow.payload_sha256 === $payloadSha256` (`409 TURN_ID_CONFLICT` on mismatch).
3. **If `action === 'approval_decision'`:**
   * Lock existing canonical user row (`FOR UPDATE`, `404 TURN_NOT_FOUND` if missing; **never** mutate `content_scrubbed` or `payload_sha256`).
4. Lock latest assistant lease row (`SELECT ... FROM public.ai_messages WHERE thread_id = $1 AND turn_id = $2 AND role = 'assistant' ORDER BY lease_generation DESC LIMIT 1 FOR UPDATE`).
5. **If `action === 'approval_decision'`:**
   * Lock `ai_approval_operations` row (`SELECT ... FROM public.ai_approval_operations WHERE id = $approvalOperationId AND thread_id = $1 AND turn_id = $2 AND tool_call_id = $toolCallId FOR UPDATE`; `404 APPROVAL_OPERATION_NOT_FOUND` if missing).
   * Verify `approvalOp.leaseGeneration === expectedLeaseGeneration` (`409 APPROVAL_GENERATION_CONFLICT` if mismatched).
   * **Terminal idempotent replay:** If `approvalOp.decisionIdempotencyKey === $decisionIdempotencyKey && ((approvalOp.status === 'rejected' && $decision === 'rejected') || (approvalOp.status === 'approved' && $decision === 'approved' && approvalOp.resultingAuditLogId !== null))`, commit and return the committed outcome idempotently.
   * **In-flight or crashed approval recovery:** If `approvalOp.status === 'approved' && approvalOp.resultingAuditLogId === null`: if `latestAssistant?.status === 'pending' && latestAssistant.leaseExpiresAt > clock_timestamp()`, return `409 TURN_IN_PROGRESS`; otherwise (`'failed'` / `'aborted'` / expired `'pending'`) insert `lease_generation = latest.lease_generation + 1` (`status = 'pending'`, `contentScrubbed: ''`), commit, and deterministically recover `createBookingRequestCore` from `approvalOp.canonicalArgsJson` (never re-running the LLM).
   * If `approvalOp.status IN ('approved', 'rejected')`: commit and return `409 APPROVAL_DECISION_CONFLICT`.
   * If `approvalOp.status === 'expired' || approvalOp.expiresAt <= clock_timestamp()`: update `approvalOp.status = 'expired'`, transition `latestAssistant` `'awaiting_approval'` -> `'failed'`, commit, and return `410 APPROVAL_EXPIRED`.
   * Verify `latestAssistant?.status === 'awaiting_approval'` (`409 TURN_IN_PROGRESS` if active `'pending'` lease).
   * Update `ai_approval_operations` (`status = $decision`, `decisionIdempotencyKey`, `decidedAt = clock_timestamp()`, `decidedByActorType`, `decidedByActorIdOrHash`).
   * If `'rejected'`: insert `ai_tool_audit_logs` (`REJECTED`), update `latestAssistant` `'awaiting_approval'` -> `'completed'`, commit, and emit SSE `RUN_FINISHED` cancellation response.
   * If `'approved'`: update `latestAssistant` `'awaiting_approval'` -> `'completed'`, insert `lease_generation = latest.lease_generation + 1` (`status = 'pending'`, `contentScrubbed: ''`), commit Tx 1, and execute `createBookingRequestCore` (Tx 2) using `approvalOp.canonicalArgsJson` (revalidating lease + `approvalOp.status === 'approved'` `FOR UPDATE`, linking `resultingAuditLogId`, and finalizing `G+1` to `'completed'` with `TOOL_CALL_RESULT` + summary `TEXT_MESSAGE_*` + `RUN_FINISHED`, or `'failed'` + `RUN_ERROR` on error).
6. **If `action !== 'approval_decision'`:**
   * If `status === 'completed'`: commit and replay `parts_json` via SSE (checked **before** `expectedRevision` so completed `generate_plan` retries replay idempotently).
   * If no assistant row (or retryable `'failed'` / `'aborted'` / expired `'pending'`): for `generate_plan` / `refine_plan`, verify `state.revision === expectedRevision` (`409 PLANNER_REVISION_CONFLICT` if stale) before inserting `lease_generation = 1` (or `latest + 1`, `contentScrubbed: ''`, `status = 'pending'`).
   * If `status === 'awaiting_approval'`: return `409 APPROVAL_PENDING` (caller must submit `action: 'approval_decision'` with `approvalOperationId`).
   * If `status === 'pending'` and `lease_expires_at > clock_timestamp()`: rollback and return `409 TURN_IN_PROGRESS`.
7. Commit before streaming/execution; renew active `'pending'` lease every `30s` (`CONCIERGE_TURN_LEASE_RENEW_MS`), aborting if `rowCount === 0`.

#### 2.2 Message, Lease & Approval Status Transitions

| Entity | Initial Status | Allowed Transitions | Crash / Expiry Recovery |
| :--- | :--- | :--- | :--- |
| **`ai_messages` (`user`)** | `'pending'` | `'pending'` -> `'completed'` \| `'failed'` \| `'aborted'`; `'failed'`/`'aborted'` -> `'pending'` on retry | Reused across retries; `payloadSha256` immutable |
| **`ai_messages` (`assistant` lease `G`)** | `'pending'` (`contentScrubbed: ''`) | `'pending'` -> `'completed'` \| `'awaiting_approval'` \| `'failed'` \| `'aborted'` (fenced on `lease_owner_token` + `lease_generation`); `'awaiting_approval'` -> `'completed'` \| `'failed'` (on expiry) | Left `'pending'` until `lease_expires_at <= clock_timestamp()`; next retry marks `'aborted'` and creates `G + 1` |
| **`ai_approval_operations`** | `'pending'` (`expiresAt = +15m`) | `'pending'` -> `'approved'` \| `'rejected'` \| `'expired'` (terminal; one-way only) | Expired or rejected operations can **never** be revived by lease takeover |

#### 2.3 Definitive `ai_daily_usage` RPC Contract
*   `check_and_increment_ai_daily_usage(p_category text, p_delta integer, p_daily_limit integer, p_failure_cap integer DEFAULT NULL)` and `record_ai_daily_usage(p_category text, p_delta integer)` remain owned by `ai_usage_definer` (`NOLOGIN NOSUPERUSER NOBYPASSRLS`, `SET search_path = pg_catalog, public, pg_temp`, `REVOKE ALL FROM PUBLIC`, `GRANT EXECUTE TO app_runtime`), supporting `'pdf_render'`, `'pdf_failure'`, `'cf_neurons'`, `'cf_request'`, `'alibaba_failover'`, with `FOR UPDATE` atomic UTC-date checks.

### 3. Canonical `planHash`, Authoritative Road Routing, TypeScript Contracts & Safety Verification

#### 3.1 Core TypeScript Interfaces (`SafetyDataProvider` & `RoadRoutingProvider`)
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
*   **Authoritative Source Options (`[Requires Approval — Owner / Ops]`):**
    *   **Option A (Approved Road-Network Routing Service):** External routing API with documented West Sumatra coverage, road-network distance/duration, ToS/attribution compliance, bounded cost/rate limits, cached in PostgreSQL with `expiresAt`.
    *   **Option B (Curated Route-Corridor Database — Recommended MVP Default):** `curated_route_corridors` table storing operationally reviewed `(originSlug, destinationSlug)` records (`distanceMeters`, `driveDurationSeconds`, `source`, `sourceVersion`, `reviewedAt`, `expiresAt`, `reviewedByUserId`, `verificationStatus`). Directionality & coverage: seed both `(A, B)` and `(B, A)` (or symmetric lookup fallback), include `transit_hubs`/`regions` slugs (e.g., `padang` / `PDG`), return `0` drive seconds when `originSlug === destinationSlug`, ignore `departureTime` in Option B, and distinguish `'unknown'` (missing/unverified corridor) from `'unavailable'` (DB/API outage).
*   **Hard Safety Rules:** Client-supplied and LLM-generated drive times are ignored; missing/expired/`unknown`/`unavailable` routes never default to `0` and never fall back to `ST_Distance` straight-line math (failing closed as `unknown_or_expired` for safety-sensitive approval and PDF export); `FAMILY_MAX_DRIVE_HOURS_PER_DAY = 4.5` sums `driveDurationSeconds / 3600` grouped by `serviceDate` in `Asia/Jakarta`, excluding ferry, boat, waiting, and transfer time; route changes invalidate cached validation.

```ts
// packages/domain/src/ai-guardrails/validate-itinerary.ts (Phase 1)
export interface SafetyDataProvider {
  getDestinationsBySlugs(slugs: readonly string[]): Promise<Record<string, DestinationSafetyRecord>>
  getExperiencesBySlugs(slugs: readonly string[]): Promise<Record<string, ExperienceSafetyRecord>>
  getRoadRouteEstimate(originSlug: string, destinationSlug: string, departureTime?: string): Promise<RoadRouteEstimate>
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
*   `calculatePlanHash(input)` hashes `schemaVersion`, normalized `preferences`, and sorted `stops` (omitting `undefined`, preserving `null`, sorted keys, SHA-256 hex).
*   `PATCH /api/concierge/planner-state` makes `acknowledgment` mutually exclusive with `preferencesJson`, `activeMode`, and `currentStep` (`400 INVALID_ACKNOWLEDGMENT` if combined or if `draftItineraryJson`/`planHash` is `NULL`), requires `expectedRevision >= 1` (`409 PLANNER_REVISION_CONFLICT` on mismatch), does **not** increment `state.revision` on acknowledgment-only requests, and binds `ai_safety_acknowledgments` to `(threadId, serverPlanHash, state.revision, warningCode, stopSlug, safetyRecordVersion, safetyVerifiedAtSnapshot)`. (`activeMode`/`currentStep`-only updates require `expectedRevision >= 1` on existing state and increment `revision` while keeping `planHash` unchanged.)
*   Concurrent mutation (`PATCH` edit, `generate_plan`, or `refine_plan`) increments `state.revision` and updates `planHash`, so any acknowledgment issued against an earlier revision/planHash is automatically invalidated when `validateItineraryWithDb` re-evaluates the updated plan.

### 4. Complete HTTP & SSE Contracts

#### 4.1 Shared DTO, Guided Constants & Approval Schemas (`packages/shared/src/index.ts`)
```ts
export const GUIDED_DURATION_TIERS = ['1-2', '3-4', '5-7', '8-14', '15+', 'undecided'] as const
export const TRAVEL_STYLE_KEYS = ['adventure', 'cultural', 'nature_wildlife', 'culinary', 'relaxed', 'photography'] as const
export const BUDGET_TIER_KEYS = ['budget', 'moderate', 'comfort', 'luxury', 'flexible'] as const
export const COMPANION_TYPES = ['solo', 'couple', 'family_children', 'friends', 'group', 'business'] as const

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
```
(`PreferencesV1Input`, `DraftItineraryDto`, `DbItineraryValidationResult`, and `PlannerStateDto` schemas live alongside these exports in `@encounter/shared`.)

#### 4.2 `GET /api/concierge/thread` (Strictly Read-Only)
*   **Auth / Ownership:** Optional Better Auth or `ensu_ai_anon`; `traveler` or `anonymous` `withTenantContext`.
*   **Query:** `{ locale?: 'en' | 'id' }`.
*   **Behavior:** **Zero DB writes** (`Cache-Control: no-store, private`). Selects the caller's latest thread (`ORDER BY updated_at DESC, id DESC LIMIT 1`), filters out `'aborted'`/superseded lease rows from `messages`, and returns `{ threadId: string | null, claimableAnonymousThreadId: string | null, activeMode: 'guided' | 'chat', guidedEnabled: boolean, messages: MessageDto[], pendingApprovalOperations: ApprovalOperationDto[], plannerState: PlannerStateDto | null }`.
*   **Errors:** `403 THREAD_FORBIDDEN`, `429 RATE_LIMITED`.

#### 4.3 `POST /api/concierge/thread/claim` (Explicit Ownership Claim Mutation)
*   **Auth / Ownership:** Requires authenticated Better Auth user + valid `ensu_ai_anon` cookie; `RATE_LIMIT_POLICIES` (`ai_concierge_*`).
*   **Request:** `{ threadId: uuid }`.
*   **Behavior:** Executes `withTenantContext` (`traveler` + `visitorSessionHash`), locks `ai_threads` `FOR UPDATE` (`404 THREAD_NOT_FOUND` if absent), verifies `evaluateThreadOwnership === 'claim_for_user'`, atomically sets `user_id = authUserId WHERE user_id IS NULL`, and returns `200 { claimed: true, threadId }` (idempotent `200` if already owned by same `authUserId`; `403 THREAD_FORBIDDEN` if owned by another user). `ConciergeDrawer` re-fetches `GET /api/concierge/thread` after claim.

#### 4.4 `PATCH /api/concierge/planner-state`
*   **Auth / Flag:** Requires `CONCIERGE_GUIDED_ENABLED === 'true'`; `RATE_LIMIT_POLICIES` (`ai_concierge_*`).
*   **Request:** `{ threadId: uuid, expectedRevision?: int, activeMode?, currentStep?, preferencesJson?: PreferencesV1Input, acknowledgment?: { warningCode: string, stopSlug: string } }`.
*   **Concurrency:** First-state creation (when no row exists) allows omitted/`0` `expectedRevision` (`INSERT ... ON CONFLICT DO NOTHING`, creating `revision = 1`; `409 PLANNER_REVISION_CONFLICT` if raced). Updates/acknowledgments on existing `ai_planner_states` **require `expectedRevision >= 1`** (`400 EXPECTED_REVISION_REQUIRED` if missing/invalid; `409 PLANNER_REVISION_CONFLICT` with `{ latestState, latestRevision }` on mismatch).
*   **Errors:** `400 INVALID_PLANNER_INPUT | EXPECTED_REVISION_REQUIRED | INVALID_ACKNOWLEDGMENT`, `403 GUIDED_CONCIERGE_DISABLED | THREAD_FORBIDDEN`, `404 PLANNER_STATE_NOT_FOUND`, `409 PLANNER_REVISION_CONFLICT`, `422 SAFETY_BLOCKED`, `429 RATE_LIMITED`.

#### 4.5 `POST /api/concierge`
*   **Auth / Flag:** `traveler` or `anonymous` `withTenantContext`; `RATE_LIMIT_POLICIES` (`ai_concierge_*`); `action` defaults to `'chat'`; `action IN ('generate_plan', 'refine_plan')` requires `CONCIERGE_GUIDED_ENABLED === 'true'`, an existing `ai_planner_states` row (`404 PLANNER_STATE_NOT_FOUND`), **and `expectedRevision >= 1`** (`400 EXPECTED_REVISION_REQUIRED` if omitted or `< 1`).
*   **Request:** `{ threadId: uuid, turnId: string, action?: 'chat' | 'generate_plan' | 'refine_plan' | 'approval_decision', expectedRevision?: int, approvalContinuation?: ApprovalContinuationInput, messages?: Array<...>, forwardedProps?: { locale?: 'en' | 'id', contextHint?: string } }`. Removes legacy `MAX_MESSAGES = 30` check and scopes `24,000`-char safeguard to incoming turn payload.
*   **`generate_plan` / `refine_plan` Optimistic Concurrency:** If the turn is not already `'completed'` (replayed first), checks `state.revision === expectedRevision` before LLM call (`409 PLANNER_REVISION_CONFLICT` JSON if stale), then re-locks `ai_planner_states` `FOR UPDATE` at persistence with `WHERE thread_id = $1 AND revision = $expectedRevision`, incrementing `revision` by `1` exactly once on success (or transitioning `assistant` lease to `'failed'` and emitting `RUN_ERROR` `PLANNER_REVISION_CONFLICT` if raced mid-turn).
*   **SSE Events (`text/event-stream`):** `RUN_STARTED`, `TEXT_MESSAGE_START`, `TEXT_MESSAGE_CONTENT`, `TEXT_MESSAGE_END`, `TOOL_CALL_START`, `TOOL_CALL_ARGS`, `TOOL_CALL_END`, `TOOL_CALL_RESULT`, `RUN_FINISHED` (including `finishReason: 'interrupt'` + `interrupt` approval descriptor `{ approvalOperationId, toolCallId, toolName, canonicalArgs, leaseGeneration, expiresAt }` when `'awaiting_approval'`), `RUN_ERROR`.
*   **Errors (JSON):** `400 INVALID_JSON | EXPECTED_REVISION_REQUIRED | CONTEXT_TOO_LARGE`, `403 GUIDED_CONCIERGE_DISABLED | THREAD_FORBIDDEN`, `404 PLANNER_STATE_NOT_FOUND | TURN_NOT_FOUND | APPROVAL_OPERATION_NOT_FOUND`, `409 TURN_ID_CONFLICT | TURN_IN_PROGRESS | PLANNER_REVISION_CONFLICT | APPROVAL_PENDING | APPROVAL_GENERATION_CONFLICT | APPROVAL_DECISION_CONFLICT`, `410 APPROVAL_EXPIRED`, `413 PAYLOAD_TOO_LARGE`, `429 RATE_LIMITED`, `503 AI_PROVIDER_UNAVAILABLE`.

#### 4.6 `POST /api/concierge/pdf`
*   **Execution Order:** (1) ownership + `RATE_LIMIT_POLICIES`, (2) load `ai_planner_states` (`404`), (3) `validateItineraryWithDb` (including `RoadRoutingProvider`) & `ai_safety_acknowledgments` (`422 SAFETY_BLOCKED` / `422 ACK_REQUIRED`), (4) self-contained HTML + byte check, (5) single-instance-guarded semaphore (`3` -> `503 PDF_CONCURRENCY_BUSY`), (6) `check_and_increment_ai_daily_usage('pdf_render', ...)` (`503 PDF_CIRCUIT_OPEN`), (7) `renderPdfViaCloudflareBrowserRun` (`record_ai_daily_usage('pdf_failure', 1)` on error).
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
| **`curated_route_corridors`** *(Option B)* | `id`, `originSlug`, `destinationSlug`, `distanceMeters`, `driveDurationSeconds`, `source`, `sourceVersion`, `verificationStatus`, `reviewedByUserId`, `reviewedAt`, `expiresAt` | `uuid`, `text`, `integer` (`NULL` allowed only when `unknown`), `text`, `timestamptz` | PK `uuidv7()`, `UNIQUE(origin_slug, destination_slug)`, `CHECK(verification_status != 'verified' OR (distance_meters IS NOT NULL AND drive_duration_seconds IS NOT NULL AND expires_at IS NOT NULL))` |
| **`travel_interests` / `destination_interests` / `experience_interests`** | `id`, `slug`, `nameId`, `nameEn`, `isActive`, `sortOrder`, join FKs | `uuid`, `text`, `boolean`, `integer` | `UNIQUE(slug)`, composite PKs with `ON DELETE CASCADE` |
| **`experiences` (add)** | `safetyRequiresAck`, `safetySource`, `safetyVerifiedAt`, `safetyExpiresAt`, `safetyRecordVersion` | `boolean`, `text`, `timestamptz`, `integer` | Trigger `manage_safety_record_version()` |
| **`ai_threads` (mod)** | `locale`, `summaryText`, `summaryUpToMessageId`, `updatedAt` | `ai_locale`, `text`, `uuid`, `timestamptz` | Migration `0009` alters `locale` `DEFAULT 'en'` (from `'id'`) / `now()` |
| **`ai_messages` (mod)** | `turnId`, `status`, `partsJson`, `payloadSha256`, `isFallback`, `leaseOwnerToken`, `leaseGeneration`, `leaseExpiresAt`, `updatedAt` | `text`, `ai_message_status`, `jsonb`, `text`, `boolean`, `uuid`, `bigint`, `timestamptz` | `isFallback NOT NULL DEFAULT false`; `contentScrubbed: ''` on `'pending'`; partial unique: `(thread_id, turn_id) WHERE role='user'`; `(thread_id, turn_id, lease_generation) WHERE role='assistant'` |
| **`ai_approval_operations`** | `id`, `threadId`, `turnId`, `assistantMessageId`, `leaseGeneration`, `toolCallId`, `toolName`, `canonicalArgsJson`, `status`, `decisionIdempotencyKey`, `decidedByActorType`, `decidedByActorIdOrHash`, `decidedAt`, `expiresAt`, `resultingAuditLogId`, `createdAt` | `uuid`, `text`, `bigint`, `jsonb`, `ai_approval_operation_status`, `timestamptz` | PK `uuidv7()`, `UNIQUE(thread_id, turn_id, tool_call_id)`, `UNIQUE(thread_id, decision_idempotency_key) WHERE decision_idempotency_key IS NOT NULL`, FK -> `ai_threads.id` (`ON DELETE CASCADE`) |
| **`ai_planner_states`** | `id`, `threadId`, `schemaVersion`, `revision`, `activeMode`, `currentStep`, `preferencesJson`, `draftItineraryJson`, `validationResultJson`, `planHash`, `updatedAt` | `uuid`, `integer`, `text` (`activeMode`, `currentStep` `NOT NULL DEFAULT 'destination'`), `jsonb`, `timestamptz` | PK `uuidv7()`, `UNIQUE(thread_id)`, `revision >= 1` |
| **`ai_safety_acknowledgments`** | `id`, `threadId`, `actorType`, `actorIdOrHash`, `planHash`, `plannerRevision`, `warningCode`, `stopSlug`, `safetyStatusSnapshot`, `safetyRecordVersion`, `safetyVerifiedAtSnapshot`, `acknowledgedAt` | `uuid`, `text`, `integer`, `timestamptz` | `ON DELETE RESTRICT` on `thread_id`, index `(thread_id, plan_hash, warning_code, stop_slug)` |
| **`ai_tool_audit_logs` (mod)** | `turnId`, `toolCallId`, `idempotencyKey`, `resultScrubbedJson` | `text`, `jsonb` | `UNIQUE(idempotency_key) WHERE idempotency_key IS NOT NULL`, index `(thread_id, turn_id, tool_name, execution_status)` |
| **`ai_daily_usage` (mod)** | `pdfRenderCount`, `pdfFailureCount` | `integer` | `NOT NULL DEFAULT 0` |
| **`ai_knowledge_chunks` (mod)** | `chunkIndex`, `sourceContentHash`, `approvalStatus`, `contentClass`, `sourceAttribution`, `sourceUrl`, `contentVerifiedAt`, `contentExpiresAt` | `integer`, `text`, `rag_approval_status`, `rag_content_class`, `timestamptz` | Partial HNSW/GIN `WHERE approval_status = 'approved'`, partial B-tree `(locale, content_verified_at DESC, id ASC) WHERE approval_status = 'approved' AND content_verified_at IS NOT NULL`, partial unique `(locale, source_type, source_id, chunk_index) WHERE approval_status = 'approved'` / `'draft'` |

#### 5.3 RLS Policy Matrix (`ENABLE` + `FORCE ROW LEVEL SECURITY`)
*   `ai_threads`: `staff_worker_all`, `traveler_select/insert/update`, `anonymous_select/insert/update`, `traveler_claim_anon_select` (`FOR SELECT`), `traveler_claim_anon` (`FOR UPDATE`).
*   `ai_messages`, `ai_approval_operations`, `ai_planner_states`, `ai_tool_audit_logs`: `staff_worker_all`, `traveler_own`, `anonymous_own` scoped via `ai_threads`.
*   `ai_safety_acknowledgments`: `SELECT`/`INSERT` only for owning `traveler`/`anonymous`, `SELECT`-only for staff, zero `UPDATE`/`DELETE`.
*   `tourist_destinations`, `curated_route_corridors`, `travel_interests`, `destination_interests`, `experience_interests`: `public_read` (`FOR SELECT`, active records), `staff_worker_all`.
*   `ai_daily_usage`: Migration `0009` enables `ENABLE` + `FORCE ROW LEVEL SECURITY` with `staff_worker_all` + `ai_usage_definer` UTC-date-scoped policies (no `app_runtime` policy).

### 6. Safety Validation Rules (Fail-Closed, Road Routing, H-1, WIB)

1. **Fail-Closed Verification & Expiry:** `safetyVerifiedAt IS NULL OR safetyExpiresAt IS NULL OR safetyExpiresAt <= now()`, or missing/expired/`unknown`/`unavailable` `RoadRouteEstimate`, evaluates to `unknown_or_expired` (`valid: false`, `pdfAllowed: false`).
2. **Precedence:** `closed_or_frozen` > `unknown_or_expired` > `operational_ineligible` > `caution_confirmation_required` > `caution_ordinary` > `unverified_external_ops` > `safe`.
3. **Padang H-1 Arrival Buffer & WIB:** `stops[]` earlier Padang stop (`serviceDate <= subtractDaysWib(S, 1)`) OR `hasPadangHMinus1Buffer === true`. All `YYYY-MM-DD` dates evaluate at `12:00:00+07:00` (`Asia/Jakarta`).

### 7. Hybrid RAG Candidate Selection (`search_knowledge`) `[Proposed]`

1. **Stage 1 (Partial Indexes):** Query `candidateLimit = Math.min(limit * 8, 80)` from `ai_knowledge_chunks_approved_embedding_hnsw_idx` and `ai_knowledge_chunks_approved_fts_gin_idx` (`WHERE approval_status = 'approved'`), then filter by `locale`, `sourceType`/destination, and SQL freshness (`content_verified_at IS NOT NULL AND content_expires_at > now()`).
2. **Stage 2 (Bounded Candidate Fallback — Not Exhaustive Past 500 Rows):** If `< limit` valid chunks remain, execute with `SET LOCAL statement_timeout = '150ms'` using the partial B-tree index `(locale, content_verified_at DESC, id ASC) WHERE approval_status = 'approved' AND content_verified_at IS NOT NULL`:
   ```sql
   WITH candidates AS MATERIALIZED (
     SELECT * FROM public.ai_knowledge_chunks
     WHERE approval_status = 'approved'
       AND locale = $1
       AND ($4::text IS NULL OR source_type = $4::ai_source_type)
       AND ($5::uuid IS NULL OR source_id = $5)
       AND content_verified_at IS NOT NULL
       AND content_expires_at > now()
     ORDER BY content_verified_at DESC, id ASC
     LIMIT 500
   )
   SELECT *, (embedding <=> $2) AS vec_dist, ts_rank_cd(fts_tsv, websearch_to_tsquery('simple', $6)) AS fts_rank
   FROM candidates;
   ```
   Deterministic ordering `(content_verified_at DESC, id ASC)` runs **before** `LIMIT 500` so truncation is reproducible, and both vector + FTS scores are merged via `rankHybridRagChunks` (`0.65` vector + `0.35` FTS RRF). Return `{ chunks, evidenceGap, retrievalMode: 'stage1_index' | 'stage2_bounded_fallback', candidatePoolCapped: boolean, retrievalDegraded?: boolean }` (`candidatePoolCapped: true` if `500` rows hit; `retrievalDegraded: true` on `150ms` timeout) without claiming exhaustive recall. Static `safety_policy` chunks use deterministic UUIDv5 `source_id`s.
3. **Ranking & Empty Result:** Merge via `rankHybridRagChunks` (`0.65` vector + `0.35` FTS RRF); if `0` chunks remain, return `{ chunks: [], evidenceGap: true }`.

### 8. PDF Cancellation & Single-Instance Concurrency `[Proposed]`

*   **Signal Composition:** `AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(input.signal ? [input.signal] : [])])`.
*   **Option A — Single-Instance Deployment Enforcement (`deploy/systemd/ensu-web.service`):** Production runs `1` active `ensu-web` process (`CONCIERGE_PDF_MAX_INSTANCES=1`, `CONCIERGE_PDF_ALLOW_MULTI_INSTANCE='false'`). Process-local semaphore (`3`, `finally`-released, `503 PDF_CONCURRENCY_BUSY`) enforces the deployment-wide cap **only** while `CONCIERGE_PDF_ALLOW_MULTI_INSTANCE === 'false'`. Scaling to multiple web replicas **requires** implementing Option B (PostgreSQL `pdf_concurrency_leases` with `expires_at > clock_timestamp()`, atomic acquire/release, and crash recovery) first.

### 9. Executable RAG Editorial Approval Workflow `[Proposed]`

Same as v5: `SUMATRA_SAFETY_POLICIES`, content classes (`operational_notice` 7d, `access_schedule` 30d, `stable_editorial` 180d), `sourceContentHash` `'draft'` insertion leaving `'approved'` live, `packages/db/scripts/approve-rag-chunks.ts` transactional approval/rollback, and 30-day `'archived'`/orphan cleanup.

### 10. Buildable 5-Phase Implementation Plan (Explicit `Create` / `Modify` Tags)

*   **Phase 1 — Domain Ports, Constants, Policies & AI Router Isolation Contract (Zero DB Schema Dependency):**
    *   `Modify`: `packages/shared/src/index.ts`, `packages/domain/src/safety/index.ts`, `packages/domain/src/ai-guardrails/validate-itinerary.ts`, `packages/domain/src/ai-guardrails/rag-retrieval.ts`, `packages/domain/src/ai-guardrails/tools-registry.ts`, `packages/domain/src/ai-guardrails/index.ts`, `packages/domain/src/rate-limit/index.ts`, `packages/domain/package.json`, `packages/integrations/package.json`, `packages/integrations/src/cloudflare-pdf/index.ts`, `packages/integrations/src/ai-router/index.ts` (tri-state `CapabilityStatus`, text-only `openrouter/free`, `onBeforeToolCall` safety), `.env.example`.
    *   `Create`: `packages/domain/src/safety/policies.ts`, `packages/domain/src/ai-guardrails/road-routing.ts` (`RoadRoutingProvider`), `packages/domain/src/ai-guardrails/rag-freshness.server.ts`, `apps/web/src/lib/concierge-config.server.ts`, `packages/integrations/src/cloudflare-embeddings/index.ts`, `packages/integrations/src/ai-router/index.test.ts`, `packages/integrations/src/ai-router/live-probe.ts`.
    *   *Gate:* `bun run typecheck && bun --filter @encounter/domain test && bun --filter @encounter/integrations test`.
*   **Phase 2 — Database Schema, Migration `0009`, RLS, RPCs & Test Harness:**
    *   `Modify`: `packages/db/src/index.ts`, `packages/db/src/schema/enums.ts` (`aiApprovalOperationStatusEnum`), `packages/db/src/schema/ai.ts` (`aiApprovalOperations`), `packages/db/src/schema/catalog.ts`, `packages/db/src/schema.ts`, `packages/db/package.json`, `bun.lock`.
    *   `Create`: `packages/db/src/schema/destinations.ts` (`touristDestinations`, `curatedRouteCorridors` if Option B approved), `packages/db/drizzle/0009_ai_concierge_planner_rls.sql`, `packages/db/scripts/bootstrap-ai-usage-role.sql`, `packages/db/drizzle.test.config.ts`, `packages/db/vitest.config.ts`, `packages/db/src/__tests__/setup-test-db.ts`, `packages/db/src/__tests__/ai-rls-and-triggers.test.ts`, `.github/workflows/ci.yml`.
    *   *Gate:* `bun --filter @encounter/db db:migrate:test && bun --filter @encounter/db test && bun run typecheck`.
*   **Phase 3 — Worker RAG Sync, Editorial Approval Script & Async Thread Compaction:**
    *   `Modify`: `apps/worker/package.json`, `apps/worker/src/boss.ts`, `apps/worker/src/index.ts`, `apps/worker/src/jobs/rag-sync.ts`, `deploy/systemd/ensu-worker.service`.
    *   `Create`: `apps/worker/vitest.config.ts`, `apps/worker/src/jobs/ai-thread-compact.ts`, `apps/worker/src/jobs/rag-sync.test.ts`, `apps/worker/src/jobs/ai-thread-compact.test.ts`, `packages/db/scripts/approve-rag-chunks.ts`.
    *   *Gate:* `bun --filter @encounter/worker test && bun run typecheck && bun run build`.
*   **Phase 4 — Web Server Adapters, `concierge.ts` Alignment & API Routes (Gated on Road-Routing Approval):**
    *   `Modify`: `apps/web/src/server/booking-request.server.ts`, `apps/web/src/server/destination-search.server.ts`, `apps/web/src/routes/api/concierge.ts` (`approval_decision` + `expectedRevision >= 1`), `apps/web/src/routes/api/concierge.test.ts`, `apps/web/src/server/booking-request.test.ts`, `deploy/systemd/ensu-web.service`, `deploy/nginx/ensu.conf` (apply `ensu_concierge` rate limit, `64k` body cap, `proxy_buffering off`, and timeouts to `/api/concierge/thread`, `/api/concierge/thread/claim`, `/api/concierge/planner-state`, `/api/concierge/pdf`).
    *   `Create`: `apps/web/src/server/concierge-safety.server.ts` (`validateItineraryWithDb` + approved `RoadRoutingProvider`), `apps/web/src/server/concierge-context.server.ts`, `apps/web/src/server/concierge-pdf.server.ts` (single-instance guard), `apps/web/src/routes/api/concierge.thread.ts` (read-only `GET`), `apps/web/src/routes/api/concierge.thread.claim.ts` (explicit `POST` claim), `apps/web/src/routes/api/concierge.planner-state.ts`, `apps/web/src/routes/api/concierge.pdf.ts`.
    *   *Gate:* `bun --filter @encounter/web test && bun run typecheck && bun run build`.
*   **Phase 5 — Frontend Dual-Mode UI & E2E Verification:**
    *   `Modify`: `apps/web/src/components/ai/ConciergeDrawer.tsx`, `apps/web/src/components/ai/ApprovalInterruptCard.tsx`, `apps/web/src/routes/$locale._public.tsx`, `apps/web/tests/e2e/cuj7-ai-concierge.spec.ts`.
    *   `Create`: `apps/web/src/components/ai/GuidedPlanner.tsx`, `apps/web/src/components/ai/PlanWorkspace.tsx`, `apps/web/tests/e2e/concierge-dual-mode.spec.ts`.
    *   *Gate:* `bun run build && bun run typecheck && bun run lint && bun run check && bun run test && bun run ai:eval && bun run test:e2e`.

--------------------------------------------------------------------------------

## Decision Register & Finding Traceability Matrix (v6)

| Finding | Severity | Decision | Updated Location | Technical Rationale | Verification / Test Coverage | Owner Approval Gate |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **A: Dynamic `openrouter/free` tool safety** | Blocker | **Accept** | Tech Plan §4, §5.2–5.3 | `@tanstack/ai` runs server tools before `response.model` check; `openrouter/free` restricted to text-only `concierge` chat (`tools: []`, `onBeforeToolCall` hard-block). | Tests: no tool execution, no booking, no planner mutation, tool-required fails closed (`503`), missing/bad `response.model`, no paid fallback. | None (enforces dev safety) |
| **B: Approval continuation identity** | Blocker | **Accept** | Tech Plan §3, §4.5, §5.2, Plan §2.1–2.2 | Durable `ai_approval_operations` (`approvalOperationId`, `decisionIdempotencyKey`, `expectedLeaseGeneration`, `canonicalArgsJson`) keeps `user.payloadSha256` immutable and prevents duplicate/revived bookings. | Unit/integration/concurrency/E2E: duplicate clicks, concurrent approve/reject (`409`), stale generation, expired (`410`), recovery without duplicate booking. | Product/Legal (retention window) |
| **C: Planner `expectedRevision >= 1`** | Major | **Accept** | Tech Plan §4.4–4.5, Plan §3.2 | `generate_plan` & `refine_plan` require `expectedRevision >= 1` (`400`/`409 PLANNER_REVISION_CONFLICT`); first-state creation isolated to `PATCH` when absent; acks stay revision-neutral. | Tests: two tabs same revision, generate vs refine race, stale generate/refine, first creation, duplicate retry, ack during mutation. | None |
| **D: Replace `ST_Distance` drive heuristic** | Blocker | **Accept** | Tech Plan §5, Plan §3.1, §6 | `RoadRoutingProvider` replaces unverified `ST_Distance / 35 * 1.35`; missing/expired routes return `unknown`/`unavailable` and fail closed; `4.5h/day` in `Asia/Jakarta` excludes ferry/waiting. | Tests: valid route, missing, expired, outage, post-plan route change, family cap, ferry separation, client/LLM drive-time rejection. | **Owner/Ops** (Option A API vs Option B `curated_route_corridors`) |
| **E: RAG exact-scan vs bounded fallback** | Major | **Accept (Option B)** | Tech Plan §6, Plan §7 | Stage 2 explicitly defined as deterministic `LIMIT 500` bounded candidate fallback (`ORDER BY content_verified_at DESC, id ASC`) with `150ms` timeout and `candidatePoolCapped` metadata. | Tests: sparse eligible, `> 500` chunks, stale domination, locale/dest filters, low density, timeout, deterministic ranking. | Ops (latency target) |
| **F: OpenRouter Free dev privacy** | Major | **Accept** | Tech Plan §2, NFR Security | `AI_ENVIRONMENT=development` is synthetic-only (Classes 1–3) regardless of `OPENROUTER_REQUIRE_ZDR`; separate policies for LLM, `bge-m3`, and Browser Run `/pdf`. | Sentinel-string & data-class tests proving Class 4/5 fixtures blocked pre-adapter even when `OPENROUTER_REQUIRE_ZDR=true`. | Owner/Legal/Ops (prod ZDR/DPA & CF PDF privacy) |
| **G: Tri-state `CapabilityStatus`** | Major | **Accept** | Tech Plan §5.2–5.3, §7 | `verified_supported \| verified_unsupported \| unknown`; only `verified_supported` grants runtime capability; unprobed flags default `unknown`; probe failures downgrade. | Tests for all 3 states, stale evidence, model/adapter change invalidation, dynamic `openrouter/free`, downgrade after failed probe. | Owner/Ops (live probe execution) |
| **H: Real PDF concurrency boundary** | Major | **Accept (Option A)** | Tech Plan §7, Plan §1, §8 | Verified single `ensu-web` VPS topology; enforce `CONCIERGE_PDF_MAX_INSTANCES=1` & `CONCIERGE_PDF_ALLOW_MULTI_INSTANCE='false'` guard; scaling requires Option B DB lease. | Tests: single-instance saturation (`503`), cancellation, crash/finally release, multi-instance guard rejection. | Owner/Ops (CF plan tier & caps) |
| **12.1: `GET /thread` side effects** | Major | **Accept** | Tech Plan §3, §4.2–4.3 | `GET /api/concierge/thread` is strictly read-only (`Cache-Control: no-store`); anonymous thread claiming moved to explicit `POST /api/concierge/thread/claim`. | Tests: browser prefetch, repeated hydration, concurrent sign-in & claim, ownership preservation, zero crawler capture. | None |
| **12.2: Authorized `AI_LIVE_PROBE=1`** | Minor | **Accept** | Tech Plan §7 | Synthetic-only, zero booking tools, `maxOutputTokens <= 256`, `15s` timeout, `response.model` logging, 30-day expiry, capability downgrade, zero DB writes. | Manual `live-probe.ts` dry-run & CI exclusion test (`ci` rejects `AI_LIVE_PROBE=1`). | Owner/Ops (credentials) |

## Mandatory Acceptance Tests (v6 Additions)

*   **Dynamic Fallback:** No tool execution, no booking, no planner mutation, missing/unexpected `response.model` blocked, tool-required operation fails closed (`503`) without `openrouter/free`, zero paid fallback.
*   **Approval Continuation:** Idempotent replay on duplicate clicks, `409` on concurrent approve/reject, `409` on stale generation, `410` on expired approval, immutable `user.payloadSha256`, zero duplicate booking on recovery.
*   **Planner Concurrency:** Required `expectedRevision >= 1` on existing state (`generate_plan`, `refine_plan`, `PATCH`), first-state creation, concurrent generate/refine race, stale rejection, acknowledgment during concurrent mutation.
*   **Road Routing:** Valid route, missing (`unknown`), expired (`unknown_or_expired`), source outage, post-planning route change invalidation, `4.5h/day` family cap, ferry/transfer exclusion, client/LLM drive-time rejection.
*   **RAG:** Stage 1 partial index, Stage 2 deterministic bounded `LIMIT 500` fallback, `> 500` eligible chunks (`candidatePoolCapped: true`), sparse/locale/destination/stale filtering, `150ms` timeout degradation.
*   **Privacy:** Synthetic-only enforcement with `OPENROUTER_REQUIRE_ZDR=true`, Class 4/5 sentinel blocking pre-adapter, prod ZDR/DPA gates, `bge-m3`/PDF data-class enforcement.
*   **Model Capabilities:** `verified_supported`, `verified_unsupported`, `unknown` routing behavior, stale evidence invalidation, model/adapter change invalidation, dynamic `openrouter/free` restriction, probe downgrade.
*   **PDF Concurrency:** Single-instance semaphore saturation (`503`), multi-instance guard failure when `CONCIERGE_PDF_ALLOW_MULTI_INSTANCE=true` without Option B, cancellation (`AbortSignal`), crash/finally release.
*   **GET Thread & Claim:** Prefetch zero-mutation check, repeated hydration, concurrent sign-in + `POST /api/concierge/thread/claim`, ownership preservation.
