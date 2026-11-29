import type { BookingStatus } from '@encounter/shared'

export interface ContactDetails {
  email: string | null
  phone: string | null
  whatsapp: string | null
}

const POST_CONFIRMATION_PII_VISIBLE_STATUSES: ReadonlySet<BookingStatus> =
  new Set([
    'BOOKING_CONFIRMED',
    'EXPERIENCE_COMPLETED',
    'CLOSED',
  ])

export function isPiiContactVisible(bookingStatus: BookingStatus): boolean {
  return POST_CONFIRMATION_PII_VISIBLE_STATUSES.has(bookingStatus)
}

export function maskContactDetailsBeforeConfirmed(
  bookingStatus: BookingStatus,
  contact: ContactDetails,
): ContactDetails {
  if (isPiiContactVisible(bookingStatus)) {
    return contact
  }
  return {
    email: contact.email ? '[HIDDEN_UNTIL_CONFIRMED]' : null,
    phone: contact.phone ? '[HIDDEN_UNTIL_CONFIRMED]' : null,
    whatsapp: contact.whatsapp ? '[HIDDEN_UNTIL_CONFIRMED]' : null,
  }
}

export function isSupplierEligibleForListing(input: {
  kybStatus: 'PENDING' | 'APPROVED' | 'SUSPENDED'
  isActive: boolean
  isHighRisk: boolean
  hasInsurerWrittenConfirmation: boolean
}): { eligible: boolean; reason?: string } {
  if (input.kybStatus !== 'APPROVED' || !input.isActive) {
    return {
      eligible: false,
      reason: 'Supplier KYB must be APPROVED and active.',
    }
  }
  if (input.isHighRisk && !input.hasInsurerWrittenConfirmation) {
    return {
      eligible: false,
      reason:
        'High-risk Nature & Adventure listings require written insurer confirmation (OP-13 / VQ-04).',
    }
  }
  return { eligible: true }
}
