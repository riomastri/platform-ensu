import { expect, test } from '@playwright/test'

import { E2E_LIVE_DB, postDokuWebhook, signDokuWebhookPayload } from './helpers'

test.describe('Security, Webhook Auth (401/409), Legacy Cutoff, & RLS Guards', () => {
  test('rejects legacy /api/chat endpoint after Phase 2B cutoff', async ({
    request,
  }) => {
    const res = await request.post('/api/chat', {
      data: { messages: [] },
    })
    expect(res.status()).toBe(404)
  })

  test('rejects DOKU webhook without HMAC signature or timestamp with 401', async ({
    request,
  }) => {
    const res = await request.post('/api/webhooks/doku', {
      data: JSON.stringify({
        order: { invoice_number: 'INV-TEST-001', amount: 100_000 },
        transaction: { status: 'SUCCESS' },
      }),
      headers: {
        'Content-Type': 'application/json',
      },
    })
    expect(res.status()).toBe(401)
  })

  test('rejects DOKU webhook with tampered HMAC signature with 401', async ({
    request,
  }) => {
    const payload = {
      order: { invoice_number: 'INV-TEST-002', amount: 100_000 },
      transaction: { status: 'SUCCESS' },
    }
    const res = await postDokuWebhook(request, payload, {
      Signature: 'HMACSHA256=invalid-tampered-signature',
    })
    expect(res.status()).toBe(401)
  })

  test('rejects DOKU webhook with stale Request-Timestamp (>5 min) with 401', async ({
    request,
  }) => {
    const rawBody = JSON.stringify({
      order: { invoice_number: 'INV-TEST-003', amount: 100_000 },
      transaction: { status: 'SUCCESS' },
    })
    const staleTimestamp = new Date(Date.now() - 10 * 60_000)
      .toISOString()
      .replace(/\.\d{3}Z$/, 'Z')
    const signed = signDokuWebhookPayload({
      rawBody,
      requestTimestamp: staleTimestamp,
    })

    const res = await request.post('/api/webhooks/doku', {
      data: rawBody,
      headers: signed.headers,
    })
    expect(res.status()).toBe(401)
  })

  test('blocks unauthenticated access to supplier and admin routes', async ({
    page,
  }) => {
    await page.goto('/supplier')
    await expect(page.getByText(/KYB Status:/i)).not.toBeVisible()
    if (E2E_LIVE_DB) {
      await expect(page).toHaveURL(/\/auth/)
    }

    await page.goto('/admin/operations')
    await expect(
      page.getByRole('heading', { name: /Admin & CS Operations/i }),
    ).not.toBeVisible()
    if (E2E_LIVE_DB) {
      await expect(page).toHaveURL(/\/auth/)
    }
  })

  test.describe('Live DB Webhook 409 & RLS checks', () => {
    test.skip(
      !E2E_LIVE_DB,
      'Requires live PostgreSQL 18 + pending payment fixture (E2E_LIVE_DB=1).',
    )

    test('returns 409 on currency/amount mismatch for valid signed DOKU webhook', async ({
      request,
    }) => {
      const invoiceNumber = process.env.E2E_PENDING_INVOICE_NUMBER ?? ''
      test.skip(!invoiceNumber, 'Requires E2E_PENDING_INVOICE_NUMBER fixture.')

      const res = await postDokuWebhook(request, {
        order: {
          invoice_number: invoiceNumber,
          amount: 1,
          currency: 'USD',
        },
        transaction: { status: 'SUCCESS' },
      })
      expect(res.status()).toBe(409)
    })
  })
})
