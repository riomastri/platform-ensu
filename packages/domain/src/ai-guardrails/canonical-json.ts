import { createHash } from 'node:crypto'
import {
  CANONICAL_JSON_VERSION,
  CanonicalJsonError,
  canonicalJsonV1,
} from '@encounter/shared'

export { CANONICAL_JSON_VERSION, CanonicalJsonError, canonicalJsonV1 }

export function sha256HexFromUtf8(input: string): string {
  return createHash('sha256').update(Buffer.from(input, 'utf8')).digest('hex')
}

export function sha256CanonicalJsonV1(value: unknown): string {
  return sha256HexFromUtf8(canonicalJsonV1(value))
}

/**
 * 1. ai_messages.payload_sha256 (§13.1)
 */
export function computeAiMessagePayloadSha256(input: {
  action: string
  threadId?: string | null
  turnId: string
  message?: string | null
}): string {
  return sha256CanonicalJsonV1({
    action: input.action,
    threadId: input.threadId ?? null,
    turnId: input.turnId,
    message: input.message ?? null,
  })
}

/**
 * 2. ai_approval_attempts.request_hash (§13.1)
 */
export function computeApprovalAttemptRequestHash(input: {
  approvalOperationId: string
  decision: 'approve' | 'reject' | 'retry'
}): string {
  return sha256CanonicalJsonV1({
    approvalOperationId: input.approvalOperationId,
    decision: input.decision,
  })
}

/**
 * 3. ai_escalation_confirmation_attempts.request_hash (§13.1)
 */
export function computeEscalationConfirmationAttemptRequestHash(input: {
  confirmationId: string
  decision: 'confirm' | 'cancel'
}): string {
  return sha256CanonicalJsonV1({
    confirmationId: input.confirmationId,
    decision: input.decision,
  })
}

/**
 * 4. ai_escalations.request_hash (§13.1)
 */
export function computeEscalationFallbackRequestHash(input: {
  threadId?: string | null
  category: 'CUSTOM_COMPLEX' | 'SAFETY' | 'DISPUTE' | 'PAYMENT_HELP'
  summary: string
}): string {
  return sha256CanonicalJsonV1({
    threadId: input.threadId ?? null,
    category: input.category,
    summary: input.summary,
  })
}

/**
 * 5. ai_pdf_reservations.request_fingerprint (§13.1)
 */
export function computePdfReservationRequestFingerprint(input: {
  threadId: string
  planRevision: number
  planHash: string
}): string {
  return sha256CanonicalJsonV1({
    threadId: input.threadId,
    planRevision: input.planRevision,
    planHash: input.planHash,
  })
}
