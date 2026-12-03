import { formatIdr } from '@encounter/shared'
import type { Locale } from '@encounter/shared'
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from '@encounter/ui'
import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import { useState } from 'react'

import {
  cancelBookingByTravelerFn,
  getBookingDetailForTravelerFn,
  submitComplaint24hFn,
} from '#/server/booking.functions'

export const Route = createFileRoute('/$locale/_traveler/bookings/$id/')({
  loader: async ({ params }) => {
    return getBookingDetailForTravelerFn({ data: { bookingId: params.id } })
  },
  component: BookingDetailManagementScreen,
})

function BookingDetailManagementScreen() {
  const { locale } = Route.useParams()
  const safeLocale: Locale = locale === 'id' ? 'id' : 'en'
  const data = Route.useLoaderData()
  const router = useRouter()
  const [cancelReason, setCancelReason] = useState('')
  const [complaintText, setComplaintText] = useState('')
  const [feedback, setFeedback] = useState<string | null>(null)

  if (!data) {
    return <div className="py-12 text-center">Booking not found.</div>
  }

  const { booking } = data

  const handleCancel = async (e: React.FormEvent) => {
    e.preventDefault()
    const res = await cancelBookingByTravelerFn({
      data: { bookingId: booking.id, reason: cancelReason },
    })
    setFeedback(
      `Booking cancelled. Tier: ${res.refundPct}% -> Refund ${formatIdr(res.refundAmountIdr)}`,
    )
    await router.invalidate()
  }

  const handleComplaint = async (e: React.FormEvent) => {
    e.preventDefault()
    await submitComplaint24hFn({
      data: { bookingId: booking.id, description: complaintText },
    })
    setFeedback('24-hour complaint opened. Settlement placed on DISPUTE_HOLD.')
    await router.invalidate()
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="font-heading text-2xl font-bold">
          {booking.bookingCode}
        </h1>
        <div className="flex gap-2">
          <Badge>{booking.bookingStatus}</Badge>
          <Badge variant="outline">{booking.settlementStatus}</Badge>
        </div>
      </div>

      {feedback ? (
        <Alert>
          <AlertDescription>{feedback}</AlertDescription>
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Financial & Actions</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p>
            Net Paid (Refund Basis):{' '}
            <strong>{formatIdr(booking.netPayableIdr)}</strong>
          </p>
          {booking.reviewStatus === 'REVIEW_ELIGIBLE' &&
          (booking.bookingStatus === 'EXPERIENCE_COMPLETED' ||
            booking.bookingStatus === 'CLOSED') ? (
            <Link
              to="/$locale/bookings/$id/review"
              params={{ locale: safeLocale, id: booking.id }}
            >
              <Button>Write Experience Review</Button>
            </Link>
          ) : null}
        </CardContent>
      </Card>

      {booking.bookingStatus === 'BOOKING_CONFIRMED' ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Cancel Booking (OP-04 Tiered)
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCancel} className="space-y-3">
              <Label htmlFor="cancelReason">Reason</Label>
              <Input
                id="cancelReason"
                required
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Explain your cancellation reason"
              />
              <Button type="submit" variant="destructive">
                Confirm Cancellation
              </Button>
            </form>
          </CardContent>
        </Card>
      ) : null}

      {booking.bookingStatus === 'EXPERIENCE_COMPLETED' ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              24-Hour Complaint Window
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleComplaint} className="space-y-3">
              <Label htmlFor="complaint">Issue Description</Label>
              <Input
                id="complaint"
                required
                value={complaintText}
                onChange={(e) => setComplaintText(e.target.value)}
                placeholder="Describe any service issue within 24h of completion"
              />
              <Button type="submit" variant="outline">
                Open 24h Dispute
              </Button>
            </form>
          </CardContent>
        </Card>
      ) : null}
    </div>
  )
}
