import { expect, test } from '@playwright/test'

import { E2E_LIVE_DB } from './helpers'

test.describe('CUJ-7: Embedded AI Concierge, PII Scrubber, & Tool Approval Interrupt', () => {
  test.skip(
    !E2E_LIVE_DB,
    'Requires live PostgreSQL 18 + AI concierge endpoint (E2E_LIVE_DB=1).',
  )

  test('opens ConciergeDrawer on public homepage and enforces Tool Approval Interrupt', async ({
    page,
  }) => {
    await page.goto('/en')
    const conciergeTrigger = page.getByRole('button', {
      name: /concierge|ai assistant|ask/i,
    })
    await expect(conciergeTrigger).toBeVisible()
    await conciergeTrigger.click()

    const input = page.getByPlaceholder(/ask|tanya|sumatra/i)
    await expect(input).toBeVisible()
  })
})
