# Stage 6: Comprehension Test Report

* **Target:** `docs/designs/ai-concierge-dual-mode-travel-planner.md` (`FeatureRange`: lines 1–352, `DetailedRange`: lines 353–512)
* **GoldfishContext:** None (comprehension test evaluates self-containment)

## What this proposes

This document proposes extending the existing `ConciergeDrawer` UI and `/api/concierge` backend into a dual-mode AI travel planner (`Guided` mode for structured preference collection and `Chat` mode for free-form Q&A) paired with a `Plan` workspace for viewing itinerary drafts, safety notices, and exporting on-demand free PDFs. It introduces durable server-side persistence for full conversation transcripts (`ai_messages`), canonical planner state (`ai_planner_states`) with optimistic concurrency, and fenced turn-lease claiming with idempotent booking side effects (`ai_tool_audit_logs`). It separates database-authoritative safety verification (`validateItineraryWithDb` against new `tourist_destinations` and updated `experiences` tables with trigger-managed versioning and persisted `ai_safety_acknowledgments`), external operational verification protocols, and explicit-intent product availability checks. It also upgrades the background RAG sync worker (`handleRagSyncJob`) to generate real embeddings (`@cf/baai/bge-m3`), enforce class-based factual freshness and approval rules, and stream free A4 PDFs via Cloudflare Browser Run without R2 storage, guarded by rate limits and a daily usage circuit breaker.

## How the existing system works, per this document

Per this document, the repository currently ships a free-form `ConciergeDrawer` component and a `/api/concierge` endpoint powered by `@tanstack/ai` and 12 tools, backed by `ai_threads`, `ai_messages`, `ai_knowledge_chunks`, and `ai_daily_usage` tables. Currently, `ConciergeDrawer` generates an ephemeral `crypto.randomUUID()` `threadId` on mount without a thread hydration endpoint, and `/api/concierge` only inserts the incoming user message with `modelProvider: 'pending'` while rejecting requests over `MAX_MESSAGES = 30` or `MAX_TOTAL_CHARS = 24000` with HTTP 400. Safety validation (`validateItinerary`) currently trusts caller/LLM-supplied `isFrozenSafety` and relies on a hardcoded Gunung Marapi block, while `isPacuJawiDateValidWib` only checks Saturday WIB calendar eligibility. Meanwhile, `handleRagSyncJob` writes `ZERO_EMBEDDING_1024` placeholders with `onConflictDoNothing()`, `ai_knowledge_chunks.updatedAt` updates on any technical write, no RAG retrieval tool is wired into `/api/concierge`, and `generate_itinerary_pdf` redirects to paid Ready-Made checkout while `renderPdfViaCloudflareBrowserRun` buffers the full PDF without a timeout.

---

### Comprehension Findings

1. **Severity**: Major
   **Affected Scope**: The Problem (line 17), Mapping to Original Product Brief Design Questions (lines 235–263) — `Product Brief`
   **Discrepancy Description & Rationale**: The document states that the architectural gaps prevent the system from serving as the guided travel planner "defined in the Product Brief" and maps 25 questions to "Original Product Brief Design Questions (Section 21: Questions 1–25)," but it never links to the Product Brief document or states where it lives. A fresh reader has no way to locate or verify the referenced requirements.

2. **Severity**: Major
   **Affected Scope**: Goals (line 28), CUJ 1 (line 59), Technical Plan §§1, 3, 5, 7 (lines 84, 142, 169, 218) — `evaluateThreadOwnership` and `claim_for_user`
   **Discrepancy Description & Rationale**: `evaluateThreadOwnership` and `claim_for_user` are referenced repeatedly as core authorization and thread-claiming mechanisms, including in the architecture diagram and RLS explanations. However, the document never defines where `evaluateThreadOwnership` is implemented, what its contract/inputs are, or what `claim_for_user` actually is (e.g., an action parameter, return status, or separate helper function).

3. **Severity**: Major
   **Affected Scope**: CUJ 2 (line 65), Observability & Operations (line 343) — `ApprovalInterruptCard`
   **Discrepancy Description & Rationale**: The document states that `create_booking_request` triggers `ApprovalInterruptCard` only on explicit user intent and mentions logging `ApprovalInterruptCard` resolutions, but `ApprovalInterruptCard` is never defined, described, or linked to a component path. A new reader cannot tell how this approval gate works in the UI or how it integrates with the new `Guided`/`Chat`/`Plan` drawer modes.

4. **Severity**: Major
   **Affected Scope**: Technical Plan §5 (line 156), Detailed Implementation Plan §1 (line 381), §2.5 (line 409) — `expansionWave` / `Wave 1`
   **Discrepancy Description & Rationale**: `tourist_destinations` includes an `expansionWave` column, and the conditional branching rules state that undecided users advance with "active Wave 1 options from `tourist_destinations`." Neither `expansionWave` (its type, valid values, or semantics) nor "Wave 1" is defined anywhere in the document.

5. **Severity**: Major
   **Affected Scope**: Technical Plan §6 (lines 200, 202), Detailed Implementation Plan §2.9 (line 449) — `safety_policy` RAG source
   **Discrepancy Description & Rationale**: `handleRagSyncJob` is specified to index `tourist_destinations`, `experiences`, `itinerary_products`, and `safety_policy`, mapping `sourceType = 'safety_policy'` to `contentClass = 'operational_notice'`. While the first three are PostgreSQL tables, `safety_policy` is never defined—it is unclear whether it is a database table, a static file, a config object in `packages/domain/src/safety/index.ts`, or something else.

6. **Severity**: Major
   **Affected Scope**: Technical Plan §5 (lines 192–193), §7 (line 219), Detailed Implementation Plan §1 (line 374), §2.7 (line 438) — `validateItineraryWithDb` rules, `warningCode`, `planHash`, `ORANGUTAN_BIOSECURITY_PROTOCOL`, and `FAMILY_MAX_DRIVE_HOURS_PER_DAY`
   **Discrepancy Description & Rationale**: The document distinguishes ordinary `'caution'` from "confirmation-required `'caution'`" and references `warningCode`, `planHash`, `ORANGUTAN_BIOSECURITY_PROTOCOL`, and `FAMILY_MAX_DRIVE_HOURS_PER_DAY` as enforced rules/identifiers. However, it never defines what `planHash` is computed from, how `validateItineraryWithDb` classifies ordinary vs. confirmation-required cautions, what `ORANGUTAN_BIOSECURITY_PROTOCOL` entails, or what value/source `FAMILY_MAX_DRIVE_HOURS_PER_DAY` uses.

7. **Severity**: Major
   **Affected Scope**: Open Questions (lines 48–51) vs. Technical Plan §§3, 6, 7 (lines 139, 206–207, 216, 221)
   **Discrepancy Description & Rationale**: Open Question 1 asks to verify exact server-side stream hooks/events in `@tanstack/ai ^1.8.0` "before specifying the persistence adapter in Technical Plan," and Open Questions 2–4 ask to verify Browser Run streaming, pgvector/RLS migrations, and configurable defaults. While Q3 appears resolved in §5 and Q4 has proposed `*TBD Approval*` defaults in Detailed Implementation Plan, Q1 remains unresolved on paper even though §3 (`persistAiTurnStream`) assumes specific events (`RUN_FINISHED`, `RUN_ERROR`) and `toServerSentEventsStream(stream, abortController)` exist. A reader cannot tell whether Q1 is still an unverified assumption or already confirmed.

8. **Severity**: Nit
   **Affected Scope**: Technical Plan §5 (lines 156, 193), Detailed Implementation Plan §1 (lines 366, 377) — `H-1` / `requiresHMinus1` / `hasPadangHMinus1Buffer`
   **Discrepancy Description & Rationale**: `requiresHMinus1` and `hasPadangHMinus1Buffer` appear in `FeatureRange` (lines 156, 193) without explaining what "H-1" means. Line 366 in `DetailedRange` clarifies it as "mandatory H-1 Padang arrival buffer," though a brief inline gloss (e.g., "one day prior to departure") on first mention in `FeatureRange` would prevent confusion for readers unfamiliar with `H-1` shorthand.

9. **Severity**: Nit
   **Affected Scope**: Technical Plan §2 (line 102), §5 (lines 156, 182), Detailed Implementation Plan §2.10 (line 455) — Existing vs. new tools and `transit_hubs` / `availability_schedules`
   **Discrepancy Description & Rationale**: Line 17 mentions "`/api/concierge` (`@tanstack/ai` + 12 tools)," and line 102 lists `search_destinations`, `search_experiences`, `search_itinerary_products`, and `get_product_details`, making it slightly ambiguous which of these tools already exist vs. are newly added. Additionally, `transit_hubs` and `availability_schedules` are referenced as existing tables without a brief inline description of what they model.

10. **Severity**: Nit
    **Affected Scope**: Security & Privacy (lines 309–310), Detailed Implementation Plan §2.6 (line 418) — `visitorSessionHash` derivation
    **Discrepancy Description & Rationale**: The document specifies that `visitorSessionHash` is derived solely server-side from the validated HMAC-SHA256 signed `ensu_ai_anon` cookie, but does not state how the hash itself is computed from the cookie payload.

11. **Severity**: Nit
    **Affected Scope**: Detailed Implementation Plan §2.2 (line 392) & §2.6 (line 432) — PDF HTML/stop caps and `app_migrator`
    **Discrepancy Description & Rationale**: Line 392 places "HTML/stop caps" in `concierge-config.server.ts` without proposing concrete default values (unlike the `25,000 ms` timeout or `180d`/`30d`/`7d` RAG TTLs), and line 432 introduces `app_migrator` without a brief inline note explaining it is the database migration role.
