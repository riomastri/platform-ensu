import { formatIdr } from '@encounter/shared'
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
import { createFileRoute, useRouter } from '@tanstack/react-router'
import { useState } from 'react'

import {
  confirmSupplierBookingFn,
  getSupplierBookingDetailFn,
  markExperienceCompletedBySupplierFn,
  rejectSupplierBookingFn,
  verifyOpaqueVoucherTokenFn,
} from '#/server/supplier.functions'

export const Route = createFileRoute('/_supplier/supplier/bookings/$id')({
  loader: async ({ params }) => {
    return getSupplierBookingDetailFn({ data: { bookingId: params.id } })
  },
  component: SupplierBookingDetailScreen,
})

function SupplierBookingDetailScreen() {
  const data = Route.useLoaderData()
  const router = useRouter()
  const [voucherTokenInput, setVoucherTokenInput] = useState('')
  const [evidenceRef, setEvidenceRef] = useState('')
  const [rejectReason, setRejectReason] = useState('')
  const [message, setMessage] = useState<string | null>(null)

  if (!data) {
    return <div className="py-12 text-center">Booking not found.</div>
  }

  const { booking, travelerContact } = data

  const handleConfirm = async () => {
    try {
      await confirmSupplierBookingFn({ data: { bookingId: booking.id } })
      setMessage('Booking confirmed. 6-hour atomic inventory hold created.')
      await router.invalidate()
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Confirmation failed.')
    }
  }

  const handleReject = async () => {
    await rejectSupplierBookingFn({
      data: { bookingId: booking.id, reason: rejectReason || 'Unavailable' },
    })
    setMessage('Booking rejected.')
    await router.invalidate()
  }

  const handleVerifyToken = async (e: React.FormEvent) => {
    e.preventDefault()
    const res = await verifyOpaqueVoucherTokenFn({
      data: { bookingId: booking.id, token: voucherTokenInput },
    })
    setMessage(
      res.valid
        ? `Opaque voucher verified for ${res.bookingCode}!`
        : 'Invalid voucher token.',
    )
  }

  const handleComplete = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      await markExperienceCompletedBySupplierFn({
        data: {
          bookingId: booking.id,
          verificationMethod: 'voucher_code',
          evidenceReference: evidenceRef,
        },
      })
      setMessage(
        'Marked as EXPERIENCE_COMPLETED (24h complaint window started).',
      )
      await router.invalidate()
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Completion blocked.')
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="font-heading text-2xl font-bold">
          {booking.bookingCode}
        </h1>
        <Badge>{booking.bookingStatus}</Badge>
      </div>

      {message ? (
        <Alert>
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Booking & PII Status</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <p>
            Dates: {booking.serviceStartDate} → {booking.serviceEndDate}
          </p>
          <p>
            Supplier Net: <strong>{formatIdr(booking.supplierNetIdr)}</strong>
          </p>
          <p className="text-xs text-muted-foreground">
            Traveler Contact:{' '}
            {travelerContact.email &&
            travelerContact.email !== '[HIDDEN_UNTIL_CONFIRMED]'
              ? `${travelerContact.email} | ${travelerContact.whatsapp}`
              : 'Masked until BOOKING_CONFIRMED'}
          </p>
        </CardContent>
      </Card>

      {booking.bookingStatus === 'SUPPLIER_REVIEW' ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Review Request</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <Button onClick={handleConfirm}>
              Confirm Availability & Lock 6h Hold
            </Button>
            <div className="flex gap-2">
              <Input
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Rejection reason"
              />
              <Button variant="destructive" onClick={handleReject}>
                Reject
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {booking.bookingStatus === 'BOOKING_CONFIRMED' ? (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Verify Opaque Web e-Voucher Token
              </CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleVerifyToken} className="flex gap-2">
                <Input
                  required
                  value={voucherTokenInput}
                  onChange={(e) => setVoucherTokenInput(e.target.value)}
                  placeholder="Paste opaque voucher token"
                />
                <Button type="submit" variant="outline">
                  Verify Token
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Mark as Completed (Temporal Guard & Evidence)
              </CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleComplete} className="space-y-3">
                <Label htmlFor="evidenceRef">Evidence Reference</Label>
                <Input
                  id="evidenceRef"
                  required
                  value={evidenceRef}
                  onChange={(e) => setEvidenceRef(e.target.value)}
                  placeholder="e.g. VOUCHER-CHECKIN-001"
                />
                <Button type="submit">Mark as Completed</Button>
              </form>
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  )
}
