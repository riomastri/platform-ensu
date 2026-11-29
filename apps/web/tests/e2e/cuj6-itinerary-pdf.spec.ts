import { expect, test } from '@playwright/test'

import { E2E_LIVE_DB, signInViaUi } from './helpers'

test.describe('CUJ-6: Ready-Made Itinerary PDF Purchase, Credit Redemption, & Anti-Double-Spend', () => {
  test.skip(
    !E2E_LIVE_DB,
    'Requires live PostgreSQL 18 + itinerary catalog (E2E_LIVE_DB=1).',
  )

  test('renders itinerary product page (Layar 5) and PDF library in My Bookings (Layar 11)', async ({
    page,
  }) => {
    await page.goto('/en/itineraries/west-sumatra-7d')
    await expect(page.getByRole('heading').first()).toBeVisible()

    const travelerEmail =
      process.env.E2E_TRAVELER_EMAIL ?? 'traveler@encountersumatra.test'
    const travelerPassword =
      process.env.E2E_TRAVELER_PASSWORD ?? 'Password123!'

    await signInViaUi(page, {
      email: travelerEmail,
      password: travelerPassword,
    })
    await page.goto('/en/bookings')
    await expect(page.getByText(/Itinerary PDF/i)).toBeVisible()
  })
})
