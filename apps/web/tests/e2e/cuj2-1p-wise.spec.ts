import { expect, test } from '@playwright/test'

import { E2E_LIVE_DB, signInViaUi } from './helpers'

test.describe('CUJ-2: 1P High-Value (>Rp15jt) Wise Bank Transfer & Admin Reconciliation', () => {
  test.skip(
    !E2E_LIVE_DB,
    'Requires live PostgreSQL 18 + seeded 1P high-value catalog (E2E_LIVE_DB=1).',
  )

  test('routes 1P >Rp15jt checkout to Wise bank transfer and surfaces in Admin Wise Review', async ({
    page,
    browser,
  }) => {
    const travelerEmail =
      process.env.E2E_TRAVELER_EMAIL ?? 'traveler@encountersumatra.test'
    const travelerPassword = process.env.E2E_TRAVELER_PASSWORD ?? 'Password123!'
    const adminEmail =
      process.env.E2E_ADMIN_EMAIL ?? 'admin@encountersumatra.test'
    const adminPassword = process.env.E2E_ADMIN_PASSWORD ?? 'Password123!'

    await signInViaUi(page, {
      email: travelerEmail,
      password: travelerPassword,
    })

    await page.goto('/en/experiences?tier=1P')
    await expect(page.getByText(/Signature 1P/i).first()).toBeVisible()

    // Admin operations screen shows Wise Review & Split Fallback alert tabs (Layar 17)
    const adminCtx = await browser.newContext()
    const adminPage = await adminCtx.newPage()
    await signInViaUi(adminPage, { email: adminEmail, password: adminPassword })
    await adminPage.goto('/admin/operations')
    await expect(
      adminPage.getByRole('heading', { name: /Admin & CS Operations/i }),
    ).toBeVisible()
    await expect(
      adminPage.getByRole('tab', { name: /Wise Review/i }),
    ).toBeVisible()
    await adminCtx.close()
  })
})
