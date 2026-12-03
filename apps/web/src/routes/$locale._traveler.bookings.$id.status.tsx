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
import { Link, createFileRoute } from '@tanstack/react-router'

import { getBookingDetailForTravelerFn } from '#/server/booking.functions'

export function resolveLocalizedBookingExperienceTitle(
  experience: { titleEn?: string | null; titleId?: string | null } | null | undefined,
  locale: ActiveLocale,
  fallback: string,
): string {
  if (!experience) {
    return fallback
  }
  const titleId = experience.titleId?.trim()
  const titleEn = experience.titleEn?.trim()
  const localized =
    locale === 'id' ? titleId || titleEn : titleEn || titleId
  return localized || fallback
}

export const Route = createFileRoute('/$locale/_traveler/bookings/$id/status')({
  loader: async ({ params }) => {
    return getBookingDetailForTravelerFn({ data: { bookingId: params.id } })
  },
  component: BookingRequestStatusScreen,
})

function BookingRequestStatusScreen() {
  const { locale } = Route.useParams()
  const safeLocale: ActiveLocale = normalizeLocale(locale)
  const data = Route.useLoaderData()

  if (!data) {
    return <div className="py-12 text-center">Booking not found.</div>
  }

  const { booking, experience, supplierName, supplierContact } = data

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="font-heading text-2xl font-bold">
          Request Status — {booking.bookingCode}
        </h1>
        <Badge>{booking.bookingStatus}</Badge>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {resolveLocalizedBookingExperienceTitle(
              experience,
              safeLocale,
              'Sumatra Experience',
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <p>
            Supplier: <strong>{supplierName}</strong>
          </p>
          <p className="text-xs text-muted-foreground">
            Direct Contact:{' '}
            {supplierContact.email &&
            supplierContact.email !== '[HIDDEN_UNTIL_CONFIRMED]'
              ? `${supplierContact.email} / ${supplierContact.whatsapp}`
              : 'Masked until BOOKING_CONFIRMED'}
          </p>
          <p>
            Dates: {booking.serviceStartDate} to {booking.serviceEndDate}
          </p>
          <p>
            Total: <strong>{formatIdr(booking.netPayableIdr)}</strong>
          </p>

          {booking.bookingStatus === 'AWAITING_PAYMENT' ? (
            <div className="pt-4">
              <Link
                to="/$locale/checkout/$bookingId"
                params={{ locale: safeLocale, bookingId: booking.id }}
              >
                <Button>Proceed to IDR Checkout (6h Window)</Button>
              </Link>
            </div>
          ) : null}

          {booking.bookingStatus === 'BOOKING_CONFIRMED' ? (
            <div className="pt-4">
              <Link
                to="/$locale/bookings/$id/voucher"
                params={{ locale: safeLocale, id: booking.id }}
              >
                <Button>Open Web e-Voucher</Button>
              </Link>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  )
}
