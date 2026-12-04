# AI Concierge v8 — Pre-Implementation Reconciliation & Readiness Report

*   **Date:** 2026-12-04
*   **Target Spec:** [ai-concierge-dual-mode-travel-planner-8.md](file:///D:/Website/Projects/EncounterSumatra/platform-ensu/docs/designs/ai-concierge-dual-mode-travel-planner-8.md) (byte-identical to [ai-concierge-dual-mode-travel-planner.md](file:///D:/Website/Projects/EncounterSumatra/platform-ensu/docs/designs/ai-concierge-dual-mode-travel-planner.md))
*   **Baseline:** [ai-concierge-dual-mode-travel-planner-7.md](file:///D:/Website/Projects/EncounterSumatra/platform-ensu/docs/designs/ai-concierge-dual-mode-travel-planner-7.md) (preserved unchanged alongside `-5.md`, `-6.md`, and `ai-concierge-v7-readiness.md`)

---

## 1. Implementation Readiness Decision

**Decision:** **`NOT READY FOR IMPLEMENTATION`**

*   **Technical Specification Status:** Reconciled across all v7 inconsistencies and all 5 v8 EGM review passes (`@tanstack/ai@1.8.0` Architecture B with `needsApproval` removed + `agentLoopStrategy`, deterministic JSON `approval_decision`, server-only `canonicalArgsJson`, split `decisionStatus`/`executionStatus`, `(0) ai_threads FOR UPDATE` lock order, `Admission Tx` + `RateLimitAdmissionReceipt` + `bookings.ai_approval_operation_id`, `ai_monthly_usage` + `ai_daily_usage` via `ai_usage_definer`, server-derived H-1 on `S - 1`, revision-bound acknowledgments, and fail-closed `ANON_AI_COOKIE_SECRET` + `timingSafeEqual`).
*   **Per-Phase Readiness:**
    *   **Phase 1 (Domain Ports, Constants, Policies & AI Router Isolation):** Technically ready for local mocked development/tests (requires zero live provider credentials).
    *   **Phase 2 (Database Schema, Migration `0009`, RLS & CI):** **Blocked** on Owner/Ops selection of `RoadRoutingProvider` Option A (API) vs. Option B (`curated_route_corridors`, Gate #4).
    *   **Phase 3 (Worker RAG Ingestion, Editorial Approval & Thread Compaction):** Technically defined; production Class 4 compaction blocked on ZDR/DPA approvals (Gates #1 & #2).
    *   **Phase 4 (Web Server Adapters, Approval Execution, Cookie Security & PDF):** **Blocked** on Class 4 ZDR/DPA sign-off (Gates #1 & #2) and Cloudflare Browser Run tier/budget/smoke test `T-PRB-02` (Gate #3).
    *   **Phase 5 (Frontend Dual-Mode UI & E2E):** Depends on Phases 1–4.

---

## 2. v7 Reconciliation & Key Corrections in v8

| Area | v7 Contradiction / Gap | v8 Correction |
| :--- | :--- | :--- |
| **TanStack AI 1.8.0 Interrupts** | Mixed native `RUN_FINISHED.outcome.type === 'interrupt'` (without `tanstack:interruptBinding`, becoming `unbound`) with `action: 'approval_decision'` and `useChat.cancelInterrupts()` + `setMessages()`. | Verified in `@tanstack/ai-client@1.2.1` (`interrupt-manager.js`, `chat-client.js`) & `tools-registry.ts`: selected **Architecture B (Application-Owned)**. Removed `needsApproval: true`, updated `outputSchema`s, added `agentLoopStrategy` + `onRunFinished` guard, emitted `CUSTOM('ensu:approval_requested')` (scrubbed `displaySummary`, zero `canonicalArgs`), made `approval_decision` return `200 application/json`, and eliminated `cancelInterrupts()`/`resolveInterrupts()`. |
| **Canonical Args Security** | `ApprovalOperationDto.canonicalArgs` and SSE metadata exposed canonical booking args to the browser. | Removed `canonicalArgs` from all browser DTOs, SSE events, logs, and telemetry; replaced with allowlisted server-generated `displaySummary`. Server executes only `ai_approval_operations.canonicalArgsJson`. |
| **Approval State & `G+1..G+5`** | Single `status` field overloaded decision + execution; `leaseGeneration - approvalOp.leaseGeneration <= 3` arithmetic was ambiguous. | Split into `decisionStatus` (`pending \| approved \| rejected \| expired`) and `executionStatus` (`not_started \| running \| retryable_failed \| completed \| terminal_failed`) + persisted `recoveryAttemptCount` (`MAX_APPROVAL_RECOVERY_RETRIES = 3`). `approvalOp.expiresAt` expires only `decisionStatus === 'pending'`. |
| **Booking Rate Limit & Idempotency** | `createBookingRequestCore` called `consumePgRateLimitTx` inside the same `tx` as `bookings` insert; `bookings` lacked `aiApprovalOperationId`; `INTERNAL_ERROR` wasn't split. | Added committed `Admission Tx` (`rateLimitAdmittedAt` + `RateLimitAdmissionReceipt`) wrapped in `Tx 3`, separated `BOOKING_EVALUATION_INCOMPLETE` (`terminal_failed`, no retry loop), and added `bookings.ai_approval_operation_id` (`UNIQUE WHERE NOT NULL`). |
| **Thread-Level Concurrency** | Lock order started at `user` row (`FOR UPDATE`), which did not serialize concurrent requests with different new `turnId`s. | Prepended `(0) ai_threads WHERE id = $threadId FOR UPDATE` across `Tx 1`, `Admission Tx`, `Tx 2`, `Tx 3`, `thread/claim`, and turn-init; enforced `409 THREAD_TURN_IN_PROGRESS` while allowing new `Chat` turns during pending approvals. |
| **Safety H-1 & Ack Binding** | Accepted `hasPadangHMinus1Buffer === true` and `serviceDate <= S - 1`; `getActiveAcknowledgments` omitted `plannerRevision`; `ON DELETE RESTRICT` conflicted with retention. | Removed `hasPadangHMinus1Buffer` trust completely; enforced `serviceDate === subtractDaysWib(S, 1)` in `Asia/Jakarta`; added `plannerRevision` to `getActiveAcknowledgments`; defined `PATCH /api/concierge/planner-state` `acknowledgment` write path and canonical sorted-key `computePlanHash`. |
| **RLS Type Bug (`::uuid`)** | v7 `traveler_claim_anon` cast `app.current_user_id` to `::uuid`, whereas `ai_threads.user_id` is `TEXT`. | Verified in `packages/db/src/schema/ai.ts:49` and `0004_rls_remaining_tables.sql:64`; removed `::uuid` cast. |
| **Cookie Security** | `getAnonCookieSecret()` fell back to `BETTER_AUTH_SECRET` / `'dev-anon-ai-secret'`, and `verifyVisitorToken` used `===`. | Enforced eager startup check (`ANON_AI_COOKIE_SECRET >= 32` bytes in `production`/`preview` or `NODE_ENV=production`), `crypto.timingSafeEqual` with `/^[0-9a-f]{64}$/i` + length guard, `visitorSessionHash = sha256Hex(visitorId)`, and `Origin` check. |
| **Privacy & Class 4 Enforcement** | Pre-approval production behavior and `preview`/payload classification rules were under-specified. | Added Class 1–5 matrix, deterministic `classifyAiPayloadDataClass` rules, and fail-closed `503 PERSONALIZED_AI_UNAVAILABLE` for Class 4 in pre-approval `production` while keeping stateless public `Chat` (Classes 1–3) and local `Guided` editing available. |
| **Cloudflare PDF Metering** | `ai_daily_usage` alone could not atomically guard a Paid monthly cap; `rate_limit_buckets` RLS blocked global account keys; endpoint path `/browser-run/pdf` vs `/browser-rendering/pdf` open. | Added `ai_monthly_usage` + `ai_usage_definer` `SECURITY DEFINER` RPCs for `cf_pdf_account_rate` and atomic ms reservation/settlement (`AbortSignal.timeout(25000)`, `?cacheTTL=0`, `X-Browser-Ms-Used`, circuit breaker), plus blocking `T-PRB-02` smoke-test gate. |

---

## 3. Five-Perspective EGM Review Matrix (v8) & Unresolved Disagreements

| Perspective | Initial v8 Findings | Reconciled in Final v8? | Remaining Technical Blockers |
| :--- | :--- | :--- | :--- |
| **Zoom Out** (`7478650f`) | 2 Blockers (`Class 4 deadlock`, `ai_threads lock`), 4 Majors (`SSE approval_decision`, `G+1..G+5`, `monthly cap`, `ack over-invalidation`), 3 Minors | All technical findings reconciled (`application/json` `approval_decision`, `(0) ai_threads FOR UPDATE`, `ai_monthly_usage`, `timingSafeEqual` length guard, `S - 1` H-1). 3 scope/simplification disagreements recorded below. | 0 technical (Gates #1–#4 remain open) |
| **Comprehension** (`bbde15ab`) | 5 Blockers, 5 Majors, 1 Minor | All reconciled: added Class 1–5 table, `AiOperationClass` & `CapabilityStatus` enums, lease TTL (`90s`), Retry button trigger, `visitorSessionHash` formula, ack write path, H-1/WIB/RAG/acronym glosses. | 0 |
| **Design Critic** (`31938f7d`) | 2 Blockers (`Tx 2/3 lock order`, `monthly cap`), 8 Majors | All reconciled: uniform `(0)->(1)->(2)->(3)` lock order, `terminal_failed` replay, `Admission Tx` in `Tx 3` + `RateLimitAdmissionReceipt`, `ai_monthly_usage`, `1 req / 20s` Free rate, `S - 1` H-1, canonical `computePlanHash`, `Origin` check, `timingSafeEqual` guard. | 0 |
| **Implementation Readiness** (`4dedc20c`) | 6 Blockers, 4 Majors | All reconciled: `agentLoopStrategy` + `onRunFinished` guard, `ApprovalOperationDto` interface, `decisionIdempotencyKey` on `approved`, `createBookingRequestCoreTx` split, `ai_monthly_usage` + `ai_usage_definer` RPCs, Class 1–5 matrix, `PATCH /planner-state` ack path, `ai_messages` columns/indexes. | 0 |
| **Codebase Details** (`f5e22d19`) | 2 Blockers (`needsApproval: true`, `outputSchema`), 4 Majors (`agentLoopStrategy`, `fetchClient` `turnId`/`action`, `NODE_ENV=production` guard, `nginx` routes), 1 Nit (`scrubJsonValue` on `displaySummary`) | All reconciled in v8 §2, §3, §6, §11, §12. | 0 |

### Unresolved Reviewer Disagreements (`egm-zoom-out` vs. Product/Owner Requirements)
1. **Guided+Plan+Free PDF Scope & Multi-Feature Bundle:** `egm-zoom-out` recommends splitting/deferring Guided+Plan and free PDFs; preserved per immutable product requirements (§3).
2. **`Tx 1` + `G+1..G+4` Lease Model vs. Single Execution Tx:** `egm-zoom-out` prefers eliminating `G+1..G+4` assistant leases for `approval_decision`; retained in v8 so `ai_messages` keeps a single unified turn/lease audit trail across `chat` and `approval_decision`, while adopting `egm-zoom-out`'s JSON response simplification.
3. **Two-Phase `X-Browser-Ms-Used` Metering vs. Simple Daily Count:** `egm-zoom-out` prefers a simple daily render count on Workers Paid; retained `ai_monthly_usage` + `X-Browser-Ms-Used` atomic reservation/settlement pending Owner/Ops/Finance decision in Gate #3.
4. **Acknowledgment `plannerRevision` Binding vs. Version-Only Binding:** `egm-zoom-out` prefers binding `ai_safety_acknowledgments` only to `(threadId, stopSlug, warningCode, safetyRecordVersion)`; retained `plannerRevision` + `planHash` binding per Part VI §14 requirement.

---

## 4. Open Owner Approval Register & Assumptions

*   **Remaining Assumptions:** Live model endpoints (`unknown` under `CapabilityStatus` until authorized `AI_LIVE_PROBE=1`), `pgvector` minor version (`hnsw.iterative_scan` not assumed), and `AI_PROVIDER_TOKEN_BUDGETS` estimates.
*   **Open Approvals (All Preserved Open):** (1) Alibaba `qwen3.7-flash` ZDR & DPA (or switch to `qwen3.8-flash`), (2) Xiaomi `mimo-v2.6-pro` billing/endpoint/retention/DPA, (3) Cloudflare Browser Run plan tier (Free vs Paid), monthly budget, Option A vs B concurrency, & synthetic smoke test `T-PRB-02`, (4) `RoadRoutingProvider` Option A vs Option B (**gates Phase 2 migration `0009`**), (5) operational quotas, token budgets, failover, `preview` profile, RAG TTLs, initial catalog/corridor/RAG datasets, and p95 SLOs, (6) retention/deletion windows (`ai_safety_acknowledgments` `ON DELETE RESTRICT` vs `ON DELETE SET NULL`).
