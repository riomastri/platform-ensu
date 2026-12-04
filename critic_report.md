# Stage 7: Critic Review Report (`FeatureRange`: lines 1–352)

* **Target:** `docs/designs/ai-concierge-dual-mode-travel-planner.md` (lines 1–352)
* **Standards:** `feature-spec-standard.md` (`egm-design`, `egm-structural`), `style.md` (`egm-style`)

---

## Design Critic (`egm-design`)

Overall Assessment: The specification covers all required sections of `feature-spec-standard.md` (Problem Statement, Goals & Non-Goals, Proposed Architecture, Alternatives Considered with concrete trade-offs, and Risks & Mitigations). However, there are 5 Major architectural/operational gaps and 2 Nits that should be resolved before implementation.

1. **Major — Incremental vs. Terminal Write Ambiguity & Post-Booking Lease-Expiry Retry Gap (`§3`, lines 122–139)**
   - `ai_messages` adds `sequenceOrder`, `nextSequenceOrder`, and `partsJson`, yet finalization only describes writing/marking rows `status = 'completed'` at `RUN_FINISHED`. If `partsJson` is accumulated until `RUN_FINISHED`, `nextSequenceOrder` is redundant; if rows are written incrementally, every incremental write lacks an explicit `(leaseOwnerToken, leaseGeneration)` fencing check.
   - If `leaseGeneration = 1` commits `create_booking_request` (`bookings` + `ai_tool_audit_logs`) and its lease expires before `RUN_FINISHED`, a retry (`leaseGeneration = 2`) re-invokes the LLM from scratch for `(threadId, turnId)`. Non-deterministic tool calls could omit `create_booking_request` or alter arguments (changing `idempotencyKey`), leaving an already-committed booking invisible or risking a duplicate booking.
   - **Recommendation:** Clarify incremental vs. terminal `partsJson` writes (with fenced updates on every incremental write), and query `ai_tool_audit_logs` for `(threadId, turnId)` before re-invoking the LLM so committed bookings short-circuit or are injected as immutable context.

2. **Major — `pgvector` HNSW Post-Filtering Empty-Result Risk & Draft/Expired Chunk Cleanup (`§6`, lines 200–210)**
   - In `pgvector`, HNSW performs post-filtering by default. As `handleRagSyncJob` invalidates changed chunks to `'draft'` and time-sensitive chunks expire without deletion, a `LIMIT k` HNSW scan can return 0 rows after filtering even when valid `'approved'` chunks exist.
   - **Recommendation:** Specify partial HNSW indexes (`WHERE approval_status = 'approved'`), `hnsw.iterative_scan` (if supported), or candidate over-fetching prior to RRF scoring, plus a retention/cleanup job for superseded `'draft'`/`'archived'` chunks.

3. **Major — Missing PDF Client-Abort Propagation, Unspecified External Asset Policy, & Deferred Budgets (`Open Questions`, `§7`, `Performance`, lines 48–51, 214–222, 315–320)**
   - `renderPdfViaCloudflareBrowserRun` adds `AbortSignal.timeout(25000)` without composing `request.signal` (`AbortSignal.any`), leaving disconnected requests running upstream.
   - Escaping user/LLM strings does not specify whether the PDF HTML template is strictly self-contained (inline CSS/assets) or fetches external URLs (SSRF/latency risk).
   - Concrete quotas, token budgets, RAG TTLs, and Browser Run concurrency limits remain `*TBD Approval*`.
   - **Recommendation:** Compose `AbortSignal.any([request.signal, AbortSignal.timeout(...)])`, mandate a self-contained PDF HTML template with no external/unvalidated URLs, and document baseline quota/budget defaults.

4. **Major — Multi-Thread Resolution Precedence & `ai_safety_acknowledgments` Identity Mismatch Across Sign-In (`§3`, `§5`, `§7`, lines 140–142, 190, 219)**
   - `GET /api/concierge/thread` does not define precedence if a user already has an authenticated `ai_threads` row *and* an unclaimed `ensu_ai_anon` thread.
   - Binding PDF acknowledgment validation to `(actorType, actorIdOrHash)` breaks if an anonymous traveler acknowledges a caution (`actorType = 'anonymous'`) and then signs in (`claim_for_user`), querying PDF export as `'traveler'`.
   - **Recommendation:** Define deterministic thread precedence in `GET /api/concierge/thread`, and validate `ai_safety_acknowledgments` by RLS-enforced `threadId` ownership + `(planHash, plannerRevision, warningCode, safetyStatusSnapshot, safetyRecordVersion, safetyVerifiedAt)` rather than static `actorType`/`actorIdOrHash`.

5. **Major — Unspecified Async Compaction Execution Boundary & Context-Overflow Fallback (`§4`, lines 148–151)**
   - Rolling compaction does not specify whether it runs in-process (`waitUntil` / unawaited promise in `apps/web`) or as a durable `apps/worker` job, nor does it define a deterministic trimming order if fixed context components exceed a smaller provider's token budget.
   - **Recommendation:** Assign compaction explicitly to `apps/worker` and specify a deterministic trimming order.

6. **Nit — Unbounded Anonymous Thread Creation on `GET /api/concierge/thread` (lines 140–142, 311)**
   - Rate-limit new anonymous thread creation on `GET /api/concierge/thread` and set a baseline purge/archival window once legal sign-off is obtained.

7. **Nit — CUJ 1 Cross-Device Sign-In Ordering (lines 57–59)**
   - Clarify that the traveler signs in on the original device (triggering `claim_for_user` via `ensu_ai_anon`) before recovering the session on the second device.

---

## Structural Reviewer (`egm-structural`)

1. **Major — Unlinked `"Rejected by author:"` Attributions (`## Alternatives Considered`, lines 271, 283, 289)**
   - `feature-spec-standard.md` forbids attributing rejections to a maintainer/author without linking an issue, discussion, or PR. Remove `"Rejected by author:"` or link the governing decision record.

2. **Major — Missing Dedicated `## Risks & Mitigations` Section (`lines 1–352`)**
   - `feature-spec-standard.md` requires a dedicated **Risks & Limits / Risks & Mitigations** section; currently risks and limits are distributed across `## Open Questions` and `## Non-Functional Requirements`.

3. **Nit — List Nesting Error in `§5` (lines 177–181)**
   - Lines 178–181 are indented at the same 12-space level as parent line 177 instead of 16 spaces.

4. **Nit — Missing Blank Lines Under NFR `###` Headings & Unlinked References (lines 17, 235, 261, 307–350)**
   - Add a blank line after each `###` subheading under `## Non-Functional Requirements`, and link/cite the Product Brief, Verification Plan, and Step 5 references.

---

## Style Reviewer (`egm-style`)

1. **Major — Contradictory Uncalibrated Claims vs. Open Questions (`CALIBRATE`, lines 48–50 vs. 139, 209, 318)**
   - Open Questions 1 and 3 ask to verify `@tanstack/ai` stream hooks/events and `pgvector` index definitions, while Technical Plan §§3, 6 and Performance assert concrete symbols (`toServerSentEventsStream`, `RUN_FINISHED`, `ai_knowledge_chunks_embedding_hnsw_idx`). Mark as provisional or close the resolved Open Questions.

2. **Major — Uncalibrated Absolutes & Subjective Modifiers (lines 28–29, 277, 289)**
   - Replace `"cleanly"`, `"guarantee"`, `"instant"`, and `"work end-to-end"` with concrete, verifiable descriptions (`"continue without HTTP 400 truncation errors"`, `"provide deterministic preference capture and direct Back/Edit navigation"`, `"enforces current database safety checks at render time"`, `"persist across page reloads and authenticated cross-device sessions"`).

3. **Major — Overly Dense Run-On Sentences Reducing Scannability (lines 227, 232, 311, 326, 348)**
   - Split 85–140 word bullets into short, single-claim bullets or sub-clauses, and clarify ambiguous phrasing on line 348 (`"omitting or keeping Guided planner functionality inactive..."`).

4. **Nit — Synonym & Structural Redundancy (lines 13, 28, 118, 271, 283, 289)**
   - Remove `"complete"` before `"full-turn"` / `"Durable"`, and remove inconsistent `"Rejected by author:"` prefixes.

5. **Nit — Buzzword & Speculative Hedging (`DROP` / `CALIBRATE`, lines 330, 340)**
   - Replace `"Integration/chaos tests"` with `"Fault-injection integration tests"`, and either decide or drop `"(plus canonical redirect checks if legacy /en URLs are supported)"`.
