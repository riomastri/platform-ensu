import type {
  CreateHostedCheckoutInput,
  CreateHostedCheckoutResult,
  ExecuteRefundInput,
  PaymentGatewayPort,
  ReleaseSettlementInput,
  TransactionStatusResult,
  VerifiedWebhookEvent,
  VerifyWebhookInput,
} from '../doku/port'

/**
 * Interface port cadangan untuk Midtrans (tidak aktif pada MVP default;
 * disiapkan apabila gerbang VQ-01 DOKU gagal sebelum go-live).
 */
export class MidtransFallbackPort implements PaymentGatewayPort {
  async createHostedCheckout(
    _input: CreateHostedCheckoutInput,
  ): Promise<CreateHostedCheckoutResult> {
    throw new Error(
      'MidtransFallbackPort is a standby interface port and is not enabled in MVP.',
    )
  }

  async verifyWebhook(
    _input: VerifyWebhookInput,
  ): Promise<VerifiedWebhookEvent> {
    return { valid: false, reason: 'MIDTRANS_PORT_STANDBY_ONLY' }
  }

  async queryTransactionStatus(
    _gatewayRef: string,
  ): Promise<TransactionStatusResult> {
    throw new Error('MidtransFallbackPort is standby only.')
  }

  async releaseHoldOrSettlement(
    _input: ReleaseSettlementInput,
  ): Promise<{ released: boolean; gatewayReference: string }> {
    throw new Error('MidtransFallbackPort is standby only.')
  }

  async executeRefund(
    _input: ExecuteRefundInput,
  ): Promise<{ accepted: boolean; refundReference: string }> {
    throw new Error('MidtransFallbackPort is standby only.')
  }
}

export const midtransFallbackPort = new MidtransFallbackPort()
