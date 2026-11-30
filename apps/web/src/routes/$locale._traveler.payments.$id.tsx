import { formatIdr } from '@encounter/shared'
import type { Locale } from '@encounter/shared'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@encounter/ui'
import { Link, createFileRoute, useRouter } from '@tanstack/react-router'

import { getPaymentStatusFn } from '#/server/checkout.functions'

export const Route = createFileRoute('/$locale/_traveler/payments/$id')({
  loader: async ({ params }) => {
    return getPaymentStatusFn({ data: { paymentId: params.id } })
  },
  component: PaymentStatusScreen,
})

function PaymentStatusScreen() {
  const { locale } = Route.useParams()
  const safeLocale: Locale = locale === 'id' ? 'id' : 'en'
  const data = Route.useLoaderData()
  const router = useRouter()

  if (!data) {
    return <div className="py-12 text-center">Payment record not found.</div>
  }

  const { payment, booking } = data

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="font-heading text-2xl font-bold">Payment Status</h1>
        <Badge>{payment.paymentReconciliationStatus}</Badge>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {payment.provider.toUpperCase()} — {formatIdr(payment.expectedIdr)}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p>
            Status: <strong>{payment.paymentStatus}</strong>
          </p>
          {payment.wiseRefCode ? (
            <div className="rounded-md border bg-muted/50 p-4">
              <p className="font-semibold">
                Wise Reference Code: <code>{payment.wiseRefCode}</code>
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Transfer exact IDR amount ({formatIdr(payment.expectedIdr)})
                with this exact reference before the 6-hour booking timer
                expires.
              </p>
            </div>
          ) : null}

          <div className="flex gap-3 pt-2">
            <Button variant="outline" onClick={() => void router.invalidate()}>
              Refresh Status
            </Button>
            {booking && booking.bookingStatus === 'BOOKING_CONFIRMED' ? (
              <Link
                to="/$locale/bookings/$id/voucher"
                params={{ locale: safeLocale, id: booking.id }}
              >
                <Button>View Web e-Voucher</Button>
              </Link>
            ) : null}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
