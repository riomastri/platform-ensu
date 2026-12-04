# Consolidated Review Report: `docs/designs/ai-concierge-dual-mode-travel-planner.md`

* **Pipeline:** Uninterrupted Full Flow (`Stage 5 -> Stage 6 -> Stage 7 -> Stage 8 -> Stage 9`)
* **Individual Stage Reports:**
  * Stage 5: `zoom_out_report.md` (`egm-zoom-out`, `egm-inventive-catalyst`)
  * Stage 6: `comprehension_report.md` (`egm-comprehension`)
  * Stage 7: `critic_report.md` (`egm-design`, `egm-structural`, `egm-style`)
  * Stage 8: `intermediate_zoom_out_report.md` (`egm-zoom-out`)
  * Stage 9: `implementation_readiness_report.md` (`egm-implementation-readiness`, `egm-codebase-details`, `egm-style`)

---

## Prioritized Action Items

### 🔴 Blockers (Must Resolve Before Implementation)

* **B1 — Finalize Concrete Quotas, Budgets, TTLs, Caps, & Config Key Names (`S9-IR-1`, `S7-D-3`)**
  * Lock concrete default values and exact environment/config variable names for: `isGuidedConciergeEnabled()` flag, PDF timeout (`25,000 ms`), HTML byte/stop caps, RAG freshness TTLs (`180d`/`30d`/`7d`), per-`AiProviderRoute` token budgets and response headroom, `RATE_LIMIT_POLICIES` (`ai_pdf_anon_minute`, `ai_pdf_anon_daily`, `ai_pdf_auth_minute`, `ai_pdf_auth_daily`), `ai_daily_usage` global circuit-breaker cap/failure threshold, and `$leaseWindow` / renewal interval.
* **B2 — Define Exact Drizzle/SQL Column Types, Nullability, Indexes, & RPC Signatures (`S9-IR-3`, `S9-CD-3`, `S9-CD-5`)**
  * Specify exact column types, `notNull`, defaults, unique constraints, and primary keys for `touristDestinations`, `travelInterests`, `destinationInterests`, `experienceInterests`, `aiPlannerStates`, `aiSafetyAcknowledgments`, `partsJson`, `aiToolAuditLogs.resultScrubbedJson`, and the unique constraint `(locale, source_type, source_id, chunk_index)` on `aiKnowledgeChunks`.
  * Specify exact SQL parameter lists, return types, and limit-enforcement logic for `check_and_increment_ai_daily_usage` and `record_ai_daily_usage`.
* **B3 — Define Exact API Request/Response Schemas, `planHash` Formula, `Guided` -> `Plan` Trigger, & Compaction Route (`S9-IR-4`, `S7-D-5`, `S6-6`)**
  * Document exact request/response JSON schemas and error bodies for `GET /api/concierge/thread`, `PATCH /api/concierge/planner-state`, `POST /api/concierge`, and `POST /api/concierge/pdf`.
  * Define the canonical `planHash` input formula, the exact client-to-server trigger for `Guided` preference review -> draft itinerary generation into `Plan`, and assign async `summaryText` compaction explicitly to `apps/worker` with a deterministic context-overflow trimming order.
* **B4 — Specify `validateItineraryWithDb` Signatures, Caution Classification Column/Rule, & H-1 Buffer Algorithm (`S9-IR-2`, `S6-6`)**
  * Add an explicit column or deterministic rule distinguishing ordinary `'caution'` from confirmation-required `'caution'`, document `validateItineraryWithDb` input/output TypeScript signatures, and specify the exact stop-sequence check for `hasPadangHMinus1Buffer`, `ORANGUTAN_BIOSECURITY_PROTOCOL`, and `FAMILY_MAX_DRIVE_HOURS_PER_DAY`.
* **B5 — Specify `safety_policy` Authoritative Source & Per-`sourceType` RAG Chunking Rules (`S9-IR-5`, `S6-5`)**
  * Define where `safety_policy` source records live (DB table, markdown, or domain config) and document chunk size, overlap, and canonical field serialization per `sourceType` for `sourceContentHash`.

### 🟡 Majors (Architectural, Codebase Alignment, Structural, & Simplification)

* **M1 — Simplify Over-Engineered DB Machinery vs. Hardening Trade-Off (`S5-ZO-1..4`, `S8-ZO-1..5`)**
  * **Zoom Out Challenge:** `egm-zoom-out` flags three areas as over-engineered for the feature's complexity and altitude: (1) dual `partsJson` + multi-row `sequenceOrder`/`nextSequenceOrder` + fenced-lease machinery on `ai_messages` instead of one `user` + one `assistant` row (`partsJson` only) per `(thread_id, turn_id, role)`; (2) `ai_usage_definer` + `SECURITY DEFINER` RPCs + out-of-band bootstrap instead of reusing `rate_limit_buckets`; and (3) `manage_safety_record_version()` DB triggers + immutable `ai_safety_acknowledgments` + `ON DELETE RESTRICT` blocking user thread deletion when `POST /api/concierge/pdf` already reruns `validateItineraryWithDb`. Decide explicitly whether to simplify these or keep them as intentional security/concurrency invariants, and lift verbatim SQL/test-harness weeds out of the high-level architecture section.
* **M2 — Align `concierge.ts` Codebase Call Sites for `aiDailyUsage` RPCs & Atomic Booking (`S9-CD-1`, `S9-CD-4`)**
  * Explicitly update `apps/web/src/routes/api/concierge.ts` (and `concierge.test.ts` mocks) to replace direct `aiDailyUsage` queries/inserts (lines 268–367, 731–754) with `check_and_increment_ai_daily_usage` / `record_ai_daily_usage`, and remove the separate `aiToolAuditLogs` pre-insert (lines 582–604) in favor of passing lease + `idempotencyKey` into `booking-request.server.ts`.
* **M3 — Fix Streaming Persistence, Post-Booking Retry, Thread Precedence, & Cross-Auth Acknowledgments (`S7-D-1`, `S7-D-4`)**
  * Clarify whether `partsJson` is buffered until `RUN_FINISHED` or written incrementally (with fenced checks on every write), and query `ai_tool_audit_logs` for `(threadId, turnId)` before re-invoking the LLM on retry so committed bookings cannot be dropped or re-parameterized.
  * Define deterministic thread precedence in `GET /api/concierge/thread` when a user has both an authenticated thread and an unclaimed `ensu_ai_anon` thread, and validate `ai_safety_acknowledgments` by RLS-enforced `threadId` ownership rather than static `(actorType, actorIdOrHash)` across `claim_for_user`.
* **M4 — Fix `pgvector` HNSW Post-Filtering & PDF Security (`S7-D-2`, `S7-D-3`)**
  * Specify partial HNSW indexes (`WHERE approval_status = 'approved'`), `hnsw.iterative_scan`, or candidate over-fetching for `search_knowledge` plus cleanup of superseded `'draft'`/`'archived'` chunks.
  * Compose `AbortSignal.any([request.signal, AbortSignal.timeout(...)])` in `renderPdfViaCloudflareBrowserRun` and mandate a self-contained PDF HTML template with no external/unvalidated URL fetches.
* **M5 — Add `apps/worker/package.json`, Exact Test/Bootstrap File Paths, & Incremental Implementation Phases (`S9-IR-6`, `S9-IR-7`, `S9-CD-2`)**
  * Add `apps/worker/package.json` (`"test": "vitest run"`, `"vitest"` devDependency) to Target Files; replace generic labels (`Playwright E2E specs`, `privileged bootstrap SQL/script`) with exact repo-relative paths; mark `.github/workflows/ci.yml` as Create; and partition the 13 file groups into buildable/testable phases.
* **M6 — Resolve Self-Containment, Open Questions Calibration, & Structural Compliance (`S6-1..4`, `S6-7`, `S7-ST-1`, `S7-ST-2`, `S7-S-1..3`, `S9-S-1..3`)**
  * Link/describe the Product Brief, `evaluateThreadOwnership` + `claim_for_user`, `ApprovalInterruptCard`, and `expansionWave` / `Wave 1`.
  * Close or mark provisional Open Questions 1–3 where Technical Plan already cites verified symbols (`toServerSentEventsStream`, `ai_knowledge_chunks_embedding_hnsw_idx`).
  * Add a dedicated `## Risks & Mitigations` section; remove `"Rejected by author:"` prefixes in Alternatives A/C/D; replace uncalibrated absolutes (`"cleanly"`, `"guarantee"`, `"instant"`, `"work end-to-end"`); and split dense run-on blocks (lines 227, 232, 404, 419–432, 484–491) into scannable sub-bullets/tables.

### 🟢 Nits (Minor Polish & Consistency)

* **N1 — Clarifications & Enumerations (`S6-8..11`, `S9-IR-8`, `S9-CD-5`)**: Add inline glosses for `H-1`, `transit_hubs`, `availability_schedules`, `app_migrator`, and `visitorSessionHash` derivation; distinguish existing vs. new tools; enumerate `TRAVEL_STYLE_KEYS` and `BudgetTierSchema` in File #1; clarify CUJ 1 cross-device sign-in order (`S7-D-7`); rate-limit anonymous thread creation on `GET /api/concierge/thread` (`S7-D-6`).
* **N2 — Formatting & Prose Cleanup (`S7-ST-3..4`, `S7-S-4..5`, `S9-S-4..8`, `S5-ZO-6`, `S8-ZO-7`)**: Fix 16-space list nesting on lines 178–181; add blank lines after NFR `###` headings; replace `"Integration/chaos tests"` with `"Fault-injection integration tests"`; resolve or drop legacy `/en` redirect hedging; fix minor redundancies (`"complete full-turn"`, `"non-overridable hard limit"`, `"Valid single-command"`, `"exact same deterministic order"`, `"missing vars"`); state exact byte bound on Browser Run `Uint8Array` fallback; and consider keeping `renderPdfViaCloudflareBrowserRun` + `rag-retrieval.ts` in place instead of adding `streamPdfViaCloudflareBrowserRun` and a separate subpath export for 3 static TTLs.

---

## Traceability Matrix

| Action Item | Raw Findings Mapped |
| :--- | :--- |
| **B1** | `implementation_readiness_report.md` (IR #1), `critic_report.md` (Design #3) |
| **B2** | `implementation_readiness_report.md` (IR #3, Codebase #3, Codebase #5) |
| **B3** | `implementation_readiness_report.md` (IR #4), `critic_report.md` (Design #5), `comprehension_report.md` (#6) |
| **B4** | `implementation_readiness_report.md` (IR #2), `comprehension_report.md` (#6) |
| **B5** | `implementation_readiness_report.md` (IR #5), `comprehension_report.md` (#5) |
| **M1** | `zoom_out_report.md` (Zoom Out #1–4, #5), `intermediate_zoom_out_report.md` (Zoom Out #1–5) |
| **M2** | `implementation_readiness_report.md` (Codebase #1, Codebase #4) |
| **M3** | `critic_report.md` (Design #1, Design #4) |
| **M4** | `critic_report.md` (Design #2, Design #3) |
| **M5** | `implementation_readiness_report.md` (IR #6, IR #7, Codebase #2) |
| **M6** | `comprehension_report.md` (#1–4, #7), `critic_report.md` (Structural #1–2, Style #1–3), `implementation_readiness_report.md` (Style #1–3) |
| **N1** | `comprehension_report.md` (#8–11), `critic_report.md` (Design #6–7), `implementation_readiness_report.md` (IR #8, Codebase #5) |
| **N2** | `critic_report.md` (Structural #3–4, Style #4–5), `implementation_readiness_report.md` (Style #4–8), `zoom_out_report.md` (#6), `intermediate_zoom_out_report.md` (#6–7) |
