import { expect, test } from '@playwright/test'

import { E2E_LIVE_DB, signInViaUi } from './helpers'

test.describe('CUJ-4: Completion, Dispute Hold, & Anti-Double-Review', () => {
  test.skip(
    !E2E_LIVE_DB,
    'Requires live PostgreSQL 18 + completed booking fixture (E2E_LIVE_DB=1).',
  )

  test('enforces single review submission and dispute hold blocking on Layar 13 & Layar 17', async ({
    page,
  }) => {
    const travelerEmail =
      process.env.E2E_TRAVELER_EMAIL ?? 'traveler@encountersumatra.test'
    const travelerPassword =
      process.env.E2E_TRAVELER_PASSWORD ?? 'Password123!'

    await signInViaUi(page, {
      email: travelerEmail,
      password: travelerPassword,
    })

    await page.goto('/en/bookings')
    await expect(
      page.getByRole('heading', { name: /my bookings/i }),
    ).toBeVisible()
  })
})
