# Stage 8: Intermediate Zoom Out Review Report

* **Target:** `docs/designs/ai-concierge-dual-mode-travel-planner.md` (lines 1–512)
* **Standard:** `zoom-out-standard.md`
* **Context:** `zoom_out_report.md` (Stage 5)

---

**Context Sufficiency:** PASS. The Overview, Problem (5 gaps), Goals, Non-Goals, and CUJs clearly define what is being built and why.

**Summary:** None of the 6 Stage 5 findings have been simplified in the current document; in addition, subsequent Critic/Comprehension hardening has further deepened the implementation weeds around `ai_messages` fencing/sequence allocation, `ai_usage_definer` bootstrap, `ai_safety_acknowledgments` immutability, and the 4-URL test-DB provisioning harness.

### 1. [Major] Over-Engineered Turn Persistence, Fenced Leases, and Dual Storage Model (Deepened by Critic Hardening)
* **Affected Scope:** Technical Plan §3 (lines 118–143), §8 (line 229), Reliability & Resilience (line 326), and Detailed Implementation Plan §2 Files #4, #10, #11, #13 (lines 404, 454, 462–465, 497–498).
* **Simplicity Rationale:** The design builds a distributed-systems-grade fenced-lease protocol inside PostgreSQL (`leaseOwnerToken`, `leaseGeneration` bigint fencing token, `leaseExpiresAt`, `nextSequenceOrder` atomic allocator, `payloadSha256` mismatch checks, two partial unique indexes, deterministic two-row `FOR UPDATE` lock ordering, and `clock_timestamp()` post-lock expiry checks) for a single-user chat drawer.
  * `ai_messages` already introduces `partsJson` ("storing ordered scrubbed text blocks, tool-call invocations, and tool results", line 122), yet the design simultaneously maintains a multi-row `sequenceOrder` + `nextSequenceOrder` allocator across `assistant` and `tool` rows with per-event transactions during SSE streaming. Storing one `user` row and one `assistant` row (with `partsJson` for ordered tool calls/results) per turn, guarded by a simple unique `(thread_id, turn_id, role)` constraint and an `AbortController` + terminal upsert on stream completion, eliminates `sequenceOrder`, `nextSequenceOrder`, the second partial unique index, and the per-event sequence allocator.
  * Booking side-effect idempotency (`create_booking_request`) only needs `ai_tool_audit_logs.idempotencyKey` (`INSERT ... ON CONFLICT DO NOTHING` + `SELECT ... FOR UPDATE`), not cross-table fenced-lease revalidation on `ai_messages`.

### 2. [Major] Over-Engineered `ai_usage_definer` Role & `SECURITY DEFINER` RPC Machinery for a Simple Daily Counter
* **Affected Scope:** Technical Plan §5 (lines 173–181), §8 (line 227), Security & Privacy (line 308), and Detailed Implementation Plan §2 File #6 (line 432) & File #13 (lines 486–494).
* **Simplicity Rationale:** Incrementing a global daily PDF/LLM circuit-breaker counter in `ai_daily_usage` currently requires a dedicated `NOLOGIN` PostgreSQL role (`ai_usage_definer`), an out-of-band superuser bootstrap script outside Drizzle migrations (because `app_migrator` has `NOCREATEROLE`), custom `SECURITY DEFINER` RPCs with manual `search_path` hardening, 3 separate RLS policies scoped to `(now() AT TIME ZONE 'UTC')::date`, and schema privilege revocations.
  * As noted in the document itself (line 171) and verified in the codebase (`packages/domain/src/rate-limit/index.ts`), `rate_limit_buckets` already has `rate_limit_buckets_app_actors_all` permitting `anonymous` and `traveler` roles directly under `app_runtime`. A global circuit-breaker counter contains no user PII or tenant data; reusing `rate_limit_buckets` with a global key (or a standard atomic `INSERT ... ON CONFLICT DO UPDATE` without a custom owner role and out-of-band superuser bootstrap) solves the problem with far less operational and migration complexity.

### 3. [Major] Speculative Trigger-Managed Safety Versioning & Immutable `ai_safety_acknowledgments` Table
* **Affected Scope:** Technical Plan §5 (lines 185–190), §7 (line 219), §8 (line 232), Security & Privacy (line 311), and Detailed Implementation Plan §2 File #6 (lines 417, 419, 423–430).
* **Simplicity Rationale:** The design adds a PostgreSQL `BEFORE INSERT OR UPDATE` trigger (`manage_safety_record_version()`) on `tourist_destinations` and `experiences`, `safetyRecordVersion` columns, a separate immutable `ai_safety_acknowledgments` table with 6 single-command RLS policies, and `ON DELETE RESTRICT` on `thread_id` (plus removing `DELETE` policies on `ai_threads` so users cannot delete their own threads).
  * Because `POST /api/concierge/pdf` already **reruns `validateItineraryWithDb` immediately before rendering**, storing acknowledged warning codes + `planHash` / `safetyVerifiedAt` on `ai_planner_states` and re-validating before PDF export provides the same safety gate without DB triggers, 6 extra RLS policies, or blocking thread deletion. Moreover, Security & Privacy (line 311) explicitly notes that retention/deletion policies still *"require explicit product/legal approval before implementation"*, confirming that immutable `ON DELETE RESTRICT` retention machinery is premature/YAGNI.

### 4. [Major] Severe Altitude Drops (Implementation Weeds) Throughout High-Level Architecture
* **Affected Scope:** Technical Plan §§3, 5, 6 (lines 121–139, 162–190, 200–207) and Detailed Implementation Plan §2 Files #6, #11, #13 (lines 413–433, 462–466, 483–500).
* **Simplicity Rationale:** The document drops into low-level implementation details instead of staying at architectural interfaces and data flows: verbatim SQL `CREATE POLICY` predicates, `NULLIF(current_setting(...), '')` expressions, PL/pgSQL trigger assignments (`NEW.safety_record_version := ...`), `clock_timestamp()` vs. `now()` lock-wait nuances, `proowner = 'ai_usage_definer'::regrole` and `has_schema_privilege(...)` assertions, `SET search_path = pg_catalog, public, pg_temp`, 4-URL test-DB provisioning steps, and exact package versions (`"vitest": "^5.1.2"`). These belong in migration SQL, test harnesses, and implementation PRs, not a high-level design doc.

### 5. [Major] Over-Engineered 4-Connection-URL Test Infrastructure Bundled into Feature Design
* **Affected Scope:** Open Questions (lines 46–51) and Detailed Implementation Plan §2 File #13 (lines 480–500).
* **Simplicity Rationale:** Adding `vitest` to `packages/db`, creating `drizzle.test.config.ts`, modifying `.github/workflows/ci.yml`, and designing a 4-connection-URL (`TEST_PROVISION_DATABASE_URL`, `TEST_ADMIN_DATABASE_URL`, `TEST_DRIZZLE_MIGRATION_DATABASE_URL`, `TEST_DATABASE_URL`) 7-step provisioning harness in `setup-test-db.ts` is general repository test infrastructure rather than AI Concierge feature architecture—and much of its complexity (superuser `OWNER TO ai_usage_definer` bootstrap, 15+ lease-race/post-wait `clock_timestamp()` tests) exists only to test the over-engineered machinery in Findings 1–3. Additionally, Open Questions 1–3 still ask to verify existing files before specifying the Technical Plan, even though the Technical Plan already prescribes exact implementation APIs.

### 6. [Nit] Premature Streaming Optimization in `cloudflare-pdf`
* **Affected Scope:** Technical Plan §7 (line 216) and Detailed Implementation Plan §2 File #8 (line 444).
* **Simplicity Rationale:** `packages/integrations/src/cloudflare-pdf/index.ts` already provides a clean 48-line `renderPdfViaCloudflareBrowserRun` returning `Uint8Array`. Adding `AbortSignal.timeout` to the existing function is warranted, but introducing a separate `streamPdfViaCloudflareBrowserRun` with a `ReadableStream` pass-through + `Uint8Array` fallback for small A4 itinerary PDFs (without proven memory pressure and before Open Question 2 has verified Cloudflare Browser Run's streaming behavior) is premature optimization.

### 7. [Nit] Subpath Export Ceremony for 3 Static RAG TTL Constants
* **Affected Scope:** Detailed Implementation Plan §2 File #2 (lines 389–395).
* **Simplicity Rationale:** Creating `packages/domain/src/ai-guardrails/rag-freshness.server.ts` plus a dedicated `./ai-guardrails/rag-freshness` subpath export in `packages/domain/package.json` solely to hold 3 static TTL numbers (`180d`, `30d`, `7d`) adds package-boundary ceremony when `rag-retrieval.ts` already lives in `packages/domain/src/ai-guardrails/`.
