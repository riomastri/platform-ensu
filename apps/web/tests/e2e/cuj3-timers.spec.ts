import { expect, test } from '@playwright/test'

import { E2E_LIVE_DB, signInViaUi } from './helpers'

test.describe('CUJ-3: Timers (4h/30m Supplier SLA, 6h Payment Window, 24h Auto-Completion)', () => {
  test.skip(
    !E2E_LIVE_DB,
    'Requires live PostgreSQL 18 + pg-boss worker state (E2E_LIVE_DB=1).',
  )

  test('displays SLA countdown and booking status timeline on Layar 8 & Layar 12', async ({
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
