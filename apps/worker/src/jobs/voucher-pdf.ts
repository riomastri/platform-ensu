import { bookings, withTenantContext } from '@encounter/db'
import { renderPdfViaCloudflareBrowserRun } from '@encounter/integrations/cloudflare-pdf'
import { uploadPrivateR2Object } from '@encounter/integrations/cloudflare-r2'
import { formatIdr } from '@encounter/shared'
import { eq } from 'drizzle-orm'
import type { DbClient } from '@encounter/db'

export interface VoucherPdfPayload {
  bookingId: string
}

export async function handleVoucherPdfJob(
  db: DbClient,
  payload: VoucherPdfPayload,
): Promise<void> {
  const booking = await withTenantContext(
    db,
    { actorRole: 'worker' },
    async (tx) => {
      const rows = await tx
        .select()
        .from(bookings)
        .where(eq(bookings.id, payload.bookingId))
        .limit(1)
      return rows.at(0) ?? null
    },
  )

  if (!booking || booking.bookingStatus !== 'BOOKING_CONFIRMED') {
    return
  }

  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Voucher ${booking.webVoucherCode ?? booking.bookingCode}</title></head>
<body style="font-family:system-ui,sans-serif;padding:32px;color:#111827;">
  <h1 style="margin:0 0 8px;">Encounter Sumatra — Official e-Voucher</h1>
  <p style="margin:0 0 16px;color:#4b5563;">Booking Code: <strong>${booking.bookingCode}</strong></p>
  <p style="margin:0 0 8px;">Voucher Code: <strong>${booking.webVoucherCode ?? 'PENDING'}</strong></p>
  <p style="margin:0 0 8px;">Verification Token: <code>${booking.webVoucherToken ?? 'N/A'}</code></p>
  <p style="margin:0 0 8px;">Service Dates: ${booking.serviceStartDate} to ${booking.serviceEndDate}</p>
  <p style="margin:0 0 8px;">Pax: ${booking.bookedPaxCount} | Units: ${booking.bookedUnitCount}</p>
  <p style="margin:0 0 16px;">Total Paid: ${formatIdr(Number(booking.netPayableIdr))}</p>
  <hr/>
  <p style="font-size:12px;color:#6b7280;">24/7 Active Travel Emergency Support: +62-811-ENCOUNTER</p>
</body>
</html>`

  const pdfBytes = await renderPdfViaCloudflareBrowserRun({ html })
  await uploadPrivateR2Object({
    key: `vouchers/${booking.id}.pdf`,
    body: pdfBytes,
    contentType: 'application/pdf',
  })
}
