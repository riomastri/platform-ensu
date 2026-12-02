import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createDokuHostedCheckout,
  signDokuRequest,
  verifyDokuWebhook,
  type DokuConfig,
} from '@encounter/integrations/doku'

const testConfig: DokuConfig = {
  clientId: 'BRN-TEST-001',
  secretKey: 'SK-TEST-SECRET-KEY',
  baseUrl: 'https://api-sandbox.doku.com',
}

describe('DOKU checkout-to-webhook reference correlation (TASK 25.1)', () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('persists booking orderId as gatewayReference even when DOKU returns a distinct token_id', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          response: {
            payment: {
              url: 'https://sandbox.doku.com/checkout/session-xyz',
              token_id: 'DOKU-EPHEMERAL-TOKEN-999',
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    ) as unknown as typeof fetch

    const bookingOrderId = 'ES-BK-20261202-ABC123'
    const checkout = await createDokuHostedCheckout(
      {
        orderId: bookingOrderId,
        kind: 'booking',
        amountIdr: 1_500_000n,
        allowedChannels: ['QRIS', 'VIRTUAL_ACCOUNT'],
        idempotencyKey: `doku-chk:booking-1:1500000`,
      },
      testConfig,
    )

    expect(checkout.checkoutUrl).toBe(
      'https://sandbox.doku.com/checkout/session-xyz',
    )
    expect(checkout.gatewayReference).toBe(bookingOrderId)
    expect(checkout.checkoutToken).toBe('DOKU-EPHEMERAL-TOKEN-999')
    expect(checkout.gatewayReference).not.toBe(checkout.checkoutToken)

    // Verify that the signed webhook with order.invoice_number = bookingOrderId resolves to the same key
    const now = new Date('2026-12-02T10:00:00Z')
    const requestTimestamp = '2026-12-02T10:00:00Z'
    const requestId = 'req-corr-1'
    const rawBody = JSON.stringify({
      order: {
        invoice_number: bookingOrderId,
        amount: 1_500_000,
        currency: 'IDR',
      },
      transaction: { status: 'SUCCESS' },
      channel: { id: 'QRIS' },
    })
    const signature = signDokuRequest({
      clientId: testConfig.clientId,
      requestId,
      requestTimestamp,
      requestTarget: '/api/webhooks/doku',
      rawBody,
      secretKey: testConfig.secretKey,
    })

    const verified = await verifyDokuWebhook(
      {
        rawBody,
        headers: {
          'client-id': testConfig.clientId,
          'request-id': requestId,
          'request-timestamp': requestTimestamp,
          signature,
        },
      },
      { config: testConfig, now },
    )

    expect(verified.valid).toBe(true)
    expect(verified.orderId).toBe(checkout.gatewayReference)
  })

  it('preserves itinerary-order checkout gatewayReference compatibility when token_id differs', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          response: {
            payment: {
              url: 'https://sandbox.doku.com/checkout/itin-xyz',
              token_id: 'DOKU-ITIN-TOKEN-777',
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    ) as unknown as typeof fetch

    const itineraryOrderId = '01950000-0000-7000-8000-000000000123'
    const checkout = await createDokuHostedCheckout(
      {
        orderId: itineraryOrderId,
        kind: 'itinerary',
        amountIdr: 250_000n,
        allowedChannels: ['CREDIT_CARD', 'QRIS'],
        idempotencyKey: `doku-itin:${itineraryOrderId}`,
      },
      testConfig,
    )

    expect(checkout.gatewayReference).toBe(itineraryOrderId)
    expect(checkout.checkoutToken).toBe('DOKU-ITIN-TOKEN-777')
  })
})
