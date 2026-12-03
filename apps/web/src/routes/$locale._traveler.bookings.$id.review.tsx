import type { Locale } from '@encounter/shared'
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from '@encounter/ui'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'

import { getBookingDetailForTravelerFn } from '#/server/booking.functions'
import { submitExperienceReviewFn } from '#/server/reviews.functions'

export const Route = createFileRoute('/$locale/_traveler/bookings/$id/review')({
  loader: async ({ params }) => {
    return getBookingDetailForTravelerFn({ data: { bookingId: params.id } })
  },
  component: ReviewSubmissionScreen,
})

function ReviewSubmissionScreen() {
  const { locale } = Route.useParams()
  const safeLocale: Locale = locale === 'id' ? 'id' : 'en'
  const data = Route.useLoaderData()
  const navigate = useNavigate()
  const [rating, setRating] = useState(5)
  const [comment, setComment] = useState('')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  if (!data) {
    return <div className="py-12 text-center">Booking not found.</div>
  }

  const { booking } = data
  const eligible =
    (booking.bookingStatus === 'EXPERIENCE_COMPLETED' ||
      booking.bookingStatus === 'CLOSED') &&
    booking.reviewStatus === 'REVIEW_ELIGIBLE'

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg(null)
    try {
      await submitExperienceReviewFn({
        data: { bookingId: booking.id, rating, comment },
      })
      await navigate({
        to: '/$locale/bookings/$id',
        params: { locale: safeLocale, id: booking.id },
      })
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to submit review.',
      )
    }
  }

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <h1 className="font-heading text-2xl font-bold">
        Review Experience — {booking.bookingCode}
      </h1>

      {!eligible ? (
        <Alert>
          <AlertDescription>
            Review is only open once the experience is completed and not yet
            submitted.
          </AlertDescription>
        </Alert>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Share Your Feedback</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              {errorMsg ? (
                <Alert variant="destructive">
                  <AlertDescription>{errorMsg}</AlertDescription>
                </Alert>
              ) : null}

              <div className="space-y-1">
                <Label htmlFor="rating">Rating (1–5)</Label>
                <Input
                  id="rating"
                  type="number"
                  min={1}
                  max={5}
                  value={rating}
                  onChange={(e) => setRating(Number(e.target.value))}
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="comment">Comment</Label>
                <Input
                  id="comment"
                  required
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="How was the guide, safety, and experience?"
                />
              </div>

              <Button type="submit">Submit Review</Button>
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
