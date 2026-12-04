# AI Concierge — Dual-Mode Travel Planner

*   **Author:** riomastri
*   **Status:** Proposed
*   **Date:** 2026-12-03
*   **Version:** v5 (Final Pre-Implementation Architecture Hardening)
*   **Baseline Platform PRD:** [encounter-sumatra-mvp-marketplace.md](file:///D:/Website/Projects/EncounterSumatra/platform-ensu/docs/designs/encounter-sumatra-mvp-marketplace.md) (`ED-08`, `OP-01`–`OP-14`)

> **Evidence Tagging Convention:** Claims in this specification are tagged as **`[Verified]`** (confirmed in repository source/migrations/packages), **`[Proposed]`** (new design not yet implemented), **`[Assumption]`** (unverified runtime/external behavior), or **`[Requires Approval]`** (requires Owner, Ops, Editorial, Safety, or Legal sign-off).

--------------------------------------------------------------------------------

## Overview

Encounter AI Concierge extends the existing `ConciergeDrawer` and `/api/concierge` stack in `platform-ensu` into a dual-mode travel planner available across public pages. It combines two primary conversation modes—**Guided** (deterministic progressive preferences, conditional branching, and structured itinerary assembly) and **Chat** (free-form travel questions, itinerary explanations, and follow-up refinements)—with a **Plan** workspace/presentation state that displays the active itinerary draft, safety notices, verified-vs-unverified labels, and on-demand PDF export. **Plan** is a workspace view inside the drawer, not a third conversation mode.

The planner grounds factual claims in `platform-ensu` PostgreSQL data and approved `ai_knowledge_chunks`, persists full-turn conversation transcripts alongside canonical structured planner state, enforces database-authoritative safety status checks separately from operational verification protocols and explicit-intent product availability checks, delivers free personalized itinerary PDFs on demand via Cloudflare Browser Run without R2 storage, and keeps paid Ready-Made Itinerary PDFs (`itinerary_products` / `itinerary_orders`) separate for Phase 2 catalog expansion.

## The Problem

`[Verified]` The repository already ships `ConciergeDrawer` (`apps/web/src/components/ai/ConciergeDrawer.tsx`), `/api/concierge` (`apps/web/src/routes/api/concierge.ts`, `@tanstack/ai ^1.8.0` + 13 controlled tools), `ApprovalInterruptCard` (`apps/web/src/components/ai/ApprovalInterruptCard.tsx`), `ai_threads`, `ai_messages`, `ai_knowledge_chunks`, `ai_daily_usage`, and `renderPdfViaCloudflareBrowserRun` (`packages/integrations/src/cloudflare-pdf/index.ts`), but five architectural gaps prevent it from serving as the dual-mode travel planner:

1. **No structured guided planning or durable recovery:** `ConciergeDrawer` generates an ephemeral `crypto.randomUUID()` `threadId` on mount, has no `GET /api/concierge/thread` hydration endpoint, and `/api/concierge` only inserts the latest user message with `modelProvider: 'pending'` without persisting assistant responses or structured planner state. Additionally, `concierge.ts` (lines 582–604) currently pre-inserts `aiToolAuditLogs` in a separate transaction before calling `createBookingRequestCore` (`apps/web/src/server/booking-request.server.ts`), and reads/writes `aiDailyUsage` directly under `{ actorRole: 'worker' }` (lines 268–368, 731–754).
2. **Lifetime session cap from request limits:** `/api/concierge` rejects requests exceeding `MAX_MESSAGES = 30` or `MAX_TOTAL_CHARS = 24000` with HTTP 400, conflating per-request model context limits with lifetime conversation history.
3. **Caller-trusted and hardcoded safety checks:** `validateItinerary` (`packages/domain/src/ai-guardrails/validate-itinerary.ts`) trusts caller/LLM-supplied `isFrozenSafety` and relies on a hardcoded Gunung Marapi block in `packages/domain/src/safety/index.ts`, while `isPacuJawiDateValidWib` only checks Saturday WIB calendar eligibility without distinguishing operational event availability. Additionally, `calculateRouteDef` and `generateItineraryDraftDef` in `concierge.ts` (lines 508, 555) currently return hardcoded placeholder `estimatedDriveHours` (`3.5` / `4.5`).
4. **Disconnected RAG and conflated freshness timestamps:** `handleRagSyncJob` (`apps/worker/src/jobs/rag-sync.ts`) writes `ZERO_EMBEDDING_1024` placeholders with `onConflictDoNothing()`, `ai_knowledge_chunks.updatedAt` auto-updates on any technical DB write, and no retrieval tool is wired into `/api/concierge`.
5. **No free personalized PDF export or destination/interest domain entities:** `generate_itinerary_pdf` redirects to paid Ready-Made checkout, `regions` (`packages/db/src/schema/geo.ts`) only models administrative `kabupaten`/`kota` (not tourist attractions), and `experience_category` is a 5-value operational enum unsuitable for traveler interests or styles.

## Goals

*   **Dual-Mode UX with Plan Workspace:** Extend `ConciergeDrawer.tsx` (desktop floating panel; mobile bottom-sheet/full-screen) with `Guided` and `Chat` primary modes plus a `Plan` workspace tab, preserving non-locking route `contextHint` seeding and existing explicit-intent `check_product_availability` and approval-gated `create_booking_request` (`ApprovalInterruptCard`) tools.
*   **Durable Persistence & Recovery:** Persist canonical user turns, completed assistant responses (`partsJson`), real `modelProvider`, idempotency keys, and interrupted-turn statuses in `ai_messages`, paired with canonical `ai_planner_states` and `GET /api/concierge/thread` so anonymous reload and authenticated cross-device resumption persist across page reloads and authenticated sessions under `evaluateThreadOwnership`.
*   **Transcript vs. Context Separation:** Keep the full conversation in `ai_messages` and canonical preferences/draft in `ai_planner_states` while constructing bounded LLM context windows server-side so sessions exceeding 30 messages and 24,000 characters continue without HTTP 400 truncation errors.
*   **Database-Authoritative Safety, Operational Verification, and Product Availability Separation:** Introduce `tourist_destinations` and `travel_interests` (keeping `travelStyle` and `budgetTier` as typed domain configs), and distinguish three verification layers:
    *   *Safety status:* Resolved server-side from PostgreSQL by `validateItineraryWithDb` (with provenance, `safetyVerifiedAt`, and `safetyExpiresAt`), failing closed when verification or expiry timestamps are missing or expired.
    *   *Operational verification & eligibility:* Time-sensitive or calendar-dependent conditions (such as Pacu Jawi Saturday WIB eligibility vs. operational event confirmation, Mentawai H-1 Padang arrival buffer, Syahbandar harbor permits, and BMKG sea-state clearance) surfaced via explicit classifications and confirmation protocols.
    *   *Product availability:* Actual bookable inventory checked only on explicit user intent through `check_product_availability`.
*   **Grounded Hybrid RAG with Class-Based Freshness:** Replace placeholder zero vectors in `handleRagSyncJob` with `@cf/baai/bge-m3` embeddings, separate `contentVerifiedAt` from technical indexing timestamps, wire locale-aware hybrid retrieval (`rankHybridRagChunks`) into `/api/concierge` with source attribution, and surface explicit evidence gaps instead of LLM guesswork.
*   **Cost-Controlled On-Demand Free PDFs:** Deliver free personalized itinerary PDFs on demand via Cloudflare Browser Run without R2 storage, guarded by strict HTML escaping, self-contained HTML templates, complexity/size caps, timeouts, per-session/user `RATE_LIMIT_POLICIES`, per-instance concurrency limits, and a global `ai_daily_usage` circuit breaker.

## Non-Goals

*   Replacing `ConciergeDrawer` or `/api/concierge` with a separate application or standalone chatbot page.
*   Permanent R2 storage for free personalized itinerary PDFs.
*   Shareable public session URLs or email-link save-progress without signing in.
*   Unrestricted web search or retrieval from unapproved external sources.
*   Auto-invoking `check_product_availability` or `create_booking_request` during itinerary generation.
*   Phase 2 Ready-Made Itinerary Marketplace expansion (`itinerary_products` metadata, compatibility ranking, daily preview pages) and Phase 3 multi-service automated booking orchestration.

## Verified Repository Baseline & Open Questions

### Verified Repository Facts

*   **`@tanstack/ai` (`^1.8.0`) & OpenAI-Compatible Adapters:** `[Verified]` in `bun.lock`, `packages/integrations/package.json`, `node_modules/@tanstack/ai/dist/esm/stream-to-response.d.ts`, `packages/integrations/node_modules/@tanstack/ai-openai/dist/esm/compatible/index.d.ts`, and `apps/web/src/routes/api/concierge.ts` that `@tanstack/ai@1.8.0`, `@tanstack/ai-openai@1.2.0`, `@tanstack/openai-base@1.1.0`, `openai@7.65.0`, and `@tanstack/ai-cloudflare@1.2.1` are installed. `chat()`, `toServerSentEventsResponse()`, and `toServerSentEventsStream(stream, abortController)` exist, `StreamChunk` emits `RUN_STARTED`, `TEXT_MESSAGE_*`, `TOOL_CALL_*`, `RUN_FINISHED`, and `RUN_ERROR`, and `OpenAICompatibleChatAdapter` (`openaiCompatible` / `openaiCompatibleText`) targets `{baseURL}/chat/completions` with `maxTokensKey = "max_tokens"` and extracts `delta.reasoning_content` / `delta.reasoning` / `delta.reasoning_text`.
*   **Existing AI Router, Deployment Units & Model Invocation Sites:** `[Verified]` `packages/integrations/src/ai-router/index.ts` (lines 14–180) currently defines `AiProviderRoute` as `'cloudflare_glm_4_7_flash' | 'alibaba_sg_qwen3_7_flash' | 'alibaba_sg_qwen3_7_plus' | 'openrouter_byok_zdr'`, routes via `decideAiProviderRoute({ cfNeuronsEstimatedToday, complexityTier })` with cross-provider fallback, and embeds `@cf/baai/bge-m3` via `createCloudflareEmbeddingAdapter`. `.env.example` (lines 60–66) currently documents `AI_MODE`, `ALIBABA_MODEL_STUDIO_API_KEY`, `ALIBABA_MODEL_STUDIO_BASE_URL`, `OPENROUTER_API_KEY`, and `OPENROUTER_BASE_URL`. `apps/web/src/routes/api/concierge.ts` calls `resolveAiTextAdapter` (line 379), inserts user messages with `modelProvider: 'pending'` (line 353), and records `cfNeuronsEstimated`/`cfRequestCount`/`alibabaFailoverCount` in `aiDailyUsage` (lines 726–754). `deploy/systemd/ensu-web.service` and `deploy/systemd/ensu-worker.service` run on a 4 GB VPS with `EnvironmentFile=/etc/ensu/ensu.env` and `Environment=NODE_ENV=production`. `v5` replaces this generative routing with strict `APP_DEPLOYMENT_ENVIRONMENT` + `AI_ENVIRONMENT` isolation while retaining `@cf/baai/bge-m3` for RAG embeddings and `renderPdfViaCloudflareBrowserRun` for PDFs.
*   **Cloudflare Browser Run & Runtime:** `[Verified]` `apps/web/package.json` specifies `"engines": { "node": ">=26.0.0" }` (`@types/node: ^26.6.11`), supporting `AbortSignal.any(...)` and `AbortSignal.timeout(...)`. `packages/integrations/src/cloudflare-pdf/index.ts` exports `renderPdfViaCloudflareBrowserRun`, which posts `{ html, pdfOptions: { format: 'A4', printBackground: true } }` and buffers `await response.arrayBuffer()`.
*   **PostgreSQL & `pgvector`:** `[Verified]` `docker/postgres/Dockerfile` uses `postgis/postgis:18-3.7` and installs `postgresql-18-pgvector`. `packages/db/drizzle/0002_rls_and_indexes.sql` defines `ai_knowledge_chunks_embedding_hnsw_idx` (`hnsw (embedding vector_cosine_ops)`) and `ai_knowledge_chunks_fts_gin_idx`. `packages/db/drizzle/0004_rls_remaining_tables.sql` enables `FORCE ROW LEVEL SECURITY` on `ai_threads`, `ai_messages`, `ai_tool_audit_logs`, `ai_escalations`, and `rate_limit_buckets` (**not** on `ai_daily_usage`, which currently has no RLS in any migration).
*   **Ownership, Approval & Safety Constants:** `[Verified]` `evaluateThreadOwnership` and `claim_for_user` in `apps/web/src/routes/api/concierge.ts` (lines 76–97, 275–294); `ApprovalInterruptCard` in `apps/web/src/components/ai/ApprovalInterruptCard.tsx`; `expansionWave` (`1..4` smallint in `packages/db/src/schema/geo.ts`, where Wave 1 = core West Sumatra + 1P Mentawai per PRD `ED-04`); `FAMILY_MAX_DRIVE_HOURS_PER_DAY = 4.5` in `packages/shared/src/index.ts`; and `ORANGUTAN_BIOSECURITY_PROTOCOL` (currently module-private `const` at line 30 of `packages/domain/src/ai-guardrails/validate-itinerary.ts`).
*   **Test & CI Baseline:** `[Verified]` `packages/integrations/package.json`, `packages/db/package.json`, and `apps/worker/package.json` currently lack `vitest` and `"test"` scripts; `packages/db/drizzle/meta/_journal.json` ends at `0008`; `.github/workflows/ci.yml` does not exist.

### Open Questions & Owner Approval Gates

1. **Cloudflare Browser Run Streaming Behavior `[Assumption]`:** Unverified whether live Cloudflare `/browser-rendering/pdf` streams `response.body` incrementally or buffers upstream; design supports `response.body` pass-through when non-null with a bounded `Uint8Array` fallback (`CONCIERGE_PDF_MAX_BYTES`).
2. **pgvector Minor Version `[Assumption]`:** `docker/postgres/Dockerfile` installs `postgresql-18-pgvector` without pinning `>= 0.8.0`. Therefore, RAG retrieval does **not** assume `hnsw.iterative_scan` support and uses partial `approved` indexes + bounded exact-scan fallback.
3. **Operational Quotas, Latency Targets, Provider Accounts, Privacy, Budgets & Failover `[Requires Approval — Owner / Ops / Editorial / Safety / Legal]`:** PDF timeout/size/stop/concurrency/daily caps, rate-limit policies, production Alibaba workspace ID / generic Singapore endpoint (`ALIBABA_BASE_URL`), Xiaomi MiMo billing plan and regional Singapore endpoint (`MIMO_BASE_URL`), provider credentials and quotas, provider token budgets, approved production failover behavior, OpenRouter `:free` / Alibaba / Xiaomi / Cloudflare privacy & ZDR terms, preview/staging profile binding (`APP_DEPLOYMENT_ENVIRONMENT=preview`), Cloudflare embedding & Browser Run PDF operating costs, p95 latency targets (`< 150 ms` state/catalog, `< 200 ms` RAG), and RAG TTLs require explicit sign-off before implementation.
4. **Retention & Deletion Windows `[Requires Approval — Product / Legal]`:** Unclaimed anonymous thread cleanup, authenticated transcript retention, and privileged administrative purge/anonymization of `ai_safety_acknowledgments` require Product/Legal approval before implementation.
5. **Unverified Live Model Endpoint Capabilities `[Assumption]`:** OpenRouter web metadata indicates `nvidia/nemotron-3-ultra-550b-a55b` and `baidu/ernie-5.5-flash-preview` list `tools`, `tool_choice`, `response_format`, and `structured_outputs`, and Alibaba `qwen3.7-flash` and Xiaomi `mimo-v2.6-pro` document OpenAI-compatible `tools` and `response_format`; however, live `:free` endpoint parameter enforcement (especially Nemotron `:free` `response_format` / `json_schema` / `tool_choice` / `parallelToolCalling`, ERNIE preview strict `json_schema` adherence, and OpenRouter `:free` ZDR / `data_collection: 'deny'` availability), streaming `tool_calls` chunking on `mimo-v2.6-pro`, and exact production rate/output caps have not been runtime-probed against live API keys and remain `[Assumption]` until authorized `AI_LIVE_PROBE=1` verification.

## Critical User Journeys (CUJs)

### CUJ 1: Guided Itinerary Creation, Reload Recovery, and Cross-Device Claim

*   **Given**: An anonymous traveler browses a public page (`apps/web/src/routes/$locale._public.tsx`, optionally carrying a route `contextHint`) with an existing `ensu_ai_anon` cookie or no prior thread.
*   **When**: The traveler opens `ConciergeDrawer` in `Guided` mode (seeing `contextHint` as a non-locking suggestion), selects a destination from official `tourist_destinations` data, answers progressive and conditional steps, uses Back navigation to edit an earlier answer, reviews the preference summary, confirms itinerary generation into the `Plan` workspace, reloads the browser, and later signs in on the original device before opening the session on a second device.
*   **Then**: Guided steps mutate canonical `ai_planner_states` deterministically via `PATCH /api/concierge/planner-state`; confirming generation invokes `POST /api/concierge` (`action: 'generate_plan'`) to assemble and validate the draft via `validateItineraryWithDb` and switch to the `Plan` workspace; reloading calls `GET /api/concierge/thread` to restore the full transcript, guided progress, and `Plan` state; and signing in triggers `claim_for_user` under `evaluateThreadOwnership` so the session is recoverable on the second device.

### CUJ 2: Long-Session Follow-Up Chat and Explicit Booking Request

*   **Given**: A traveler has an active thread whose `ai_messages` history exceeds 30 messages and 24,000 characters.
*   **When**: The traveler switches to `Chat` mode to ask follow-up questions about an itinerary stop and explicitly asks to check availability and request a booking for a specific experience.
*   **Then**: The server constructs a bounded LLM context from `ai_planner_states`, a worker-compacted rolling summary of older turns, and recent completed messages without rejecting the request or mutating `ai_planner_states`; hybrid RAG cites provenance-backed chunks; completed assistant turns persist idempotently; and `create_booking_request` triggers `ApprovalInterruptCard` only on explicit user intent.

### CUJ 3: Safety-Blocked / Expired-Data Handling and On-Demand Free PDF Export

*   **Given**: A traveler includes a destination or experience whose DB safety record is closed, frozen, missing, or expired, or requests a free PDF export of a valid `Plan`.
*   **When**: `validateItineraryWithDb` evaluates the draft, or the traveler clicks Export PDF (`POST /api/concierge/pdf`).
*   **Then**: The validator blocks closed/frozen/missing/expired items, flags calendar-ineligible stops separately from safety closures, and surfaces manual confirmation protocols for unverified external operations (Pacu Jawi event operation, Syahbandar/BMKG clearance); for valid plans, `POST /api/concierge/pdf` enforces `rate_limit_buckets`, per-instance concurrency, and `ai_daily_usage` circuit breakers, escapes HTML, and delivers an A4 PDF with zero R2 persistence.

## Technical Plan (Architecture)

### 1. System Architecture & Data Flow

```mermaid
flowchart LR
  UI["ConciergeDrawer (Guided | Chat + Plan Workspace)"] -->|GET /thread| API_T["GET /api/concierge/thread"]
  UI -->|PATCH /planner-state| API_P["PATCH /api/concierge/planner-state"]
  UI -->|POST /api/concierge| API_C["POST /api/concierge (SSE + Terminal Persist)"]
  UI -->|POST /api/concierge/pdf| API_PDF["POST /api/concierge/pdf"]

  API_T --> AUTH["evaluateThreadOwnership (ensu_ai_anon / Better Auth)"]
  API_P --> AUTH
  API_C --> AUTH
  API_PDF --> AUTH

  API_C --> CTX["concierge-context.server.ts (ai_planner_states + summary + recent window)"]
  CTX --> LLM["ai-router (AI_ENVIRONMENT: dev=OpenRouter Free | prod=Alibaba qwen3.7-flash / Xiaomi mimo-v2.6-pro)"]
  API_C --> TOOLS["Tools: search_knowledge, validateItineraryWithDb, explicit check_product_availability & create_booking_request"]

  TOOLS --> PG[("PostgreSQL (ai_threads, ai_messages, ai_planner_states, ai_safety_acknowledgments, tourist_destinations, travel_interests, experiences, ai_knowledge_chunks, rate_limit_buckets, ai_daily_usage)")]
  API_PDF --> PDF["renderPdfViaCloudflareBrowserRun (AbortSignal + Circuit Breaker)"]
  WORKER_RAG["apps/worker handleRagSyncJob (@cf/baai/bge-m3)"] --> PG
  WORKER_CMP["apps/worker ai-thread-compact (CAS summaryText)"] --> PG
```

### 2. Interaction Model (`Guided` + `Chat` + `Plan` Workspace) & Catalog vs. RAG Separation

*   **Drawer Modes (`apps/web/src/components/ai/ConciergeDrawer.tsx`):** Two primary conversation modes—**`Guided`** (default when `isGuidedConciergeEnabled()` is true and plan is incomplete) and **`Chat`** (free-form Q&A)—plus a **`Plan`** workspace tab rendering the active itinerary draft, safety notices, verified-vs-unverified labels, and PDF export.
*   **Existing vs. New Tools:**
    *   *Existing catalog tools (`packages/domain/src/ai-guardrails/tools-registry.ts`):* `search_destinations` (extended to `tourist_destinations` + `regions`/`transit_hubs`), `search_experiences`, `search_itinerary_products`, `get_product_details`.
    *   *Existing operational/booking tools:* `validate_itinerary` (upgraded to server-side `validateItineraryWithDb`), `calculate_route` (upgraded to PostGIS/corridor calculation), `calculate_trip_budget`, `get_supplier_information`, `request_human_assistance`, `check_product_availability` (explicit intent only), `create_booking_request` (explicit intent + `ApprovalInterruptCard` only).
    *   *New retrieval tool:* `search_knowledge` (approved descriptive knowledge only; never authoritative for IDs, prices, or availability).
    *   *Updated PDF tool:* `generate_itinerary_pdf` (points to free on-demand `POST /api/concierge/pdf` while keeping paid Ready-Made `itinerary_products` separate).
*   **Non-Locking `contextHint`:** `apps/web/src/routes/$locale._public.tsx` derives `contextHint` from route match/params and passes it to `<ConciergeDrawer />` as a dismissible starting suggestion.
*   **Guided Step Flow:** (1) Destination (`tourist_destinations` + `'open_to_suggestions'`), (2) Duration (`GUIDED_DURATION_TIERS`), (3) Travel Interests (`travel_interests`), (4) Travel Style (`TRAVEL_STYLES`), (5) Companions, (6) Budget (`BUDGET_TIERS`), (7) Conditional Questions, (8) Preference Review & Generate (`PATCH /api/concierge/planner-state` + `POST /api/concierge` with `action: 'generate_plan'` -> switches UI to `Plan` workspace).

### 3. Durable Turn Persistence, Fenced Leases & Thread Recovery `[Proposed]`

*   **Single Assistant Lease Row per Attempt (`partsJson`):** Each new turn persists **one canonical `user` row** (`role = 'user'`) and **one `assistant` row per attempt** (`role = 'assistant'`, `leaseGeneration = 1, 2, ...`) storing ordered scrubbed text blocks, tool-call invocations, and tool results in `partsJson`.
*   **Atomic First-Turn Initialization & Deterministic Lock Order:** Every claim, retry, takeover, booking revalidation, and terminal write ensures `ai_threads` exists (`INSERT ... ON CONFLICT DO NOTHING` + `evaluateThreadOwnership`), then locks in one deterministic order: **(1) canonical `user` row (`FOR UPDATE`)**, then **(2) latest `assistant` lease row (`ORDER BY lease_generation DESC LIMIT 1 FOR UPDATE`)**. Because `SELECT ... FOR UPDATE` cannot lock a non-existent row, step (1) always executes `INSERT ... ON CONFLICT ... DO NOTHING` on `(thread_id, turn_id)` first so all contenders serialize before reading or creating `lease_generation = 1`, and the transaction commits *before* opening the LLM/SSE stream.
*   **Terminal Finalization, Booking Lease Revalidation & Retry Recovery:** `partsJson` is accumulated in memory during streaming (or non-streaming tool turns) and persisted at terminal finalization (`completed`, `awaiting_approval`, `aborted`, or `failed`) with a fenced check (`WHERE id = $leaseRowId AND lease_owner_token = $token AND lease_generation = $gen AND status = 'pending'`). `create_booking_request` (`apps/web/src/server/booking-request.server.ts`) acquires `SELECT ... FOR UPDATE` on the active assistant lease row inside the booking transaction to verify `lease_owner_token`, `lease_generation`, `status = 'pending'`, and `lease_expires_at > clock_timestamp()` before committing `bookings` + `enqueueJobInTx` + `ai_tool_audit_logs` (`turnId`, `idempotencyKey = sha256(threadId, turnId, canonicalNormalizedBookingInputs)`). Before re-invoking the LLM on any retry of `(threadId, turnId)`, `POST /api/concierge` queries `ai_tool_audit_logs` for committed bookings on `(threadId, turnId)` and injects `resultScrubbedJson` into immutable retry context so committed bookings are never dropped or duplicated.
*   **Hydration (`GET /api/concierge/thread`) & Multi-Thread Precedence:** Validates ownership via `evaluateThreadOwnership` under user/anonymous `withTenantContext`. Returns `{ threadId: null, ... }` without inserting empty rows on initial page loads or crawler hits. For signed-in users with both an authenticated thread and an unclaimed `ensu_ai_anon` thread with activity, claims the anonymous thread via `claim_for_user` if it is newer than their latest authenticated thread; otherwise returns their most recently active authenticated thread.

### 4. Three-Way State Separation & Worker Compaction `[Proposed]`

*   **1. Persistent Transcript (`ai_messages`):** Complete, recoverable conversation history without truncation.
*   **2. Canonical Planner State (`ai_planner_states`):** One row per thread (`threadId` unique FK) with `schemaVersion`, optimistic-locking `revision` (`409 REVISION_CONFLICT` on stale `expectedRevision`), `activeMode`, `currentStep`, `preferencesJson`, `draftItineraryJson`, `validationResultJson`, and `planHash`.
*   **3. Bounded LLM Context & Async `apps/worker` Compaction:** `POST /api/concierge` builds a per-model (`AiModelRegistryEntry.tokenBudget`) context from system safety rules, `ai_planner_states`, `ai_threads.summaryText`, and recent `status = 'completed'` turns (keeping tool-call/result pairs atomic). When uncompacted completed turns exceed `12`, `POST /api/concierge` enqueues `WORKER_QUEUES.AI_THREAD_COMPACT` (`apps/worker/src/jobs/ai-thread-compact.ts`, `singletonKey: "ai-compact:${threadId}"`), updating `summaryText` with CAS (`WHERE summary_up_to_message_id IS NOT DISTINCT FROM $expectedCursor`).

### 5. Destinations, Taxonomies, RLS & Three-Layer Verification `[Proposed]`

*   **Domain Entities:** `tourist_destinations` (FKs to `regions.id` and `transit_hubs.id`, `expansionWave` `1..4`, `requiresHMinus1`, `safetyStatus`, `safetyRequiresAck`, `safetySource`, `safetyVerifiedAt`, `safetyExpiresAt`, `safetyRecordVersion`), `travel_interests`, `destination_interests`, `experience_interests`, and typed `TRAVEL_STYLES` / `BUDGET_TIERS` in `@encounter/shared`.
*   **RLS & Role Boundaries:** Extend `withTenantContext` (`packages/db/src/index.ts`) with `visitorSessionHash?: string | null` setting `app.current_visitor_session_hash`. Every `traveler_own` policy requires `app.actor_role = 'traveler'` and non-empty `app.current_user_id`; every `anonymous_own` policy requires `app.actor_role = 'anonymous'` and non-empty `app.current_visitor_session_hash`. `ai_threads` adds `traveler_claim_anon_select` (`FOR SELECT`) and `traveler_claim_anon` (`FOR UPDATE`) so signed-in users can claim their own unclaimed anonymous thread without exposing other visitors' threads. Migration `0009` **newly enables** `ENABLE` + `FORCE ROW LEVEL SECURITY` on `ai_daily_usage` with `ai_usage_definer` (`NOLOGIN`, `NOSUPERUSER`, `NOBYPASSRLS`) and hardened `SECURITY DEFINER` RPCs. `tourist_destinations` and `experiences` use trigger `manage_safety_record_version()` to auto-increment `safetyRecordVersion`. `ai_safety_acknowledgments` allows `SELECT` and `INSERT` only for thread-owning `traveler` or `anonymous` sessions (and `SELECT`-only for staff—never allowing staff to insert traveler consent), with `ON DELETE RESTRICT` on `thread_id`.
*   **Three-Layer Verification Split (`validateItineraryWithDb`):** Separates DB safety status (fail-closed on `NULL` or expired `safetyVerifiedAt`/`safetyExpiresAt`), operational eligibility/clearances (Pacu Jawi non-Saturday `operational_ineligible` vs. Saturday `unverified_external_ops`; Mentawai H-1 Padang buffer + Syahbandar/BMKG; server-computed PostGIS drive hours; Orangutan biosecurity), and explicit-intent product availability.

### 6. Hybrid RAG & Class-Based Freshness `[Proposed]`

*   **Ingestion (`apps/worker/src/jobs/rag-sync.ts`):** Indexes `tourist_destinations`, `experiences`, `itinerary_products`, and `safety_policy` (`packages/domain/src/safety/policies.ts`) using `@cf/baai/bge-m3`, keying versioned chunks by `(locale, source_type, source_id, chunk_index, source_content_hash)` so `'approved'` chunks remain live while new hashes are reviewed as `'draft'`.
*   **Retrieval (`search_knowledge`):** Uses partial `approved` HNSW/GIN indexes (`WHERE approval_status = 'approved'`) with a two-stage candidate selection strategy (Stage 1 `limit * 8` capped at `80`, plus Stage 2 `MATERIALIZED` bounded exact-scan fallback `LIMIT 500`) and `rankHybridRagChunks` (`0.65` vector + `0.35` FTS RRF).

### 7. On-Demand Free PDF Streaming & Cost Controls `[Proposed]`

*   **Delivery (`packages/integrations/src/cloudflare-pdf/index.ts`):** `renderPdfViaCloudflareBrowserRun` accepts `signal?: AbortSignal` and safely composes only defined signals (`AbortSignal.any(...)`).
*   **Endpoint (`POST /api/concierge/pdf`):** Validates ownership, `RATE_LIMIT_POLICIES`, loads `ai_planner_states`, reruns `validateItineraryWithDb`, verifies `ai_safety_acknowledgments` by RLS-enforced `threadId` + server-computed `planHash`/snapshot, builds strictly self-contained HTML (inline CSS, zero external URLs, full HTML escaping), acquires per-instance semaphore (`3`), checks `ai_daily_usage` circuit-breaker RPC, and returns `application/pdf` (`Cache-Control: no-store`, `Content-Disposition: inline; filename="itinerary-plan.pdf"`).

### 8. Acceptance Criteria & Verification Matrix

*   **Catalog vs. RAG:** LLM tools resolve IDs and IDR prices solely from PostgreSQL catalog queries; `search_knowledge` supplies approved descriptive guidance with provenance.
*   **RLS, Claiming & RPC Isolation:** `app_runtime` integration tests under `FORCE ROW LEVEL SECURITY` verify `traveler_own`, `anonymous_own`, `traveler_claim_anon_select` + `traveler_claim_anon`, immutable `ai_safety_acknowledgments` (`SELECT`/`INSERT` for owning user/anon, `SELECT`-only for staff, `ON DELETE RESTRICT`), and `ai_usage_definer` UTC-date-scoped RPCs.
*   **First-Turn Lock, Lease Takeover & Booking Idempotency:** Concurrent first-turn requests serialize on canonical `user` row `FOR UPDATE` (`lease_generation = 1` created once, second contender gets `409 TURN_IN_PROGRESS` or completed replay); expired leases take over at `lease_generation + 1`; committed `create_booking_request` results in `ai_tool_audit_logs` are injected on retry and never duplicated; DB failure at finalization emits `RUN_ERROR` (never `RUN_FINISHED`).
*   **Safety Fail-Closed & Operational Separation:** `NULL` or expired `safetyVerifiedAt`/`safetyExpiresAt` fails closed (`unknown_or_expired`); Pacu Jawi non-Saturday returns `operational_ineligible` (not `closed_or_frozen`); Mentawai H-1 validates actual Padang stop or explicit buffer declaration; drive hours are computed server-side (LLM/client values ignored); all dates evaluate in `Asia/Jakarta`.
*   **RAG & PDF Safety:** Two-stage partial-index + `MATERIALIZED` bounded fallback returns valid chunks under sparse/filtered conditions; PDF export aborts on client disconnect, escapes HTML, blocks unacknowledged/expired/closed stops, and honors `RATE_LIMIT_POLICIES`, per-instance semaphore, and `ai_daily_usage` circuit breaker.
*   **AI Provider Isolation, Privacy & Compatibility Verification Matrix (`packages/integrations/src/ai-router/index.test.ts` & `apps/web/src/routes/api/concierge.test.ts`):**
    *   *Deployment Guard & Development Isolation (1–12):* (1) `APP_DEPLOYMENT_ENVIRONMENT=production` fails closed if `AI_ENVIRONMENT !== 'production'` or OpenRouter is configured; (2) `AI_ENVIRONMENT=development` (`local`) selects only OpenRouter; (3) `concierge` -> `nvidia/nemotron-3-ultra-550b-a55b:free`; (4) `advanced` -> `baidu/ernie-5.5-flash-preview:free`; (5) `openrouter/free` fallback triggers for `concierge` only (never `advanced`) at Step 0; (6) paid OpenRouter model ID rejected; (7) Alibaba and Xiaomi adapters never registered even if env keys exist; (8) Cloudflare generative AI (`@cf/zai-org/glm-4.7-flash`) never invoked; (9) Nemotron requests strip `response_format`/`json_schema`/`parallelToolCalling`; (10) ERNIE structured-output requests send only verified supported params + Zod validation; (11) OpenRouter `provider.{data_collection, zdr, only, allow_fallbacks, require_parameters}` filtering fails closed (`503 AI_PROVIDER_UNAVAILABLE`) when zero free models match; (12) OpenRouter account RPD exhaustion (`429`) halts retries/fallback immediately without futile `openrouter/free` retry.
    *   *Production Isolation & Endpoint Security (13–20):* (13) `AI_ENVIRONMENT=production` selects direct adapters; (14) `concierge` -> Alibaba `qwen3.7-flash`; (15) `advanced` -> Xiaomi `mimo-v2.6-pro`; (16) OpenRouter and `:free` / `openrouter/free` rejected; (17) substring-spoofed hostnames (`openrouter.ai.evil.com`, `allowed.example.evil.com`), HTTP, embedded credentials, wrong base paths, and `token-plan-cn.xiaomimimo.com` rejected; (18) Alibaba/Xiaomi failures follow only approved 5-gate same-env failover policy or return `503`; (19) credentials remain server-only; (20) `NODE_ENV` never overrides `AI_ENVIRONMENT`.
    *   *Cross-Cutting, CI & Manual Live Probe Separation (21–28):* (21) streaming & streaming tool-call delta reconstruction per capable model (incomplete streams rejected); (22) deterministic server-side `concierge` vs `advanced` selection before SSE starts, fixed for the entire turn; (23) Zod validation + bounded single-turn repair before `ai_planner_states` persistence, with `<think>` / reasoning delta suppression; (24) tool-call IDs & tool results persisted in `partsJson`; (25) interrupted streams do not duplicate bookings; (26) Step-0-only fallback never switches providers after `TEXT_MESSAGE_CONTENT`, contentful `TEXT_MESSAGE_START`, `TOOL_CALL_*`, or tool execution; (27) resolved provider/model recorded in `ai_messages.modelProvider` (and verified on `openrouter/free` `response.model`); (28) automated CI (`APP_DEPLOYMENT_ENVIRONMENT=ci`, `AI_ENVIRONMENT=test`) uses mocked adapters only with zero live network calls, while manual `AI_LIVE_PROBE=1` runs synthetic-only capability checks separately.

### 9. Mapping to Original Product Brief Design Questions

Baseline requirements map to [encounter-sumatra-mvp-marketplace.md](file:///D:/Website/Projects/EncounterSumatra/platform-ensu/docs/designs/encounter-sumatra-mvp-marketplace.md) (`ED-01`–`ED-10`, `OP-01`–`OP-14`). All 25 planner design questions (covering state ownership, anonymous/authenticated recovery, preference versioning, state machine, branching, PG vs. LLM grounding, PDF generation, explicit booking, hallucination prevention, testing, observability, and Phase 2/3 boundaries) are addressed across Tech Plan §§2–7 and Detailed Implementation Plan §§1–10.

## Risks & Mitigations

| Risk | Impact | Mitigation |
| :--- | :--- | :--- |
| **Concurrent first-turn race or lease split-brain** | Duplicate LLM calls or double bookings | `INSERT ... ON CONFLICT DO NOTHING` + canonical `user` row `FOR UPDATE` before reading/creating `lease_generation = 1`; `clock_timestamp()` post-lock checks; `ai_tool_audit_logs.idempotencyKey`. |
| **Post-booking stream disconnect before `RUN_FINISHED`** | Retry could drop or duplicate booking | `POST /api/concierge` queries `ai_tool_audit_logs` for `(threadId, turnId)` before re-invoking LLM and injects committed `resultScrubbedJson` into immutable retry context. |
| **Stale safety data or unverified operational clearances** | Traveler safety & liability exposure | Fail-closed `NULL`/expired check; `POST /api/concierge/pdf` reruns `validateItineraryWithDb`; server-side acknowledgment verification; operational notices state external permits remain required. |
| **HNSW post-filtering returning 0 chunks on sparse data** | Degraded RAG answers despite valid chunks | Partial HNSW/GIN indexes (`WHERE approval_status = 'approved'`), `limit * 8` candidate fetch, and `MATERIALIZED` bounded exact-scan fallback (`500` rows). |
| **PDF rendering abuse, multi-instance load, or SSRF/XSS** | High Browser Run cost, OOM, or injection | `RATE_LIMIT_POLICIES`, global `ai_daily_usage` circuit breaker, per-instance concurrency cap (`3`), `AbortSignal.any`, self-contained HTML, and strict HTML escaping. |
| **Anonymous thread exhaustion from crawlers/prefetch** | Unbounded `ai_threads` growth | `GET /api/concierge/thread` does not insert rows on empty state; thread creation occurs only on rate-limited mutations. |

## Alternatives Considered

*   **Alternative A (Standalone Chatbot App):** Rejected because platform scope requires extending `ConciergeDrawer.tsx` and `/api/concierge`.
*   **Alternative B (LLM-Driven Guided Steps):** Rejected in favor of deterministic `Guided` steps backed by `ai_planner_states` and `PATCH /api/concierge/planner-state`, reserving `Chat` for open questions.
*   **Alternative C (Overload `regions` / `experienceCategoryEnum`):** Rejected in favor of dedicated `tourist_destinations` and `travel_interests` tables plus typed `TRAVEL_STYLES` / `BUDGET_TIERS` in `@encounter/shared`.
*   **Alternative D (Store Free PDFs in R2):** Rejected in favor of on-demand delivery with `Cache-Control: no-store` and fresh pre-render `validateItineraryWithDb`.
*   **Alternative E (Reuse `rate_limit_buckets` for Global Daily Cap):** Rejected because `rate_limit_buckets` grants `FOR ALL` to `app_runtime`, whereas `ai_daily_usage` isolates global multi-counter budgets under `ai_usage_definer`.

--------------------------------------------------------------------------------

## Non-Functional Requirements

### Security & Privacy

*   **Isolation & Least Privilege:** User-owned AI tables enforce `FORCE ROW LEVEL SECURITY` scoped to `app.actor_role`, `app.current_user_id`, and `app.current_visitor_session_hash`. Public routes never run user queries as `worker`; `ai_daily_usage` is metered solely via `SECURITY DEFINER` RPCs owned by `ai_usage_definer`.
*   **Data Minimization, PII & Logs:** Bidirectional PII scrubbing (`scrubPiiText` / `scrubAiStream` / `scrubJsonValue`) runs before LLM calls, `ai_messages` writes, and `ai_tool_audit_logs` writes.
*   **Session Cookies & PDF Handling:** `ensu_ai_anon` remains HMAC-SHA256 signed (`signVisitorToken` signs `visitorId` `[Verified]`, while `hashVisitorId` hashes `'hash:' + visitorId` for `visitor_session_hash` `[Verified]`), `HttpOnly`, `SameSite=Lax`, `Max-Age=2592000`, adding `Secure` in production (`[Proposed]`—currently omitted in `concierge.ts` line 186). Free PDF HTML templates are self-contained with HTML escaping, and `POST /api/concierge/pdf` returns `Cache-Control: no-store`.
*   **Retention & Deletion `[Requires Approval — Product / Legal]`:** `ai_safety_acknowledgments` is `SELECT`/`INSERT`-only for owning users/anonymous sessions (`SELECT`-only for staff) with `ON DELETE RESTRICT` on `thread_id`. Exact retention windows and privileged administrative purge/anonymization require Product/Legal approval before implementation.

### Performance & Scalability

*   **Guided UI & State Updates:** `Guided` steps execute client-side without LLM calls; `PATCH /api/concierge/planner-state` and catalog lookups run indexed PostgreSQL operations (target p95 `< 150 ms`, `[Requires Approval — Ops]`).
*   **LLM Context & Token Estimation:** Retain `MAX_REQUEST_BYTES = 64 KB` and `24,000`-char request safeguard while bounding server-constructed context per `(provider, modelId)` (`AiModelRegistryEntry.tokenBudget`) using an approximate heuristic + 15% safety margin.
*   **Hybrid RAG & PDF Caps:** Two-stage partial HNSW/GIN retrieval with `MATERIALIZED` bounded `500`-row fallback (target p95 `< 200 ms`, `[Requires Approval — Ops]`); `POST /api/concierge/pdf` enforces stop/HTML/byte caps, `AbortSignal.any`, per-instance concurrency (`3`), and global daily caps.

### Reliability & Resilience

*   **Provider Failover & SSE Disconnect:** `packages/integrations/src/ai-router/index.ts` enforces strict `APP_DEPLOYMENT_ENVIRONMENT` + `AI_ENVIRONMENT` isolation (`development` -> OpenRouter free-only with `concierge`-only capability-validated `openrouter/free` Step-0 fallback; `production` -> direct Alibaba `qwen3.7-flash` / Xiaomi `mimo-v2.6-pro` with approved same-environment failover only; zero cross-environment or Cloudflare generative fallback). Transient 429/5xx failures use router-owned bounded exponential backoff + jitter (honoring `Retry-After`, `maxRetries: 0` in adapter/SDK), circuit breakers, immediate halt on OpenRouter account RPD exhaustion, and `503 AI_PROVIDER_UNAVAILABLE` when all permitted routes fail. Client `AbortController` cancels upstream generation and marks the turn `'aborted'`. Unexpired active `'pending'` leases display as in-progress (`409 TURN_IN_PROGRESS`); `'failed'`/`'aborted'` or expired `'pending'` leases (`leaseExpiresAt <= clock_timestamp()`) are retried at `leaseGeneration + 1`, never blindly replaying already-delivered streamed mutations.
*   **DB Outage & PDF Degradation:** DB unavailability during terminal persistence emits `RUN_ERROR` (`PERSISTENCE_UNAVAILABLE`) and never `RUN_FINISHED`. If Browser Run or its circuit breaker fails, `Plan` workspace remains usable as HTML/JSON; committed bookings are never duplicated on retry.

### Accessibility, Internationalization, Observability & Rollout

*   **Accessibility:** `aria-expanded`, `aria-label`, `<aside>` landmarks, WCAG AA contrast, focus trap/return, `aria-live="polite"`, `prefers-reduced-motion`, and `>= 44x44px` mobile touch targets.
*   **Localization & Timezone:** `$locale` (`en` default at `/`, `id` via `/id`), fallback to `en`, and all operational/date-only rules evaluated in `Asia/Jakarta` (WIB, UTC+7).
*   **Observability:** Scrubbed telemetry for `AI_ENVIRONMENT`, route (`concierge`/`advanced`/`fallback`), provider, resolved `modelId` (persisted to `ai_messages.modelProvider`), latency, estimated tokens, SSE outcomes, `ai_tool_audit_logs` hits, `ApprovalInterruptCard` resolutions, RAG hit/miss/fallback rates, and PDF duration/429/circuit-breaker trips.
*   **Rollout & Rollback:** Additive DB migrations -> `apps/worker` -> API routes -> frontend UI. `CONCIERGE_GUIDED_ENABLED` enforces Guided/PDF availability server-side; disabling it returns `403 GUIDED_CONCIERGE_DISABLED` on `/planner-state`, `/pdf`, and `generate_plan`, while `GET /api/concierge/thread` continues hydrating free-form `Chat` (`guidedEnabled: false`, `plannerState: null`) with persisted `ai_planner_states` intact.

--------------------------------------------------------------------------------

## AI Provider Architecture — Development Free-Only and Production Multi-Provider Isolation

`[Proposed]` All generative AI routing for AI Concierge retains `packages/integrations/src/ai-router/index.ts` as the single integration point, replacing the legacy Cloudflare-primary / cross-provider failover design (`cloudflare_glm_4_7_flash` / `openrouter_byok_zdr` / `alibaba_sg_qwen3_7_plus`) with a startup-validated, `APP_DEPLOYMENT_ENVIRONMENT` + `AI_ENVIRONMENT`-isolated router backed by `@tanstack/ai-openai@1.2.0` (`openaiCompatible` / `openaiCompatibleText`, targeting `{baseURL}/chat/completions`).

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
                                 only)
```

### 1. Trusted Deployment Environment Guard (`APP_DEPLOYMENT_ENVIRONMENT`) & Startup Snapshot

*   **Two-Key Defense Against Deployment Misconfiguration:**
    *   `AI_ENVIRONMENT` (`'development' | 'production' | 'test'`) remains the sole selector for which AI provider profile is registered and invoked. `NODE_ENV` is **completely ignored** by `ai-router` and must never select or replace `AI_ENVIRONMENT`.
    *   `APP_DEPLOYMENT_ENVIRONMENT` (`'local' | 'preview' | 'ci' | 'production'`) is a **trusted server-side deployment guard**—**not** a replacement provider selector. `[Proposed]` On production VPS hosts (`deploy/systemd/ensu-web.service`, `deploy/systemd/ensu-worker.service`), `Environment=APP_DEPLOYMENT_ENVIRONMENT=production` will be pinned directly inside each systemd unit **after** `EnvironmentFile=/etc/ensu/ensu.env` (because systemd overrides earlier directives with later ones), so even if a developer `.env` containing `AI_ENVIRONMENT=development` were accidentally deployed to `/etc/ensu/ensu.env`, the process fails closed at startup before serving any request.

| Trusted Deployment Target (`APP_DEPLOYMENT_ENVIRONMENT`) | Allowed `AI_ENVIRONMENT` | Registered Providers | Fail-Closed Invariant |
| :--- | :--- | :--- | :--- |
| `local` | `development` (or `test` during local unit tests) | OpenRouter `:free` only (or `mock` under `test`) | Rejects Alibaba/Xiaomi registration; fails if `AI_ENVIRONMENT=production` |
| `ci` | `test` **only** | `mock` adapters **only** | Fails closed on `development` or `production`; zero live network calls |
| `preview` | Explicitly approved profile (`development` with `PREVIEW_SYNTHETIC_DB_ONLY=true` only, or `production` `[Requires Approval — Owner/Ops]`) | Matches approved `AI_ENVIRONMENT` | Fails closed if `AI_ENVIRONMENT` is missing, or if `AI_ENVIRONMENT=development` without `PREVIEW_SYNTHETIC_DB_ONLY=true` |
| `production` | `production` **only** | Direct Alibaba & Xiaomi **only** | Fails closed if `AI_ENVIRONMENT !== 'production'` or OpenRouter is configured |

*   **Startup Snapshot & Non-Overridability:**
    1. `initializeAiRouterConfig(env?)` runs **once at process startup** (`apps/web` server boot and `apps/worker` boot), validates `APP_DEPLOYMENT_ENVIRONMENT` + `AI_ENVIRONMENT` + endpoints + models + keys, and freezes an immutable `ValidatedAiRouterConfig` snapshot (`Object.freeze`) used by all subsequent `resolveAiTextAdapter` calls.
    2. Browser requests, URL params, `forwardedProps`, and LLM outputs can **never** set or override `APP_DEPLOYMENT_ENVIRONMENT`, `AI_ENVIRONMENT`, `provider`, `baseURL`, or `modelId`.
    3. Missing or contradictory `APP_DEPLOYMENT_ENVIRONMENT` / `AI_ENVIRONMENT` / legacy `AI_MODE` throws `AiRouterConfigError` (`500` startup failure / `503 AI_PROVIDER_UNAVAILABLE` if resolved via DI).
    4. Automated tests use explicit `env` and `mockAdapter` injection seams on `validateAiRouterConfig(env)` and `resolveAiTextAdapter(input)`—**never** mutating global `process.env` to simulate cross-environment behavior.

### 2. Provider Privacy and Data Classification

PII scrubbing (`scrubPiiText` / `scrubJsonValue`) reduces accidental token exposure but does **not** guarantee zero identifiability or transform an unapproved upstream provider into a compliant processor. Gateway policies and upstream model-provider policies are distinct:

*   **OpenRouter Gateway vs. Upstream `:free` Providers:** OpenRouter's gateway logs request metadata (timestamps, model, token counts) and applies zero prompt/completion logging by default unless opt-in prompt logging is enabled on the account `[Verified via OpenRouter docs]`. However, OpenRouter routes `:free` requests to third-party upstream model providers whose retention, logging, and training policies vary; OpenRouter `:free` endpoints are **not guaranteed** to support Zero Data Retention (ZDR) or `data_collection: 'deny'`.
*   **Development Synthetic-Only Rule:** Until upstream privacy terms for `nvidia/nemotron-3-ultra-550b-a55b:free`, `baidu/ernie-5.5-flash-preview:free`, and `openrouter/free` are reviewed and approved (`[Requires Approval — Owner / Legal]`), **`AI_ENVIRONMENT=development` must use synthetic, fabricated, or appropriately de-identified test data only**—never real customer names, emails, phone numbers, passports/IDs, payment details, auth tokens, confidential supplier terms, or real traveler transcripts, even with `scrubPiiText` enabled.
*   **OpenRouter Request-Level Privacy Controls:** Because `AI_ENVIRONMENT=development` is strictly restricted to synthetic/de-identified data (Classes 1–3) and `:free` upstreams are not guaranteed to support ZDR, `OPENROUTER_REQUIRE_ZDR` defaults to `'false'` for local synthetic development. When `OPENROUTER_REQUIRE_ZDR='true'` is explicitly enabled, requests inject `provider: { data_collection: 'deny', zdr: true, allow_fallbacks: false, require_parameters: true }` via `wrapFetch`; if OpenRouter returns an error because strict filtering leaves **zero** eligible `:free` providers, the router **fails closed** (`503 AI_PROVIDER_UNAVAILABLE`)—never silently weakening privacy flags and never switching to a paid or production model. (`provider.only` remains unset by default unless `OPENROUTER_ALLOWED_PROVIDERS` is explicitly configured.)
*   **Production & Non-Generative Provider Privacy Baseline:**
    *   *Alibaba Cloud Model Studio (`ap-southeast-1` Singapore):* Alibaba documentation states prompts/responses are **never used to train models**, default API retention is up to 30 days for security/abuse monitoring, and workspace-level ZDR is configurable in Singapore (`ap-southeast-1`) `[Verified via Alibaba Cloud docs]`. Production deployment requires workspace ZDR verification/enablement `[Requires Approval — Owner / Legal / Ops]`.
    *   *Xiaomi MiMo:* Xiaomi documentation states Xiaomi acts as Data Processor, routes non-Mainland services to Singapore/Europe clusters (`token-plan-sgp`), and deletes/anonymizes data upon termination `[Verified via Xiaomi MiMo docs]`. Model-training opt-out and DPA/contractual retention terms for `mimo-v2.6-pro` require explicit confirmation `[Requires Approval — Owner / Legal]`.
    *   *Cloudflare Workers AI (`@cf/baai/bge-m3`) & Browser Rendering (`/pdf`):* Cloudflare documentation states Workers AI and standard Browser Rendering enforce **zero data retention** of inputs/outputs and **never train models on customer content** (unless AI Gateway logging or R2/KV/DO storage is explicitly enabled) `[Verified via Cloudflare docs]`.

| Data Class | Description | OpenRouter Free (`dev`) | Alibaba SG / Xiaomi (`prod`) | Cloudflare `bge-m3` (`rag-sync`) | Cloudflare Browser Run (`/pdf`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1. Public catalog** | `tourist_destinations`, public `experiences`, `travel_interests`, safety policies | Allowed | Allowed | Allowed (sole input to `rag-sync`) | Allowed |
| **2. Synthetic dev data** | Fabricated prompts, synthetic itineraries, test fixtures | Allowed (primary dev input) | N/A (`test` uses mocks) | Allowed in manual test | Allowed in manual test |
| **3. Non-sensitive ops** | De-identified route drive hours, WIB calendar checks, aggregate counts | Allowed (de-identified) | Allowed | Forbidden (not indexed) | Allowed (in itinerary draft) |
| **4. Personal traveler data** | Names, emails, phones, personal preferences, real transcripts | **Forbidden** without Legal/Owner ZDR approval | Allowed only after Legal/Ops ZDR & DPA sign-off `[Requires Approval]` | **Forbidden** (`rag-sync` indexes catalog only) | Allowed for authenticated/owning session PDF (`Cache-Control: no-store`, zero R2 storage) `[Requires Approval — Privacy/Ops]` |
| **5. Sensitive / confidential** | Passports/IDs, payment/card data, auth tokens, supplier confidential contracts | **Strictly Forbidden** (scrubbed/blocked pre-LLM) | **Strictly Forbidden** (never sent to LLMs) | **Strictly Forbidden** | **Strictly Forbidden** |

### 3. Exact Provider Endpoint and Credential Profiles

#### 3.1 Strict URL Validation Algorithm
Every provider `baseURL` is validated at startup and pre-invocation via `assertApprovedProviderBaseUrl(provider, rawUrl, env)`:
1. Parse with `new URL(rawUrl)`. Reject on parse error, `url.protocol !== 'https:'`, non-empty `url.port`, non-empty `url.username` or `url.password`, query string (`url.search`), or hash (`url.hash`).
2. Normalize `hostname = url.hostname.toLowerCase()` and `pathname = url.pathname.replace(/\/+$/, '')`.
3. **Exact Hostname Membership Only (Zero Wildcards / Substring Matching):** Check `ALLOWED_HOSTS[provider].includes(hostname)` (using an exact string set—**never** `.includes()`, `.endsWith()`, or regex wildcards, so `openrouter.ai.evil.com` and `allowed.example.evil.com` always fail).
4. **Exact Base Path Check:** Check `pathname === ALLOWED_BASE_PATH[provider]`.
5. **Network Hardening:** All provider adapters construct a custom `fetch` wrapper (via `OpenAICompatibleAdapterOptions.fetch` + `chat({ wrapFetch })` `[Verified]`) passing `redirect: 'error'`, ignoring unvalidated proxy overrides, and never accepting user/frontend-supplied `baseURL`s.

| Provider | Exact Hostname Allowlist | Exact Required Base Path | Credential & Endpoint Selection Rules |
| :--- | :--- | :--- | :--- |
| **OpenRouter (`dev`)** | `openrouter.ai` | `/api/v1` | `OPENROUTER_BASE_URL=https://openrouter.ai/api/v1`, `OPENROUTER_API_KEY` |
| **Alibaba Model Studio (`prod`)** | `['dashscope-intl.aliyuncs.com']` **or** exact `['${ALIBABA_WORKSPACE_ID}.ap-southeast-1.maas.aliyuncs.com']` when `ALIBABA_WORKSPACE_ID` matches `/^[a-z0-9-]+$/` | `/compatible-mode/v1` | **Production prefers workspace-specific Singapore endpoint** (`https://{WorkspaceId}.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1`) `[Verified via Alibaba docs]`. If `ALIBABA_WORKSPACE_ID` is non-empty, `ALIBABA_BASE_URL` **must** match `${ALIBABA_WORKSPACE_ID}.ap-southeast-1.maas.aliyuncs.com` (failing closed if generic `dashscope-intl.aliyuncs.com` is set); generic `dashscope-intl.aliyuncs.com/compatible-mode/v1` is allowed only when `ALIBABA_WORKSPACE_ID` is empty `[Requires Approval — Owner/Ops]`. |
| **Xiaomi MiMo (`prod`)** | `['api.xiaomimimo.com', 'token-plan-sgp.xiaomimimo.com']` | `/v1` | Pay-as-you-go uses `https://api.xiaomimimo.com/v1` (`sk-` key prefix); Singapore Token Plan uses `https://token-plan-sgp.xiaomimimo.com/v1` (`tp-`/`ttp-` key prefix). `validateAiRouterConfig` verifies key-prefix-to-endpoint pairing when key prefix matches `sk-`/`tp-`/`ttp-`. **China endpoint (`token-plan-cn.xiaomimimo.com/v1`) is excluded from Singapore production allowlist.** Final billing plan & endpoint `[Requires Approval — Owner/Ops]`. |

#### 3.2 Independent Environment Configuration Reference (No Secrets)

```env
# ==================================================================
# Profile A: Development — Strict OpenRouter Free-Only (Owner-Supplied)
# ==================================================================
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
# ==================================================================
# Profile B: Production — Direct Provider APIs (Never via OpenRouter)
# ==================================================================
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
# ==================================================================
# Profile C: Test / CI — Mocked Adapters Only (Zero Live Network)
# ==================================================================
APP_DEPLOYMENT_ENVIRONMENT=ci
AI_ENVIRONMENT=test
```

> **Legacy `.env.example` Migration Rule `[Verified]`:** `.env.example` (lines 62–66) currently defines `AI_MODE`, `ALIBABA_MODEL_STUDIO_API_KEY`, and `ALIBABA_MODEL_STUDIO_BASE_URL`. Phase 1 migrates `.env.example` to `APP_DEPLOYMENT_ENVIRONMENT`, `AI_ENVIRONMENT`, `ALIBABA_API_KEY`, `ALIBABA_WORKSPACE_ID`, `ALIBABA_BASE_URL`, `ALIBABA_MODEL_CONCIERGE`, `MIMO_*`, and `OPENROUTER_MODEL_*`. At runtime, if deprecated `AI_MODE` is present and contradicts `AI_ENVIRONMENT`, or if `ALIBABA_MODEL_STUDIO_*` is set without `ALIBABA_API_KEY`/`ALIBABA_BASE_URL` in `production`, `validateAiRouterConfig()` fails closed (`AiRouterConfigError`). In `development`, legacy `ALIBABA_MODEL_STUDIO_*` env vars in a developer's shell are ignored.

### 4. OpenRouter Free Quota and Error Classification

*   **Concierge-Only Fallback Policy (Dev) & 5-Gate Prod Failover Policy:**
    *   In `AI_ENVIRONMENT=development`, `OPENROUTER_MODEL` (`openrouter/free`) is a **fallback for the `concierge` route only**—never for `advanced`, and never overriding `OPENROUTER_MODEL_CONCIERGE` or `OPENROUTER_MODEL_ADVANCED` on initial dispatch. If `baidu/ernie-5.5-flash-preview:free` (`advanced`) is unavailable or fails its structured-output contract, the router fails with a controlled error (`503 AI_PROVIDER_UNAVAILABLE` or `RUN_ERROR`) rather than substituting an unpredictable dynamic model.
    *   In `AI_ENVIRONMENT=production`, cross-model failover between `qwen3.7-flash` and `mimo-v2.6-pro` is **disabled by default** (`503 AI_PROVIDER_UNAVAILABLE` on failure) and permitted **only** when all **5 gates** hold `[Requires Approval — Owner/Ops]`: (1) `PROD_SAME_ENV_FAILOVER_ENABLED === 'true'` in server config, (2) target `AiModelCapabilities` is a superset of every capability required by the operation, (3) target passes `ai:eval` parity for that operation, (4) tool execution, safety, and authorization semantics remain identical, and (5) failover is recorded in `ai_messages.modelProvider` and scrubbed telemetry.
*   **Account-Level Quota Pooling `[Verified via OpenRouter docs]`:** OpenRouter free-tier limits (`20 RPM`, and `50 RPD` with `< $10` lifetime credits or `1,000 RPD` with `>= $10` lifetime credits, resetting `00:00 UTC`; subject to OpenRouter policy updates `[Assumption]`) apply at the **account/workspace level** across all `:free` models and `openrouter/free`. Switching from Nemotron `:free` to `openrouter/free` does **not** reset or bypass an exhausted account quota. When daily RPD exhaustion is detected, `apps/web` and `apps/worker` (`ai-thread-compact`) persist an `openrouter_rpd_exhausted_until` cooldown key in `rate_limit_buckets` until the next `00:00 UTC` boundary so both processes skip futile probes and `pg-boss` defers `ai-thread-compact` until reset.

| Error Class | Detection Signal | Expected Treatment |
| :--- | :--- | :--- |
| **OpenRouter account/workspace RPM limit** | HTTP `429` with `Retry-After <= 10s` or per-minute gateway header/body (`rate limit` / `RPM`) | Honor `Retry-After` if within `10s` total retry budget; otherwise return `503 AI_PROVIDER_UNAVAILABLE` |
| **OpenRouter free daily RPD quota exhausted** | HTTP `429` with daily-limit message (`free-models-per-day` / `daily limit`) or `X-RateLimit-Remaining: 0` with reset `>= 60s` | **Halt immediately**: zero retries, zero fallback to `openrouter/free`, set shared `rate_limit_buckets` cooldown until `00:00 UTC`, return `503 AI_PROVIDER_UNAVAILABLE` |
| **Upstream model-provider rate limit** | HTTP `429` without daily account exhaustion (e.g., upstream provider congestion) | Bounded retry (`maxRetries: 2`, honoring `Retry-After`); if `concierge` Step-0 still fails, allow capability-checked `openrouter/free` fallback |
| **Provider `5xx`** | HTTP `500`–`504` | Bounded retry (`maxRetries: 2`); if `concierge` Step-0 still fails, eligible `openrouter/free` fallback (dev) or `503` (prod unless 5-gate failover approved) |
| **Network timeout before visible output** | `AbortError` / `ETIMEDOUT` before Step-0 boundary | Bounded retry (`maxRetries: 2` within turn deadline); eligible Step-0 `concierge` fallback |
| **Model unavailable / upstream `404`** | HTTP `404` or OpenRouter `No endpoints found` for privacy/param filter | Zero blind retries on same model; eligible Step-0 `concierge` fallback (`openrouter/free`), or immediate `503` on `advanced` |
| **Invalid API key / `401`** | HTTP `401` / `403` auth failure | **Fail immediately** (`503 AI_PROVIDER_UNAVAILABLE`, log sanitized config alert); zero retries, zero fallback |
| **Insufficient balance / `402`** | HTTP `402` | **Fail immediately** (`503 AI_PROVIDER_UNAVAILABLE`); zero retries, zero fallback |
| **Unsupported request parameter (`400`)** | HTTP `400` matching parameter/schema rejection (`unsupported parameter`, `response_format`, `tool_choice`) | **Zero blind retries**; return controlled `503 AI_PROVIDER_UNAVAILABLE` and log capability mismatch for static registry correction |
| **Context-length error** | HTTP `400` matching `context_length_exceeded` / `maximum context length` / `too many tokens` | Pre-dispatch trimming prevents this; if returned at Step 0, run one tighter `concierge-context.server.ts` trim retry if droppable turns remain, else return `400 CONTEXT_TOO_LARGE` |
| **Invalid structured output** | Malformed JSON or Zod failure | Bounded single-turn repair prompt (`max 1` repair) on same route (never switch provider mid-turn); return `RUN_ERROR` (`INVALID_STRUCTURED_OUTPUT`) if repair fails |

*   **Strict Step-0-Only Fallback Boundary & HTTP `200` vs `503` Flush Rule:** Fallback (`openrouter/free` in `dev`, or 5-gate same-env failover in `prod`) is permitted **only** before any provider-dependent output or side effect has occurred:
    *   `POST /api/concierge` **holds HTTP `200 text/event-stream` headers** (buffering `RUN_STARTED` and `TEXT_MESSAGE_START`) until the first provider-dependent chunk (`TEXT_MESSAGE_CONTENT` or `TOOL_CALL_START`) arrives—or for non-streaming tool turns (`stream: false`), until the Step-0 completion succeeds.
    *   Once any `TEXT_MESSAGE_CONTENT`, contentful `TEXT_MESSAGE_START`, `TOOL_CALL_START`, `TOOL_CALL_ARGS`, tool execution (`TOOL_CALL_RESULT`), or committed booking occurs, fallback is **strictly forbidden**. If all permitted Step-0 routes fail *before* headers flush, finalize the lease `'failed'` and return HTTP `503 AI_PROVIDER_UNAVAILABLE` JSON; once SSE headers are flushed, failures finalize `'failed'`, emit `RUN_ERROR`, and require client retry (`leaseGeneration + 1`).
*   **Router Execution Wrapper & Turn-Level Timeout Budget:** `executeAiTurnWithRouter(...)` in `packages/integrations/src/ai-router/index.ts` owns **all** retries (`maxRetries: 2`, exponential backoff `500ms * 2^attempt` + full jitter, honoring `Retry-After`, capped at `10,000ms` total retry delay), bounded single-turn JSON repair, and a **single turn-level `AbortSignal.timeout(CONCIERGE_TURN_LEASE_MS)`** (`90,000ms`) coordinating primary + retries + Step-0 fallback inside the active lease window. `openaiCompatibleText` and `@tanstack/ai` `chat({ retry: { maxRetries: 0 } })` **must** run with `maxRetries: 0`. A process-local circuit breaker opens per `(provider, modelId)` after `3` consecutive `429`/`5xx`/timeout failures (`30s` cooldown, half-open single probe).

### 5. Deterministic Model Routing & Expanded Capability Registry

#### 5.1 Deterministic Operation-to-Route Mapping (Server-Side Only)
Route selection executes **deterministically on the server before SSE output begins** and remains **fixed for the entire assistant turn**. Neither LLM outputs nor client-supplied complexity flags may choose `concierge` vs `advanced`.

| AI Operation | Deterministic Route / Mechanism | Exact Selection Rule |
| :--- | :--- | :--- |
| **Free-form Chat (`POST /api/concierge`, `action: 'chat'`)** | `concierge` (`nemotron` dev / `qwen3.7-flash` prod) | Always `concierge` |
| **Guided planner steps (`PATCH /api/concierge/planner-state`)** | **Deterministic app logic (no LLM)** | Zero LLM calls; Zod validation + `ai_planner_states` update |
| **Itinerary generation (`action: 'generate_plan'`)** | `concierge` **or** `advanced` (deterministic server rule) | Uses **`advanced`** iff `preferencesJson.destinationSlug === 'open_to_suggestions'`, OR `durationTier` in `['5-7', '8-14', '15+']`, OR the server-loaded `tourist_destinations` row has `requiresHMinus1 === true` (e.g., Mentawai), OR `companionType === 'family_children'` (`<= 4.5h/day` cap); **otherwise `concierge`**. |
| **Complex itinerary refinement (`action: 'refine_plan'`)** | `advanced` (`ernie` dev / `mimo-v2.6-pro` prod) | Explicit server-verified refinement operation; fixed for the turn |
| **Tool selection, execution & result interpretation** | Active turn route (`concierge` or `advanced`) | Requires `capabilities.toolCalling === true` + Zod argument validation; single-turn continuity |
| **Conversation compaction (`ai-thread-compact`)** | `concierge` (`512`-token output cap) | Background `apps/worker` job; pauses in dev if OpenRouter RPD exhausted |
| **Safety validation (`validateItineraryWithDb`)** | **Deterministic domain/DB logic (no LLM)** | Authoritative DB safety, WIB, H-1, PostGIS drive hours |
| **RAG retrieval (`search_knowledge`)** | **Deterministic PG hybrid search (no LLM)** | Partial HNSW/GIN + `MATERIALIZED` exact fallback |
| **PDF rendering (`POST /api/concierge/pdf`)** | **Cloudflare Browser Run (no LLM)** | Deterministic HTML-to-PDF rendering |

#### 5.2 Expanded `AiModelCapabilities` & Registry Contract
```ts
// packages/integrations/src/ai-router/index.ts [Proposed]
export type AppDeploymentEnvironment = 'local' | 'preview' | 'ci' | 'production'
export type AiEnvironment = 'development' | 'production' | 'test'
export type AiRouteName = 'concierge' | 'advanced' | 'fallback'
export type AiProviderId = 'openrouter' | 'alibaba' | 'mimo' | 'mock'

export type AiModelCapabilities = {
  streaming: boolean
  streamingToolCalls: boolean
  toolCalling: boolean
  toolChoice: boolean
  parallelToolCalling: boolean
  responseFormat: boolean
  jsonObjectMode: boolean
  jsonSchemaConstrainedOutput: boolean
  strictJsonSchema: boolean
  reasoningDelta: boolean
}
```

#### 5.3 Conservative Capability Verification Matrix
Capabilities remain `false` or `[Assumption]` for routing until verified against live authenticated endpoints via `AI_LIVE_PROBE=1` (openrouter/model-page metadata alone does **not** promote a flag to `[Verified]`):

| Model ID | Env | `streaming` | `streamingToolCalls` | `toolCalling` | `toolChoice` | `parallelToolCalling` | `responseFormat` | `jsonObjectMode` | `jsonSchemaConstrainedOutput` | `strictJsonSchema` | `reasoningDelta` | Evidence & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `nvidia/nemotron-3-ultra-550b-a55b:free` | `dev` | `true` `[Assumption]` | `false` `[Assumption]` | `true` `[Assumption]` | `false` `[Assumption]` | `false` `[Assumption]` | `false` | `false` | `false` | `false` | `false` | OpenRouter docs list `tools` & `response_format`, but `:free` upstream parameter support is unverified; `responseFormat`/`jsonSchema` disabled until live-probed |
| `baidu/ernie-5.5-flash-preview:free` | `dev` | `true` `[Assumption]` | `false` `[Assumption]` | `true` `[Assumption]` | `false` `[Assumption]` | `false` `[Assumption]` | `true` `[Assumption]` | `true` `[Assumption]` | `false` `[Assumption]` | `false` | `false` | OpenRouter metadata lists `tools`, `response_format`, `structured_outputs`; preview checkpoint treats `jsonObjectMode` as best-effort + mandatory Zod repair |
| `openrouter/free` | `dev` | `true` `[Assumption]` | `false` | `true` (filtered) `[Assumption]` | `false` | `false` | `false` | `false` | `false` | `false` | `false` | Dynamic router; **never** granted static `responseFormat`/`strictJsonSchema` guarantees |
| `qwen3.7-flash` | `prod` | `true` `[Assumption]` | `true` `[Assumption]` | `true` `[Assumption]` | `true` `[Assumption]` | `false` `[Assumption]` | `true` `[Assumption]` | `true` `[Assumption]` | `true` `[Assumption]` | `false` `[Assumption]` | `true` `[Assumption]` | Alibaba docs document OpenAI-compatible `tools` & `response_format`; live workspace endpoint & `strictJsonSchema` require `AI_LIVE_PROBE=1` |
| `mimo-v2.6-pro` | `prod` | `true` `[Assumption]` | `false` `[Assumption]` | `true` `[Assumption]` | `false` `[Assumption]` | `false` `[Assumption]` | `true` `[Assumption]` | `true` `[Assumption]` | `false` `[Assumption]` | `false` | `true` `[Assumption]` | MiMo docs document `tools` & `json_object`; `streamingToolCalls`, `parallelToolCalling`, and `strictJsonSchema` disabled until live-probed |

#### 5.4 Dynamic Fallback Capability Validation (`openrouter/free`)
Because `openrouter/free` routes dynamically across changing upstream free models:
1. **Pre-Dispatch Filtering:** Send `provider: { require_parameters: true, ... }` (plus privacy flags) and include `tools` only when the operation requires tool calling; never request `strictJsonSchema` on `openrouter/free`.
2. **Resolved Model Metadata Validation:** Inspect `response.model` captured by `wrapFetch` (and provider metadata if returned). On `openrouter/free`, if `response.model` is missing, equals `'openrouter/free'` (unresolvable), lacks `:free` on a concrete model ID, or matches any blocked/paid/prod pattern: reject if pre-Step-0-flush (`503`), or record `openrouter:openrouter/free:unverified` + abort further tool execution if post-flush (while still enforcing Class 1–3 synthetic-only data in dev).
3. **Payload & Schema Validation:** Reconstruct streamed tool calls, validate every tool call name and arguments via Zod before execution, and validate structured outputs via Zod before accepting. Never trust unvalidated output from an unexpected upstream model.

#### 5.5 Model-Specific Request Construction & Structured Output Safety
`createAiChatOptions(resolvedAdapter, request)` maps `AiModelCapabilities` directly onto `@tanstack/ai@1.8.0` `TextActivityOptions` (`chat()` `[Verified]`) + `OpenAICompatibleAdapterOptions`:
*   **Exact `TextActivityOptions` & `wrapFetch` Mapping:**
    *   `stream`: set to `false` **whenever `tools.length > 0 && !capabilities.streamingToolCalls`** (all 3 dev models and prod `mimo-v2.6-pro` until live-probed). For `stream: false`, `executeAiTurnWithRouter` awaits the non-streaming `chat()` + tool loop and synthesizes the `RUN_STARTED` -> `TOOL_CALL_*` -> `TEXT_MESSAGE_*` -> `RUN_FINISHED` SSE stream after Step-0 succeeds; when `streamingToolCalls === true` or `tools.length === 0`, `stream: true` streams chunks directly.
    *   `toolChoice`: omitted when `!capabilities.toolChoice` (never sending `'required'` or `{ type: 'tool', name }`); otherwise defaults to `'auto'`.
    *   `modelOptions` + `wrapFetch`: sets `max_tokens: budget.maxOutputTokens` and `temperature`; `wrapFetch` strips `parallel_tool_calls` from outgoing JSON when `!capabilities.parallelToolCalling`, strips `response_format` when `!capabilities.responseFormat`, injects OpenRouter `provider` routing when `OPENROUTER_REQUIRE_ZDR='true'`, enforces `redirect: 'error'`, and captures `response.model` + HTTP status/headers.
    *   `outputSchema`: passed **only** when `capabilities.jsonSchemaConstrainedOutput === true` (`strictJsonSchema` mode enabled only if `capabilities.strictJsonSchema === true`; `jsonObjectMode` uses `modelOptions.response_format = { type: 'json_object' }` when `responseFormat === true`). When all 4 structured-output flags are `false` (e.g., `concierge` `nemotron` / `openrouter/free` running simple `generate_plan`), `outputSchema` is omitted and the router enforces prompt-only JSON instructions + markdown-fence stripping + Zod validation + max 1 bounded repair turn.
    *   `retry: { maxRetries: 0 }` and `repairToolInput: false` (preventing SDK retry compounding and silent malformed tool-arg mutation).
*   **Reasoning Suppression (`<think>` / `reasoningDelta`):** `OpenAICompatibleChatAdapter.extractReasoning` reads `delta.reasoning_content`, `delta.reasoning`, and `delta.reasoning_text` `[Verified]`. `/api/concierge` always suppresses `THINKING` deltas from traveler-facing `TEXT_MESSAGE_CONTENT` and strips inline `<think>...</think>` blocks in `scrubAiStream` (`reasoningDelta` in the matrix serves as probe/observability metadata for models that emit reasoning fields).
*   **Pre-Execution Tool-Call Validation (`middleware`) & Ordering:** Because `@tanstack/ai` `chat()` executes `serverTools` internally before yielding `TOOL_CALL_RESULT`, `createAiChatOptions` sets `toolExecution: 'sequential'` and attaches a `@tanstack/ai` `middleware` (`beforeToolCall`) hook that verifies tool name allowlisting and `JSON.parse` + Zod schema validation *before* any server tool executes—rejecting incomplete or malformed tool-call arguments without executing the tool, and persisting `{ type: 'tool-call' }` + `{ type: 'tool-result' }` pairs atomically in `partsJson`.
*   **Malformed JSON & Bounded Zod Repair:** Strip markdown fences if present, parse JSON, and validate against the turn's Zod schema. On validation failure, allow at most **1** bounded repair turn on the **same** route; unvalidated planner JSON is **never** persisted to `ai_planner_states`.

### 6. Separation of Generative AI, Embedding, and PDF Services

1. **Generative AI (`packages/integrations/src/ai-router/index.ts`):** `openrouter` (`:free`-only) in `development`; direct `alibaba` + `mimo` in `production`; mocked in `test`. Cloudflare `@cf/zai-org/glm-4.7-flash` is **completely removed**.
2. **RAG Embeddings (`packages/integrations/src/cloudflare-embeddings/index.ts`):** `[Proposed]` Extract `createCloudflareEmbeddingAdapter` (`@cf/baai/bge-m3`, `vector(1024)`) out of `ai-router/index.ts`, with deterministic 1024-dim mocks under `AI_ENVIRONMENT=test`. Inputs are strictly Class 1 public catalog/safety-policy text (zero traveler PII). Priced separately (`$0.0118 / 1M input tokens` / Workers AI Neurons `[Verified]`); requires independent quota/cost sign-off `[Requires Approval — Owner/Ops]`.
3. **PDF Rendering (`renderPdfViaCloudflareBrowserRun`):** Uses Cloudflare `/browser-rendering/pdf` with `Cache-Control: no-store`, zero R2 storage, ZDR on standard execution `[Verified]`, and independent Workers Free (`10 min/day`, `3` concurrent) / Paid (`$5/mo`, `10 hrs/mo`, `$0.09/hr`) billing `[Verified]`. **The development environment is not zero-cost if live Cloudflare embeddings or Browser Run PDF calls are executed.**

### 7. Live Probe and Mocked CI Verification

| Dimension | Automated CI (`APP_DEPLOYMENT_ENVIRONMENT=ci`, `AI_ENVIRONMENT=test`) | Authorized Manual Live Probe (`AI_LIVE_PROBE=1`) |
| :--- | :--- | :--- |
| **Execution Mode** | Automated on every PR/push (`vitest run`) | Manual developer/ops script only when Owner supplies legitimate credentials |
| **Credentials & Network** | Zero provider API keys; zero live external HTTP calls | Server-only dev or prod credentials (`AI_LIVE_PROBE === '1' && APP_DEPLOYMENT_ENVIRONMENT !== 'ci' && AI_ENVIRONMENT !== 'test'`); synthetic prompts **only**; zero customer data; zero booking/supplier side effects |
| **Budget & Guardrails** | Unlimited deterministic mock runs | Max `14` requests per model probe run (1 per check), `maxOutputTokens <= 256`, `15,000ms` timeout per call |
| **Verification Scope** | All 28 isolation, deployment-guard, URL-allowlist, capability-stripping, Step-0 fallback, retry/circuit-breaker, streaming state-machine, `partsJson`, and booking-idempotency tests (via `env`/`mockAdapter` DI) | 14 live checks per model: (1) provider & actual `response.model`, (2) streaming text, (3) streaming `tool_calls` deltas, (4) tool argument completeness, (5) `json_object` mode, (6) `json_schema` (only if advertised), (7) stream cancellation (`AbortController`), (8) malformed/unsupported parameter handling, (9) safe rate-limit/unavailable behavior, (10) `<think>`/reasoning delta check, (11) effective latency, (12) `max_tokens` enforcement, (13) OpenRouter `provider.data_collection`/`zdr` eligibility, (14) capability downgrade check |
| **Failure & Expiry Policy** | Any test failure blocks merge | Failed probe fails the script with a downgrade report requiring manual update to the static TS registry (`false`—never mutating source files at runtime or fabricating success). Verification expires after **30 days** or any upstream model-ID/endpoint change and must be re-run before relying on `[Verified]` status. |

### 8. Secrets, Runtime Isolation & Cross-Environment Threat Model

*   **Credential Boundaries:** `OPENROUTER_API_KEY`, `ALIBABA_API_KEY`, `MIMO_API_KEY`, and `CLOUDFLARE_API_TOKEN` are server-only env vars—never returned in API/SSE payloads, `ai_messages`, `ai_tool_audit_logs`, logs, or client bundles.
*   **Cross-Environment Threat Model:**
    *   *Threat 1 — Production VPS receives a `.env` with `AI_ENVIRONMENT=development`:* Systemd `Environment=APP_DEPLOYMENT_ENVIRONMENT=production` causes `initializeAiRouterConfig()` to fail closed at startup.
    *   *Threat 2 — Developer runs locally with production keys in shell:* `APP_DEPLOYMENT_ENVIRONMENT=local` + `AI_ENVIRONMENT=development` ignores `ALIBABA_*`/`MIMO_*` and never constructs production adapters.
    *   *Threat 3 — Substring-spoofed base URL (`openrouter.ai.evil.com`):* Exact hostname + exact base-path + `redirect: 'error'` validation rejects it at startup.
    *   *Threat 4 — Paid OpenRouter fallback in development or RPD exhaustion:* `:free`/exact `'openrouter/free'` allowlist and account-level RPD halt prevent paid charges and futile retries, returning `503 AI_PROVIDER_UNAVAILABLE`.
    *   *Threat 5 — Mid-turn fallback after streamed text or booking:* Step-0-only boundary + fenced turn lease (`leaseGeneration`) + `ai_tool_audit_logs.idempotencyKey` forbid mid-turn switching or duplicate bookings.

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
| `CONCIERGE_PDF_MAX_CONCURRENT_PER_INSTANCE` | `3` | count (`1–10`) per instance | `concierge-pdf.server.ts` (process-local semaphore) | Yes | Ops |
| `CONCIERGE_PDF_DAILY_CAP` | `500` | renders/UTC day (`50–10000`) | `check_and_increment_ai_daily_usage` RPC | Yes | Owner / Ops |
| `CONCIERGE_PDF_DAILY_FAILURE_CAP` | `50` | failures/UTC day (`10–1000`) | `check_and_increment_ai_daily_usage` RPC | Yes | Owner / Ops |
| `CONCIERGE_TURN_LEASE_MS` | `90000` | ms (`30000–300000`) | `concierge.ts` | Yes | Engineering |
| `CONCIERGE_TURN_LEASE_RENEW_MS` | `30000` | ms (`10000–60000`, `< lease/2`) | `concierge.ts` | Yes | Engineering |
| `RAG_TTL_STABLE_EDITORIAL_DAYS` | `180` | days (`30–365`) | `packages/domain/src/ai-guardrails/rag-freshness.server.ts` | Yes | Editorial / Ops |
| `RAG_TTL_ACCESS_SCHEDULE_DAYS` | `30` | days (`1–90`) | `rag-freshness.server.ts` | Yes | Ops |
| `RAG_TTL_OPERATIONAL_NOTICE_DAYS` | `7` | days (`1–30`) | `rag-freshness.server.ts` | Yes | Safety / Ops |
| `RATE_LIMIT_POLICIES.ai_concierge_*` (`[Verified]` existing) | `anon: 5/min, 15/day`; `auth: 10/min, 60/day` | req/window | `packages/domain/src/rate-limit/index.ts` | Deploy | Ops |
| `RATE_LIMIT_POLICIES.ai_pdf_anon_minute` | `limit: 2, windowMs: 60000` | req/min | `packages/domain/src/rate-limit/index.ts` | Deploy | Ops |
| `RATE_LIMIT_POLICIES.ai_pdf_anon_daily` | `limit: 5, windowMs: 86400000` | req/day | `packages/domain/src/rate-limit/index.ts` | Deploy | Ops |
| `RATE_LIMIT_POLICIES.ai_pdf_auth_minute` | `limit: 5, windowMs: 60000` | req/min | `packages/domain/src/rate-limit/index.ts` | Deploy | Ops |
| `RATE_LIMIT_POLICIES.ai_pdf_auth_daily` | `limit: 20, windowMs: 86400000` | req/day | `packages/domain/src/rate-limit/index.ts` | Deploy | Ops |
| `AI_PROVIDER_TOKEN_BUDGETS` (dev `openrouter`: `nvidia/nemotron-3-ultra-550b-a55b:free`) `[Assumption]` | `contextWindowTokens: 262144` (provider range `262k–1M`), `maxInputTokens: 24000` (`effectiveInputBudget: 16304`), `maxOutputTokens: 4096`, `outputHeadroomTokens: 4096`, `timeoutMs: 30000`, `maxRetries: 2`, `concurrencyLimit: 4`, `maxRequestBytes: 65536` | tokens / ms / count | `packages/integrations/src/ai-router/index.ts` | Deploy | Owner / Ops |
| `AI_PROVIDER_TOKEN_BUDGETS` (dev `openrouter`: `openrouter/free` dynamic fallback) `[Assumption]` | `contextWindowTokens: 32768` (conservative floor), `maxInputTokens: 12000` (`effectiveInputBudget: 8152`), `maxOutputTokens: 2048`, `outputHeadroomTokens: 2048`, `timeoutMs: 30000`, `maxRetries: 0`, `concurrencyLimit: 2`, `maxRequestBytes: 65536` | tokens / ms / count | `packages/integrations/src/ai-router/index.ts` | Deploy | Owner / Ops |
| `AI_PROVIDER_TOKEN_BUDGETS` (dev `openrouter`: `baidu/ernie-5.5-flash-preview:free`) `[Assumption]` | `contextWindowTokens: 1024000`, `maxInputTokens: 32000` (`effectiveInputBudget: 23104`), `maxOutputTokens: 4096`, `outputHeadroomTokens: 4096`, `timeoutMs: 45000`, `maxRetries: 2`, `concurrencyLimit: 2`, `maxRequestBytes: 65536` | tokens / ms / count | `packages/integrations/src/ai-router/index.ts` | Deploy | Owner / Ops |
| `AI_PROVIDER_TOKEN_BUDGETS` (prod `alibaba`: `qwen3.7-flash`) `[Assumption]` | `contextWindowTokens: 1000000`, `maxInputTokens: 32000` (`effectiveInputBudget: 23104`), `maxOutputTokens: 4096`, `outputHeadroomTokens: 4096`, `timeoutMs: 30000`, `maxRetries: 2`, `concurrencyLimit: 10`, `maxRequestBytes: 65536` (max out `131,072`) | tokens / ms / count | `packages/integrations/src/ai-router/index.ts` | Deploy | Owner / Ops |
| `AI_PROVIDER_TOKEN_BUDGETS` (prod `mimo`: `mimo-v2.6-pro`) `[Assumption]` | `contextWindowTokens: 1048576`, `maxInputTokens: 32000` (`effectiveInputBudget: 23104`), `maxOutputTokens: 4096`, `outputHeadroomTokens: 4096`, `timeoutMs: 45000`, `maxRetries: 2`, `concurrencyLimit: 5`, `maxRequestBytes: 65536` (max out `131,072`) | tokens / ms / count | `packages/integrations/src/ai-router/index.ts` | Deploy | Owner / Ops |

*   **Approximate Token Estimation, 15% Safety Margin & Accounting Separation:** `[Proposed]` Because `@tanstack/ai-openai` (`OpenAICompatibleChatAdapter`) does not expose offline model-specific tokenizers for Nemotron, ERNIE, Qwen, or MiMo, `estimateApproxTokens(text)` uses `Math.ceil(Buffer.byteLength(text, 'utf8') / 3)` explicitly as an **approximate heuristic** with a **15% safety margin** (`16,304` for `24k`; `8,152` for `12k` `openrouter/free`; `23,104` for `32k` routes). Each model's budget is keyed strictly by `(provider, modelId)` and never reused across models. `ai_daily_usage` remains scoped to PDF circuit breaking and legacy Cloudflare/Alibaba counters (`'cf_neurons'` / `'cf_request'` / `'alibaba_failover'` retained in `record_ai_daily_usage` solely for backwards compatibility / optional embedding metering); if per-provider generative AI daily quotas are required later, they must use dedicated columns/counters subject to separate DB migration and Owner/Ops approval.
*   **Deterministic Overflow Trimming Order (`concierge-context.server.ts`):** (1) drop oldest completed turns from the recent window (keeping tool-call/result pairs atomic), (2) truncate `summaryText` from oldest sentences, (3) compact `draftItineraryJson` stops to `{ destinationSlug, serviceDate, title }`. System safety rules and `preferencesJson` are never dropped; if fixed prompt + current user turn still exceeds `effectiveInputBudget`, return HTTP `400 CONTEXT_TOO_LARGE`.

### 2. First-Turn Initialization, Lease Transitions & Daily Usage RPCs

#### 2.1 Atomic First-Turn Initialization & Deterministic Lock Order
Every request to `POST /api/concierge` with `(threadId, turnId)` executes the following transaction inside `withTenantContext`:
1. Ensure parent `ai_threads` exists (`INSERT INTO public.ai_threads ... ON CONFLICT (id) DO NOTHING`) and verify ownership via `evaluateThreadOwnership` (`403 THREAD_FORBIDDEN` on denial).
2. Atomically insert canonical user row (`INSERT INTO public.ai_messages (id, thread_id, role, turn_id, status, content_scrubbed, model_provider, payload_sha256, lease_generation) VALUES (uuidv7(), $1, 'user', $2, 'pending', $3, 'user', $4, 0) ON CONFLICT (thread_id, turn_id) WHERE turn_id IS NOT NULL AND role = 'user' DO NOTHING`).
3. Lock canonical user row (`SELECT id, status, payload_sha256 FROM public.ai_messages WHERE thread_id = $1 AND turn_id = $2 AND role = 'user' FOR UPDATE`). All concurrent contenders serialize here.
4. Validate `userRow.payload_sha256 === $payloadSha256` (`409 TURN_ID_CONFLICT` on mismatch).
5. Lock latest assistant lease row (`SELECT ... FROM public.ai_messages WHERE thread_id = $1 AND turn_id = $2 AND role = 'assistant' ORDER BY lease_generation DESC LIMIT 1 FOR UPDATE`).
6. Branch on latest assistant row:
   *   *None:* insert `role = 'assistant'`, `lease_generation = 1`, `status = 'pending'`, `lease_owner_token = $newToken`, `lease_expires_at = clock_timestamp() + make_interval(secs => $leaseWindowSecs)`.
   *   *`status IN ('completed', 'awaiting_approval')`:* if `'completed'`, commit and replay `parts_json` / `content_scrubbed` via SSE without invoking LLM; if `'awaiting_approval'`, mark superseded row `'completed'` (preserving its interrupt `parts_json`) and insert the new approval-continuation `lease_generation = latest.lease_generation + 1` as `'pending'` so `ApprovalInterruptCard` confirmations never hit `409 TURN_IN_PROGRESS`.
   *   *`status = 'pending'` AND `lease_expires_at > clock_timestamp()`:* rollback and return `409 TURN_IN_PROGRESS`.
   *   *`status IN ('failed', 'aborted')` OR expired `'pending'` (`lease_expires_at <= clock_timestamp()`):* mark superseded `'pending'` row `'aborted'`, ensure canonical `user` row is `'pending'`, and insert `role = 'assistant'` with `lease_generation = latest.lease_generation + 1`, `status = 'pending'`, fresh `lease_owner_token`, and new `lease_expires_at`.
7. Commit this lease-claim transaction **before** starting the LLM/SSE stream so row locks are never held across streaming. During execution, `POST /api/concierge` runs a `setInterval(..., CONCIERGE_TURN_LEASE_RENEW_MS)` heartbeat (`30s`) executing `UPDATE public.ai_messages SET lease_expires_at = clock_timestamp() + make_interval(secs => 90), updated_at = clock_timestamp() WHERE id = $leaseRowId AND lease_owner_token = $token AND lease_generation = $gen AND status = 'pending'` (calling `abortController.abort()` if `rowCount === 0`, and cleared in `finally`). Partial unique indexes (`UNIQUE (thread_id, turn_id) WHERE turn_id IS NOT NULL AND role = 'user'` and `UNIQUE (thread_id, turn_id, lease_generation) WHERE turn_id IS NOT NULL AND role = 'assistant'`) prevent duplicate generations under `READ COMMITTED`.

#### 2.2 Message & Lease Status Transitions

| Row Type | Initial Status | Allowed Transitions | Worker Crash / Timeout Recovery |
| :--- | :--- | :--- | :--- |
| **`user` (canonical)** | `'pending'` (new turn); `'completed'` (legacy backfill) | `'pending'` -> `'completed'` (on `RUN_FINISHED`), `'failed'`, or `'aborted'`; `'failed'`/`'aborted'` -> `'pending'` on retry | Reused across retries; never duplicated |
| **`assistant` (lease `G`)** | `'pending'` (new attempt); `'completed'` / `'incomplete_legacy'` (legacy backfill) | `'pending'` -> `'completed'` \| `'awaiting_approval'` \| `'failed'` \| `'aborted'` (fenced on `lease_owner_token = $token AND lease_generation = $G`); `'awaiting_approval'` -> `'completed'` on approval turn | Left `'pending'` until `lease_expires_at <= clock_timestamp()`; next retry marks it `'aborted'` and creates `lease_generation = G + 1` |

#### 2.3 Definitive `ai_daily_usage` RPC Contract

*   **`check_and_increment_ai_daily_usage(p_category text, p_delta integer, p_daily_limit integer, p_failure_cap integer DEFAULT NULL)`**
    *   *Returns:* `TABLE(allowed boolean, tripped boolean, current_count integer, failure_count integer)`
    *   *Validation:* `p_delta BETWEEN 1 AND 50000`, `p_daily_limit >= 1`, `p_failure_cap IS NULL OR p_failure_cap >= 1`.
    *   *Category-to-Column Mapping:* `'pdf_render'` -> `pdf_render_count` (checks `pdf_render_count + p_delta <= p_daily_limit` **AND** `(p_failure_cap IS NULL OR pdf_failure_count < p_failure_cap)` inside this single RPC); `'pdf_failure'` -> `pdf_failure_count`; `'cf_neurons'` -> `cf_neurons_estimated`; `'cf_request'` -> `cf_request_count`; `'alibaba_failover'` -> `alibaba_failover_count`. Unknown category raises `ERRCODE = '22023'`.
    *   *Atomic Behavior:* Computes `v_today := (now() AT TIME ZONE 'UTC')::date`, ensures row exists (`INSERT ... ON CONFLICT DO NOTHING`), locks `FOR UPDATE`, increments if within limits, and returns `(allowed, tripped, current_count, pdf_failure_count)`.
*   **`record_ai_daily_usage(p_category text, p_delta integer) RETURNS void`**
    *   *Validation & Mapping:* Same 5-category allowlist and `p_delta BETWEEN 1 AND 50000` (`22023` on invalid input), executing `INSERT ... ON CONFLICT (usage_date) DO UPDATE SET <col> = ai_daily_usage.<col> + p_delta` for `(now() AT TIME ZONE 'UTC')::date`.
*   **Hardening:** Owned by `ai_usage_definer` (`NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`), `SET search_path = pg_catalog, public, pg_temp`, `REVOKE ALL FROM PUBLIC`, `GRANT EXECUTE TO app_runtime`.

### 3. Canonical `planHash`, TypeScript Contracts & Server-Side Acknowledgment Verification

#### 3.1 Core TypeScript Interfaces & `SafetyDataProvider` Port
```ts
// packages/domain/src/ai-guardrails/validate-itinerary.ts (Phase 1 — zero DB dependency)
export interface DestinationSafetyRecord {
  slug: string
  nameEn: string
  nameId: string
  requiresHMinus1: boolean
  safetyStatus: 'safe' | 'caution' | 'closed' | 'unknown'
  safetyRequiresAck: boolean
  safetyReason: string | null
  safetySource: string | null
  safetyVerifiedAt: Date | null
  safetyExpiresAt: Date | null
  safetyRecordVersion: number
  isActive: boolean
}

export interface ExperienceSafetyRecord {
  slug: string
  isFrozenSafety: boolean
  isHighRisk: boolean
  safetyRequiresAck: boolean
  safetySource: string | null
  safetyVerifiedAt: Date | null
  safetyExpiresAt: Date | null
  safetyRecordVersion: number
}

export interface SafetyDataProvider {
  getDestinationsBySlugs(slugs: readonly string[]): Promise<Record<string, DestinationSafetyRecord>>
  getExperiencesBySlugs(slugs: readonly string[]): Promise<Record<string, ExperienceSafetyRecord>>
  computeRouteDriveHours(originSlug: string, destinationSlug: string): Promise<number | null>
  getActiveAcknowledgments(threadId: string, planHash: string): Promise<ReadonlyArray<{
    warningCode: string
    stopSlug: string
    safetyStatusSnapshot: string
    safetyRecordVersion: number
    safetyVerifiedAtSnapshot: string | null
  }>>
}
```

#### 3.2 Canonical `planHash` Inputs (Safety-Relevant Planning State)
`calculatePlanHash(input)` hashes the normalized, validated planning-state representation—**excluding** UI presentation metadata (`activeMode`, `currentStep`, `updatedAt`, `revision`, `validationResultJson`, prose descriptions):
*   `schemaVersion` (`1`)
*   `preferences`: `destinationSlug`, `durationTier`, `interestSlugs` (sorted), `travelStyles` (sorted), `companionType`, `budget` (`overall`, `accommodation`, `activities`, `transport` with explicit `null`s), and all `conditionalAnswers` (`hasPadangHMinus1Buffer`, `surfingSkillLevel`, `snorkelingSkillLevel`, `divingSkillLevel`, `equipmentPreference`, `boatPreference`, `childAgeGroup`, `pacePreference`, `maxDailyDriveHours`).
*   `stops`: sorted by `(dayIndex ASC, stopOrder ASC, destinationSlug ASC, serviceDate ASC, experienceSlug ASC NULLS FIRST)` with `{ dayIndex, stopOrder, destinationSlug, experienceSlug, serviceDate, estimatedDriveHours, hasPadangHMinus1Buffer }`.
*   **Serialization:** Recursively omit `undefined` keys, preserve explicit `null`s, sort object keys lexicographically, `JSON.stringify`, and return lowercase 64-char SHA-256 hex.

#### 3.3 Server-Side Acknowledgment Verification Procedure
`PATCH /api/concierge/planner-state` makes `acknowledgment` **mutually exclusive** with `preferencesJson` edits (`400 INVALID_ACKNOWLEDGMENT` if both are supplied), and **does not increment `state.revision`** on acknowledgment-only requests (refreshing `validationResultJson` in `ai_planner_states` instead so `GET /thread` reflects the acknowledged state and retries remain idempotent):
1. Authenticate caller (`Better Auth` or signed `ensu_ai_anon`) and verify thread ownership via `evaluateThreadOwnership` (`403 THREAD_FORBIDDEN`).
2. Lock `ai_planner_states` (`FOR UPDATE`); return `404 PLANNER_STATE_NOT_FOUND` if missing.
3. Verify `state.revision === expectedRevision` (`409 REVISION_CONFLICT` on mismatch).
4. Recompute `serverPlanHash = calculatePlanHash(...)` on the server from DB `state`.
5. Load DB safety records and rerun `validateItineraryWithDb`.
6. Verify `(warningCode, stopSlug)` is in `validationResult.pendingAcknowledgments` (`400 INVALID_ACKNOWLEDGMENT` if absent; `422 SAFETY_BLOCKED` if `closed_or_frozen` or `unknown_or_expired`).
7. Check for an existing `ai_safety_acknowledgments` row matching `(threadId, serverPlanHash, warningCode, stopSlug, safetyRecordVersion, safetyVerifiedAtSnapshot)`; if present, return `200` idempotently.
8. Derive `actorType` and `actorIdOrHash` strictly server-side, insert `ai_safety_acknowledgments`, update `ai_planner_states.validationResultJson` (keeping `revision` unchanged), and return `200`.

### 4. Complete HTTP & SSE Contracts

#### 4.1 Shared DTO & Zod Schemas
```ts
export type AiMessagePart =
  | { type: 'text'; content: string }
  | { type: 'tool-call'; id: string; name: string; arguments: string }
  | { type: 'tool-result'; toolCallId: string; content: string }

export interface PreferencesV1Input {
  schemaVersion: 1
  destinationSlug: string
  durationTier: '1-2' | '3-4' | '5-7' | '8-14' | '15+' | 'undecided'
  interestSlugs: string[]
  travelStyles: Array<(typeof TRAVEL_STYLE_KEYS)[number]>
  companionType: 'solo' | 'couple' | 'family_children' | 'friends' | 'group' | 'business'
  budget: {
    overall: (typeof BUDGET_TIER_KEYS)[number]
    accommodation?: (typeof BUDGET_TIER_KEYS)[number]
    activities?: (typeof BUDGET_TIER_KEYS)[number]
    transport?: (typeof BUDGET_TIER_KEYS)[number]
  }
  conditionalAnswers?: {
    hasPadangHMinus1Buffer?: boolean
    surfingSkillLevel?: 'beginner' | 'intermediate' | 'advanced'
    snorkelingSkillLevel?: 'beginner' | 'intermediate' | 'experienced'
    divingSkillLevel?: 'unverified_discover' | 'open_water' | 'advanced_open_water'
    equipmentPreference?: 'bring_own' | 'rent' | 'recommend'
    boatPreference?: 'shared_ferry' | 'private_charter' | 'open'
    childAgeGroup?: 'toddler_0_4' | 'child_5_11' | 'teen_12_17' | 'mixed'
    pacePreference?: 'relaxed' | 'balanced' | 'active'
    maxDailyDriveHours?: number // integer 1..12
  }
}

export interface PlannerStateDto {
  id: string
  threadId: string
  schemaVersion: 1
  revision: number
  activeMode: 'guided' | 'chat'
  currentStep: 'destination' | 'duration' | 'interests' | 'style' | 'companions' | 'budget' | 'conditional' | 'review'
  preferencesJson: PreferencesV1Input
  draftItineraryJson: { paxProfile: string; stops: Array<Record<string, unknown>> } | null
  validationResultJson: DbItineraryValidationResult | null
  planHash: string | null
  updatedAt: string
}
```

#### 4.2 `GET /api/concierge/thread`
*   **Auth / Ownership:** Optional Better Auth or `ensu_ai_anon`; `traveler` or `anonymous` `withTenantContext`.
*   **Query:** `{ locale?: 'en' | 'id' }`.
*   **Behavior:** Read-only when no thread exists (`threadId: null`). For signed-in users with both an authenticated thread and an unclaimed `ensu_ai_anon` thread with activity, claims the anonymous thread via `claim_for_user` if newer; otherwise returns the most recently active authenticated thread.
*   **Response (`200`):** `{ threadId: string | null, activeMode: 'guided' | 'chat', guidedEnabled: boolean, messages: MessageDto[], plannerState: PlannerStateDto | null }` (`plannerState` is `null` when `guidedEnabled === false`).
*   **Errors:** `403 THREAD_FORBIDDEN`, `429 RATE_LIMITED`.

#### 4.3 `PATCH /api/concierge/planner-state`
*   **Auth / Flag:** Requires `CONCIERGE_GUIDED_ENABLED === 'true'`; `RATE_LIMIT_POLICIES` (`ai_concierge_*`).
*   **Request:** `{ threadId: uuid, expectedRevision?: int, activeMode?, currentStep?, preferencesJson?: PreferencesV1Input, acknowledgment?: { warningCode: string, stopSlug: string } }` (`acknowledgment` and `preferencesJson` are mutually exclusive).
*   **Concurrency:** First-state creation allows omitted/`0` `expectedRevision` (`INSERT ... ON CONFLICT DO NOTHING`, seeding `preferencesJson` with `DEFAULT_PREFERENCES_V1` when omitted on mode/step-only initialization; `409 REVISION_CONFLICT` if raced). Updates to existing `ai_planner_states` require `expectedRevision >= 1` (`400 EXPECTED_REVISION_REQUIRED` if omitted; `409 REVISION_CONFLICT` with `{ latestState, latestRevision }` on mismatch).
*   **Response (`200`):** `{ threadId, revision, plannerState: PlannerStateDto, planHash: string | null, validationResult: DbItineraryValidationResult | null }`.
*   **Errors:** `400 INVALID_PLANNER_INPUT | EXPECTED_REVISION_REQUIRED | INVALID_ACKNOWLEDGMENT`, `403 GUIDED_CONCIERGE_DISABLED | THREAD_FORBIDDEN`, `404 PLANNER_STATE_NOT_FOUND`, `409 REVISION_CONFLICT`, `422 SAFETY_BLOCKED`, `429 RATE_LIMITED`.

#### 4.4 `POST /api/concierge`
*   **Auth / Flag:** `traveler` or `anonymous` `withTenantContext`; `RATE_LIMIT_POLICIES` (`ai_concierge_*`); `action` defaults to `'chat'`, and `action IN ('generate_plan', 'refine_plan')` requires `CONCIERGE_GUIDED_ENABLED === 'true'` and an existing `ai_planner_states` row (`404 PLANNER_STATE_NOT_FOUND` if missing).
*   **Request:** `{ threadId: uuid, turnId: string, action?: 'chat' | 'generate_plan' | 'refine_plan', expectedRevision?: int, messages: Array<{ id?: string, role: 'user' | 'assistant', content?: string, parts?: AiMessagePart[] }>, forwardedProps?: { locale?: 'en' | 'id', contextHint?: string } }` (`forwardedProps.contextHint` is length-capped, PII-scrubbed, and injected strictly as untrusted context data, never raw system instructions; `action` and `ai_planner_states` deterministically select `concierge` vs `advanced` before SSE starts). Removes legacy `MAX_MESSAGES = 30` check (`concierge.ts` line 54) and scopes the `24,000`-char safeguard to the incoming turn payload.
*   **`generate_plan` / `refine_plan` Concurrency:** Locks `ai_planner_states` `FOR UPDATE` on persistence; if `expectedRevision` was supplied and `state.revision !== expectedRevision`, returns `RUN_ERROR` (`REVISION_CONFLICT`) rather than overwriting newer user edits.
*   **SSE Stream Wrapper & Lease Finalization:** Consumes `toServerSentEventsStream(scrubbedStream, abortController)`, buffering `RUN_FINISHED` until fenced terminal persistence commits (emitting `RUN_ERROR` with `PERSISTENCE_UNAVAILABLE` if DB finalization fails).
*   **SSE Events (`text/event-stream`):** `RUN_STARTED`, `TEXT_MESSAGE_START`, `TEXT_MESSAGE_CONTENT`, `TEXT_MESSAGE_END`, `TOOL_CALL_START`, `TOOL_CALL_ARGS`, `TOOL_CALL_END`, `TOOL_CALL_RESULT`, `RUN_FINISHED` (after fenced commit), `RUN_ERROR` (`{ type: 'RUN_ERROR', error: { code, message } }`, including `AI_PROVIDER_UNAVAILABLE`, `INVALID_STRUCTURED_OUTPUT`, `REVISION_CONFLICT`, `PERSISTENCE_UNAVAILABLE`).
*   **Errors (JSON):** `400 INVALID_JSON | CONTEXT_TOO_LARGE`, `403 GUIDED_CONCIERGE_DISABLED | THREAD_FORBIDDEN`, `409 TURN_ID_CONFLICT | TURN_IN_PROGRESS`, `413 PAYLOAD_TOO_LARGE`, `429 RATE_LIMITED`, `503 AI_PROVIDER_UNAVAILABLE` (finalizes active assistant lease `'failed'` before returning; forwards `Retry-After` if supplied).

#### 4.5 `POST /api/concierge/pdf`
*   **Execution Order:** (1) ownership + `RATE_LIMIT_POLICIES` (`ai_pdf_*`), (2) load `ai_planner_states` (`404 PLANNER_STATE_NOT_FOUND`), (3) `validateItineraryWithDb` & `ai_safety_acknowledgments` (`422 SAFETY_BLOCKED` / `422 ACK_REQUIRED`), (4) self-contained HTML build + byte check (`CONCIERGE_PDF_MAX_HTML_BYTES`), (5) acquire per-instance semaphore (`3` -> `503 PDF_CONCURRENCY_BUSY`), (6) `check_and_increment_ai_daily_usage('pdf_render', 1, CONCIERGE_PDF_DAILY_CAP, CONCIERGE_PDF_DAILY_FAILURE_CAP)` (`503 PDF_CIRCUIT_OPEN`), (7) `renderPdfViaCloudflareBrowserRun` (calling `record_ai_daily_usage('pdf_failure', 1)` in `catch` on Browser Run error/timeout before returning `503`).
*   **Response (`200`):** `Content-Type: application/pdf`, `Cache-Control: no-store`, `Content-Disposition: inline; filename="itinerary-plan.pdf"`.
*   **Errors (JSON):** `403 GUIDED_CONCIERGE_DISABLED | THREAD_FORBIDDEN`, `404 PLANNER_STATE_NOT_FOUND`, `413 PDF_HTML_TOO_LARGE`, `422 SAFETY_BLOCKED | ACK_REQUIRED`, `429 RATE_LIMITED`, `503 PDF_CONCURRENCY_BUSY | PDF_CIRCUIT_OPEN`.

### 5. Complete Drizzle / PostgreSQL Schema & RLS Policy Matrix

#### 5.1 Enums (`packages/db/src/schema/enums.ts`)
*   `aiMessageStatusEnum`: `'pending' | 'awaiting_approval' | 'completed' | 'failed' | 'aborted' | 'incomplete_legacy'`
*   `destinationSafetyStatusEnum`: `'safe' | 'caution' | 'closed' | 'unknown'`
*   `ragApprovalStatusEnum`: `'draft' | 'approved' | 'archived'`
*   `ragContentClassEnum`: `'stable_editorial' | 'access_schedule' | 'operational_notice'`

#### 5.2 Complete Table & Column Specifications

| Table | Column | PG / Drizzle Type | Null / Default / Constraint |
| :--- | :--- | :--- | :--- |
| **`tourist_destinations`** | `id` | `uuid` | PK, `DEFAULT uuidv7()` |
| | `regionId`, `transitHubId` | `uuid` | `NOT NULL`, FK -> `regions.id` / `transit_hubs.id` (`ON DELETE RESTRICT`) |
| | `slug` | `text` | `NOT NULL`, `UNIQUE` |
| | `nameId`, `nameEn` | `text` | `NOT NULL` |
| | `expansionWave` | `smallint` | `NOT NULL`, `CHECK (expansion_wave BETWEEN 1 AND 4)` |
| | `requiresHMinus1` | `boolean` | `NOT NULL`, `DEFAULT false` |
| | `safetyStatus` | `destination_safety_status` | `NOT NULL`, `DEFAULT 'unknown'` |
| | `safetyRequiresAck` | `boolean` | `NOT NULL`, `DEFAULT false` |
| | `safetyReason`, `safetySource` | `text` | `NULL` |
| | `safetyVerifiedAt`, `safetyExpiresAt` | `timestamptz` | `NULL` |
| | `safetyRecordVersion` | `integer` | `NOT NULL`, `DEFAULT 1` (trigger-managed by `manage_safety_record_version()`) |
| | `isActive` | `boolean` | `NOT NULL`, `DEFAULT true` |
| | `createdAt`, `updatedAt` | `timestamptz` | `NOT NULL`, `DEFAULT now()` |
| **`travel_interests`** | `id` | `uuid` | PK, `DEFAULT uuidv7()` |
| | `slug` | `text` | `NOT NULL`, `UNIQUE` |
| | `nameId`, `nameEn` | `text` | `NOT NULL` |
| | `isActive`, `sortOrder` | `boolean`, `integer` | `NOT NULL`, `DEFAULT true` / `DEFAULT 0` |
| **`destination_interests`** | `destinationId`, `interestId` | `uuid`, `uuid` | Composite PK `(destination_id, interest_id)`, FK -> `tourist_destinations.id` / `travel_interests.id` (`ON DELETE CASCADE`) |
| **`experience_interests`** | `experienceId`, `interestId` | `uuid`, `uuid` | Composite PK `(experience_id, interest_id)`, FK -> `experiences.id` / `travel_interests.id` (`ON DELETE CASCADE`) |
| **`experiences` (add)** | `safetyRequiresAck` | `boolean` | `NOT NULL`, `DEFAULT false` |
| | `safetySource` | `text` | `NULL` |
| | `safetyVerifiedAt`, `safetyExpiresAt` | `timestamptz` | `NULL` |
| | `safetyRecordVersion` | `integer` | `NOT NULL`, `DEFAULT 1` (trigger-managed by `manage_safety_record_version()`) |
| **`ai_threads` (mod)** | `locale` | `ai_locale` | `NOT NULL`, `DEFAULT 'en'` |
| | `summaryText` | `text` | `NULL` |
| | `summaryUpToMessageId` | `uuid` | `NULL` |
| | `updatedAt` | `timestamptz` | `NOT NULL`, `DEFAULT now()` |
| **`ai_messages` (mod)** | `turnId` | `text` | `NULL` (required for new turns) |
| | `status` | `ai_message_status` | `NOT NULL`, `DEFAULT 'completed'` (new turns pass `'pending'`) |
| | `partsJson` | `jsonb` (`AiMessagePart[] \| null`) | `NULL` |
| | `payloadSha256` | `text` | `NULL` |
| | `leaseOwnerToken` | `uuid` | `NULL` |
| | `leaseGeneration` | `bigint` (`mode: 'number'`) | `NOT NULL`, `DEFAULT 0` |
| | `leaseExpiresAt`, `updatedAt` | `timestamptz` | `leaseExpiresAt` `NULL`, `updatedAt` `NOT NULL DEFAULT now()` |
| | *Indexes* | Partial unique | `UNIQUE (thread_id, turn_id) WHERE turn_id IS NOT NULL AND role = 'user'`; `UNIQUE (thread_id, turn_id, lease_generation) WHERE turn_id IS NOT NULL AND role = 'assistant'` |
| **`ai_planner_states`** | `id` | `uuid` | PK, `DEFAULT uuidv7()` |
| | `threadId` | `uuid` | `NOT NULL`, `UNIQUE`, FK -> `ai_threads.id` (`ON DELETE CASCADE`) |
| | `schemaVersion`, `revision` | `integer`, `integer` | `NOT NULL`, `DEFAULT 1` / `DEFAULT 1` |
| | `activeMode`, `currentStep` | `text`, `text` | `NOT NULL`, `DEFAULT 'guided'` / `DEFAULT 'destination'` |
| | `preferencesJson` | `jsonb` (`PreferencesV1Input`) | `NOT NULL` |
| | `draftItineraryJson`, `validationResultJson` | `jsonb` | `NULL` |
| | `planHash` | `text` | `NULL` |
| | `updatedAt` | `timestamptz` | `NOT NULL`, `DEFAULT now()` |
| **`ai_safety_acknowledgments`** | `id` | `uuid` | PK, `DEFAULT uuidv7()` |
| | `threadId` | `uuid` | `NOT NULL`, FK -> `ai_threads.id` (`ON DELETE RESTRICT`) |
| | `actorType`, `actorIdOrHash` | `text`, `text` | `NOT NULL` |
| | `planHash`, `plannerRevision` | `text`, `integer` | `NOT NULL` |
| | `warningCode`, `stopSlug`, `safetyStatusSnapshot`, `safetyRecordVersion` | `text`, `text`, `text`, `integer` | `NOT NULL` |
| | `safetyVerifiedAtSnapshot`, `acknowledgedAt` | `timestamptz`, `timestamptz` | `safetyVerifiedAtSnapshot` `NULL`, `acknowledgedAt` `NOT NULL DEFAULT now()` |
| | *Index* | Composite btree | `(thread_id, plan_hash, warning_code, stop_slug)` |
| **`ai_tool_audit_logs` (mod)** | `turnId`, `toolCallId`, `idempotencyKey` | `text`, `text`, `text` | `NULL` for legacy; `UNIQUE (idempotency_key) WHERE idempotency_key IS NOT NULL` |
| | `resultScrubbedJson` | `jsonb` (`Record<string, unknown> \| null`) | `NULL` |
| | *Index* | Composite btree | `(thread_id, turn_id, tool_name, execution_status)` |
| **`ai_daily_usage` (mod)** | `pdfRenderCount`, `pdfFailureCount` | `integer`, `integer` | `NOT NULL`, `DEFAULT 0` |
| **`ai_knowledge_chunks` (mod)** | `chunkIndex` | `integer` | `NOT NULL`, `DEFAULT 0` |
| | `sourceContentHash` | `text` | `NULL` |
| | `approvalStatus` | `rag_approval_status` | `NOT NULL`, `DEFAULT 'draft'` |
| | `contentClass` | `rag_content_class` | `NOT NULL`, `DEFAULT 'stable_editorial'` |
| | `sourceAttribution`, `sourceUrl` | `text`, `text` | `NULL` |
| | `contentVerifiedAt`, `contentExpiresAt` | `timestamptz`, `timestamptz` | `NULL` |
| | *Unique & Partial Indexes* | Unique + Partial HNSW + Partial GIN | `UNIQUE (locale, source_type, source_id, chunk_index, source_content_hash)`; `UNIQUE (locale, source_type, source_id, chunk_index) WHERE approval_status = 'approved'`; `UNIQUE (locale, source_type, source_id, chunk_index) WHERE approval_status = 'draft'`; `ai_knowledge_chunks_approved_embedding_hnsw_idx` (`HNSW` `WHERE approval_status = 'approved'`); `ai_knowledge_chunks_approved_fts_gin_idx` (`GIN` `WHERE approval_status = 'approved'`) |

#### 5.3 RLS Policy Matrix (Single-Command PostgreSQL Policies; `ENABLE` + `FORCE ROW LEVEL SECURITY`)
*   **Shared Predicates:**
    *   `is_staff_worker`: `current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker')`
    *   `is_traveler`: `current_setting('app.actor_role', true) = 'traveler' AND NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL`
    *   `is_anon`: `current_setting('app.actor_role', true) = 'anonymous' AND NULLIF(current_setting('app.current_visitor_session_hash', true), '') IS NOT NULL`
*   **Policies by Table:**
    *   `ai_threads`: `staff_worker_all` (`FOR ALL`); `traveler_select`, `traveler_insert`, `traveler_update` (`is_traveler AND user_id = current_user_id`); `anonymous_select`, `anonymous_insert`, `anonymous_update` (`is_anon AND user_id IS NULL AND visitor_session_hash = current_visitor_session_hash`); `traveler_claim_anon_select` (`FOR SELECT`: `is_traveler AND NULLIF(current_visitor_session_hash, '') IS NOT NULL AND user_id IS NULL AND visitor_session_hash = current_visitor_session_hash`); `traveler_claim_anon` (`FOR UPDATE`: `USING` same, `WITH CHECK`: `is_traveler AND user_id = current_user_id AND visitor_session_hash = current_visitor_session_hash`). Zero traveler/anon `DELETE` policies.
    *   `ai_messages`, `ai_planner_states`, `ai_tool_audit_logs`: `staff_worker_all` (`FOR ALL`), `traveler_own` (`FOR ALL`: `is_traveler` via `ai_threads.user_id`), and `anonymous_own` (`FOR ALL` on `ai_messages`/`ai_planner_states`, or separate `SELECT`/`INSERT`/`UPDATE` on `ai_tool_audit_logs`: `is_anon` via `ai_threads.user_id IS NULL AND visitor_session_hash = current_visitor_session_hash`).
    *   `ai_safety_acknowledgments` (zero `UPDATE`/`DELETE` policies for any role): `ai_safety_ack_staff_select` (`FOR SELECT`: `is_staff_worker`), `ai_safety_ack_traveler_select` (`FOR SELECT`), `ai_safety_ack_traveler_insert` (`FOR INSERT`), `ai_safety_ack_anon_select` (`FOR SELECT`), `ai_safety_ack_anon_insert` (`FOR INSERT`).
    *   `tourist_destinations`, `travel_interests`, `destination_interests`, `experience_interests`: `public_read` (`FOR SELECT`: `actor_role IN ('anonymous', 'traveler')` and `is_active = true`), `staff_worker_all` (`FOR ALL`: `is_staff_worker`).
    *   `ai_daily_usage`: Migration `0009` **newly executes** `ENABLE` + `FORCE ROW LEVEL SECURITY` with `staff_worker_all` plus separate `SELECT`, `INSERT`, and `UPDATE` policies for `ai_usage_definer` scoped to `usage_date = (now() AT TIME ZONE 'UTC')::date` (no `app_runtime` policy).

### 6. Safety Validation Rules (Fail-Closed, Operational vs. Safety, H-1, Drive Hours, WIB)

1. **Fail-Closed Verification & Expiry:** `safetyVerifiedAt IS NULL OR safetyExpiresAt IS NULL OR safetyExpiresAt <= now()` evaluates to `unknown_or_expired` (`valid: false`, `pdfAllowed: false`).
2. **Precedence & Separated Classifications:**
   *   `closed_or_frozen` (highest precedence—takes priority over `unknown_or_expired` even if timestamps aged out): `safetyStatus === 'closed'` or `isFrozenSafety === true`.
   *   `unknown_or_expired`: missing or expired DB verification timestamps.
   *   `operational_ineligible`: calendar or transfer precondition not met (Pacu Jawi on non-Saturday WIB, or Mentawai stop missing H-1 Padang buffer) -> `valid: false`, distinct from safety closure.
   *   `caution_confirmation_required`: `safetyRequiresAck = true` -> blocks PDF (`422 ACK_REQUIRED`) until matching `ai_safety_acknowledgments` exists.
   *   `caution_ordinary`: `safetyStatus = 'caution'`, `safetyRequiresAck = false` -> allowed with prominent warning.
   *   `unverified_external_ops`: calendar-eligible but requires external confirmation (Pacu Jawi Saturday WIB event operation, Mentawai Syahbandar/BMKG clearance, Orangutan biosecurity).
   *   `safe`: verified, non-expired, no restrictions.
3. **Padang H-1 Arrival Buffer:** Satisfied ONLY if either: (a) `stops[]` contains an earlier Padang stop (`padang` / `PDG`) with `serviceDate <= subtractDaysWib(S, 1)`, OR (b) `preferencesJson.conditionalAnswers.hasPadangHMinus1Buffer === true` (explicit traveler declaration of independent Day-0 arrival in Padang). Neither satisfies Syahbandar/BMKG clearance.
4. **Server-Computed Drive Hours:** `[Proposed]` Replace placeholder `3.5`/`4.5` in `calculateRouteDef` / `generateItineraryDraftDef` with server-side PostGIS `ST_Distance` (`35 km/h` + `1.35` winding factor) or verified corridor table. LLM/client `estimatedDriveHours` is **ignored**; missing route geometry flags `unknown_or_expired`.
5. **Timezone & Date-Only Rules:** All `YYYY-MM-DD` dates parse at `12:00:00+07:00` (`Asia/Jakarta`, WIB).

### 7. Vector-Search Candidate Selection (`search_knowledge`) `[Proposed]`

1. **Stage 1 (Partial Indexes):** Query `candidateLimit = Math.min(limit * 8, 80)` from `ai_knowledge_chunks_approved_embedding_hnsw_idx` and `ai_knowledge_chunks_approved_fts_gin_idx` (`WHERE approval_status = 'approved'`), then filter by `locale`, `sourceType`/destination, and SQL freshness predicates.
2. **Stage 2 (`MATERIALIZED` Bounded Exact-Scan Fallback):** If fewer than `limit` valid chunks remain, execute:
   ```sql
   WITH candidates AS MATERIALIZED (
     SELECT * FROM public.ai_knowledge_chunks
     WHERE approval_status = 'approved' AND locale = $1 AND <freshness_predicate>
     LIMIT 500
   )
   SELECT * FROM candidates ORDER BY embedding <=> $2 LIMIT $3;
   ```
   `MATERIALIZED` prevents PostgreSQL from re-entering the partial HNSW index and starving filtered queries.
3. **Ranking & Empty Result:** Merge via `rankHybridRagChunks` (`0.65` vector + `0.35` FTS RRF); if 0 chunks remain, return `{ chunks: [], evidenceGap: true }`.

### 8. PDF Cancellation & Per-Instance Concurrency `[Proposed]`

*   **Type-Safe Signal Composition (`packages/integrations/src/cloudflare-pdf/index.ts`):**
    ```ts
    const signals: AbortSignal[] = [AbortSignal.timeout(timeoutMs)]
    if (input.signal) signals.push(input.signal)
    const combinedSignal = AbortSignal.any(signals)
    ```
*   **Per-Instance Semaphore:** `CONCIERGE_PDF_MAX_CONCURRENT_PER_INSTANCE = 3` is a process-local semaphore in `apps/web` (`finally`-released, returning `503 PDF_CONCURRENCY_BUSY` when saturated), paired with global PostgreSQL daily caps in `ai_daily_usage`.

### 9. Executable RAG Editorial Approval Workflow `[Proposed]`

1. **Authoritative Registry:** `packages/domain/src/safety/policies.ts` (`SUMATRA_SAFETY_POLICIES`), plus `tourist_destinations`, `experiences`, and `itinerary_products`.
2. **Content Class Distinction:** Time-sensitive advisories/closures (`Gunung Marapi closure`, `Mentawai H-1 / Syahbandar / BMKG`, `Pacu Jawi operational notice`) map to `operational_notice` (7-day TTL); static domain rules (`Orangutan Biosecurity`, `Family 4.5h/day drive cap`) map to `stable_editorial` (180-day review TTL).
3. **Draft Creation & `sourceContentHash`:** `handleRagSyncJob` hashes canonical factual fields + policy version + safety status/reason/expiry metadata. Changed hashes insert a `'draft'` row (`UNIQUE (locale, source_type, source_id, chunk_index, source_content_hash)`) while leaving the existing `'approved'` row live.
4. **Reviewer Authorization & Approval/Rollback (`packages/db/scripts/approve-rag-chunks.ts`):** `[Proposed]` CLI script run by `admin` / `travel_ops` (under `TEST_ADMIN_DATABASE_URL` / privileged ops connection) transitions a `'draft'` hash to `'approved'` (`contentVerifiedAt = now()`, `contentExpiresAt = now() + ttl`) while atomically marking the prior `'approved'` row `'archived'` inside one transaction (supporting rollback by re-approving the prior `'archived'` hash).
5. **Safe 30-Day Cleanup:** Deletes **only** `'archived'` chunks older than 30 days or orphaned drafts whose `(locale, source_type, source_id)` no longer exists in any active source—**never** deleting current `'draft'` chunks awaiting editorial review.

### 10. Buildable 5-Phase Implementation Plan (Explicit `Create` / `Modify` Tags)

*   **Phase 1 — Domain Ports, Constants, Policies & AI Router Isolation Contract (Zero DB Schema Dependency):**
    *   `Modify`: `packages/shared/src/index.ts` (`TRAVEL_STYLE_KEYS`, `BUDGET_TIER_KEYS`, `GUIDED_DURATION_TIERS`), `packages/domain/src/safety/index.ts`, `packages/domain/src/ai-guardrails/validate-itinerary.ts` (`SafetyDataProvider`, `validateItineraryWithProvider`, export `ORANGUTAN_BIOSECURITY_PROTOCOL`), `packages/domain/src/ai-guardrails/rag-retrieval.ts`, `packages/domain/src/ai-guardrails/tools-registry.ts`, `packages/domain/src/ai-guardrails/index.ts`, `packages/domain/src/rate-limit/index.ts`, `packages/domain/package.json`, `packages/integrations/package.json` (add `"test": "vitest run"` and `vitest` devDependency), `packages/integrations/src/cloudflare-pdf/index.ts`, `packages/integrations/src/ai-router/index.ts` (`APP_DEPLOYMENT_ENVIRONMENT` + `AI_ENVIRONMENT` isolation, `initializeAiRouterConfig`, `validateAiRouterConfig`, `assertApprovedProviderBaseUrl`, 10-flag `AiModelCapabilities` registry, `createAiChatOptions`, dev free-only & prod direct-provider adapters, extract embeddings out), `.env.example` (env var reference update when implementation is authorized).
    *   `Create`: `packages/domain/src/safety/policies.ts`, `packages/domain/src/ai-guardrails/rag-freshness.server.ts`, `apps/web/src/lib/concierge-config.server.ts`, `packages/integrations/src/cloudflare-embeddings/index.ts` (`@cf/baai/bge-m3` + `AI_ENVIRONMENT=test` mock), `packages/integrations/src/ai-router/index.test.ts`, `packages/integrations/src/ai-router/live-probe.ts` (`AI_LIVE_PROBE=1` manual synthetic-only verification script).
    *   *Gate:* `bun run typecheck && bun --filter @encounter/domain test && bun --filter @encounter/integrations test`.
*   **Phase 2 — Database Schema, Migration `0009`, RLS, RPCs & Test Harness:**
    *   `Modify`: `packages/db/src/index.ts` (`visitorSessionHash`), `packages/db/src/schema/enums.ts`, `packages/db/src/schema/ai.ts`, `packages/db/src/schema/catalog.ts`, `packages/db/src/schema.ts`, `packages/db/package.json`, `bun.lock`.
    *   `Create`: `packages/db/src/schema/destinations.ts`, `packages/db/drizzle/0009_ai_concierge_planner_rls.sql`, `packages/db/scripts/bootstrap-ai-usage-role.sql`, `packages/db/drizzle.test.config.ts`, `packages/db/vitest.config.ts`, `packages/db/src/__tests__/setup-test-db.ts` (4-URL fail-closed contract), `packages/db/src/__tests__/ai-rls-and-triggers.test.ts`, `.github/workflows/ci.yml`.
    *   *Gate:* `bun --filter @encounter/db db:migrate:test && bun --filter @encounter/db test && bun run typecheck`.
*   **Phase 3 — Worker RAG Sync, Editorial Approval Script & Async Thread Compaction:**
    *   `Modify`: `apps/worker/package.json` (`vitest`, `@tanstack/ai`), `apps/worker/src/boss.ts`, `apps/worker/src/index.ts`, `apps/worker/src/jobs/rag-sync.ts`, `deploy/systemd/ensu-worker.service` (`Environment=APP_DEPLOYMENT_ENVIRONMENT=production`).
    *   `Create`: `apps/worker/vitest.config.ts`, `apps/worker/src/jobs/ai-thread-compact.ts` (`AiThreadCompactPayload: { threadId: string }`, batch `20` completed messages per run, bounded output `512` tokens, `withTenantContext(db, { actorRole: 'worker' })` CAS update on `summaryUpToMessageId`, `pg-boss` retry on `503 AI_PROVIDER_UNAVAILABLE`), `apps/worker/src/jobs/rag-sync.test.ts`, `apps/worker/src/jobs/ai-thread-compact.test.ts`, `packages/db/scripts/approve-rag-chunks.ts`.
    *   *Gate:* `bun --filter @encounter/worker test && bun run typecheck && bun run build`.
*   **Phase 4 — Web Server Adapters (`validateItineraryWithDb`), `concierge.ts` Alignment & API Routes:**
    *   `Modify`: `apps/web/src/server/booking-request.server.ts`, `apps/web/src/server/destination-search.server.ts`, `apps/web/src/routes/api/concierge.ts`, `apps/web/src/routes/api/concierge.test.ts`, `apps/web/src/server/booking-request.test.ts`, `deploy/systemd/ensu-web.service` (`Environment=APP_DEPLOYMENT_ENVIRONMENT=production`).
    *   `Create`: `apps/web/src/server/concierge-safety.server.ts` (`validateItineraryWithDb` + PostGIS `calculateRoute`), `apps/web/src/server/concierge-context.server.ts`, `apps/web/src/server/concierge-pdf.server.ts`, `apps/web/src/routes/api/concierge.thread.ts`, `apps/web/src/routes/api/concierge.planner-state.ts`, `apps/web/src/routes/api/concierge.pdf.ts`.
    *   *Gate:* `bun --filter @encounter/web test && bun run typecheck && bun run build`.
*   **Phase 5 — Frontend Dual-Mode UI & E2E Verification:**
    *   `Modify`: `apps/web/src/components/ai/ConciergeDrawer.tsx`, `apps/web/src/routes/$locale._public.tsx`, `apps/web/tests/e2e/cuj7-ai-concierge.spec.ts`.
    *   `Create`: `apps/web/src/components/ai/GuidedPlanner.tsx`, `apps/web/src/components/ai/PlanWorkspace.tsx`, `apps/web/tests/e2e/concierge-dual-mode.spec.ts`.
    *   *Gate:* `bun run build && bun run typecheck && bun run lint && bun run check && bun run test && bun run ai:eval && bun run test:e2e`.
