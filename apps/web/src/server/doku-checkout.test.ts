import {
  DokuCheckoutApiError,
  DokuConfigurationError,
  createDokuHostedCheckout,
  type DokuConfig,
} from '@encounter/integrations/doku'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  buildDokuAttemptGatewayReference,
  buildDokuAttemptIdempotencyKey,
  classifyDokuCheckoutFailure,
} from './doku-checkout.server'

const testConfig: DokuConfig = {
  clientId: 'BRN-TEST-001',
  secretKey: 'SK-TEST-SECRET-KEY',
  baseUrl: 'https://api-sandbox.doku.com',
}

describe('DOKU attempt reference & failure classification (TASK 25.4.2)', () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('derives DOKU invoice reference from payment UUID within 64-char alphanumeric-hyphen limit', () => {
    const paymentId = '01937a1b-2c3d-7e4f-8a5b-1234567890ab'
    const ref = buildDokuAttemptGatewayReference(paymentId)
    const idemp = buildDokuAttemptIdempotencyKey(paymentId)

    expect(ref).toBe(`DOKU-${paymentId}`)
    expect(ref.length).toBeLessThanOrEqual(64)
    expect(ref).toMatch(/^[A-Za-z0-9-]+$/)
    expect(idemp).toBe(`doku-chk:${paymentId}`)
  })

  it('classifies definitive 4xx validation errors vs duplicate invoice vs ambiguous 5xx/network errors', () => {
    expect(
      classifyDokuCheckoutFailure(new DokuConfigurationError('missing keys')),
    ).toBe('DEFINITIVE')

    expect(
      classifyDokuCheckoutFailure(
        new DokuCheckoutApiError({
          status: 400,
          responseBody: '{"error":{"code":"INVALID_AMOUNT"}}',
          isDuplicateInvoice: false,
        }),
      ),
    ).toBe('DEFINITIVE')

    expect(
      classifyDokuCheckoutFailure(
        new DokuCheckoutApiError({
          status: 401,
          responseBody: 'Unauthorized',
          isDuplicateInvoice: false,
        }),
      ),
    ).toBe('DEFINITIVE')

    expect(
      classifyDokuCheckoutFailure(
        new DokuCheckoutApiError({
          status: 409,
          responseBody: '{"error":{"message":"Duplicate invoice_number"}}',
          isDuplicateInvoice: true,
        }),
      ),
    ).toBe('DUPLICATE_INVOICE')

    expect(
      classifyDokuCheckoutFailure(
        new DokuCheckoutApiError({
          status: 503,
          responseBody: 'Service Unavailable',
          isDuplicateInvoice: false,
        }),
      ),
    ).toBe('AMBIGUOUS')

    expect(
      classifyDokuCheckoutFailure(new Error('network timeout ETIMEDOUT')),
    ).toBe('AMBIGUOUS')
  })

  it('parses DokuCheckoutApiError including duplicate invoice detection and optional expired_date', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            code: 'DUPLICATE_INVOICE',
            message: 'Invoice number already exists',
          },
          response: {
            payment: {
              url: 'https://sandbox.doku.com/checkout/recovered-session',
            },
          },
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      ),
    ) as unknown as typeof fetch

    await expect(
      createDokuHostedCheckout(
        {
          orderId: 'DOKU-01937a1b-2c3d-7e4f-8a5b-1234567890ab',
          kind: 'booking',
          amountIdr: 1_000_000n,
          allowedChannels: ['QRIS'],
          idempotencyKey: 'doku-chk:01937a1b-2c3d-7e4f-8a5b-1234567890ab',
        },
        testConfig,
      ),
    ).rejects.toMatchObject({
      name: 'DokuCheckoutApiError',
      status: 400,
      isDuplicateInvoice: true,
      recoveredCheckoutUrl:
        'https://sandbox.doku.com/checkout/recovered-session',
    })

    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          response: {
            payment: {
              url: 'https://sandbox.doku.com/checkout/session-exp',
              token_id: 'tok-exp-1',
              expired_date: '2026-12-02T16:00:00Z',
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    ) as unknown as typeof fetch

    const res = await createDokuHostedCheckout(
      {
        orderId: 'DOKU-01937a1b-2c3d-7e4f-8a5b-1234567890ac',
        kind: 'booking',
        amountIdr: 1_000_000n,
        allowedChannels: ['QRIS'],
        idempotencyKey: 'doku-chk:01937a1b-2c3d-7e4f-8a5b-1234567890ac',
      },
      testConfig,
    )

    expect(res.checkoutUrl).toBe(
      'https://sandbox.doku.com/checkout/session-exp',
    )
    expect(res.checkoutExpiresAt?.toISOString()).toBe('2026-12-02T16:00:00.000Z')
  })

  it('treats 200 response without payment URL as ambiguous error', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ response: { payment: {} } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    ) as unknown as typeof fetch

    let caught: unknown
    try {
      await createDokuHostedCheckout(
        {
          orderId: 'DOKU-01937a1b-2c3d-7e4f-8a5b-1234567890ad',
          kind: 'booking',
          amountIdr: 1_000_000n,
          allowedChannels: ['QRIS'],
          idempotencyKey: 'doku-chk:01937a1b-2c3d-7e4f-8a5b-1234567890ad',
        },
        testConfig,
      )
    } catch (err) {
      caught = err
    }

    expect(caught).toBeInstanceOf(Error)
    expect(classifyDokuCheckoutFailure(caught)).toBe('AMBIGUOUS')
  })
})
