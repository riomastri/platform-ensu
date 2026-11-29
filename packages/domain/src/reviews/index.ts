import type { BookingStatus, ReviewStatus } from '@encounter/shared'
import { canSubmitReview } from '../booking'

export function validateReviewSubmission(input: {
  bookingStatus: BookingStatus
  reviewStatus: ReviewStatus
  rating: number
  comment: string
}): { valid: boolean; reason?: string } {
  if (!canSubmitReview(input.bookingStatus, input.reviewStatus)) {
    return {
      valid: false,
      reason:
        'Review is only allowed for EXPERIENCE_COMPLETED or CLOSED bookings with REVIEW_ELIGIBLE status.',
    }
  }
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) {
    return {
      valid: false,
      reason: 'Rating must be an integer between 1 and 5.',
    }
  }
  if (input.comment.trim().length < 5) {
    return {
      valid: false,
      reason: 'Comment must be at least 5 characters.',
    }
  }
  return { valid: true }
}
