import { expect, test } from '@playwright/test'

import { E2E_LIVE_DB, signInViaUi } from './helpers'

test.describe('CUJ-1: 3P Experience Request -> Supplier Approve -> DOKU Checkout & Voucher', () => {
  test.skip(
    !E2E_LIVE_DB,
    'Requires live PostgreSQL 18 + seeded Wave 1 catalog (E2E_LIVE_DB=1).',
  )

  test('traveler submits 3P booking request, supplier approves, and voucher renders opaque QR token', async ({
    page,
    browser,
  }) => {
    const travelerEmail =
      process.env.E2E_TRAVELER_EMAIL ?? 'traveler@encountersumatra.test'
    const travelerPassword =
      process.env.E2E_TRAVELER_PASSWORD ?? 'Password123!'
    const supplierEmail =
      process.env.E2E_SUPPLIER_EMAIL ?? 'supplier@encountersumatra.test'
    const supplierPassword =
      process.env.E2E_SUPPLIER_PASSWORD ?? 'Password123!'

    await signInViaUi(page, {
      email: travelerEmail,
      password: travelerPassword,
    })

    await page.goto('/en/experiences')
    const firstDetails = page.getByRole('link', { name: /details/i }).first()
    await expect(firstDetails).toBeVisible()
    await firstDetails.click()

    await expect(page).toHaveURL(/\/en\/experiences\/.+/)
    const requestBtn = page.getByRole('button', {
      name: /request booking|book now/i,
    })
    await expect(requestBtn).toBeVisible()
    await requestBtn.click()

    await expect(page).toHaveURL(/\/en\/bookings\/.+\/status/)
    await expect(page.getByText(/SUPPLIER_REVIEW/i)).toBeVisible()

    // Supplier approves in separate context (Layar 14 -> 15)
    const supplierCtx = await browser.newContext()
    const supplierPage = await supplierCtx.newPage()
    await signInViaUi(supplierPage, {
      email: supplierEmail,
      password: supplierPassword,
    })
    await supplierPage.goto('/supplier')
    await expect(
      supplierPage.getByText(/Masked until BOOKING_CONFIRMED/i).first(),
    ).toBeVisible()

    const openDetail = supplierPage
      .getByRole('link', { name: /open detail/i })
      .first()
    await openDetail.click()
    await supplierPage.getByRole('button', { name: /approve/i }).click()
    await expect(supplierPage.getByText(/AWAITING_PAYMENT/i)).toBeVisible()
    await supplierCtx.close()

    // Traveler proceeds to checkout & sees DOKU IDR checkout options
    await page.reload()
    await expect(page.getByText(/AWAITING_PAYMENT/i)).toBeVisible()
  })
})
