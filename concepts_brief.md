# AI Concierge — Dual-Mode Travel Planner

* **Author:** riomastri
* **Date:** 2026-12-03

## Overview

Encounter AI Concierge extends the existing `ConciergeDrawer` and `/api/concierge` stack in `platform-ensu` into a dual-mode travel planner available across public pages. It combines a **Guided Travel Planning** flow (structured preferences, conditional questions, review screen, and deterministic validation) with **Free-Form Chat** (open questions, itinerary explanations, and follow-up adjustments).

The planner grounds all factual claims in `platform-ensu` PostgreSQL data and approved `ai_knowledge_chunks`, maintains durable full-turn conversation transcripts alongside canonical structured planner state, enforces database-authoritative safety validation, streams free personalized itinerary PDFs on demand via Cloudflare Browser Run without R2 storage, and keeps paid Ready-Made Itinerary PDFs (`itinerary_products` / `itinerary_orders`) separate for Phase 2 catalog metadata and ranking.

---

## Analysis

### 1. Existing Capabilities vs. Required Enhancements

| Capability | Already Implemented in `platform-ensu` | Required Enhancement for AI Concierge |
| :--- | :--- | :--- |
| **Global Floating UI** | `ConciergeDrawer.tsx` mounted in `$locale._public.tsx`; free-form chat + 3 quick prompts + `ApprovalInterruptCard`. | Add `Guided \| Chat \| Plan` mode bar, responsive mobile bottom-sheet/full-screen layout, collapsible preference summary, and wire `contextHint` from routes without locking the user. |
| **Session & Durable Persistence** | `ai_threads`, `ai_messages` (`id`, `threadId`, `role`, `contentScrubbed`, `modelProvider`, `createdAt`), `ensu_ai_anon` signed `HttpOnly` cookie (30-day), `evaluateThreadOwnership`. | Fix ephemeral `useMemo(() => crypto.randomUUID())` in `ConciergeDrawer.tsx`; add `GET /api/concierge/thread` for reload and cross-device hydration; extend `ai_messages` for completed assistant replies, ordered tool calls/results, real `modelProvider`, idempotency, and interrupted-turn status; add `ai_planner_states`. |
| **Transcript vs. Context Window** | `/api/concierge` hard-rejects requests over 30 messages or 24,000 characters (`MAX_MESSAGES = 30`, `MAX_TOTAL_CHARS = 24000`). | Decouple persistent transcript (`ai_messages`), canonical state (`ai_planner_states`), and bounded per-request LLM context constructed server-side so long sessions remain valid and recoverable. |
| **Destinations & Taxonomies** | `provinces`, `regions` (`kabupaten`/`kota`), `transit_hubs`, and `experiences` (`experience_category` 5-value enum). | Add `tourist_destinations` (linked to `regions.id`, `transit_hubs.id`, `safety_status`, verification/freshness metadata, `requires_h_minus_1`, `expansion_wave`) and `travel_interests` + join tables. Configure `travelStyle` and `budgetTier` as typed domain constants/i18n keys. |
| **Grounding & Hybrid RAG** | `ai_knowledge_chunks` (`vector(1024)` + `fts_tsv` + `updatedAt`), `handleRagSyncJob` (`apps/worker/src/jobs/rag-sync.ts`), and `rankHybridRagChunks` (`rag-retrieval.ts`) exist, but `handleRagSyncJob` writes `ZERO_EMBEDDING_1024` with `onConflictDoNothing()` and no retrieval tool is wired. | Generate real `@cf/baai/bge-m3` embeddings on sync, fix upsert/update behavior, add provenance and separate content-verification vs. indexing timestamps, wire locale-aware hybrid retrieval into `/api/concierge`, and surface explicit evidence gaps instead of LLM guesswork. |
| **Safety & Guardrails** | `validateItinerary` (`validate-itinerary.ts` + `packages/domain/src/safety/index.ts`) checks Marapi closure, Mentawai H-1, Pacu Jawi Saturday WIB, family drive-hour cap, orangutan biosecurity, and caller-supplied `isFrozenSafety`. | Separate static domain rules from DB-backed time-sensitive closures; introduce `validateItineraryWithDb` resolving `tourist_destinations.safety_status` and `experiences.is_frozen_safety` from PostgreSQL with provenance, `lastVerifiedAt`, and expiry checks. |
| **Availability & Booking Tools** | `check_product_availability` and `create_booking_request` (`needsApproval: true` + `ApprovalInterruptCard`) are live in `/api/concierge`. | Retain in Phase 1 under existing guardrails: never auto-invoke during itinerary generation; trigger only on explicit user intent/action. |
| **Free Personalized PDF** | `renderPdfViaCloudflareBrowserRun` exists; `generate_itinerary_pdf` currently redirects to paid Ready-Made checkout. | Add `POST /api/concierge/pdf` to stream on-demand A4 PDFs directly to the browser without R2 storage; enforce HTML escaping, payload/complexity caps, `AbortSignal.timeout`, per-session/user rate limits (`rate_limit_buckets`), and global circuit breaker (`ai_daily_usage`). |
| **Paid Ready-Made Itineraries** | `itinerary_products`, `itinerary_orders`, `/$locale/itineraries/$slug`, and `reserveItineraryCreditTx` exist. | Keep commerce/entitlements strictly separate from free PDFs; defer catalog metadata expansion, deterministic compatibility scoring, and preview pages to Phase 2. |

### 2. Contradictions & Architectural Resolutions

* **Durable Full-Turn Persistence vs. Current Fire-and-Forget Streaming:** Currently, `apps/web/src/routes/api/concierge.ts` writes only the latest user message with `modelProvider: 'pending'` before calling `chat(...)`, then returns `toServerSentEventsResponse(scrubbedStream)` without persisting assistant replies, tool calls/results, or the actual `decision.provider`. The schema of `ai_messages` also lacks turn-idempotency, status, and structured tool-part columns. To support reload and cross-device recovery, assistant persistence must hook into stream completion so a turn is only marked completed after the final scrubbed assistant text, ordered tool calls/results, and actual `modelProvider` are durably written. Failed, aborted, or interrupted streams must be recorded with an explicit non-completed status (and never presented as completed turns), and retries must be idempotent.
* **Three-Way State Separation (Transcript vs. Planner State vs. Model Context):** Enforcing `MAX_MESSAGES = 30` / `MAX_TOTAL_CHARS = 24000` as a hard HTTP 400 rejection caps lifetime session length. Instead, separate:
  1. **Persistent transcript (`ai_messages`):** Complete, ordered, recoverable user, assistant, and tool interaction history.
  2. **Canonical planner state (`ai_planner_states`):** Versioned structured preferences, guided step answers, and validated itinerary draft.
  3. **LLM context window:** Server-constructed bounded prompt payload combining canonical `ai_planner_states`, a rolling summary of older turns (if needed), and recent transcript messages/tool results within per-request size caps. Conversation summaries must never overwrite or mutate `ai_planner_states`.
* **Database-Authoritative Safety vs. Caller-Trusted Flags & Hardcoded Closures:** Inspecting `packages/domain/src/ai-guardrails/validate-itinerary.ts` and `packages/domain/src/safety/index.ts` shows three distinct rule classes that are currently mixed and partially vulnerable to client/LLM spoofing:
  1. **Stable deterministic domain constraints:** `isPacuJawiDateValidWib` (Saturday WIB schedule), `requiresMentawaiHMinus1` (Padang arrival buffer policy, though buffer presence must be verified against the itinerary sequence rather than an LLM boolean), `isDriveHoursExceededForFamily` (daily drive-hour limit when route hours come from DB/route calculation), and `ORANGUTAN_BIOSECURITY_PROTOCOL` (Bukit Lawang / Ketambe / orangutan biosecurity rules).
  2. **Time-sensitive operational facts (must move to DB):** `isDestinationBlocked` (currently hardcodes `gunung-marapi` / `marapi-volcano` in TS) and `stop.isFrozenSafety` / `evaluateEmergencyFreeze` (currently trusts caller/LLM-supplied `isFrozenSafety`). These must be resolved server-side by `validateItineraryWithDb` from `tourist_destinations.safety_status` and `experiences.is_frozen_safety` with provenance, `lastVerifiedAt`, and validity/expiry metadata. Missing, unknown, or expired safety status must be treated conservatively (withhold the recommendation or require explicit confirmation), never presumed safe.
  3. **Conditions requiring manual/authoritative confirmation:** `hasSyahbandarPermitCheck` (Mentawai ferry/charter subject to Syahbandar harbor permit and BMKG sea-state clearance). Retain as a mandatory protocol notice unless an active DB emergency freeze blocks the experience.
* **RAG Infrastructure vs. Placeholder Ingestion & Timestamp Conflation:** `ai_knowledge_chunks` has `vector(1024)` and `fts_tsv`, and `rankHybridRagChunks` implements `0.65` vector cosine + `0.35` FTS RRF scoring, but `handleRagSyncJob` inserts `ZERO_EMBEDDING_1024` with `onConflictDoNothing()` and `ai_knowledge_chunks.updatedAt` auto-updates on any DB write (`$onUpdate(() => new Date())`). Re-indexing or re-embedding a chunk must not reset factual freshness. The schema and ingestion pipeline need distinct `contentVerifiedAt` (when a source fact was verified) vs. technical `indexedAt`/`updatedAt`, explicit `contentClass` / freshness policy (distinguishing stable informational content from time-sensitive access/schedule/operational notes), provenance attribution, and locale/destination filtering. Operational safety closures remain governed by PostgreSQL safety records; RAG text must never override DB safety status.
* **Guided Determinism vs. Conversational Flexibility:** Guided UI steps (`PATCH /api/concierge/planner-state`) and chat tools both read/write `ai_planner_states`. Guided steps mutate state deterministically without LLM calls; Free-Form Chat proposes structured patches validated by Zod and `validateItineraryWithDb` before committing.

### 3. Security, Cost Controls & Testing Baseline

* **Security & Ownership:** Enforce `evaluateThreadOwnership` (`ensu_ai_anon` HMAC hash or Better Auth `userId`) on `GET /api/concierge/thread`, `PATCH /api/concierge/planner-state`, `POST /api/concierge`, and `POST /api/concierge/pdf`. Never trust a client-supplied `threadId` without server-side ownership validation. Escape/sanitize all user and LLM strings before HTML interpolation into Cloudflare Browser Run. Continue bidirectional PII scrubbing (`scrubPiiText` / `scrubAiStream`) before LLM calls and `ai_messages` writes.
* **Cost Controls:** Add configurable per-anonymous-session and per-authenticated-user daily PDF policies to `RATE_LIMIT_POLICIES` (`rate_limit_buckets`), add PDF render/failure counters to `ai_daily_usage` with a configurable global daily circuit breaker, cap HTML payload size, itinerary stop count, and `AbortSignal.timeout` on Cloudflare Browser Run, and stream the PDF directly to the browser without R2 writes.
* **Required Design Evidence & Acceptance Criteria:**
  * **Assistant & Tool Persistence:** Completed turns durably persist scrubbed assistant text, ordered tool calls/results, and actual `modelProvider` (never `'pending'`) after stream completion.
  * **Page Reload Recovery:** Anonymous user reloads the browser and `GET /api/concierge/thread` restores the active thread, complete `ai_messages` transcript, and `ai_planner_states`.
  * **Account Claiming & Cross-Device Recovery:** Signing in claims the anonymous thread via `evaluateThreadOwnership` (`claim_for_user`), and opening a new device with that account restores the same thread and planner state.
  * **Idempotency & Interrupted Streams:** Retrying a turn does not create duplicate `ai_messages`; aborted/failed streams record a non-completed status and are not shown as completed turns.
  * **Authoritative Safety Validation:** Client/LLM-supplied `isFrozenSafety: false` or omitted closure flags cannot bypass DB `experiences.is_frozen_safety = true` or `tourist_destinations.safety_status`; missing or expired safety records trigger conservative withholding or confirmation.
  * **Hybrid RAG & Freshness:** Locale-filtered hybrid retrieval returns provenance-attributed chunks, does not equate re-indexing time with content verification time, falls back cleanly when evidence is missing/stale, and never overrides DB safety records.
  * **Long-Session Windowing & State Preservation:** Conversations exceeding 30 messages and 24,000 characters continue succeeding via server-side context windowing/summarization while keeping the full `ai_messages` transcript intact and `ai_planner_states` uncorrupted.
  * **PDF Limits & Degraded Behavior:** Per-session/user quotas, request-frequency limits, complexity caps, and global `ai_daily_usage` circuit breaker reject abuse server-side without breaking JSON planner access.

---

## Goals vs. Non-Goals

* **In-Scope Goals (Phase 1 — Reconciled MVP):**
  * Extend `ConciergeDrawer` into `Guided | Chat | Plan` modes with mobile bottom-sheet/full-screen responsiveness and non-locking `contextHint` seeding.
  * Persist durable full-turn `ai_messages` (user, assistant, ordered tool calls/results, `modelProvider`, status/idempotency) and `ai_planner_states` across reload and authenticated cross-device sessions via `GET /api/concierge/thread`.
  * Decouple persistent transcript from server-constructed bounded LLM context windows so sessions can exceed 30 messages / 24,000 characters.
  * Add `tourist_destinations` (with safety status and freshness metadata) and `travel_interests` schema entities, plus domain-configured travel styles and budget tiers.
  * Implement server-authoritative `validateItineraryWithDb` separating static Sumatra rules from DB-backed time-sensitive closures and manual confirmation protocols.
  * Connect `ai_knowledge_chunks` to real `@cf/baai/bge-m3` embedding sync and locale-aware hybrid retrieval with provenance and class-based freshness policies.
  * Stream free personalized itinerary PDFs on demand via Cloudflare Browser Run with PG rate limits and global circuit breaker.
  * Retain existing explicit-intent `check_product_availability` and approval-gated `create_booking_request` tools without auto-invoking them during itinerary generation.
* **Out-of-Scope Non-Goals (Deferred):**
  * Permanent R2 storage for free personalized PDFs.
  * Shareable public session URLs or email-link save-progress without signing in.
  * Unrestricted web search or unapproved external-source retrieval.
  * Phase 2 Ready-Made Itinerary Marketplace expansion (structured metadata on `itinerary_products`, deterministic compatibility scoring, daily preview UI, catalog filtering).
  * Phase 3 multi-service supplier orchestration, automated booking, and real-time travel intelligence.

---

## Alternatives Weighed

* **Build a separate AI Concierge app or standalone page:** Rejected — duplicates auth, localization, and `ConciergeDrawer` / `/api/concierge` infrastructure already in `platform-ensu`.
* **Drive step-by-step guided questions purely through LLM prompts:** Rejected — wastes tokens, risks state drift on Back/Edit, and breaks deterministic conditional branching.
* **Overload `regions` or `experienceCategoryEnum` for destinations and interests:** Rejected — `regions` are administrative `kabupaten`/`kota` and `experienceCategoryEnum` is an operational SKU classification.
* **Store free personalized PDFs in R2:** Rejected — creates unnecessary storage retention/cleanup overhead for ephemeral free drafts.
* **Hardcode safety closures in TypeScript or trust caller/LLM flags:** Rejected — time-sensitive closures require DB-backed `safetyStatus`, provenance, and verification expiry enforced server-side.
* **Use `ai_knowledge_chunks.updatedAt` as factual freshness:** Rejected — re-indexing or re-embedding updates `updatedAt` and would falsely make stale factual content appear current.

---

## Key Decisions & Staging for Next Steps

### Resolved Product & Architecture Constraints
1. **Single-app dual-mode extension:** Extend `ConciergeDrawer.tsx` and `/api/concierge` (`@tanstack/ai`) with `Guided` (primary) + `Chat` modes; keep `check_product_availability` and `create_booking_request` active on explicit user intent only.
2. **Full-turn durable persistence:** `ai_messages` must persist user turns, completed assistant responses, ordered tool calls/results, and actual `modelProvider` idempotently; `GET /api/concierge/thread` must hydrate history and `ai_planner_states` under `evaluateThreadOwnership`.
3. **Transcript vs. Context separation:** Keep complete history in `ai_messages`, canonical trip state in `ai_planner_states`, and construct bounded LLM context windows server-side so 30-message / 24k-char request caps do not terminate long sessions.
4. **DB-authoritative safety & rule split:** Separate stable deterministic domain rules from DB-backed time-sensitive closures (`tourist_destinations.safety_status`, `experiences.is_frozen_safety`) and manual confirmation protocols; treat missing/expired safety status conservatively.
5. **Hybrid RAG with class-based freshness:** Wire `ai_knowledge_chunks` with real embeddings, locale filtering, provenance, and distinct content-verification timestamps; never let RAG override DB safety records.
6. **Data modeling & PDF boundaries:** Add `tourist_destinations` and `travel_interests` tables; keep `travelStyle` and `budgetTier` in typed domain config; stream free PDFs on demand without R2 storage under server-side quotas and `ai_daily_usage` circuit breaking.

### Technical Decisions `/egm-draft` Must Specify (with Configurable Values & Trade-offs)
1. **Exact `ai_messages` & `ai_planner_states` migrations:** Columns for message status (`pending`/`completed`/`failed`/`aborted`), turn idempotency key, ordered tool-part storage, and `ai_planner_states` JSONB schema versioning.
2. **Server-side windowing & summarization algorithm:** Exact token/message/character budget per LLM request, how tool calls/results are compacted or retained, and how rolling summaries are stored on `ai_threads` without touching `ai_planner_states`.
3. **Configurable freshness & safety expiry policies:** Justified, configurable TTLs/review windows per content class (stable destination/cultural info vs. access/schedule vs. safety status) and conservative fallback UX when expired or missing.
4. **`handleRagSyncJob` & retrieval tool contract:** Replacing `ZERO_EMBEDDING_1024` with `@cf/baai/bge-m3`, idempotent upsert/update semantics, source types (`tourist_destinations`, `experiences`, `itinerary_products`, `safety_policy`), and `search_knowledge` tool output format.
5. **Configurable PDF quotas & circuit-breaker thresholds:** Proposed values and trade-offs for `ai_pdf_anon_daily`, `ai_pdf_auth_daily`, per-minute burst limits, max stops/HTML payload size, timeout, and global `ai_daily_usage` cap.
6. **Product Brief Section 21 mapping:** Explicit mapping of all 25 Product Brief design questions to sections in the formal design doc.

### Implementation Assumptions Requiring Verification in `/egm-draft`
* **Verified in repo:** `ai_messages` lacks status/idempotency/tool-part columns; `api/concierge.ts` writes `modelProvider: 'pending'` before `chat(...)` and does not persist assistant stream output; `handleRagSyncJob` inserts `ZERO_EMBEDDING_1024` with `onConflictDoNothing()`; `packages/domain/src/safety/index.ts` (not `ai-guardrails/safety/index.ts`) holds the safety helpers used by `validate-itinerary.ts`.
* **Needs verification during drafting:** Exact `@tanstack/ai` `^1.8.0` stream/chunk callbacks available in `api/concierge.ts` for capturing completed assistant messages and tool-call parts; exact `pgvector` index definitions (HNSW/IVFFlat) in `packages/db/drizzle/` migrations on `ai_knowledge_chunks.embedding`; and RLS policy requirements (`withTenantContext`) for any new tables (`ai_planner_states`, `tourist_destinations`, `travel_interests`).
