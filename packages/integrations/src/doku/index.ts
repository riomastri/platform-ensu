import { createDokuHostedCheckout } from './checkout'
import type { PaymentGatewayPort } from './port'
import { executeDokuRefund } from './refund'
import {
  queryDokuTransactionStatus,
  releaseDokuHoldOrSettlement,
} from './settlement'
import { verifyDokuWebhook } from './webhook'

export * from './port'
export * from './checkout'
export * from './webhook'
export * from './settlement'
export * from './refund'

export const dokuPaymentGateway: PaymentGatewayPort = {
  createHostedCheckout: (input) => createDokuHostedCheckout(input),
  verifyWebhook: (input) => verifyDokuWebhook(input),
  queryTransactionStatus: (ref) => queryDokuTransactionStatus(ref),
  releaseHoldOrSettlement: (input) => releaseDokuHoldOrSettlement(input),
  executeRefund: (input) => executeDokuRefund(input),
}
