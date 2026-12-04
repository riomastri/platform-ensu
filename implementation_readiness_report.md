# Stage 9: Implementation Readiness Report (`DetailedRange`: lines 353–512)

* **Target:** `docs/designs/ai-concierge-dual-mode-travel-planner.md` (lines 353–512)
* **Standards:** `implementation-readiness-standard.md` (`egm-implementation-readiness`, `egm-codebase-details`), `style.md` (`egm-style`)

---

## Implementation Readiness Reviewer (`egm-implementation-readiness`)

**Verdict: Not Ready for Implementation (Fails Zero-Decision Rule & Phasing/File-Boundary Requirements)**

1. **Blocker — Unfinalized `*TBD Approval*` Quotas, Timeouts, Token Budgets, & Lease Windows (Files #2, #7, #8, #11, lines 392–394, 437, 445, 457, 463)**
   - Critical numeric thresholds, config/env key names, PDF byte/stop caps, RAG TTLs (`180d`/`30d`/`7d *TBD Approval*`), per-`AiProviderRoute` token budgets, `RATE_LIMIT_POLICIES` counts (`ai_pdf_*`), `ai_daily_usage` global circuit-breaker cap, and `$leaseWindow` / renewal interval are marked `*TBD Approval*` or omitted. Lock concrete default numbers and config/env key names before implementation.

2. **Blocker — Missing Classification Rule & Signature for `validateItineraryWithDb` (Files #5, #7, lines 409–410, 438)**
   - `tourist_destinations` and `experiences` lack a column/rule distinguishing ordinary `'caution'` from confirmation-required `'caution'`, and `validateItineraryWithDb` lacks exact input/output types and the H-1 buffer stop-sequence check algorithm.

3. **Blocker — Incomplete Column-Level Schemas & RPC Signatures (Files #4, #5, #6, lines 400–432)**
   - `touristDestinations`, `travelInterests`, `destinationInterests`, `experienceInterests`, `aiPlannerStates`, `aiSafetyAcknowledgments`, and `partsJson` omit exact column types, nullability, defaults, and constraints; `check_and_increment_ai_daily_usage` and `record_ai_daily_usage` omit SQL parameter lists and return schemas.

4. **Blocker — Missing API Request/Response Schemas, `planHash` Formula, `Guided` -> `Plan` Trigger, & Compaction Route (Files #10, #11, #12, lines 454–478)**
   - `GET /api/concierge/thread`, `PATCH /api/concierge/planner-state`, `POST /api/concierge`, and `POST /api/concierge/pdf` lack exact request/response schemas and error shapes; `planHash` canonical input formula is missing; `Guided` preference review -> `Plan` draft generation dispatch flow is unspecified; and async `summaryText` compaction trigger/route is missing.

5. **Blocker — Unspecified `safety_policy` Source Location & RAG Chunking Rules (File #9, line 449)**
   - `safety_policy` authoritative source location (DB table, markdown, or static config) and per-`sourceType` chunking/serialization rules for `sourceContentHash` are missing.

6. **Major — No Incremental Phasing / Buildable Checkpoints (Section 2, lines 353–509)**
   - Partition the 13 file groups into explicit incremental phases where each phase leaves the repository buildable and testable.

7. **Major — Non-Exact File Paths in Write Allowlist (File #13, lines 480, 485, 491)**
   - Replace generic labels (`Playwright E2E specs`, `(and privileged bootstrap SQL/script)`) with exact repository-relative file paths, and specify `.github/workflows/ci.yml` as Create.

8. **Nit — Unenumerated `TRAVEL_STYLE_KEYS` (Section 1 & File #1, lines 362, 387)**
   - List the exact `TRAVEL_STYLE_KEYS` enum values explicitly.

---

## Codebase Details Auditor (`egm-codebase-details`)

1. **Major — `concierge.ts` Still Queries/Writes `aiDailyUsage` Directly Under `FORCE ROW LEVEL SECURITY` (File #6 & #11, lines 432, 462–465)**
   - `apps/web/src/routes/api/concierge.ts` (lines 268–367, 731–754) currently reads and upserts `aiDailyUsage` directly under `{ actorRole: 'worker' }`. Switching `concierge.ts` to user/anonymous `withTenantContext` while enabling `FORCE ROW LEVEL SECURITY` on `ai_daily_usage` for `ai_usage_definer` only (no `app_runtime` policy) will fail at runtime unless `concierge.ts` and `concierge.test.ts` are updated to call the `SECURITY DEFINER` RPCs.

2. **Major — Missing `apps/worker/package.json` in Target Files for `rag-sync.test.ts` (File #13, lines 480–483, 506)**
   - `apps/worker/package.json` currently has no `"test"` script and no `"vitest"` devDependency; it must be added to Target Files so `bun run test` executes `apps/worker/src/jobs/rag-sync.test.ts`.

3. **Major — Missing SQL Signatures & Limit Logic for `ai_daily_usage` RPCs (File #6, line 432)**
   - `check_and_increment_ai_daily_usage` and `record_ai_daily_usage` omit SQL parameter lists, types, return schemas, and limit-enforcement logic.

4. **Major — Existing `aiToolAuditLogs` Pre-Insert in `concierge.ts` Not Removed/Updated (Files #10, #11, lines 454, 462–465)**
   - `apps/web/src/routes/api/concierge.ts` (lines 582–604) inserts into `aiToolAuditLogs` in a separate transaction before calling `createBookingRequestCore` (lines 619–628). Plan must explicitly update `concierge.ts` to remove the pre-insert and pass lease + `idempotencyKey` fields into `booking-request.server.ts`.

5. **Nit — Schema & Export Minor Gaps (Files #1, #4, #9, lines 362, 364, 387, 404, 449)**
   - File #1 does not list `TRAVEL_STYLE_KEYS` and `BudgetTierSchema`; `aiKnowledgeChunks` lacks an explicit unique constraint on `(locale, source_type, source_id, chunk_index)` needed for deterministic upserts; and `aiToolAuditLogs.resultScrubbedJson` omits nullability and `$type<...>()` shape.

*(Verified matching baselines: `packages/db/drizzle/meta/_journal.json` ends at `0008`, `packages/db/package.json` lacks `vitest`/`test`/`db:migrate:test`, `.github/workflows/ci.yml` does not exist, `aiThreads.locale` defaults to `'id'`, `itineraryProducts` matches restricted columns, and `$locale._public.tsx` line 247 renders `<ConciergeDrawer locale={safeLocale} />`.)*

---

## Style Reviewer (`egm-style`)

1. **Major — Run-On `ai.ts` Schema Block (File #4, line 404)**
   - ~230-word single bullet covering seven tables and two indexes; split into one sub-bullet per table.

2. **Major — Repeated RLS Predicate Strings & 175-Word `ai_usage_definer` Sentence (File #6, lines 419–432)**
   - Define shared actor predicate expressions once and reference them by name; break the `ai_usage_definer` bootstrap workflow into numbered steps.

3. **Major — Repeated 4-URL Test DB Rules Across Lines 484–491 & 506 (File #13, §3)**
   - State the four connection-variable contracts once in the numbered list and reference them concisely in CI and Verification Plan.

4. **Nit — Minor Wording & Precision Fixes (lines 374, 418, 444, 464, 506)**
   - Replace `"non-overridable hard limit"` -> `"hard limit"`, `"Valid single-command"` -> `"Single-command"`, `"exact same deterministic order"` -> `"same deterministic order"`, `"missing vars"` -> `"missing variables"`, and specify the bound in `"bounded fallback if response.body is null"`.
