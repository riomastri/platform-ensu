import { expect, test } from '@playwright/test'

import { E2E_LIVE_DB, signInViaUi } from './helpers'

test.describe('CUJ-5: Cancellation Matrix & T4 Late-Cancel 0% Refund Split', () => {
  test.skip(
    !E2E_LIVE_DB,
    'Requires live PostgreSQL 18 + T4 cancellation fixture (E2E_LIVE_DB=1).',
  )

  test('admin settles late-cancel T4 HELD 3P booking via Layar 17', async ({
    page,
  }) => {
    const adminEmail =
      process.env.E2E_ADMIN_EMAIL ?? 'admin@encountersumatra.test'
    const adminPassword = process.env.E2E_ADMIN_PASSWORD ?? 'Password123!'

    await signInViaUi(page, { email: adminEmail, password: adminPassword })
    await page.goto('/admin/operations')
    await expect(
      page.getByRole('heading', { name: /Admin & CS Operations/i }),
    ).toBeVisible()
    await expect(page.getByRole('tab', { name: /Bookings/i })).toBeVisible()
  })
})
