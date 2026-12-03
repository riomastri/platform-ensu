import { bookings, db, reviews, withTenantContext } from '@encounter/db'
import { validateReviewSubmission } from '@encounter/domain/reviews'
import { createServerFn } from '@tanstack/react-start'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'

import { requireAuthenticatedUser } from './session.server'

export const submitExperienceReviewFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      bookingId: z.string().uuid(),
      rating: z.number().int().min(1).max(5),
      comment: z.string().min(5).max(2000),
    }),
  )
  .handler(async ({ data }) => {
    const actor = await requireAuthenticatedUser()

    return withTenantContext(
      db,
      { actorRole: 'traveler', userId: actor.userId },
      async (tx) => {
        const bookingRows = await tx
          .select()
          .from(bookings)
          .where(
            and(
              eq(bookings.id, data.bookingId),
              eq(bookings.userId, actor.userId),
            ),
          )
          .for('update')
          .limit(1)
        const booking = bookingRows.at(0)

        if (!booking) {
          throw new Error('Booking not found.')
        }

        const validation = validateReviewSubmission({
          bookingStatus: booking.bookingStatus,
          reviewStatus: booking.reviewStatus,
          rating: data.rating,
          comment: data.comment,
        })

        if (!validation.valid) {
          throw new Error(`Review rejected: ${validation.reason}`)
        }

        const [review] = await tx
          .insert(reviews)
          .values({
            bookingId: booking.id,
            userId: actor.userId,
            experienceId: booking.experienceId,
            rating: data.rating,
            comment: data.comment.trim(),
          })
          .returning()

        await tx
          .update(bookings)
          .set({ reviewStatus: 'REVIEW_SUBMITTED' })
          .where(eq(bookings.id, booking.id))

        return review
      },
    )
  })
