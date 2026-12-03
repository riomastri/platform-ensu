import { formatIdr, normalizeLocale } from '@encounter/shared'
import type { ActiveLocale } from '@encounter/shared'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@encounter/ui'
import { createFileRoute } from '@tanstack/react-router'

import { resolveLocalizedBookingExperienceTitle } from '#/routes/$locale._traveler.bookings.$id.status'
import { getBookingDetailForTravelerFn } from '#/server/booking.functions'

export const Route = createFileRoute('/$locale/_traveler/bookings/$id/voucher')(
  {
    loader: async ({ params }) => {
      return getBookingDetailForTravelerFn({ data: { bookingId: params.id } })
    },
    component: WebVoucherScreen,
  },
)

function WebVoucherScreen() {
  const { locale } = Route.useParams()
  const safeLocale: ActiveLocale = normalizeLocale(locale)
  const data = Route.useLoaderData()

  if (!data || !data.booking.webVoucherCode) {
    return (
      <div className="py-12 text-center text-sm text-muted-foreground">
        Web e-Voucher is only available after BOOKING_CONFIRMED.
      </div>
    )
  }

  const { booking, experience, supplierName, supplierContact } = data

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex items-center justify-between print:hidden">
        <h1 className="font-heading text-2xl font-bold">
          Official Web e-Voucher
        </h1>
        <Button onClick={() => window.print()}>Print / Save PDF</Button>
      </div>

      <Card className="border-2">
        <CardHeader>
          <div className="flex items-center justify-between">
            <Badge>CONFIRMED</Badge>
            <span className="font-mono text-sm font-semibold">
              {booking.webVoucherCode}
            </span>
          </div>
          <CardTitle className="mt-2 text-xl">
            {resolveLocalizedBookingExperienceTitle(
              experience,
              safeLocale,
              'Encounter Sumatra Experience',
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p>
            Booking Code: <strong>{booking.bookingCode}</strong>
          </p>
          <p>
            Opaque Verification Token:{' '}
            <code className="rounded bg-muted px-2 py-0.5 text-xs">
              {booking.webVoucherToken}
            </code>
          </p>
          <p>
            Dates: {booking.serviceStartDate} to {booking.serviceEndDate}
          </p>
          <p>
            Participants: {booking.bookedPaxCount} pax /{' '}
            {booking.bookedUnitCount} unit(s)
          </p>
          <p>
            Paid Total: <strong>{formatIdr(booking.netPayableIdr)}</strong>
          </p>
          <hr />
          <p>
            Operator: <strong>{supplierName}</strong>
          </p>
          {supplierContact.email &&
          supplierContact.email !== '[HIDDEN_UNTIL_CONFIRMED]' ? (
            <p className="text-xs text-muted-foreground">
              Contact: {supplierContact.email} | {supplierContact.whatsapp}
            </p>
          ) : null}
          <p className="text-xs font-medium text-primary">
            24/7 Active Travel Emergency: +62-811-ENCOUNTER
          </p>
        </CardContent>
      </Card>
    </div>
  )
}
