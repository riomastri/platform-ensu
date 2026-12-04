# AI Concierge — Dual-Mode Travel Planner

*   **Author:** riomastri
*   **Status:** Draft
*   **Date:** 2026-12-03

--------------------------------------------------------------------------------

## Overview

Encounter AI Concierge extends the existing `ConciergeDrawer` and `/api/concierge` stack in `platform-ensu` into a dual-mode travel planner available across public pages. It combines two primary conversation modes—**Guided** (structured progressive preferences, conditional questions, and deterministic itinerary assembly) and **Chat** (free-form travel questions, itinerary explanations, and follow-up refinements)—with a **Plan** workspace/presentation state that displays the active itinerary draft, safety notices, verified-vs-unverified labels, and on-demand PDF export.

The planner grounds all factual claims in `platform-ensu` PostgreSQL data and approved `ai_knowledge_chunks`, persists complete full-turn conversation transcripts alongside canonical structured planner state, enforces database-authoritative safety status checks separately from operational verification protocols and explicit-intent product availability checks, streams free personalized itinerary PDFs on demand via Cloudflare Browser Run without R2 storage, and keeps paid Ready-Made Itinerary PDFs (`itinerary_products` / `itinerary_orders`) separate for Phase 2 catalog expansion.

## The Problem

The repository already ships a free-form `ConciergeDrawer` (`apps/web/src/components/ai/ConciergeDrawer.tsx`), `/api/concierge` (`@tanstack/ai` + 12 tools), `ai_threads`, `ai_messages`, `ai_knowledge_chunks`, `ai_daily_usage`, and `renderPdfViaCloudflareBrowserRun`, but five architectural gaps prevent it from serving as the guided travel planner defined in the Product Brief:

1. **No structured guided planning or durable recovery:** `ConciergeDrawer` generates an ephemeral `crypto.randomUUID()` `threadId` on mount, has no `GET /api/concierge/thread` hydration endpoint, and `/api/concierge` only inserts the latest user message with `modelProvider: 'pending'` without persisting assistant responses, ordered tool calls/results, or structured planner state.
2. **Lifetime session cap from request limits:** `/api/concierge` rejects requests exceeding `MAX_MESSAGES = 30` or `MAX_TOTAL_CHARS = 24000` with HTTP 400, conflating per-request model context limits with lifetime conversation history.
3. **Caller-trusted and hardcoded safety checks:** `validateItinerary` (`packages/domain/src/ai-guardrails/validate-itinerary.ts`) trusts caller/LLM-supplied `isFrozenSafety` and relies on a hardcoded Gunung Marapi block in `packages/domain/src/safety/index.ts`, while `isPacuJawiDateValidWib` only checks Saturday WIB calendar eligibility without distinguishing operational event availability. Neither destinations nor experiences carry full provenance, verification timestamps, and expiry metadata for safety status.
4. **Disconnected RAG and conflated freshness timestamps:** `handleRagSyncJob` (`apps/worker/src/jobs/rag-sync.ts`) writes `ZERO_EMBEDDING_1024` placeholders with `onConflictDoNothing()`, `ai_knowledge_chunks.updatedAt` auto-updates on any technical DB write, and no retrieval tool is wired into `/api/concierge`.
5. **No free personalized PDF export or destination/interest domain entities:** `generate_itinerary_pdf` redirects to paid Ready-Made checkout, `regions` only models administrative `kabupaten`/`kota` (not tourist attractions), and `experience_category` is a 5-value operational enum unsuitable for traveler interests or styles.

## Goals

*   **Dual-Mode UX with Plan Workspace:** Extend `ConciergeDrawer.tsx` (desktop floating panel; mobile bottom-sheet/full-screen) with `Guided` and `Chat` primary modes plus a `Plan` workspace/result state, preserving non-locking route `contextHint` seeding and existing explicit-intent `check_product_availability` and approval-gated `create_booking_request` tools.
*   **Complete Durable Persistence & Recovery:** Persist user turns, completed assistant responses, ordered tool calls/results, real `modelProvider`, idempotency keys, and interrupted-turn statuses in `ai_messages`, paired with canonical `ai_planner_states` and `GET /api/concierge/thread` so anonymous reload and authenticated cross-device resumption work end-to-end under `evaluateThreadOwnership`.
*   **Transcript vs. Context Separation:** Keep the full conversation in `ai_messages` and canonical preferences/draft in `ai_planner_states` while constructing bounded LLM context windows server-side so sessions exceeding 30 messages and 24,000 characters continue cleanly.
*   **Database-Authoritative Safety, Operational Verification, and Product Availability Separation:** Introduce `tourist_destinations` and `travel_interests` (keeping `travelStyle` and `budgetTier` as typed domain configs), and distinguish three verification layers:
    *   *Safety status:* Resolved server-side from PostgreSQL by `validateItineraryWithDb` (with provenance, `lastVerifiedAt`, and expiry timestamps), applying conservative withholding or confirmation when missing or expired.
    *   *Operational verification:* Time-sensitive or externally confirmed conditions (such as Pacu Jawi event operation, Syahbandar harbor permits, and BMKG sea-state clearance) surfaced via explicit confirmation protocols or their designated authoritative sources, without treating Saturday Pacu Jawi calendar eligibility as proof of event operation.
    *   *Product availability:* Actual bookable inventory checked only on explicit user intent through the existing `check_product_availability` tool.
*   **Grounded Hybrid RAG with Class-Based Freshness:** Replace placeholder zero vectors in `handleRagSyncJob` with `@cf/baai/bge-m3` embeddings, separate `contentVerifiedAt` from technical indexing timestamps, wire locale-aware hybrid retrieval (`rankHybridRagChunks`) into `/api/concierge` with source attribution, and surface explicit evidence gaps instead of LLM guesswork.
*   **Cost-Controlled On-Demand Free PDFs:** Stream free personalized itinerary PDFs on demand via Cloudflare Browser Run without R2 storage, guarded by HTML sanitization, complexity/size caps, timeouts, per-session/user `RATE_LIMIT_POLICIES`, and a global `ai_daily_usage` circuit breaker.

## Non-Goals

*   Replacing `ConciergeDrawer` or `/api/concierge` with a separate application or standalone chatbot page.
*   Permanent R2 storage for free personalized itinerary PDFs.
*   Shareable public session URLs or email-link save-progress without signing in.
*   Unrestricted web search or retrieval from unapproved external sources.
*   Auto-invoking `check_product_availability` or `create_booking_request` during itinerary generation.
*   Phase 2 Ready-Made Itinerary Marketplace expansion (structured metadata on `itinerary_products`, compatibility ranking, daily preview pages) and Phase 3 multi-service automated booking orchestration.

## Open Questions

*   **Question 1 (`@tanstack/ai` `^1.8.0` streaming lifecycle):** Verify exact server-side stream hooks/events in the installed `@tanstack/ai` package and `apps/web/src/routes/api/concierge.ts` for capturing completed assistant text, ordered tool calls/results, and stream aborts before specifying the persistence adapter in Technical Plan.
*   **Question 2 (Cloudflare Browser Run delivery capabilities):** Verify `packages/integrations/src/cloudflare-pdf/index.ts` and Cloudflare Browser Run REST API behavior for true `ReadableStream` pass-through vs. bounded `Uint8Array` buffering and `AbortSignal.timeout`.
*   **Question 3 (Database RLS & pgvector indexes):** Inspect `packages/db/drizzle/` migrations to confirm existing `pgvector` index definitions on `ai_knowledge_chunks.embedding` and `withTenantContext` RLS policies required for `ai_planner_states`, `tourist_destinations`, and `travel_interests`.
*   **Question 4 (Configurable freshness, quota, and windowing thresholds):** Propose explicit configurable defaults and trade-offs in Technical Plan for safety expiry windows, RAG content-class TTLs, per-request token/message window budgets, and `ai_pdf_*` / `ai_daily_usage` circuit-breaker caps.

## Critical User Journeys (CUJs)

### CUJ 1: Guided Itinerary Creation, Reload Recovery, and Cross-Device Claim

*   **Given**: An anonymous traveler is browsing a public page (`$locale._public.tsx`, optionally carrying a route `contextHint`) with an existing `ensu_ai_anon` cookie or receives a new one on first interaction.
*   **When**: The traveler opens `ConciergeDrawer` in `Guided` mode (seeing `contextHint` as an optional starting suggestion without restricting choices), selects a destination from official `tourist_destinations` data, answers progressive steps for duration, travel interests, travel style, companions, and budget plus conditional follow-up questions triggered by those selections, uses Back navigation to edit an earlier answer, reviews the complete preference summary before confirming itinerary generation, opens the resulting draft in the `Plan` workspace, reloads the browser, and later signs in on another device.
*   **Then**: Guided steps mutate canonical `ai_planner_states` deterministically via `PATCH /api/concierge/planner-state` without forcing a restart on edits; `validateItineraryWithDb` enforces DB-authoritative safety rules and attaches operational confirmation protocols; reloading calls `GET /api/concierge/thread` to restore the full transcript, guided progress, and `Plan` state; and signing in triggers `claim_for_user` under `evaluateThreadOwnership` so the same session is recoverable on the second device.

### CUJ 2: Long-Session Follow-Up Chat and Explicit Booking Request

*   **Given**: A traveler has an active thread whose `ai_messages` history exceeds 30 messages and 24,000 characters.
*   **When**: The traveler switches to `Chat` mode to ask follow-up questions about an itinerary stop and explicitly asks to check availability and request a booking for a specific experience.
*   **Then**: The server constructs a bounded LLM context from `ai_planner_states`, a rolling summary of older turns, and recent messages without rejecting the request or mutating `ai_planner_states`; hybrid RAG cites provenance-backed chunks; completed assistant and tool turns persist idempotently; and `create_booking_request` triggers `ApprovalInterruptCard` only on explicit user intent.

### CUJ 3: Safety-Blocked / Expired-Data Handling and On-Demand Free PDF Export

*   **Given**: A traveler includes a destination or experience whose DB safety record is closed, frozen, missing, or expired, or requests a free PDF export of a valid `Plan`.
*   **When**: `validateItineraryWithDb` evaluates the draft, or the traveler clicks Export PDF (`POST /api/concierge/pdf`).
*   **Then**: The validator withholds closed/frozen items and conservatively withholds or flags missing/expired DB safety records, while surfacing manual confirmation protocols for unverified operational conditions (such as Pacu Jawi event operation or Syahbandar/BMKG clearance) regardless of LLM/client flags; for valid plans, `POST /api/concierge/pdf` enforces `rate_limit_buckets` and `ai_daily_usage` circuit breakers, sanitizes HTML, and streams an A4 PDF directly to the browser with zero R2 persistence.

## Technical Plan (Architecture)

### 1. System Architecture & Data Flow

```mermaid
flowchart LR
  UI["ConciergeDrawer (Guided | Chat + Plan Workspace)"] -->|GET /thread| API_T["GET /api/concierge/thread"]
  UI -->|PATCH /planner-state| API_P["PATCH /api/concierge/planner-state"]
  UI -->|POST /api/concierge| API_C["POST /api/concierge (SSE + Persist Tap)"]
  UI -->|POST /api/concierge/pdf| API_PDF["POST /api/concierge/pdf"]

  API_T --> AUTH["evaluateThreadOwnership (ensu_ai_anon / Better Auth)"]
  API_P --> AUTH
  API_C --> AUTH
  API_PDF --> AUTH

  API_C --> CTX["Server Context Builder (ai_planner_states + summary + recent window)"]
  CTX --> LLM["ai-router (CF GLM-4.7-flash / Alibaba Qwen3.7)"]
  API_C --> TOOLS["Tools: search_knowledge, validateItineraryWithDb, explicit check_product_availability & create_booking_request"]

  TOOLS --> PG[("PostgreSQL (ai_threads, ai_messages, ai_planner_states, tourist_destinations, travel_interests, experiences, ai_knowledge_chunks, rate_limit_buckets, ai_daily_usage)")]
  API_PDF --> PDF["renderPdfViaCloudflareBrowserRun (Stream + Timeout + Circuit Breaker)"]
  WORKER["apps/worker handleRagSyncJob (@cf/baai/bge-m3)"] --> PG
```

### 2. Interaction Model (`Guided` + `Chat` + `Plan` Workspace) & Catalog vs. RAG Separation

*   **Drawer Modes (`apps/web/src/components/ai/ConciergeDrawer.tsx`):** Standardize on two primary conversation modes—**`Guided`** (default for new/incomplete plans) and **`Chat`** (free-form questions, explanations, and tool-assisted follow-ups)—alongside a **`Plan`** workspace/result tab that renders the active itinerary draft, safety notices, verified-vs-unverified labels, and PDF export action.
*   **Catalog Queries vs. RAG Responsibility Boundary:**
    *   *PostgreSQL structured queries (`search_destinations`, `search_experiences`, `search_itinerary_products`, `get_product_details`):* Authoritative source for canonical destination/experience IDs, slugs, names, active status, region/transit relationships, and actual IDR prices.
    *   *Hybrid RAG (`search_knowledge`):* Approved descriptive knowledge, destination explanations, cultural context, and curated travel guidance only. The LLM must never infer canonical entity identity, product prices, or bookable availability from retrieved text chunks.
    *   *Safety records (`validateItineraryWithDb`):* Authoritative server-side PostgreSQL lookups.
    *   *Product availability (`check_product_availability`):* Existing explicit-intent availability tool.
*   **Mobile & Desktop Layout:** Desktop renders as a lower-right floating panel; mobile (`< md`) adapts to a bottom-sheet/full-screen drawer without forcing navigation to a separate route.
*   **Non-Locking `contextHint`:** `$locale._public.tsx` (and destination/itinerary detail routes) pass `contextHint` into `<ConciergeDrawer />`. `Guided` mode surfaces it as a dismissible starting suggestion rather than locking the traveler's destination choice.
*   **Guided Step Flow (Deterministic):**
    1. *Destination:* Loaded from active `tourist_destinations` (plus "Open to suggestions").
    2. *Duration:* Structured day-count ranges (`1-2`, `3-4`, `5-7`, `8-14`, `15+`, `undecided`).
    3. *Travel Interests:* Multi-select from `travel_interests`.
    4. *Travel Style:* Multi-select from typed domain config (`packages/shared`).
    5. *Companions:* Single-select (`solo`, `couple`, `family_children`, `friends`, `group`, `business`).
    6. *Budget:* Typed domain tiers (`budget`, `mid_range`, `premium`, `luxury`, `flexible`, `undecided`) separated across accommodation, activities, transport, and overall trip.
    7. *Conditional Questions:* Deterministic branches (e.g., Mentawai surf/transfer buffer confirmation, family pace/drive-hour preference).
    8. *Preference Review & Edit:* Full summary screen allowing Back navigation and editing any prior step via `PATCH /api/concierge/planner-state` before generating the draft into the `Plan` workspace.

### 3. Complete Durable Persistence & Idempotent Streaming

*   **Verified Repository Baseline:** `packages/db/src/schema/ai.ts` currently defines `ai_messages` with only `id`, `threadId`, `role`, `contentScrubbed`, `modelProvider`, and `createdAt`. `apps/web/src/routes/api/concierge.ts` writes only the latest user message with `modelProvider: 'pending'` before calling `chat(...)`, and `toServerSentEventsResponse(scrubAiStream(stream))` never persists assistant replies or tool calls.
*   **Schema Extensions (`ai_messages`, `ai_threads` & `ai_tool_audit_logs`):**
    *   Add `turnId` (`text`, nullable for legacy rows, required for all new turns), `sequenceOrder` (`integer`, default `0`), `nextSequenceOrder` (`integer`, default `1` on the canonical `'user'` row), `status` (`'pending' | 'completed' | 'failed' | 'aborted' | 'incomplete_legacy'`), `partsJson` (`jsonb`, nullable for legacy rows, storing ordered scrubbed text blocks, tool-call invocations, and tool results), `payloadSha256` (`text`, canonical SHA-256 of scrubbed turn payload for mismatch detection), `updatedAt` (`timestamptz`), `leaseOwnerToken` (`uuid`), `leaseGeneration` (`bigint`, default `0`, monotonically increasing fencing token), and `leaseExpiresAt` (`timestamptz`) on `ai_messages`.
    *   *Role-aware, evidence-based legacy backfill:* Preserve original `id`, `contentScrubbed`, `role`, `createdAt`, and `threadId`. Existing `role = 'user'` rows (including those with `modelProvider = 'pending'`, because `/api/concierge` inserts incoming user messages with `'pending'` before calling `chat(...)`) backfill to `status = 'completed'`. Existing `role = 'assistant'` or `'tool'` rows backfill to `'completed'` when `modelProvider != 'pending'` and `contentScrubbed` is non-empty, or `'incomplete_legacy'` when evidence cannot establish completion (never inferring an aborted assistant turn from a user row's `'pending'` placeholder).
    *   Add two partial unique indexes on `ai_messages`: `UNIQUE (thread_id, turn_id) WHERE turn_id IS NOT NULL AND role = 'user'` (one canonical user submission per turn) and `UNIQUE (thread_id, turn_id, lease_generation, sequence_order) WHERE turn_id IS NOT NULL AND role IN ('assistant', 'tool')` (deterministic total order across roles and retry-attempt isolation).
    *   Add nullable `summaryText` (`text`) and `summaryUpToMessageId` (`uuid`) on `ai_threads` for race-safe rolling transcript compaction.
    *   Extend `ai_tool_audit_logs` with `toolCallId` (`text`), `idempotencyKey` (`text` unique), and `resultScrubbedJson` (`jsonb`) so mutating tool executions (such as `create_booking_request`) are durably deduplicated across interrupted-turn retries.
*   **Atomic Turn Claim, Fenced Lease, Side-Effect Idempotency & Streaming Finalization (`persistAiTurnStream`):**
    *   *Atomic turn claim, initial lease creation & deterministic lock order:* Before invoking `chat(...)`, run a transaction that follows one deterministic lock order:
        1. **First, ensure & lock the canonical `user` row:** Execute `INSERT INTO ai_messages (..., role='user', turn_id, status='pending', next_sequence_order=1, payload_sha256) ON CONFLICT (thread_id, turn_id) WHERE turn_id IS NOT NULL AND role = 'user' DO NOTHING`, then `SELECT ... FROM ai_messages WHERE thread_id = $1 AND turn_id = $2 AND role = 'user' FOR UPDATE`. Because every concurrent contender serializes on this canonical `user` row lock first, `SELECT ... FOR UPDATE` on the assistant turn-lease row never races with initial creation.
        2. Verify `payloadSha256` matches the incoming canonical scrubbed-payload hash; on mismatch, return HTTP `409 Conflict` (`TURN_ID_CONFLICT`).
        3. **Second, inspect/create/lock the assistant turn-lease row (`sequenceOrder = 0`):** Check the latest `(threadId, turnId, role='assistant', sequenceOrder=0)` row (`FOR UPDATE`). If none exists (first attempt), `INSERT` the initial assistant turn-lease row (`sequenceOrder = 0`, `leaseGeneration = 1`, `status = 'pending'`, `leaseOwnerToken = $token`, `leaseExpiresAt = clock_timestamp() + $leaseWindow`).
        4. If an assistant turn-lease row exists with `status = 'completed'`, replay the winning `leaseGeneration` attempt's persisted `partsJson`/`contentScrubbed` without invoking the LLM.
        5. If it exists with `status = 'pending'` and `leaseExpiresAt > clock_timestamp()`, return HTTP `409 Conflict` (`TURN_IN_PROGRESS`) so concurrent requests cannot both invoke the LLM.
        6. Otherwise (status in `'failed'`, `'aborted'`, or `leaseExpiresAt <= clock_timestamp()`), insert the next retry attempt's assistant turn-lease row with `leaseGeneration = latestGeneration + 1`, `sequenceOrder = 0`, `status = 'pending'`, fresh `leaseOwnerToken`, and `leaseExpiresAt = clock_timestamp() + $leaseWindow` (preserving prior failed attempt rows intact). Long-running streams may renew `leaseExpiresAt` conditionally on `(leaseOwnerToken, leaseGeneration)`.
    *   *Atomic booking side-effect idempotency & lease verification:* Verified in `apps/web/src/server/booking-request.server.ts`, `createBookingRequestCore` already executes inside `withTenantContext(db, { actorRole: 'traveler', userId }, async (tx) => ...)` and uses `enqueueJobInTx` (PostgreSQL transactional outbox). Derive `ai_tool_audit_logs.idempotencyKey` from a **stable booking-operation identity** (`sha256` of `threadId`, `turnId`, and canonical normalized booking inputs: `experienceId`, `serviceStartDate`, `serviceEndDate`, `paxCount`, `unitCount`, `slotLabel`) rather than the ephemeral LLM `toolCallId`. Within the **same `tx`**:
        1. Acquire locks in the **exact same deterministic order**: (a) lock the canonical `user` row (`FOR UPDATE`), then (b) lock the active assistant turn-lease row (`sequenceOrder = 0`, `FOR UPDATE`), and revalidate `status = 'pending' AND lease_owner_token = $token AND lease_generation = $gen AND lease_expires_at > clock_timestamp()`. Reject stale/expired lease owners (`STALE_TURN_LEASE`) before inserting any booking or outbox job.
        2. Atomically claim `ai_tool_audit_logs` via `INSERT ... ON CONFLICT (idempotency_key) DO NOTHING` + `SELECT ... FOR UPDATE` on `idempotency_key`: concurrent or retry losers seeing `execution_status = 'BOOKING_CREATED'` return the persisted `resultScrubbedJson` directly without executing `createBookingRequestCore` again (or return a deterministic in-progress response if still pending).
        3. Insert the `bookings` row, call `enqueueJobInTx`, and update `ai_tool_audit_logs` (`execution_status = 'BOOKING_CREATED'`, `resultScrubbedJson`) in the same atomic commit.
    *   *Disconnect, fenced terminal write & DB-unavailable recovery:* Pass `request.signal` / `AbortController` into `chat(...)` and `toServerSentEventsStream(stream, abortController)`. `persistAiTurnStream` tracks a single mutually exclusive `terminalState`. On `RUN_FINISHED`, it locks the canonical `user` row (`FOR UPDATE`) and assistant turn-lease row (`FOR UPDATE`) in deterministic order, executes a conditional fenced update (`WHERE lease_owner_token = $token AND lease_generation = $gen`) marking the canonical `user` row and the winning `leaseGeneration` attempt's `assistant`/`tool` rows `status = 'completed'` **before** yielding `RUN_FINISHED`. If 0 rows match (lease expired and taken over), it yields `RUN_ERROR` (`LEASE_LOST`) instead of `RUN_FINISHED`. If PostgreSQL is unavailable during terminal persistence (including the `'failed'`/`'aborted'` fallback write), `persistAiTurnStream` NEVER emits `RUN_FINISHED`, emits `RUN_ERROR` (`PERSISTENCE_UNAVAILABLE`), and leaves the row `'pending'` until `leaseExpiresAt <= clock_timestamp()` so a subsequent retry can safely reclaim it.
*   **Hydration Endpoint (`GET /api/concierge/thread`):**
    *   Replaces the ephemeral `useMemo(() => crypto.randomUUID())` in `ConciergeDrawer.tsx`.
    *   Resolves the caller's `ensu_ai_anon` cookie and Better Auth session, finds or creates the active `ai_threads` row, enforces `evaluateThreadOwnership` (executing `claim_for_user` when an authenticated user accesses their anonymous thread), and returns `{ threadId, messages, plannerState }`. Never trusts a client-supplied `threadId` without server-side ownership validation.

### 4. Three-Way State Separation (Transcript vs. Canonical State vs. LLM Context)

*   **1. Persistent Transcript (`ai_messages`):** Stores the complete, recoverable conversation history without truncation.
*   **2. Canonical Planner State & Optimistic Concurrency (`ai_planner_states`):** New table (`id`, `threadId` unique FK, `schemaVersion`, `revision` integer default `1`, `activeMode`, `currentStep`, `preferencesJson`, `draftItineraryJson`, `validationResultJson`, `planHash`, `updatedAt`). `schemaVersion` governs JSON structure compatibility, while `revision` provides optimistic concurrency control: `PATCH /api/concierge/planner-state` requires `expectedRevision` and executes `UPDATE ... SET revision = revision + 1 WHERE thread_id = $1 AND revision = $2`, returning HTTP `409 Conflict` with `{ latestState, latestRevision }` if another tab or device updated the plan first.
*   **3. Server-Constructed LLM Context Window & Race-Safe Summarization:** `POST /api/concierge` no longer rejects ongoing threads whose lifetime `ai_messages` count exceeds 30 or 24,000 characters. Instead, the client sends the new user turn + `turnId`, and the server builds a bounded context payload using **per-provider token budgets** (configured per `AiProviderRoute` in `ai-router` with conservative token estimation and response headroom, separate from the 64 KB / 24,000-character HTTP request safeguard):
    *   System safety & grounding instructions + serialized `ai_planner_states` summary.
    *   Optional `ai_threads.summaryText` covering only `status = 'completed'` messages up to `summaryUpToMessageId`. Compaction runs asynchronously after turn completion using compare-and-swap on `summaryUpToMessageId` (`WHERE summary_up_to_message_id IS NOT DISTINCT FROM $expectedCursor`) so concurrent turns never race or drop newer messages, and summaries never mutate `ai_planner_states`.
    *   The most recent completed messages and paired tool calls/results fitting the active provider's token budget.

### 5. Destinations, Taxonomies & Three-Layer Verification

*   **Domain Entities:**
    *   `tourist_destinations`: Dedicated table linked to `regions.id` and `transit_hubs.id` (`slug`, `nameId`, `nameEn`, `safetyStatus` `'safe' | 'caution' | 'closed' | 'unknown'`, `safetyReason`, `safetySource`, `safetyVerifiedAt`, `safetyExpiresAt`, `safetyRecordVersion` integer default `1` notNull, `requiresHMinus1`, `expansionWave`, `isActive`). Does not overload `regions` (`kabupaten`/`kota`).
    *   `travel_interests` + `destination_interests` / `experience_interests` join tables for deterministic matching without overloading the 5-value `experienceCategoryEnum`.
    *   `travelStyle` and `budgetTier` stored as typed domain configs + i18n keys in `@encounter/shared`.
*   **RLS & Authorization Boundaries (Verified Against `packages/db/src/index.ts`, `0002_rls_and_indexes.sql` & `0004_rls_remaining_tables.sql`):**
    *   *`withTenantContext` session variable extension:* Verified in `packages/db/src/index.ts`, `withTenantContext` currently sets `app.actor_role`, `app.current_user_id`, and `app.current_supplier_id` via transaction-local `set_config(..., true)`. Extend `TenantContext` and `withTenantContext` with `visitorSessionHash?: string | null` setting `app.current_visitor_session_hash`.
    *   *No broad `worker` bypass on public routes:* User-facing `/api/concierge`, `/api/concierge/thread`, `/api/concierge/planner-state`, and `/api/concierge/pdf` requests MUST execute `ai_threads`, `ai_messages`, `ai_planner_states`, and `ai_safety_acknowledgments` queries under `{ actorRole: 'traveler', userId: authUserId, visitorSessionHash }` (when signed in) or `{ actorRole: 'anonymous', visitorSessionHash }` (when anonymous)—never `{ actorRole: 'worker' }`. Reserve `worker` / `admin` / `travel_ops` / `cs` strictly for background worker jobs (`handleRagSyncJob`, `ai_daily_usage` metering, compaction) and staff tools.
    *   *`ai_planner_states` & `ai_safety_acknowledgments` RLS:* `ENABLE` + `FORCE ROW LEVEL SECURITY` with:
        *   `traveler_own`: `actor_role = 'traveler'` AND `EXISTS (SELECT 1 FROM ai_threads t WHERE t.id = thread_id AND t.user_id = NULLIF(current_setting('app.current_user_id', true), ''))`.
        *   `anonymous_own`: `actor_role = 'anonymous'` AND `NULLIF(current_setting('app.current_visitor_session_hash', true), '') IS NOT NULL` AND `EXISTS (SELECT 1 FROM ai_threads t WHERE t.id = thread_id AND t.user_id IS NULL AND t.visitor_session_hash = current_setting('app.current_visitor_session_hash', true))`.
        *   Align `ai_threads` and `ai_messages` with the same `anonymous_own` policy, and define BOTH a `SELECT` and `UPDATE` claim policy on `ai_threads` (because PostgreSQL requires `SELECT` RLS visibility for `UPDATE ... WHERE ... RETURNING ...` queries):
            *   `traveler_claim_anon_select` (`FOR SELECT`): `actor_role = 'traveler' AND NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL AND NULLIF(current_setting('app.current_visitor_session_hash', true), '') IS NOT NULL AND user_id IS NULL AND visitor_session_hash = current_setting('app.current_visitor_session_hash', true)` (allows an authenticated traveler to see only an unclaimed anonymous thread matching their validated visitor hash; other visitors' threads remain invisible).
            *   `traveler_claim_anon` (`FOR UPDATE`):
                *   `USING`: `actor_role = 'traveler' AND NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL AND NULLIF(current_setting('app.current_visitor_session_hash', true), '') IS NOT NULL AND user_id IS NULL AND visitor_session_hash = current_setting('app.current_visitor_session_hash', true)`.
                *   `WITH CHECK`: `actor_role = 'traveler' AND NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL AND user_id = current_setting('app.current_user_id', true) AND visitor_session_hash = current_setting('app.current_visitor_session_hash', true)` (atomically transitions `user_id` from `NULL` to `app.current_user_id` while preventing changing `visitor_session_hash` or claiming another visitor's thread, consistent with `evaluateThreadOwnership`).
    *   *Tool audit, rate limits & hardened `ai_daily_usage` RPCs:*
        *   `rate_limit_buckets`: Verified in `0004_rls_remaining_tables.sql`, `rate_limit_buckets_app_actors_all` already permits `anonymous` and `traveler` roles directly.
        *   `ai_tool_audit_logs`: Add `anonymous_own` (`SELECT`, `INSERT`, `UPDATE` scoped via `ai_threads.user_id IS NULL AND ai_threads.visitor_session_hash = current_setting('app.current_visitor_session_hash', true)`) alongside existing `traveler_own` so idempotent tool checks work without `worker` privilege.
        *   `ai_daily_usage`: Enable `FORCE ROW LEVEL SECURITY` with `staff_worker_all` plus separate least-privilege `SELECT`, `INSERT`, and `UPDATE` policies for `ai_usage_definer` (no `DELETE` grant or policy) scoped to the single canonical **UTC metering day** `(now() AT TIME ZONE 'UTC')::date` (matching `new Date().toISOString().slice(0, 10)` in `apps/web/src/routes/api/concierge.ts`):
            *   `ai_daily_usage_definer_select` (`FOR SELECT TO ai_usage_definer`): `USING (usage_date = (now() AT TIME ZONE 'UTC')::date)`.
            *   `ai_daily_usage_definer_insert` (`FOR INSERT TO ai_usage_definer`): `WITH CHECK (usage_date = (now() AT TIME ZONE 'UTC')::date)`.
            *   `ai_daily_usage_definer_update` (`FOR UPDATE TO ai_usage_definer`): `USING (usage_date = (now() AT TIME ZONE 'UTC')::date)` and `WITH CHECK (usage_date = (now() AT TIME ZONE 'UTC')::date)`.
            *   `app_runtime` has **no** RLS policy and no direct table access. Public routes access usage metering only via `SECURITY DEFINER` RPCs (`check_and_increment_ai_daily_usage`, `record_ai_daily_usage`) hardened with:
            *   Dedicated non-superuser owner role (`ai_usage_definer` `NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOLOGIN`) granted only `SELECT, INSERT, UPDATE` on `public.ai_daily_usage` (no `DELETE`).
            *   Verified schema trust boundary (`docker/postgres/init/20-roles.sh` already executes `REVOKE CREATE ON SCHEMA public FROM PUBLIC` and grants `USAGE` to `app_runtime`; migration re-asserts `REVOKE CREATE ON SCHEMA public FROM PUBLIC, app_runtime, ai_usage_definer` and executes `GRANT USAGE ON SCHEMA public TO ai_usage_definer`), with `SET search_path = pg_catalog, public, pg_temp` (`pg_temp` last) and schema-qualified `public.ai_daily_usage` references throughout.
            *   `REVOKE ALL ON FUNCTION ... FROM PUBLIC` and `GRANT EXECUTE ON FUNCTION ... TO app_runtime` only.
            *   Strict argument validation (positive bounded integer deltas and allowlisted counter categories `'llm_turn' | 'pdf_render' | 'pdf_failure'` only), pure static SQL (zero dynamic `EXECUTE` or caller-controlled identifiers), returning only `{ allowed, tripped }` without exposing arbitrary table reads or unrelated counters.
    *   *Shared reference catalogs (`tourist_destinations`, `travel_interests`, `destination_interests`, `experience_interests`):* Follow `availability_schedules` (`0002_rls_and_indexes.sql`) — `FORCE ROW LEVEL SECURITY` with `public_read` (`FOR SELECT` when `actor_role IN ('anonymous', 'traveler')` and `is_active = true` on `tourist_destinations` / `travel_interests`) and `staff_worker_all` (`admin`, `cs`, `travel_ops`, `worker`) for writes and internal reads. Never apply thread/tenant ownership policies to shared catalogs.
*   **Phase 1 Paid Itinerary Catalog Boundary (`itinerary_products`):**
    *   Verified in `packages/db/src/schema/itineraries.ts`: `itinerary_products` contains `id`, `slug`, `titleId`, `titleEn`, `summaryId`, `summaryEn`, `priceIdr`, `minBookingThresholdIdr`, `pdfTemplateVersion`, `isActive`, and `createdAt`. Phase 1 `search_itinerary_products` and `get_product_details` may read ONLY these existing fields (`isActive = true`) and link to existing `/$locale/itineraries/$slug` routes. Do not add Phase 2 metadata columns, compatibility ranking, filtering, preview UI, or checkout/entitlement changes in Phase 1.
*   **Authoritative Safety Versioning & Persisted Acknowledgments:**
    *   Extend `experiences` with `safetySource`, `safetyVerifiedAt`, `safetyExpiresAt`, and `safetyRecordVersion` (`integer` default `1` notNull) alongside `isFrozenSafety`.
    *   Attach PostgreSQL `BEFORE INSERT OR UPDATE` triggers (`manage_safety_record_version()`) on both `tourist_destinations` and `experiences` so `safetyRecordVersion` is **exclusively trigger-managed**:
        *   On `INSERT`: force `NEW.safety_record_version := 1`.
        *   On `UPDATE`: if any safety-relevant column changes (`IS DISTINCT FROM` across `safety_status`, `safety_reason`, `safety_source`, `safety_verified_at`, `safety_expires_at`, `requires_h_minus_1` on `tourist_destinations`; and `is_frozen_safety`, `is_high_risk`, `safety_source`, `safety_verified_at`, `safety_expires_at` on `experiences`), set `NEW.safety_record_version := OLD.safety_record_version + 1`; otherwise force `NEW.safety_record_version := OLD.safety_record_version` (ignoring any caller-supplied value so applications can never decrement, reset, or arbitrarily modify the version).
    *   Add `ai_safety_acknowledgments` (with `threadId` FK, `actorType`, `actorIdOrHash`, `planHash`, `plannerRevision`, `warningCode`, `stopSlug`, `safetyStatusSnapshot`, `safetyRecordVersion`, `safetyVerifiedAtSnapshot`, `acknowledgedAt`, and RLS matching `ai_planner_states`) to persist explicit user confirmations for confirmation-required cautions.
*   **Three-Layer Verification Split (`validateItineraryWithDb`):**
    1. *Safety Status (DB-Authoritative):* `validateItineraryWithDb` loads `tourist_destinations` and `experiences` from PostgreSQL by validated slug/ID, ignoring any client/LLM `isFrozenSafety`. Status semantics: `'closed'`, `isFrozenSafety = true`, `'unknown'`, or missing/expired `safetyVerifiedAt`/`safetyExpiresAt` conservatively withholds the stop/blocks validation; ordinary `'caution'` emits a non-blocking warning rendered in `Plan` and PDF; confirmation-required `'caution'` (or unverified operational conditions requiring user confirmation) blocks PDF export until an active `ai_safety_acknowledgments` record matches the current `planHash`, `plannerRevision`, `warningCode`, `safetyStatusSnapshot`, `safetyRecordVersion`, and non-expired `safetyVerifiedAt`.
    2. *Operational Verification (External / Manual Protocols):* `isPacuJawiDateValidWib` checks Saturday WIB calendar eligibility only and attaches a mandatory notice requiring operational event confirmation (never treating Saturday eligibility as proof of operation). Mentawai stops compute `hasPadangHMinus1Buffer` from the actual stop sequence and attach Syahbandar permit + BMKG sea-state clearance notices. User acknowledgment of these notices records only that the traveler saw the requirement—PDF copy MUST label them `"Traveler-acknowledged requirement — external permit/clearance still required before departure"` and never present an unverified permit or event as confirmed. `isDriveHoursExceededForFamily` uses route-derived drive hours, and `ORANGUTAN_BIOSECURITY_PROTOCOL` applies to Bukit Lawang / Ketambe / orangutan stops.
    3. *Product Availability (Explicit User Intent):* Checked solely via `check_product_availability` (and booking via approval-gated `create_booking_request`) when explicitly requested by the traveler, never auto-invoked during itinerary generation.

### 6. Hybrid RAG & Class-Based Freshness

*   **Ingestion Pipeline (`apps/worker/src/jobs/rag-sync.ts`):**
    *   Verified gap: `handleRagSyncJob` currently inserts `ZERO_EMBEDDING_1024` with `onConflictDoNothing()`, only syncs `regions` (`id`), `itineraryProducts` (`en`), and `experiences` (`id`/`en`), and relies on `updatedAt` (`$onUpdate(() => new Date())`).
    *   Upgrade `handleRagSyncJob` to compute a deterministic `sourceContentHash` (SHA-256 of canonical source fields), generate real 1024-dim embeddings via `createCloudflareEmbeddingAdapter()` (`@cf/baai/bge-m3`), upsert on `(locale, sourceType, sourceId, chunkIndex)`, index `tourist_destinations`, `experiences`, `itinerary_products`, and `safety_policy`, and delete obsolete chunks when a source is deleted/deactivated or its chunk count shrinks (`chunkIndex >= newChunkCount`).
*   **Freshness, Approval & Provenance Schema (`ai_knowledge_chunks`):**
    *   Distinguish **`sourceType`** (origin table/domain: `'destination' | 'experience' | 'itinerary_product' | 'safety_policy'`, where `'destination'` indexes `tourist_destinations`) from **`contentClass`** (freshness/approval policy: `'stable_editorial' | 'access_schedule' | 'operational_notice'`). Map `sourceType = 'safety_policy'` strictly to `contentClass = 'operational_notice'`.
    *   Add `chunkIndex` (`integer`), `sourceContentHash` (`text`), `approvalStatus` (`'draft' | 'approved' | 'archived'`), `contentClass`, `sourceAttribution`, `sourceUrl`, `contentVerifiedAt`, and `contentExpiresAt`. Keep `updatedAt` strictly as technical indexing timestamp.
    *   *Change-detection & approval rule:* Re-indexing unchanged `sourceContentHash` updates `updatedAt` ONLY and never changes `approvalStatus` or `contentVerifiedAt`. When `sourceContentHash` changes for ANY class (`access_schedule`, `operational_notice`, or `stable_editorial`), previous verification is invalidated (`contentVerifiedAt = null`, `approvalStatus = 'draft'`), requiring explicit editorial/ops approval before public retrieval; changed `stable_editorial` content is never auto-reapproved.
    *   *Class-specific expiry policy (enforced in SQL):*
        *   `access_schedule` and `operational_notice` (including all `safety_policy` chunks): **mandatory non-null, non-expired `contentExpiresAt`** (`contentExpiresAt IS NOT NULL AND contentExpiresAt > now()`, configurable defaults: e.g., `access_schedule` 30 days, `operational_notice` 7 days); missing `contentExpiresAt` excludes the chunk from retrieval.
        *   `stable_editorial`: requires `approvalStatus = 'approved'`, `contentVerifiedAt IS NOT NULL`, `contentVerifiedAt >= now() - ($editorialReviewDays * interval '1 day')` (configurable review window, e.g., 180 days, enforced even when `contentExpiresAt IS NULL`), and `(contentExpiresAt IS NULL OR contentExpiresAt > now())`.
*   **Hybrid Retrieval Tool (`search_knowledge`):**
    *   Queries PostgreSQL `ai_knowledge_chunks` using existing `ai_knowledge_chunks_embedding_hnsw_idx` (cosine) and `ai_knowledge_chunks_fts_gin_idx` (`fts_tsv`), filtered strictly on `approvalStatus = 'approved'`, `locale`, optional destination/`sourceType`, and the enforced class-specific freshness predicates above, scored via `rankHybridRagChunks` (`0.65` vector + `0.35` FTS RRF).
    *   Returns provenance (`sourceAttribution`, `contentVerifiedAt`) to the model; when no current chunks match, instructs the model to state that verified platform information is unavailable rather than using general LLM knowledge. RAG content never overrides PostgreSQL safety records.

### 7. On-Demand Free PDF Streaming & Cost Controls

*   **Delivery (`packages/integrations/src/cloudflare-pdf/index.ts`):**
    *   Verified: `renderPdfViaCloudflareBrowserRun` calls Cloudflare `/browser-rendering/pdf` (`A4`, `printBackground: true`) and currently buffers `await response.arrayBuffer()` without a timeout.
    *   Add `AbortSignal.timeout` (configurable, e.g. 25,000 ms) and return `response.body` (`ReadableStream<Uint8Array>`) directly when available (falling back to bounded `Uint8Array` only if `response.body` is null).
*   **Endpoint (`POST /api/concierge/pdf`):**
    *   Validates `threadId` via `evaluateThreadOwnership` under user/anonymous `withTenantContext`, loads the validated `ai_planner_states` draft, and **reruns `validateItineraryWithDb` immediately before rendering** (never relying solely on a previously stored `validationResultJson` or a client-supplied `acknowledged: true` boolean).
    *   If any stop is `'closed'`, `isFrozenSafety = true`, `'unknown'`, or expired, block PDF export with the updated safety notice. Ordinary `'caution'` warnings render prominently in the PDF; confirmation-required cautions require a matching persisted `ai_safety_acknowledgments` row bound to `(threadId, actor, planHash, plannerRevision, warningCode, safetyStatusSnapshot, safetyRecordVersion, safetyVerifiedAt)`. Any change to the plan, safety status, or record version invalidates prior acknowledgments and blocks PDF export until re-confirmed. PDF wording for acknowledged operational notices must clearly state that external permit/clearance is still required.
    *   Escapes all user/LLM strings before HTML template rendering, and caps stop count and HTML payload size.
    *   Enforces server-side PG rate limits (`RATE_LIMIT_POLICIES`: configurable `ai_pdf_anon_minute` / `ai_pdf_anon_daily` and `ai_pdf_auth_minute` / `ai_pdf_auth_daily`) plus a configurable global daily cap and failure counter on `ai_daily_usage` as a circuit breaker.
    *   Streams `application/pdf` with `Cache-Control: no-store` and zero R2 persistence; when the circuit breaker trips, the `Plan` workspace remains usable via JSON/HTML view.

### 8. Acceptance Criteria & Verification Matrix

*   **Canonical Catalog vs. RAG:** LLM itinerary tools resolve IDs, prices, and destinations solely from PostgreSQL catalog queries (`search_destinations`, `search_experiences`, `get_product_details`), while `search_knowledge` only supplies approved descriptive guidance.
*   **RLS, Claiming & Hardened RPC Isolation:** Both anonymous (`app.current_visitor_session_hash`) and authenticated (`app.current_user_id`) sessions are enforced at PostgreSQL RLS level on `ai_threads`, `ai_messages`, `ai_planner_states`, `ai_tool_audit_logs`, and `ai_safety_acknowledgments`; `traveler_claim_anon_select` + `traveler_claim_anon` are verified in integration tests executed under `FORCE ROW LEVEL SECURITY` as `app_runtime` using traveler `withTenantContext`; and `ai_daily_usage` `SECURITY DEFINER` RPCs (owned by non-superuser `NOBYPASSRLS` `ai_usage_definer` with separate `SELECT`/`INSERT`/`UPDATE` policies scoped to `(now() AT TIME ZONE 'UTC')::date`, verified via `has_schema_privilege('ai_usage_definer', 'public', 'USAGE') = true` and `CREATE = false`) succeed for `app_runtime` under `FORCE ROW LEVEL SECURITY` while rows outside the UTC metering day cannot be read/modified by `ai_usage_definer`, direct `ai_daily_usage` access by `app_runtime` is denied, and RPC execution by `PUBLIC`/unauthorized roles is denied.
*   **Legacy Migration & Backfill:** Existing `ai_messages` without `turnId` remain readable; legacy `role = 'user'` rows with `modelProvider = 'pending'` backfill to `status = 'completed'` (never `'aborted'`), while unverified legacy assistant placeholders become `'incomplete_legacy'`.
*   **Atomic Turn Lease, Booking Idempotency & Stream Finalization:** Concurrent requests with the same `(threadId, turnId)` cannot both invoke the LLM; expired leases can be fenced-overwritten (`leaseGeneration + 1`) while stale lease holders cannot finalize or execute `create_booking_request` (`STALE_TURN_LEASE` rejected before booking/outbox insert); DB unavailability during terminal write emits `RUN_ERROR` (never `RUN_FINISHED`); `create_booking_request` commits `bookings`, `enqueueJobInTx`, and stable-intent `ai_tool_audit_logs.idempotencyKey` in one transaction so retries with a regenerated `toolCallId` or post-booking stream failures never create duplicate bookings.
*   **Optimistic Concurrency:** Concurrent `PATCH /api/concierge/planner-state` with stale `expectedRevision` returns `409 Conflict` with latest state/revision instead of overwriting newer edits.
*   **RAG Change Detection, Enforced Editorial TTL & Cleanup:** Re-indexing identical `sourceContentHash` preserves `contentVerifiedAt`; changing source content resets `approvalStatus = 'draft'` and `contentVerifiedAt = null`; `safety_policy` maps to `operational_notice` with mandatory `contentExpiresAt`; `stable_editorial` older than the editorial review window is excluded even when `contentExpiresAt IS NULL`; `draft`/`archived` chunks are excluded; deleted/shrunk sources clean up obsolete chunks.
*   **PDF Re-Validation & Trigger-Managed Safety Acknowledgments:** Direct `UPDATE` attempts to modify only `safetyRecordVersion` are ignored by the DB trigger while safety-field mutations increment it by `1`; safety status/version changes or expiration between itinerary generation and PDF export block PDF rendering; confirmation-required cautions fail export when `ai_safety_acknowledgments` is missing, stale (`planHash`/`revision`/`safetyStatusSnapshot`/`safetyRecordVersion`/`safetyVerifiedAt` mismatch), or bypassed with client `acknowledged: true`; and acknowledged operational notices never render as confirmed external clearances.
*   **Provider-Aware Budgets & Race-Safe Summarization:** Long sessions (>30 messages, >24k chars) use per-provider token budgets and CAS-guarded `summaryUpToMessageId` over `completed` turns only, keeping `ai_planner_states` untouched.

### 9. Mapping to Original Product Brief Design Questions (Section 21: Questions 1–25)

| # | Original Product Brief Question | Design Draft Section | Status | Unresolved Technical Decision |
| :--- | :--- | :--- | :--- | :--- |
| 1 | Where should Concierge state live? | Tech Plan §§3–4 | Fully Covered | None |
| 2 | What belongs in client state versus server state? | Tech Plan §§2–4 | Fully Covered | None |
| 3 | How should anonymous sessions work? | Tech Plan §§3, 5 (`ensu_ai_anon` + RLS) | Fully Covered | None |
| 4 | How should authenticated users resume a concierge session? | Tech Plan §3 (`GET /api/concierge/thread` + `claim_for_user`) | Fully Covered | None |
| 5 | How should preferences be versioned? | Tech Plan §4 (`schemaVersion` + `revision`) | Fully Covered | None |
| 6 | How should the conversation state machine be represented? | Tech Plan §§2, 4 (`Guided`/`Chat` + `Plan` + `currentStep`) | Fully Covered | None |
| 7 | How should conditional branching be modeled? | Tech Plan §2 (deterministic step rules) | Fully Covered | Exact conditional branch table in Detailed Implementation |
| 8 | Which data comes from PostgreSQL? | Tech Plan §§2, 5, 6 (catalog, safety, RAG) | Fully Covered | None |
| 9 | Which data may be supplied by an LLM? | Tech Plan §§2, 5, 6 (narrative & suggestions only) | Fully Covered | None |
| 10 | How should factual claims be verified? | Tech Plan §§5–6 (`validateItineraryWithDb` + provenance) | Fully Covered | None |
| 11 | How should current-page context be represented? | Tech Plan §2 (non-locking `contextHint`) | Fully Covered | None |
| 12 | How should itinerary generation access platform data? | Tech Plan §§2, 5, 6 (DB tools + `search_knowledge`) | Fully Covered | None |
| 13 | How should generated itineraries be persisted? | Tech Plan §4 (`ai_planner_states`) | Fully Covered | None |
| 14 | How should PDF generation work? | Tech Plan §7 (`POST /api/concierge/pdf` + Browser Run) | Fully Covered | Exact quota/timeout defaults in Detailed Implementation |
| 15 | How should ready-made itinerary relevance scoring work? | Non-Goals & Tech Plan §5 | Deferred (Phase 2) | Phase 2 scoring design |
| 16 | Which factors are hard constraints versus soft ranking factors? | Tech Plan §5 (safety/ops hard constraints); Non-Goals (ranking) | Partially Covered / Phase 2 | Phase 2 soft-ranking weights |
| 17 | How should paid itinerary products integrate with the existing commerce domain? | Tech Plan §5 & Non-Goals (`itinerary_products` read-only in Phase 1) | Deferred (Phase 2) | Existing checkout reused unchanged |
| 18 | How should digital entitlements work? | Non-Goals (`itinerary_orders` unchanged) | Deferred (Phase 2) | Existing entitlement model retained |
| 19 | How should supplier recommendations connect to the marketplace? | Tech Plan §5 (`check_product_availability`, `create_booking_request`) | Partially Covered / Phase 3 | Multi-supplier orchestration deferred to Phase 3 |
| 20 | How should unavailable supplier data be handled? | Tech Plan §§5–6 (withhold / unavailable label) | Fully Covered | None |
| 21 | What should happen when there is insufficient data to generate a reliable recommendation? | Tech Plan §§5–6 (conservative withholding + explicit gap message) | Fully Covered | None |
| 22 | How should AI hallucination be detected or constrained? | Tech Plan §§2, 5, 6 (DB tools, RAG provenance, deterministic validator) | Fully Covered | None |
| 23 | What should be tested at unit, integration, and end-to-end levels? | Tech Plan §8 & Verification Plan | Fully Covered | Detailed file-level test cases in Step 5 |
| 24 | How should observability and AI-generation failures be handled? | Tech Plan §§3, 7 (`ai_tool_audit_logs`, `ai_daily_usage`, `RUN_ERROR`/`aborted`) | Fully Covered | None |
| 25 | What should remain explicitly outside MVP scope? | Non-Goals | Fully Covered | None |

## Alternatives Considered

### Alternative A: Build a Separate AI Concierge App or Standalone Chatbot Page

*   **Pros**: Isolates AI dependencies and UI layout from the main `apps/web` bundle and public route tree.
*   **Cons**: Duplicates Better Auth session handling, `ensu_ai_anon` cookie verification, i18n routing (`$locale`), `ConciergeDrawer` UI, and `/api/concierge` tool infrastructure already present in `platform-ensu`.
*   **Reason for Rejection**: Rejected by author: violates the platform requirement to extend existing `ConciergeDrawer.tsx` and `/api/concierge` within `platform-ensu` rather than introducing a separate application.

### Alternative B: Drive Step-by-Step Guided Questions Purely Through LLM Prompts

*   **Pros**: Requires minimal frontend state-machine code and lets the model rephrase every question dynamically.
*   **Cons**: Wastes model tokens on deterministic form steps, risks state drift when travelers use Back or edit an earlier answer, and makes conditional branching harder to test and audit.
*   **Reason for Rejection**: Deterministic `Guided` steps backed by `ai_planner_states` and `PATCH /api/concierge/planner-state` guarantee exact preference capture, instant Back/Edit navigation, and zero-LLM-cost step transitions, while keeping `Chat` mode available for open questions.

### Alternative C: Overload `regions` or `experienceCategoryEnum` for Destinations and Interests

*   **Pros**: Avoids adding `tourist_destinations`, `travel_interests`, and join tables in PostgreSQL.
*   **Cons**: `regions` represents administrative `kabupaten`/`kota` boundaries (not individual attractions like Lembah Harau or Lake Maninjau), and `experienceCategoryEnum` is a 5-value operational SKU classification that cannot represent traveler interests or styles without corrupting catalog semantics.
*   **Reason for Rejection**: Rejected by author: dedicated `tourist_destinations` (FK to `regions` and `transit_hubs`) and `travel_interests` tables preserve clean domain boundaries, while `travelStyle` and `budgetTier` live in typed domain config.

### Alternative D: Store Free Personalized Itinerary PDFs in Cloudflare R2

*   **Pros**: Enables instant re-downloads without re-rendering when the same itinerary is requested repeatedly.
*   **Cons**: Accumulates unbounded R2 object storage and lifecycle cleanup overhead for ephemeral free drafts, and risks serving stale safety/operational notices after DB safety records change.
*   **Reason for Rejection**: Rejected by author: streaming free PDFs on demand via `renderPdfViaCloudflareBrowserRun` with `Cache-Control: no-store`, PG rate limits, `ai_daily_usage` circuit breaking, and fresh pre-render `validateItineraryWithDb` avoids R2 storage growth and guarantees up-to-date safety checks. `planHash` identifies the canonical itinerary version for concurrency/acknowledgment binding and may deduplicate or reject concurrent in-flight render requests, but must never cache, return, or reuse a previously rendered PDF artifact as a substitute for a fresh export and fresh safety validation.

### Alternative E: Hardcode Safety Closures in TypeScript or Trust Caller/LLM Flags

*   **Pros**: Zero database queries during `validateItinerary`.
*   **Cons**: Hardcoded closures (such as Gunung Marapi in `packages/domain/src/safety/index.ts`) go stale without code deploys, and trusting caller/LLM `isFrozenSafety` allows prompt injection or client manipulation to bypass safety freezes.
*   **Reason for Rejection**: `validateItineraryWithDb` resolves `tourist_destinations.safety_status`, `experiences.is_frozen_safety`, and trigger-managed `safetyRecordVersion` directly from PostgreSQL while keeping external/manual operational clearances (Pacu Jawi event operation, Syahbandar/BMKG) explicitly separated.

### Alternative F: Use `ai_knowledge_chunks.updatedAt` as Factual Freshness

*   **Pros**: Requires no extra columns or hash checks in `handleRagSyncJob`.
*   **Cons**: `updatedAt` uses `$onUpdate(() => new Date())` on every technical write, so re-indexing or re-embedding a chunk would falsely make stale factual content appear newly verified.
*   **Reason for Rejection**: Separating `sourceContentHash`, `approvalStatus`, `contentVerifiedAt`, and class-specific `contentExpiresAt` ensures technical re-indexing never resets factual verification.

--------------------------------------------------------------------------------

## Non-Functional Requirements

### Security & Privacy
*   **Isolation & Least Privilege:** All user-owned AI tables (`ai_threads`, `ai_messages`, `ai_planner_states`, `ai_tool_audit_logs`, `ai_safety_acknowledgments`) enforce `FORCE ROW LEVEL SECURITY` scoped to `app.current_user_id` or `app.current_visitor_session_hash`. Public routes never run user-owned queries as `worker`; `ai_daily_usage` is metered solely via `SECURITY DEFINER` RPCs owned by non-superuser `ai_usage_definer`.
*   **Data Minimization, PII & Logs:** Bidirectional PII scrubbing (`scrubPiiText` / `scrubAiStream`) runs before LLM calls, `ai_messages` writes, and `ai_tool_audit_logs` (`scrubJsonValue`). Application logs, tracing, and error reporting must never emit unsanitized PII, `ensu_ai_anon` cookie tokens, or sensitive booking details.
*   **Session Cookies & PDF Handling:** `ensu_ai_anon` remains HMAC-SHA256 signed, `HttpOnly`, `SameSite=Lax`, `Max-Age=2592000` (30 days; add `Secure` in production). Free PDF HTML templates escape all user/LLM strings, and `POST /api/concierge/pdf` returns `Cache-Control: no-store`.
*   **Retention & Deletion (Requires Product/Legal Decision):** `ai_threads` currently sets `userId` `onDelete: 'set null'`, `ai_messages` and `ai_planner_states` cascade on `ai_threads` deletion, whereas `ai_safety_acknowledgments` uses `ON DELETE RESTRICT` (plus no traveler/anonymous `DELETE` policy on `ai_threads`) so retained safety acknowledgment history cannot be erased indirectly by parent-thread deletion. Exact retention windows for unclaimed anonymous threads, authenticated transcripts, and privileged administrative retention cleanup require explicit product/legal approval before implementation.
*   **Verification:** Integration/security tests under `FORCE ROW LEVEL SECURITY` (`app_runtime`), unit tests for `scrubPiiText`/`scrubAiStream` and HTML escaping, and HTTP header assertions (`Cache-Control: no-store`, cookie flags).

### Performance & Scalability
*   **Baseline & Proposed Targets (Values Marked *TBD Approval* Require Ops Sign-Off):**
    *   *Guided UI & State Updates:* `Guided` step transitions execute client-side without LLM calls; `PATCH /api/concierge/planner-state` and catalog lookups (`tourist_destinations`, `travel_interests`) run single-query indexed PostgreSQL reads/updates (target p95 `< 150 ms` *TBD Approval*).
    *   *LLM Context & Request Caps:* Retain `MAX_REQUEST_BYTES = 64 KB` and `24,000`-char request safeguard (`api/concierge.ts`) while bounding server-constructed context per provider token budget.
    *   *Hybrid RAG Retrieval:* `search_knowledge` uses existing HNSW (`ai_knowledge_chunks_embedding_hnsw_idx`) and GIN (`ai_knowledge_chunks_fts_gin_idx`) indexes with `LIMIT` caps (target p95 `< 200 ms` *TBD Approval*).
    *   *Concurrency:* Optimistic locking (`revision`) on `ai_planner_states` and fenced leases on `ai_messages` prevent lock contention across tabs/devices.
    *   *PDF Generation:* `POST /api/concierge/pdf` enforces stop/HTML payload caps and `AbortSignal.timeout` (proposed `25,000 ms` *TBD Approval*), streaming `response.body` directly to keep VPS memory bounded.
*   **Verification:** Performance/load integration tests measuring `GET /thread`, `PATCH /planner-state`, `search_knowledge`, and `POST /pdf` under concurrent requests and timeout simulation.

### Reliability & Resilience
*   **Degraded & Failure Modes:**
    *   *AI Provider Unavailable/Timeout:* `decideAiProviderRoute` handles Cloudflare-to-Alibaba failover (`ai-router/index.ts`); if all providers fail, emit `RUN_ERROR` without mutating `ai_planner_states`.
    *   *SSE Disconnect / Interrupted Stream & Pending Lease Recovery:* Client `AbortController` cancels upstream generation and marks the turn `'aborted'`. On reload (`GET /api/concierge/thread`), an unexpired, actively owned `'pending'` lease is displayed as in-progress and must not be retried or taken over; `'failed'` or `'aborted'` turns may be retried via the atomic claim rules; and an expired `'pending'` lease becomes eligible for atomic lease takeover subject to fencing-token (`leaseGeneration + 1`) and ownership checks, never bypassing atomic claim/fenced completion or corrupting `ai_planner_states`.
    *   *PostgreSQL Unavailable During Finalization:* `persistAiTurnStream` never emits `RUN_FINISHED`; emits `RUN_ERROR` (`PERSISTENCE_UNAVAILABLE`) and leaves the lease to expire safely.
    *   *Cloudflare Browser Run Failure / Circuit Breaker:* `Plan` workspace remains usable as interactive HTML/JSON; retries never duplicate bookings because `create_booking_request` is idempotently committed with `ai_tool_audit_logs`.
    *   *Missing/Stale RAG Evidence:* `search_knowledge` returns an explicit empty-evidence signal instructing the model not to fabricate facts.
*   **Verification:** Integration/chaos tests for provider timeout, mid-stream abort, DB outage at finalization, reload during an active `'pending'` lease (proving it cannot be taken over), expired lease reclamation without duplicate side effects, Browser Run 5xx/circuit breaker, and empty RAG results.

### Accessibility & Responsive UX
*   **Standards:** Follow existing `ConciergeDrawer.tsx` patterns (`aria-expanded`, `aria-label`, `<aside>` landmarks) and WCAG AA contrast (`4.5:1` body, `3:1` UI/large text).
*   **Interaction & Motion:** Full keyboard navigation with visible focus rings; focus moves into the drawer/mobile bottom-sheet on open and returns to the trigger button on close; `aria-live="polite"` announces guided-step changes and completed streaming replies; `prefers-reduced-motion` disables drawer/transition animations; mobile (`< md`) renders touch-friendly controls (`>= 44x44px` tap targets) in a bottom-sheet/full-screen layout.
*   **Verification:** Automated accessibility checks (axe/Playwright) and E2E keyboard/mobile-viewport tests.

### Internationalization & Localization
*   **Localized Copy & Data:** All new UI labels/errors use `platform-ensu`'s existing `$locale` (`en` default at `/`, `id` via `/id`) i18n architecture; `tourist_destinations` and `travel_interests` render `nameEn`/`nameId` while keeping canonical `id`/`slug` invariant; missing translations fall back deterministically to English (`en`) without exposing raw keys.
*   **Formatting & Domain Timezone:** Dates, times, and IDR currency use explicit locale formatting; operational rules (such as Saturday Pacu Jawi checks via `isPacuJawiDateValidWib`) always evaluate in `Asia/Jakarta` (WIB, UTC+7) regardless of the visitor's browser timezone or display locale.
*   **Verification:** Unit tests for `Asia/Jakarta` date boundary evaluation across non-WIB timezones and E2E tests across `/` (canonical English default) and `/id` (Indonesian) routes (plus canonical redirect checks if legacy `/en` URLs are supported).

### Observability & Operations
*   **Metrics & Structured Logs (PII-Free):** Emit structured, scrubbed telemetry for: LLM provider route/latency/errors/estimated tokens (`ai_daily_usage` + structured logs); SSE `RUN_FINISHED`/`RUN_ERROR`/`aborted`/lease-takeover/persistence-failure counts; tool invocations, `ai_tool_audit_logs` idempotency hits, and `ApprovalInterruptCard` resolutions; RAG query hit/miss/stale-exclusion rates; and PDF render duration, 429 rate-limit rejections, and circuit-breaker trips. Never log unsanitized PII, session cookies, or booking secrets.
*   **Verification:** Unit/integration tests asserting structured log/telemetry redaction and `ai_daily_usage` / `ai_tool_audit_logs` counter updates.

### Rollout & Rollback
*   **Staged Deployment & Server-Enforced Feature Flag:** Deploy additive DB migrations first (nullable `ai_messages` columns + evidence-based backfill, new tables/triggers/RPCs), then worker (`handleRagSyncJob` + embedding backfill), then API routes (`/api/concierge/*`), and finally frontend `Guided` + `Plan` UI. A configurable feature flag controls both frontend exposure and server-side access to `PATCH /api/concierge/planner-state` and `POST /api/concierge/pdf` (frontend UI hiding alone is insufficient), while existing free-form `Chat` continues operating independently.
*   **Safe Disable & Rollback:** Disabling the feature flag blocks `PATCH /api/concierge/planner-state` and `POST /api/concierge/pdf` server-side and reverts `ConciergeDrawer` to existing free-form `Chat` mode, while `GET /api/concierge/thread` remains active for free-form Chat transcript hydration (omitting or keeping Guided planner functionality inactive without deleting persisted `ai_planner_states`, legacy/new `ai_messages`, or completed `bookings`).
*   **Verification:** Migration up/re-run integration tests, feature-flag-off integration and E2E tests verifying `PATCH /api/concierge/planner-state`, `POST /api/concierge/pdf`, and Guided UI are inaccessible while `GET /api/concierge/thread` and free-form `Chat` continue working with persisted `ai_planner_states` intact, plus post-rollback data preservation checks.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### 1. Conditional Branching, Schema v1 Validation & State Machine

*   **Zod Schema v1 (`ai_planner_states.preferencesJson`):**
    *   `schemaVersion`: `z.literal(1)` (rejects unsupported versions with HTTP `400`).
    *   `destinationSlug`: `z.string().min(1)` (`'open_to_suggestions'` or active `tourist_destinations.slug`).
    *   `durationTier`: `z.enum(['1-2', '3-4', '5-7', '8-14', '15+', 'undecided'])`.
    *   `interestSlugs`: `z.array(z.string().min(1)).default([])` (validated against active `travel_interests.slug`).
    *   `travelStyles`: `z.array(z.enum(TRAVEL_STYLE_KEYS)).default([])`.
    *   `companionType`: `z.enum(['solo', 'couple', 'family_children', 'friends', 'group', 'business'])`.
    *   `budget`: `{ overall: BudgetTierSchema; accommodation?: BudgetTierSchema; activities?: BudgetTierSchema; transport?: BudgetTierSchema }`.
    *   `conditionalAnswers` (all optional, validated by Zod):
        *   `hasPadangHMinus1Buffer?: z.boolean()` — represents only the traveler's ability to meet the mandatory H-1 Padang arrival buffer, never acknowledgment of official Syahbandar/BMKG clearance (which is persisted separately in `ai_safety_acknowledgments` and proves only that the traveler saw the notice, not that a permit or weather clearance was obtained).
        *   `surfingSkillLevel?: z.enum(['beginner', 'intermediate', 'advanced'])`
        *   `snorkelingSkillLevel?: z.enum(['beginner', 'intermediate', 'experienced'])`
        *   `divingSkillLevel?: z.enum(['unverified_discover', 'open_water', 'advanced_open_water'])`
        *   `equipmentPreference?: z.enum(['bring_own', 'rent', 'recommend'])`
        *   `boatPreference?: z.enum(['shared_ferry', 'private_charter', 'open'])`
        *   `childAgeGroup?: z.enum(['toddler_0_4', 'child_5_11', 'teen_12_17', 'mixed'])`
        *   `pacePreference?: z.enum(['relaxed', 'balanced', 'active'])`
        *   `maxDailyDriveHours?: z.number().int().min(1).max(12)` — validated as a comfort preference; `validateItineraryWithDb` still enforces `FAMILY_MAX_DRIVE_HOURS_PER_DAY` as a non-overridable hard limit when `companionType === 'family_children'`.
    *   Invalid enum/range values or malformed `preferencesJson` return HTTP `400` with field-level Zod errors without mutating `ai_planner_states`.
*   **Deterministic Interest-Specific Conditional Branches:**
    *   *Mentawai / `requiresHMinus1 = true` destination:* Prompt for `hasPadangHMinus1Buffer` and `boatPreference`, and surface the Syahbandar/BMKG confirmation notice (saved to `ai_safety_acknowledgments` if acknowledged).
    *   *`surfing` interest:* Prompt for `surfingSkillLevel` and `equipmentPreference`.
    *   *`snorkeling-diving` interest:* Prompt for `snorkelingSkillLevel`, `divingSkillLevel` (where diving selected), `equipmentPreference`, and `boatPreference`.
    *   *`family_children` companion:* Prompt for `childAgeGroup`, `pacePreference`, and `maxDailyDriveHours` comfort preference (capped by `FAMILY_MAX_DRIVE_HOURS_PER_DAY` during validation).
    *   *`undecided` duration or `open_to_suggestions` destination:* Advance to preference review with active Wave 1 options from `tourist_destinations`.

### 2. Target Files to Create or Modify

#### 1. `packages/shared/src/index.ts` (Modify)
*   **Type / Scope**: Client-safe domain constants only (no server secrets, token budgets, or quotas).
*   **Proposed Changes**: Export typed `TRAVEL_STYLES`, `BUDGET_TIERS`, and `GUIDED_DURATION_TIERS` constant configs for browser and server use. Do not export server-side feature-flag authority, provider token budgets, PDF limits, or RAG TTLs from `@encounter/shared`.

#### 2. `apps/web/src/lib/concierge-config.server.ts`, `packages/domain/package.json`, & `packages/domain/src/ai-guardrails/rag-freshness.server.ts` (Create / Modify)
*   **Type / Scope**: Single-source server-only configuration modules and package boundary export (explicit import direction: `apps/web` and `apps/worker` -> `@encounter/domain/ai-guardrails/rag-freshness` & `@encounter/integrations/ai-router`; `@encounter/shared` remains strictly browser-safe).
*   **Proposed Changes**:
    *   `apps/web/src/lib/concierge-config.server.ts`: Hold server-enforced `isGuidedConciergeEnabled()` feature flag, PDF timeout (`25,000 ms` *TBD Approval*), and HTML/stop caps.
    *   `packages/domain/src/ai-guardrails/rag-freshness.server.ts` + `packages/domain/package.json`: Define single authoritative RAG content-class freshness TTLs (`stable_editorial`: `180d`, `access_schedule`: `30d`, `operational_notice`: `7d`, all *TBD Approval*), exposed explicitly via `"./ai-guardrails/rag-freshness": "./src/ai-guardrails/rag-freshness.server.ts"` in `packages/domain/package.json` `exports` (NOT re-exported from `packages/domain/src/ai-guardrails/index.ts`) so `apps/worker` and `apps/web` server modules import `@encounter/domain/ai-guardrails/rag-freshness` without importing from `apps/web` or pulling server config into browser bundles.
    *   Per-`AiProviderRoute` token budgets live solely in `packages/integrations/src/ai-router/index.ts` (File #8) and are consumed by `concierge-context.server.ts`.

#### 3. `packages/db/src/index.ts` (Modify)
*   **Type / Scope**: PostgreSQL RLS tenant context helper.
*   **Proposed Changes**: Extend `TenantContext` and `withTenantContext` with `visitorSessionHash?: string | null` setting transaction-local `app.current_visitor_session_hash` via `set_config(..., true)`.

#### 4. `packages/db/src/schema/enums.ts` & `packages/db/src/schema/ai.ts` (Modify)
*   **Type / Scope**: Drizzle schema for AI threads, messages, planner states, acknowledgments, tool audits, and knowledge chunks.
*   **Proposed Changes**:
    *   `enums.ts`: Add `aiMessageStatusEnum` (`'pending' | 'completed' | 'failed' | 'aborted' | 'incomplete_legacy'`), `destinationSafetyStatusEnum` (`'safe' | 'caution' | 'closed' | 'unknown'`), `ragApprovalStatusEnum` (`'draft' | 'approved' | 'archived'`), and `ragContentClassEnum` (`'stable_editorial' | 'access_schedule' | 'operational_notice'`).
    *   `ai.ts`: Extend `aiThreads` (`locale` default `'en'`, `summaryText`, `summaryUpToMessageId`), `aiMessages` (`turnId`, `sequenceOrder` integer default `0`, `nextSequenceOrder` integer default `1` on the canonical `'user'` row for atomic event sequence allocation, `status`, `partsJson` storing ordered assistant text + tool-call/result arrays, `payloadSha256`, `updatedAt`, `leaseOwnerToken`, `leaseGeneration` bigint default `0`, `leaseExpiresAt`, with partial unique indexes: `UNIQUE (thread_id, turn_id) WHERE turn_id IS NOT NULL AND role = 'user'` for one canonical user submission per turn and `UNIQUE (thread_id, turn_id, lease_generation, sequence_order) WHERE turn_id IS NOT NULL AND role IN ('assistant', 'tool')` for deterministic total order across roles and retry-attempt isolation), `aiToolAuditLogs` (`toolCallId`, `idempotencyKey` unique, `resultScrubbedJson`), `aiDailyUsage` (`pdfRenderCount`, `pdfFailureCount`), and `aiKnowledgeChunks` (`chunkIndex`, `sourceContentHash`, `approvalStatus`, `contentClass`, `sourceAttribution`, `sourceUrl`, `contentVerifiedAt`, `contentExpiresAt`). Add `aiPlannerStates` (`threadId` unique FK enforcing one canonical state row per thread, `schemaVersion`, `revision`, `activeMode`, `currentStep`, `preferencesJson`, `draftItineraryJson`, `validationResultJson`, `planHash`, `updatedAt`) and `aiSafetyAcknowledgments` (`threadId` FK with `ON DELETE RESTRICT` to prevent parent-thread deletion from erasing retained acknowledgment history, `actorType`, `actorIdOrHash`, `planHash`, `plannerRevision`, `warningCode`, `stopSlug`, `safetyStatusSnapshot`, `safetyRecordVersion`, `safetyVerifiedAtSnapshot`, `acknowledgedAt`).

#### 5. `packages/db/src/schema/catalog.ts`, `packages/db/src/schema/destinations.ts`, `packages/db/src/schema.ts` (Modify / Create)
*   **Type / Scope**: Destination, interest, and experience safety metadata schema.
*   **Proposed Changes**:
    *   Create `destinations.ts`: `touristDestinations` (FKs to `regions.id` and `transitHubs.id`, `safetyStatus`, `safetyReason`, `safetySource`, `safetyVerifiedAt`, `safetyExpiresAt`, `safetyRecordVersion`, `requiresHMinus1`, `expansionWave`, `isActive`), `travelInterests`, `destinationInterests`, and `experienceInterests`.
    *   Modify `catalog.ts`: Add `safetySource`, `safetyVerifiedAt`, `safetyExpiresAt`, and `safetyRecordVersion` on `experiences` while keeping existing `isFrozenSafety` as the experience hard-freeze boolean (no `experiences.safetyStatus` column).
    *   Modify `schema.ts`: Re-export `destinations.ts`.

#### 6. `packages/db/drizzle/0009_ai_concierge_planner_rls.sql` (Create via `db:generate` + custom SQL)
*   **Type / Scope**: Additive database migration, backfill, triggers, complete RLS matrix, and hardened `SECURITY DEFINER` RPCs.
*   **Proposed Changes**:
    *   Add columns/tables/indexes above; set `ALTER TABLE public.ai_threads ALTER COLUMN locale SET DEFAULT 'en'` (matching `/` canonical English default, while `/api/concierge*` also writes explicit normalized `locale` `'en' | 'id'` on every thread insert); backfill `ai_messages.status` role-aware (`role = 'user'` -> `'completed'`; `role IN ('assistant', 'tool')` -> `'completed'` when `model_provider != 'pending'` and non-empty, else `'incomplete_legacy'`).
    *   Create `BEFORE INSERT OR UPDATE` trigger `manage_safety_record_version()` on `tourist_destinations` and `experiences`.
    *   **Complete RLS Policy Matrix (Valid single-command PostgreSQL `CREATE POLICY` syntax — one policy per command `ALL`/`SELECT`/`INSERT`/`UPDATE`; server derives `visitorSessionHash` solely from validated signed `ensu_ai_anon` cookie, never from request body or client headers; `ENABLE` + `FORCE ROW LEVEL SECURITY` on every listed table):**
        *   `ai_threads`: Preserve `staff_worker_all` (`FOR ALL`); replace `DELETE`-allowing user access with separate `SELECT`, `INSERT`, `UPDATE` policies (`traveler_select`, `traveler_insert`, `traveler_update` requiring `current_setting('app.actor_role', true) = 'traveler' AND NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL`, plus `anonymous_select`, `anonymous_insert`, `anonymous_update` requiring `current_setting('app.actor_role', true) = 'anonymous' AND NULLIF(current_setting('app.current_visitor_session_hash', true), '') IS NOT NULL AND user_id IS NULL AND visitor_session_hash = NULLIF(current_setting('app.current_visitor_session_hash', true), '')`); add `traveler_claim_anon_select` (`FOR SELECT`: `current_setting('app.actor_role', true) = 'traveler' AND NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL AND NULLIF(current_setting('app.current_visitor_session_hash', true), '') IS NOT NULL AND user_id IS NULL AND visitor_session_hash = NULLIF(current_setting('app.current_visitor_session_hash', true), '')`) and `traveler_claim_anon` (`FOR UPDATE`, `USING` same as select, `WITH CHECK`: `current_setting('app.actor_role', true) = 'traveler' AND user_id = NULLIF(current_setting('app.current_user_id', true), '') AND visitor_session_hash = NULLIF(current_setting('app.current_visitor_session_hash', true), '')`). Together with `ai_safety_acknowledgments.thread_id ON DELETE RESTRICT`, travelers and anonymous visitors cannot erase acknowledgment history by deleting parent threads.
        *   `ai_messages`: Preserve `staff_worker_all` (`FOR ALL`) and `traveler_own` (`FOR ALL`, requiring `current_setting('app.actor_role', true) = 'traveler' AND NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL` via `ai_threads.user_id`); add `anonymous_own` (`FOR ALL`, `USING` & `WITH CHECK`: `current_setting('app.actor_role', true) = 'anonymous' AND NULLIF(current_setting('app.current_visitor_session_hash', true), '') IS NOT NULL AND EXISTS (SELECT 1 FROM public.ai_threads t WHERE t.id = thread_id AND t.user_id IS NULL AND t.visitor_session_hash = NULLIF(current_setting('app.current_visitor_session_hash', true), ''))`).
        *   `ai_tool_audit_logs`: Preserve `staff_worker_all` (`FOR ALL`) and `traveler_own` (`FOR ALL`, requiring `current_setting('app.actor_role', true) = 'traveler' AND NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL` via `ai_threads.user_id`); add three single-command anonymous policies (`ai_tool_audit_logs_anon_select` `FOR SELECT`, `ai_tool_audit_logs_anon_insert` `FOR INSERT`, `ai_tool_audit_logs_anon_update` `FOR UPDATE`), each checking `current_setting('app.actor_role', true) = 'anonymous' AND NULLIF(current_setting('app.current_visitor_session_hash', true), '') IS NOT NULL AND EXISTS (SELECT 1 FROM public.ai_threads t WHERE t.id = thread_id AND t.user_id IS NULL AND t.visitor_session_hash = NULLIF(current_setting('app.current_visitor_session_hash', true), ''))`.
        *   `ai_planner_states`: Add `staff_worker_all` (`FOR ALL` for `admin`, `cs`, `travel_ops`, `worker`), `traveler_own` (`FOR ALL`, `USING` & `WITH CHECK`: `current_setting('app.actor_role', true) = 'traveler' AND NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL AND EXISTS (SELECT 1 FROM public.ai_threads t WHERE t.id = thread_id AND t.user_id = NULLIF(current_setting('app.current_user_id', true), ''))`), and `anonymous_own` (`FOR ALL`, `USING` & `WITH CHECK`: `current_setting('app.actor_role', true) = 'anonymous' AND NULLIF(current_setting('app.current_visitor_session_hash', true), '') IS NOT NULL AND EXISTS (SELECT 1 FROM public.ai_threads t WHERE t.id = thread_id AND t.user_id IS NULL AND t.visitor_session_hash = NULLIF(current_setting('app.current_visitor_session_hash', true), ''))`).
        *   `ai_safety_acknowledgments` (strictly immutable for all application actors; 6 single-command policies, zero `UPDATE`/`DELETE` policies):
            *   `ai_safety_ack_staff_select` (`FOR SELECT` using `USING (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'))`).
            *   `ai_safety_ack_staff_insert` (`FOR INSERT` using `WITH CHECK (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'))`).
            *   `ai_safety_ack_traveler_select` (`FOR SELECT` using `USING (current_setting('app.actor_role', true) = 'traveler' AND NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL AND EXISTS (SELECT 1 FROM public.ai_threads t WHERE t.id = thread_id AND t.user_id = NULLIF(current_setting('app.current_user_id', true), '')))`).
            *   `ai_safety_ack_traveler_insert` (`FOR INSERT` using `WITH CHECK (...)` with the same condition).
            *   `ai_safety_ack_anon_select` (`FOR SELECT` using `USING (current_setting('app.actor_role', true) = 'anonymous' AND NULLIF(current_setting('app.current_visitor_session_hash', true), '') IS NOT NULL AND EXISTS (SELECT 1 FROM public.ai_threads t WHERE t.id = thread_id AND t.user_id IS NULL AND t.visitor_session_hash = NULLIF(current_setting('app.current_visitor_session_hash', true), '')))`).
            *   `ai_safety_ack_anon_insert` (`FOR INSERT` using `WITH CHECK (...)` with the same condition).
            *   Retention/deletion runs only via a separate privileged administrative retention job outside ordinary application RLS. Once a thread is claimed (`user_id` becomes non-null), child rows are automatically inaccessible to the former anonymous context.
        *   `tourist_destinations`, `travel_interests`, `destination_interests`, `experience_interests`: Add `public_read` (`FOR SELECT`, `USING (current_setting('app.actor_role', true) IN ('anonymous', 'traveler') AND is_active = true)` on `tourist_destinations`/`travel_interests`, and active-parent `EXISTS` check on join tables) + `staff_worker_all` (`FOR ALL` for `admin`, `cs`, `travel_ops`, `worker`).
    *   **Hardened `ai_daily_usage` & `ai_usage_definer` Ownership Workflow (Test & Production):** Because `app_migrator` has `NOCREATEROLE` and `docker/postgres/init/20-roles.sh` only runs on empty volumes, a privileged idempotent bootstrap script (run as superuser/DB admin in both `platform_ensu_test` and production) creates `ai_usage_definer` (`NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOLOGIN`), creates `check_and_increment_ai_daily_usage` and `record_ai_daily_usage` (or executes `ALTER FUNCTION ... OWNER TO ai_usage_definer`) so **`ai_usage_definer` is always the function owner** (never `app_migrator`), and revokes any temporary bootstrap grants immediately. Migration `0009` executes `ALTER TABLE public.ai_daily_usage ENABLE ROW LEVEL SECURITY;`, `ALTER TABLE public.ai_daily_usage FORCE ROW LEVEL SECURITY;`, `GRANT SELECT, INSERT, UPDATE ON TABLE public.ai_daily_usage TO ai_usage_definer` (no `DELETE`, no other tables), `GRANT USAGE ON SCHEMA public TO ai_usage_definer`, `REVOKE CREATE ON SCHEMA public FROM PUBLIC, app_runtime, ai_usage_definer`, separate `ai_daily_usage_definer_select` (`FOR SELECT`), `ai_daily_usage_definer_insert` (`FOR INSERT`), and `ai_daily_usage_definer_update` (`FOR UPDATE`) policies scoped to `(now() AT TIME ZONE 'UTC')::date`, and verifies `proowner = 'ai_usage_definer'::regrole` with `SET search_path = pg_catalog, public, pg_temp`, `REVOKE ALL ... FROM PUBLIC`, and `GRANT EXECUTE ... TO app_runtime`.

#### 7. `packages/domain/src/rate-limit/index.ts`, `packages/domain/src/ai-guardrails/validate-itinerary.ts`, `packages/domain/src/safety/index.ts`, `packages/domain/src/ai-guardrails/rag-retrieval.ts`, `packages/domain/src/ai-guardrails/tools-registry.ts`, `packages/domain/src/ai-guardrails/index.ts` (Modify)
*   **Type / Scope**: Domain validation, RAG scoring/filtering, rate-limit policies, and tool definitions.
*   **Proposed Changes**:
    *   `rate-limit/index.ts`: Add configurable `ai_pdf_anon_minute`, `ai_pdf_anon_daily`, `ai_pdf_auth_minute`, and `ai_pdf_auth_daily` policies.
    *   `safety/index.ts` & `validate-itinerary.ts`: Separate static Sumatra rules from DB-authoritative `validateItineraryWithDb`, ignore caller/LLM `isFrozenSafety`, load `tourist_destinations` (`safetyStatus`, `safetySource`, `safetyVerifiedAt`, `safetyExpiresAt`, `safetyRecordVersion`) and `experiences` (`isFrozenSafety`, `safetySource`, `safetyVerifiedAt`, `safetyExpiresAt`, `safetyRecordVersion`), enforce `FAMILY_MAX_DRIVE_HOURS_PER_DAY` regardless of `maxDailyDriveHours`, compute Mentawai H-1 buffer from stop sequence, emit Pacu Jawi operational-confirmation warning, and classify `caution` vs. confirmation-required notices.
    *   `rag-retrieval.ts` & `tools-registry.ts`: Add `searchKnowledgeDef` tool schema and class-based freshness/provenance filter helpers; keep `searchItineraryProductsDef` and `getProductDetailsDef` restricted to existing `itinerary_products` columns only.

#### 8. `packages/integrations/src/cloudflare-pdf/index.ts` & `packages/integrations/src/ai-router/index.ts` (Modify)
*   **Type / Scope**: Cloudflare Browser Run streaming client and per-provider token budgets.
*   **Proposed Changes**:
    *   `cloudflare-pdf/index.ts`: Add `AbortSignal.timeout` and `ReadableStream<Uint8Array>` streaming return (`streamPdfViaCloudflareBrowserRun`) with bounded fallback if `response.body` is null.
    *   `ai-router/index.ts`: Serve as the single authoritative source for per-`AiProviderRoute` token budgets and conservative token estimation helpers consumed by `concierge-context.server.ts`.

#### 9. `apps/worker/src/jobs/rag-sync.ts` (Modify)
*   **Type / Scope**: Background RAG embedding and chunk synchronization worker.
*   **Proposed Changes**: Replace `ZERO_EMBEDDING_1024` + `onConflictDoNothing()` with `createCloudflareEmbeddingAdapter()`, import `@encounter/domain/ai-guardrails/rag-freshness` for class TTLs, compute deterministic `sourceContentHash` comparison (preserving `contentVerifiedAt` on unchanged hash; resetting `approvalStatus = 'draft'` and `contentVerifiedAt = null` on changed hash), map `safety_policy` to `operational_notice`, index `tourist_destinations`/`experiences`/`itinerary_products`/`safety_policy`, and delete obsolete/deleted chunks.

#### 10. `apps/web/src/server/booking-request.server.ts`, `apps/web/src/server/destination-search.server.ts`, `apps/web/src/server/concierge-context.server.ts`, `apps/web/src/server/concierge-pdf.server.ts` (Modify / Create)
*   **Type / Scope**: Server-side booking idempotency, destination catalog search, safe LLM context builder, and PDF HTML/stream builder.
*   **Proposed Changes**:
    *   `booking-request.server.ts`: Accept optional Concierge lease + `idempotencyKey = sha256(threadId, turnId, canonicalNormalizedBookingInputs)` (never ephemeral `toolCallId`) to acquire locks in deterministic order ((1) canonical `user` row `FOR UPDATE`, then (2) assistant turn-lease row `sequenceOrder = 0` `FOR UPDATE`), revalidate `status = 'pending'`, `leaseOwnerToken`, `leaseGeneration`, and `lease_expires_at > clock_timestamp()`, and commit `ai_tool_audit_logs` + `bookings` + `enqueueJobInTx` atomically in one transaction.
    *   `destination-search.server.ts`: Query `tourist_destinations` (plus `regions`/`transit_hubs`) for `Guided` steps and `search_destinations`.
    *   Create `concierge-context.server.ts`: Build provider-budgeted LLM context including **only** fully completed attempts (`status = 'completed'`, excluding `pending`, `failed`, `aborted`, and `incomplete_legacy` rows across user, assistant, and tool rows), CAS-guarded `ai_threads.summaryText` over completed attempts, and complete tool-call/tool-result pairs (never truncating one side of a pair independently).
    *   Create `concierge-pdf.server.ts`: Escape all HTML strings, rerun `validateItineraryWithDb`, verify `ai_safety_acknowledgments`, enforce stop/byte caps, invoke `ai_daily_usage` RPC circuit breaker, and stream `application/pdf` with `Cache-Control: no-store`.

#### 11. `apps/web/src/routes/api/concierge.ts`, `apps/web/src/routes/api/concierge.thread.ts`, `apps/web/src/routes/api/concierge.planner-state.ts`, `apps/web/src/routes/api/concierge.pdf.ts` (Modify / Create)
*   **Type / Scope**: HTTP endpoints under user/anonymous `withTenantContext`.
*   **Proposed Changes**:
    *   `concierge.ts`: Enforce user/anonymous `withTenantContext` and atomic canonical-user + attempt lifecycle:
        *   *Canonical user submission & initial lease creation:* First `INSERT ... ON CONFLICT (thread_id, turn_id) WHERE turn_id IS NOT NULL AND role = 'user' DO NOTHING` and lock the canonical `user` row (`FOR UPDATE`, `status = 'pending'`, `nextSequenceOrder = 1`, `payloadSha256`) so all contenders serialize before inspecting or creating the assistant turn-lease row. On mismatch of `payloadSha256`, return `409 TURN_ID_CONFLICT`. Then lock/create the assistant turn-lease row (`sequenceOrder = 0`): if none exists, `INSERT` with `leaseGeneration = 1`, `status = 'pending'`, `leaseOwnerToken`, and `leaseExpiresAt = clock_timestamp() + $leaseWindow`; on retry after `'failed'`/`'aborted'` or `leaseExpiresAt <= clock_timestamp()`, **reuse** the canonical `user` row (`status = 'pending'`) and insert a new assistant turn-lease row with `leaseGeneration = latestGeneration + 1` (`sequenceOrder = 0`).
        *   *Deterministic row-lock order & atomic `sequenceOrder` allocator:* Lease claim, retry, expired-lease takeover, and sequence allocation all acquire row locks in the **exact same deterministic order**: (1) lock the canonical `user` row (`FOR UPDATE`), then (2) lock the active/latest assistant turn-lease row (`sequenceOrder = 0`, `FOR UPDATE`) within the same transaction. After acquiring both locks, the allocator revalidates `status = 'pending'`, `lease_owner_token = $token`, `lease_generation = $G`, and `lease_expires_at > clock_timestamp()` (using `clock_timestamp()` rather than transaction-start `now()` so transactions that waited on a lock evaluate real post-lock wall-clock expiry). Stale or expired attempts are rejected before allocation; valid attempts atomically increment `next_sequence_order = next_sequence_order + 1` with `RETURNING next_sequence_order - 1` and insert the new `assistant`/`tool` row at `(threadId, turnId, leaseGeneration, allocatedSeq)` inside that same transaction.
        *   *Fenced completion & replay:* Completed replay returns only the winning `leaseGeneration` attempt and never exposes partial output from failed attempts; active unexpired leases return `409 TURN_IN_PROGRESS`. Before yielding `RUN_FINISHED`, fenced durable finalization (`WHERE lease_owner_token = $token AND lease_generation = $G`) atomically sets `status = 'completed'` on the canonical `user` row AND only the winning `leaseGeneration` attempt's `assistant`/`tool` rows in one transaction (`RUN_ERROR` on DB failure or stale lease). Wire `AbortController`, `@encounter/domain/ai-guardrails/rag-freshness` (`search_knowledge`), `validateItineraryWithDb`, and `concierge-context.server.ts`.
    *   Create `concierge.thread.ts` (`GET`): Hydrate active thread, ordered `ai_messages`, and `ai_planner_states` (keeping Chat transcript active and Guided inactive when server feature flag is off).
    *   Create `concierge.planner-state.ts` (`PATCH`): Server-enforced feature flag, Zod schema-v1 validation (enforcing `ai_planner_states.schemaVersion === preferencesJson.schemaVersion`), optimistic concurrency (`expectedRevision` -> `409 Conflict`), and `ai_safety_acknowledgments` persistence deriving `actorType` and `actorIdOrHash` strictly server-side from the authenticated user or validated `ensu_ai_anon` session (never from request payloads).
    *   Create `concierge.pdf.ts` (`POST`): Server-enforced feature flag, `RATE_LIMIT_POLICIES`, and `concierge-pdf.server.ts` streaming.

#### 12. `apps/web/src/components/ai/ConciergeDrawer.tsx`, `apps/web/src/components/ai/GuidedPlanner.tsx`, `apps/web/src/components/ai/PlanWorkspace.tsx`, `apps/web/src/routes/$locale._public.tsx` (Modify / Create)
*   **Type / Scope**: Frontend dual-mode UI (`Guided` | `Chat` + `Plan` workspace), i18n, and accessibility.
*   **Proposed Changes**:
    *   `ConciergeDrawer.tsx`: Replace `crypto.randomUUID()` with `GET /api/concierge/thread` hydration, add `Guided | Chat` mode switch + `Plan` workspace tab, mobile bottom-sheet/full-screen layout, keyboard focus trap/return, `aria-live="polite"`, `prefers-reduced-motion`, and server-aligned fallback to existing `Chat` when Guided is disabled.
    *   Create `GuidedPlanner.tsx` & `PlanWorkspace.tsx`: Progressive + conditional steps, Back/Edit, preference review, `caution` warning & confirmation acknowledgment UI, PDF export trigger, and explicit badge semantics:
        *   `Verified`: backed by active PostgreSQL catalog records or approved, non-expired `ai_knowledge_chunks` with provenance (distinct from safety status and real-time booking availability).
        *   `Suggestion`: AI-generated narrative/pacing without canonical catalog or RAG chunk backing.
        *   `Unavailable`: missing, expired, or unconfirmed platform/RAG data, or safety-withheld/unverified operational items.
    *   `$locale._public.tsx` (verified line 247): Already wraps all public routes and renders `<ConciergeDrawer locale={safeLocale} />`; derive `contextHint` from active child route match/params in `$locale._public.tsx` without requiring per-detail-route edits.

#### 13. `packages/db/package.json`, `bun.lock`, `packages/db/drizzle.test.config.ts`, `packages/db/vitest.config.ts`, `packages/db/src/__tests__/setup-test-db.ts`, `.github/workflows/ci.yml`, & Test Suites (`packages/db/src/__tests__/ai-rls-and-triggers.test.ts`, `packages/domain/src/ai-guardrails/ai-guardrails.test.ts`, `apps/web/src/routes/api/concierge.test.ts`, `apps/web/src/server/booking-request.test.ts`, `apps/worker/src/jobs/rag-sync.test.ts`, Playwright E2E specs) (Modify / Create)
*   **Type / Scope**: Executable DB test configuration, fail-closed test provisioning, CI workflow, and unit/integration/E2E verification.
*   **Proposed Changes**:
    *   Modify `packages/db/package.json` & root `bun.lock`: Add `"vitest": "^5.1.2"` devDependency, `"test": "vitest run"`, and `"db:migrate:test": "drizzle-kit migrate --config=./drizzle.test.config.ts"` so `packages/db/src/__tests__/ai-rls-and-triggers.test.ts` runs inside `bun run test` (`turbo run test`) as well as standalone `bun --filter @encounter/db test`.
    *   Create `packages/db/drizzle.test.config.ts` & `packages/db/vitest.config.ts`: Dedicated test Drizzle config reading ONLY `TEST_DRIZZLE_MIGRATION_DATABASE_URL` (never `DRIZZLE_MIGRATION_DATABASE_URL` or `.env.migration.local`) and rejecting `platform_ensu_dev` or production DB names.
    *   Create `packages/db/src/__tests__/setup-test-db.ts` (and privileged bootstrap SQL/script) using **four separate, fail-closed connection variables**:
        1. `TEST_PROVISION_DATABASE_URL`: privileged connection to a maintenance database (e.g., `postgres`) used **only** to validate the allowed host, create `platform_ensu_test` idempotently if missing, and provision `app_runtime` and `ai_usage_definer` (never used for `TRUNCATE` or test-table cleanup).
        2. `TEST_ADMIN_DATABASE_URL`: privileged connection directly to `platform_ensu_test` used for `OWNER TO ai_usage_definer` RPC bootstrap, fixture seeding, and `TRUNCATE ... CASCADE`.
        3. `TEST_DRIZZLE_MIGRATION_DATABASE_URL`: migration connection directly to `platform_ensu_test` using `app_migrator`.
        4. `TEST_DATABASE_URL`: application integration-test connection directly to `platform_ensu_test` as `app_runtime`.
        *   **Provisioning sequence & fail-closed guards:** (1) Validate `TEST_PROVISION_DATABASE_URL` and allowed host; (2) create `platform_ensu_test` idempotently; (3) provision `app_runtime` & `ai_usage_definer`; (4) connect separately via `TEST_DRIZZLE_MIGRATION_DATABASE_URL`, `TEST_ADMIN_DATABASE_URL`, and `TEST_DATABASE_URL`; (5) assert `current_database() = 'platform_ensu_test'` (explicitly rejecting `platform_ensu_dev`, production DB names, and unexpected hosts) on all three target-database connections before any migration or destructive cleanup; (6) apply migrations and run tests asserting `current_user = 'app_runtime'`, `rolsuper = false`, `rolbypassrls = false`, and `row_security = on`; (7) permit `TRUNCATE ... CASCADE` only through verified `TEST_ADMIN_DATABASE_URL` (never `TEST_PROVISION_DATABASE_URL` or env-name inference alone).
    *   Create/update `.github/workflows/ci.yml`: Provision PostgreSQL service, run steps 1–3 via `TEST_PROVISION_DATABASE_URL`, verify `current_database() = 'platform_ensu_test'`, run `bun --filter @encounter/db db:migrate:test` (`TEST_DRIZZLE_MIGRATION_DATABASE_URL`), run `OWNER TO ai_usage_definer` bootstrap (`TEST_ADMIN_DATABASE_URL`), and run `bun run test` (`TEST_DATABASE_URL` + `TEST_ADMIN_DATABASE_URL`), failing closed on any missing variable, invalid host/DB, or test failure.
    *   Test matrix coverage:
        *   RLS ownership for anonymous & authenticated users across `ai_threads`, `ai_messages`, `ai_planner_states`, `ai_tool_audit_logs`, and `ai_safety_acknowledgments` (proving `SELECT`/`INSERT` only and no `UPDATE`/`DELETE` on `ai_safety_acknowledgments` for any application actor including staff/worker, proving deleting an owned parent thread cannot erase retained acknowledgments, and proving former anonymous sessions lose child-row access after claim).
        *   Anonymous-to-authenticated claiming (`traveler_claim_anon_select` + `traveler_claim_anon`) without data leakage, plus `ai_usage_definer` owner execution (`proowner = 'ai_usage_definer'::regrole`), UTC-date boundary enforcement, and unrelated-table denial tests.
        *   Conditional branching, Zod schema-v1 validation, `ai_planner_states.schemaVersion === preferencesJson.schemaVersion` invariant, H-1 buffer vs. operational-notice acknowledgment, and `FAMILY_MAX_DRIVE_HOURS_PER_DAY` hard limits.
        *   Experience `isFrozenSafety` + destination `safetyStatus` + trigger-managed `safetyRecordVersion` validation.
        *   Concurrent-tool & lease-race ordering: allocator racing with expired-lease takeover; allocator waiting on a row lock until after lease expiry (`clock_timestamp()` check rejects post-wait allocation); two simultaneous tool events under one valid lease receiving unique monotonic `sequenceOrder`; stale generation attempting allocation after takeover; two different roles blocked from occupying the same `(threadId, turnId, leaseGeneration, sequenceOrder)`; canonical `user` row reused across retries; failed/aborted retry persisting a new `leaseGeneration` without colliding with or exposing prior failed rows; and tool-call/result pairs never split under token-budget truncation.
        *   Completed replay, `409 TURN_ID_CONFLICT`, `409 TURN_IN_PROGRESS`, expired lease takeover, stale lease rejection, and stable `sha256` booking idempotency across regenerated `toolCallId`s.
        *   Feature-flag-off `Chat` continuity (`GET /thread` + `Chat` working, `PATCH /planner-state` + `POST /pdf` blocked, persisted `ai_planner_states` intact).
        *   Authenticated cross-device recovery vs. anonymous same-browser/device recovery, `/` vs. `/id` localization, `Asia/Jakarta` WIB rules, and keyboard/mobile accessibility.

### 3. Verification Plan

*   **Compilation / Build**: `bun run build` (`turbo run build`) and `bun run typecheck` (`turbo run typecheck`).
*   **Static Analysis & Formatting**: `bun run lint` (`turbo run lint`) and `bun run check` (`prettier --check .`).
*   **Unit & Integration Tests**: Provision `platform_ensu_test` + roles (`TEST_PROVISION_DATABASE_URL`), verify `current_database() = 'platform_ensu_test'` on `TEST_DRIZZLE_MIGRATION_DATABASE_URL`, `TEST_ADMIN_DATABASE_URL`, and `TEST_DATABASE_URL`, migrate via `bun --filter @encounter/db db:migrate:test`, and execute `bun run test` (`turbo run test`, running `@encounter/db` RLS/trigger integration tests via `TEST_DATABASE_URL` as `app_runtime` with `TRUNCATE ... CASCADE` restricted to `TEST_ADMIN_DATABASE_URL`; fails closed on missing vars, invalid hosts/DBs, or missing roles).
*   **AI Guardrails Evaluation**: `bun run ai:eval` (`bun run scripts/run-golden-eval.ts`).
*   **End-to-End & Accessibility**: `bun run test:e2e` (`bun --filter @encounter/web test:e2e`) covering `/`, `/id`, mobile viewport, keyboard/axe checks, reload/cross-device recovery, feature-flag-off fallback, and PDF export headers.

--------------------------------------------------------------------------------

*Drafted with EGM*
