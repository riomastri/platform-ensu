import type { CheckoutChannel } from '@encounter/domain/payments'

export interface WebhookHeaders {
  'client-id'?: string
  'request-id'?: string
  'request-timestamp'?: string
  signature?: string
  [key: string]: string | undefined
}

export interface CreateHostedCheckoutInput {
  orderId: string
  kind: 'booking' | 'itinerary'
  amountIdr: bigint
  allowedChannels: CheckoutChannel[]
  splitFixTarget?: {
    accountId: string
    amountIdr: bigint
  }
  holdSettlement?: boolean
  subAccountProfileId?: string
  idempotencyKey: string
  customerName?: string
  customerEmail?: string
  callbackUrl?: string
}

export interface CreateHostedCheckoutResult {
  checkoutUrl: string
  gatewayReference: string
  checkoutToken?: string
  checkoutExpiresAt?: Date
  splitModeApplied: 'FIX' | 'SUB_ACCOUNT_V2' | 'NONE'
}

export interface VerifyWebhookInput {
  rawBody: string
  headers: WebhookHeaders
}

export interface VerifiedWebhookEvent {
  valid: boolean
  reason?: string
  clientId?: string
  requestId?: string
  requestTimestamp?: string
  orderId?: string
  amountIdr?: bigint
  providerAmount?: number
  currency?: string
  paymentStatus?: 'SUCCESS' | 'FAILED' | 'PENDING'
  paymentChannel?: string
  splitSettlementStatus?:
    'NOT_APPLICABLE' | 'APPLIED' | 'FALLBACK_DEFAULT_ACCOUNT'
}

export interface TransactionStatusResult {
  gatewayReference: string
  paymentStatus: 'SUCCESS' | 'FAILED' | 'EXPIRED' | 'PENDING'
  amountIdr: bigint
  currency?: string
  paymentChannel?: string
  splitSettlementStatus?:
    'NOT_APPLICABLE' | 'APPLIED' | 'FALLBACK_DEFAULT_ACCOUNT' | 'RECONCILED'
}

export interface ReleaseSettlementInput {
  gatewayReference: string
  orderId: string
  amountIdr: bigint
  idempotencyKey: string
}

export interface ExecuteRefundInput {
  gatewayReference: string
  orderId: string
  refundAmountIdr: bigint
  reason: string
  idempotencyKey: string
}

export interface PaymentGatewayPort {
  createHostedCheckout: (
    input: CreateHostedCheckoutInput,
  ) => Promise<CreateHostedCheckoutResult>
  verifyWebhook: (input: VerifyWebhookInput) => Promise<VerifiedWebhookEvent>
  queryTransactionStatus: (
    gatewayRef: string,
  ) => Promise<TransactionStatusResult>
  releaseHoldOrSettlement: (
    input: ReleaseSettlementInput,
  ) => Promise<{ released: boolean; gatewayReference: string }>
  executeRefund: (
    input: ExecuteRefundInput,
  ) => Promise<{ accepted: boolean; refundReference: string }>
}
