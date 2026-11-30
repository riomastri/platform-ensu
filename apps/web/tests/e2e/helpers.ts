import { createHash, createHmac, randomUUID } from 'node:crypto'

import { expect } from '@playwright/test'
import type { APIRequestContext, Page } from '@playwright/test'

export const E2E_LIVE_DB = process.env.E2E_LIVE_DB === '1'

/**
 * Computes DOKU Snap/Checkout HMAC-SHA256 signature matching
 * `@encounter/integrations/doku` (`verifyDokuWebhook`).
 */
export function signDokuWebhookPayload(params: {
  rawBody: string
  clientId?: string
  requestId?: string
  requestTimestamp?: string
  requestTarget?: string
  secretKey?: string
}) {
  const clientId =
    params.clientId ?? process.env.DOKU_CLIENT_ID ?? 'test-doku-client'
  const requestId = params.requestId ?? randomUUID()
  const requestTimestamp =
    params.requestTimestamp ??
    new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
  const requestTarget = params.requestTarget ?? '/api/webhooks/doku'
  const secretKey =
    params.secretKey ?? process.env.DOKU_SECRET_KEY ?? 'test-doku-secret'

  const digest = createHash('sha256')
    .update(params.rawBody, 'utf8')
    .digest('base64')

  const componentSignature = [
    `Client-Id:${clientId}`,
    `Request-Id:${requestId}`,
    `Request-Timestamp:${requestTimestamp}`,
    `Request-Target:${requestTarget}`,
    `Digest:${digest}`,
  ].join('\n')

  const hmac = createHmac('sha256', secretKey)
    .update(componentSignature, 'utf8')
    .digest('base64')

  return {
    headers: {
      'Content-Type': 'application/json',
      'Client-Id': clientId,
      'Request-Id': requestId,
      'Request-Timestamp': requestTimestamp,
      Signature: `HMACSHA256=${hmac}`,
    },
    requestId,
    requestTimestamp,
  }
}

export async function signInViaUi(
  page: Page,
  credentials: { email: string; password: string },
  locale: 'en' | 'id' = 'en',
) {
  await page.goto(`/${locale}/auth`)
  await page.getByLabel(/email/i).fill(credentials.email)
  await page.getByLabel(/password/i).fill(credentials.password)
  await page.getByRole('button', { name: /sign in|masuk/i }).click()
  await expect(page).not.toHaveURL(new RegExp(`/${locale}/auth`))
}

export async function postDokuWebhook(
  request: APIRequestContext,
  payload: Record<string, unknown>,
  overrideHeaders?: Record<string, string>,
) {
  const rawBody = JSON.stringify(payload)
  const signed = signDokuWebhookPayload({ rawBody })
  return request.post('/api/webhooks/doku', {
    data: rawBody,
    headers: {
      ...signed.headers,
      ...overrideHeaders,
    },
  })
}
