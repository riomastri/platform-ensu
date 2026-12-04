# AI Concierge v7 — Pre-Implementation Reconciliation & Readiness Report

*   **Date:** 2026-12-03
*   **Target Spec:** [ai-concierge-dual-mode-travel-planner-7.md](file:///D:/Website/Projects/EncounterSumatra/platform-ensu/docs/designs/ai-concierge-dual-mode-travel-planner-7.md) (byte-identical to [ai-concierge-dual-mode-travel-planner.md](file:///D:/Website/Projects/EncounterSumatra/platform-ensu/docs/designs/ai-concierge-dual-mode-travel-planner.md))
*   **Baseline:** [ai-concierge-dual-mode-travel-planner-6.md](file:///D:/Website/Projects/EncounterSumatra/platform-ensu/docs/designs/ai-concierge-dual-mode-travel-planner-6.md) (preserved unchanged alongside `-5.md`)

---

## 1. Implementation Readiness Decision

**Decision:** **`NOT READY FOR IMPLEMENTATION`** (pending Owner/Ops/Editorial/Safety/Product/Legal approvals and authorized `AI_LIVE_PROBE=1` verification).

**Evidence-Based Rationale:**
*   **Technical Specification Status:** All technical contradictions between v6 and the `platform-ensu` codebase (`@tanstack/ai@1.8.0` interrupt contract, Tx 1/Tx 2/Tx 3 atomicity, `openrouter/free` semantic classification & pre-flush `response.model` validation, zero-write `GET /api/concierge/thread`, `generateItineraryPdfDef.outputSchema`, `withTenantContext` `visitorSessionHash`, `FORCE ROW LEVEL SECURITY` on `ai_usage_definer`, `ConciergeDrawer`/`ApprovalInterruptCard` sync, and route-specific `deploy/nginx/ensu.conf`) are reconciled in the self-contained v7 specification.
*   **Blocking Non-Technical & External Gates:** Production ZDR/DPA coverage for Alibaba `qwen3.7-flash` (ZDR docs list `qwen3.8-flash+`) and Xiaomi `mimo-v2.6-pro` remain unapproved for Class 4 traveler data; Road-Routing Option A vs. Option B gates Phase 2 migration `0009`; Cloudflare Browser Run plan tier (Workers Free `1 req / 10s` vs. Workers Paid `30 req/s`) gates PDF concurrency; and live model endpoints remain unprobed (`unknown` under `CapabilityStatus`) until authorized `AI_LIVE_PROBE=1` execution.

---

## 2. v6 Contradictions Found & v7 Corrections

| ID | v6 Contradiction / Gap | v7 Correction |
| :--- | :--- | :--- |
| **A** | v6 claimed `RUN_FINISHED` (`finishReason: 'interrupt'`) and didn't reconcile `useChat.resolveInterrupts()` vs `action: 'approval_decision'`. | Verified in `@tanstack/ai@1.8.0` & `@ag-ui/core@1.0.0`: `finishReason` is `'stop' \| 'length' \| 'content_filter' \| 'tool_calls' \| null`, and interrupts use `outcome.type === 'interrupt'`. `ConciergeDrawer` bypasses `resolveInterrupts()`, renders `ApprovalInterruptCard` from `pendingApprovalOperations`, submits `POST /api/concierge` (`action: 'approval_decision'`), and syncs via `cancelInterrupts()` + `setMessages(toUiMessages(...))`. |
| **B** | v6 mixed top-level approval fields with nested `approvalContinuation`, lacked `Tx 2` atomicity for `createBookingRequestCore` + audit + `resultingAuditLogId` + `G+1`, and omitted `request_human_assistance` / `RATE_LIMITED` / anonymous `AUTH_REQUIRED` handling. | Unified on nested `approvalContinuation`, added `createBookingRequestCoreTx` + `request_human_assistance` dispatch inside atomic Tx 2, classified `RATE_LIMITED`/`INTERNAL_ERROR` as Tx 2 rollback + Tx 3 fence (`<= 3` recovery retries `G+1..G+4`), gated `create_booking_request` on `authUserId !== null` pre-interrupt, and updated rejection `G.partsJson` + `TOOL_CALL_RESULT`. |
| **C** | v6 gated `openrouter/free` on `tools.length === 0`, risking fallback after capability stripping; streaming `503` pre-flush conflicted with `RUN_STARTED`. | Added pre-stripping `AiOperationClass` (`pure_conversational_chat` & `thread_compaction` only) and specified `wrapFetch` raw SSE `model` validation + pre-flush buffering before `RUN_STARTED`. |
| **D** | v6 assumed Alibaba SG workspace ZDR could cover `qwen3.7-flash` and left Xiaomi retention open. | Verified Alibaba ZDR lists `qwen3.8-flash+`; marked Class 4 data on `qwen3.7-flash` and `mimo-v2.6-pro` unavailable/blocked until Owner/Legal/Ops confirm model-specific ZDR & DPA. |
| **E** | v6 cited `10 req/s` Workers Paid `/pdf` and fixed `concurrency = 3` without Free-tier alignment or deployment-overlap caveats. | Verified `[2026-12-03]` limits (`1 req / 10s` Free, `30 req/s` Paid), parameterized `CONCIERGE_PDF_MAX_CONCURRENT_RENDERS` (`1` Free / `3` Paid), retained bounded `arrayBuffer()` fallback, and documented single-unit `ensu-web.service` vs Option B `pdf_concurrency_leases`. |
| **F** | v6 claimed `GET /api/concierge/thread` was zero-write while mentioning `RATE_LIMIT_POLICIES` (`consumePgRateLimitTx` writes to `rate_limit_buckets`). | Removed `consumePgRateLimitTx` from `GET /api/concierge/thread` and protected it with non-mutating Nginx `limit_req zone=ensu_concierge_read`. |
| **G** | v6 set `candidatePoolCapped` on `500` rows without proving `> 500` existed. | Stage 2 CTE uses `LIMIT 501`, retains `500`, and sets `candidatePoolCapped = (rows.length > 500)`. |
| **H** | v6 left `generate_itinerary_pdf` tool vs direct UI export ambiguous, and `outputSchema` rejected `TRIGGER_FREE_PDF_EXPORT`. | Clarified direct UI `POST /api/concierge/pdf` vs explicit-request `generate_itinerary_pdf` tool, and updated `generateItineraryPdfDef.outputSchema` to a discriminated union. |
| **I** | v6 Phase 4 applied `proxy_buffering off` across all 5 concierge routes in `deploy/nginx/ensu.conf`. | Applied `proxy_buffering off` strictly to SSE `location = /api/concierge`; kept `proxy_buffering on` for `/thread`, `/thread/claim`, `/planner-state`, and `/pdf`. |

---

## 3. External & Repository Facts Verified

*   **External Docs `[Verified 2026-12-03]`:** Cloudflare Browser Run (Workers Free `1 req / 10s`, `10 min/day`, `3` concurrent, `1 new/20s`; Workers Paid `30 req/s`, duration-billed, `200` concurrent, `3 new/s`); Alibaba Model Studio SG (`qwen-flash` ZDR from `qwen3.8-flash`, 30d default retention, zero training); Xiaomi MiMo (`api.xiaomimimo.com/v1` vs `token-plan-sgp.xiaomimimo.com/v1`, Data Processor, no verified ZDR/DPA); OpenRouter (`openrouter/free` returns `response.model`).
*   **Repository `[Verified]`:** `@tanstack/ai@1.8.0`, `@tanstack/ai-react@1.1.1`, `@tanstack/ai-client@1.2.1`, `@tanstack/ai-openai@1.2.0`, `@tanstack/openai-base@1.1.0`, `@ag-ui/core@1.0.0`, `packages/domain/src/rate-limit/index.ts` (`consumePgRateLimitTx` writes), `apps/web/src/server/booking-request.server.ts`, `packages/domain/src/ai-guardrails/tools-registry.ts`, `packages/db/src/index.ts`, `packages/db/drizzle/0004_rls_remaining_tables.sql`, `deploy/nginx/ensu.conf`, `deploy/systemd/ensu-web.service`.

---

## 4. Five-Perspective EGM Review Matrix & Unresolved Disagreements

| Perspective | Initial v7 Findings | Reconciliation Performed | Remaining Blockers | Remaining Majors | Remaining Minors / Nits |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Zoom Out** | 1 Blocker, 5 Majors, 3 Minors | Inlined all v6 sections to make v7 self-contained (Blocker #1 resolved). | 0 | 5 *(Unresolved Architectural Disagreements — see below)* | 0 *(resolved via self-contained inline + Nginx/PDF tiering)* |
| **Comprehension** | 1 Blocker, 6 Majors, 2 Minors, 1 Nit | Inlined all 17 v6 sections, added Data Classification table (Classes 1–5), lease model (`G`, `G+1`), anonymous cookie/claim flow, `CONCIERGE_PDF_MAX_INSTANCES` vs `MAX_CONCURRENT_RENDERS`, `AiOperationClass` mapping, domain glossary, and `RPD` expansion. | 0 | 0 | 0 |
| **Design Critic** | 0 Blockers, 5 Majors, 3 Minors, 1 Nit | Added `anonymous` + `traveler_claim_anon` + `ai_usage_definer_rw` RLS policies, Tx 2 `request_human_assistance` + `RATE_LIMITED` + pre-interrupt `AUTH_REQUIRED`, `wrapFetch` pre-flush SSE `model` check, Free-tier PDF concurrency `1`, env cutover, rejection `G.partsJson`, `GET` `?threadId` + cookie, `expectedRevision: 0` creation, and `G+1..G+4` retry clarity. | 0 | 0 | 0 |
| **Implementation Readiness** | 4 Blockers, 4 Majors, 5 Minors, 1 Nit | Inlined schemas, RLS, RPCs, DTOs, config constants, `RoadRoutingProvider`/`SafetyDataProvider`, `bootstrap-ai-usage-role.sql` ordering, `toUiMessages`, `ConciergeDrawer` sync, `ci.yml` PostGIS+pgvector image, and `validateItineraryWithDb` ownership. *(Owner gates remain open in Register §5.)* | 0 technical *(Owner gates tracked in §5)* | 0 | 0 |
| **Codebase Details** | 0 Blockers, 5 Majors, 3 Minors, 1 Nit | Updated `generateItineraryPdfDef.outputSchema`, `RATE_LIMITED`/`INTERNAL_ERROR` Tx 2 rollback, `request_human_assistance` Tx 2 branch, `ConciergeDrawer`/`ApprovalInterruptCard` single-source sync, `visitorSessionHash` in `TenantContext`, `mapCompanionToPaxProfile`, `/etc/ensu/ensu.env` cutover, `action` pre-branching, and exported `ORANGUTAN_BIOSECURITY_PROTOCOL`. | 0 | 0 | 0 |

### Unresolved Reviewer Disagreements (`egm-zoom-out` vs. Product/Owner Requirements)
`egm-zoom-out` raised 5 architectural simplification objections that conflict with explicit non-negotiable product/owner requirements and are therefore **recorded as unresolved disagreements** (not silently suppressed or adopted):
1. **Guided+Plan+Free PDF Scope (`ED-02`/`ED-08`/`NG5`):** `egm-zoom-out` recommends deferring Guided+Plan and free PDFs; preserved per non-negotiable product architecture (with Ready-Made paid catalog kept separate).
2. **Tx 1 + Tx 2 Split vs Single Tx:** `egm-zoom-out` prefers collapsing Tx 1 and Tx 2 into one transaction; Tx 1 + Tx 2 is retained for deterministic crash recovery after approval commit without re-running the LLM.
3. **Async `ai-thread-compact` Worker:** `egm-zoom-out` recommends deferring worker compaction; retained to prevent context loss in long sessions (`> 30` messages / `24,000` chars).
4. **Dev `openrouter/free` & Prod `mimo-v2.6-pro`:** `egm-zoom-out` recommends dropping `openrouter/free` SSE interception and deferring `mimo-v2.6-pro`; both are mandatory project-owner provider requirements.
5. **5-Table Destination/Interest Schema:** `egm-zoom-out` prefers extending `regions` + `text[]`; normalized `tourist_destinations` + `travel_interests` is retained to separate administrative `kabupaten`/`kota` from tourist attractions and taxonomies.

---

## 5. Remaining Assumptions, Owner Approvals & Risks

*   **Remaining Assumptions:** Live model capabilities (`unknown` until `AI_LIVE_PROBE=1`), `pgvector` minor version (`hnsw.iterative_scan` not assumed), and `AI_PROVIDER_TOKEN_BUDGETS` estimates.
*   **Open Owner Approval Register (All Kept Explicitly Open):**
    1. `RoadRoutingProvider` Option A (API) vs. Option B (`curated_route_corridors` — gates Phase 2 migration `0009`).
    2. Cloudflare Browser Run account plan (Workers Free vs. Paid) and PDF caps/timeouts.
    3. Global PDF concurrency and deployment model (Option A single-unit vs. Option B DB leases).
    4. Provider token budgets and operational rate limits.
    5. Alibaba workspace ID, Singapore endpoint, and `qwen3.7-flash` model-specific ZDR & DPA eligibility.
    6. Xiaomi MiMo billing plan, Singapore endpoint, retention, and DPA.
    7. Production failover policy (5-gate same-env).
    8. Preview deployment profile (`APP_DEPLOYMENT_ENVIRONMENT=preview`).
    9. LLM, `@cf/baai/bge-m3` embedding, and Browser Run PDF budgets.
    10. Anonymous and authenticated retention/deletion windows.
    11. Safety and editorial freshness TTLs (`180d` / `30d` / `7d`).
    12. Initial `tourist_destinations` catalog, `travel_interests` taxonomy, `curated_route_corridors` data, and approved RAG content.
    13. Production p95 latency SLOs (`< 150 ms` state/catalog, `< 200 ms` RAG).
*   **Remaining Risks:** Model-specific ZDR gap for `qwen3.7-flash` blocks Class 4 production data until resolved; Workers Free PDF `1 req / 10s` rate limit can cause `429` under concurrent public traffic if not upgraded to Workers Paid.
