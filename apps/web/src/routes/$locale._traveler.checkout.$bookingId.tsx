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
} from '@encounter/ui'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'

import {
  getCheckoutSummaryFn,
  initiateDokuCheckoutFn,
  initiateWise1pTransferFn,
} from '#/server/checkout.functions'

export const Route = createFileRoute('/$locale/_traveler/checkout/$bookingId')({
  loader: async ({ params }) => {
    return getCheckoutSummaryFn({ data: { bookingId: params.bookingId } })
  },
  component: CheckoutScreen,
})

function CheckoutScreen() {
  const { locale } = Route.useParams()
  const safeLocale: Locale = locale === 'id' ? 'id' : 'en'
  const summary = Route.useLoaderData()
  const navigate = useNavigate()
  const [selectedCreditId, setSelectedCreditId] = useState<string>('')
  const [submitting, setSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  if (!summary) {
    return <div className="py-12 text-center">Checkout session not found.</div>
  }

  const {
    booking,
    settlementMode,
    allowedChannels,
    wiseEligible,
    creditEligible,
    creditCapIdr,
    unredeemedCredits,
  } = summary

  const handleDokuCheckout = async () => {
    setSubmitting(true)
    setErrorMsg(null)
    try {
      const res = await initiateDokuCheckoutFn({
        data: {
          bookingId: booking.id,
          applyItineraryOrderId: selectedCreditId || undefined,
        },
      })
      window.location.href = res.checkoutUrl
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'DOKU initiation failed.',
      )
    } finally {
      setSubmitting(false)
    }
  }

  const handleWiseTransfer = async () => {
    setSubmitting(true)
    setErrorMsg(null)
    try {
      const res = await initiateWise1pTransferFn({
        data: { bookingId: booking.id },
      })
      if (res.payment) {
        await navigate({
          to: '/$locale/payments/$id',
          params: { locale: safeLocale, id: res.payment.id },
        })
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Wise initiation failed.',
      )
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <Badge>IDR-Only Checkout (No DCC)</Badge>
        <h1 className="mt-2 font-heading text-2xl font-bold">
          Checkout — {booking.bookingCode}
        </h1>
      </div>

      {errorMsg ? (
        <Alert variant="destructive">
          <AlertDescription>{errorMsg}</AlertDescription>
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Order Summary</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <div className="flex justify-between">
            <span>Gross Total</span>
            <strong>{formatIdr(booking.grossTotalIdr)}</strong>
          </div>
          {creditEligible &&
          unredeemedCredits.length > 0 &&
          creditCapIdr > 0 ? (
            <div className="space-y-2 border-t pt-3">
              <label className="block text-xs font-medium">
                Apply Ready-Made Itinerary Credit (Max {formatIdr(creditCapIdr)}
                )
              </label>
              <select
                className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                value={selectedCreditId}
                onChange={(e) => setSelectedCreditId(e.target.value)}
              >
                <option value="">Do not apply credit</option>
                {unredeemedCredits.map((c) => (
                  <option key={c.id} value={c.id}>
                    Credit Order {c.id.slice(0, 8)} (up to{' '}
                    {formatIdr(Math.min(210_000, creditCapIdr))})
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            DOKU Checkout ({settlementMode})
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground">
            Allowed channels: {allowedChannels.join(', ')}
          </p>
          <Button onClick={handleDokuCheckout} disabled={submitting}>
            Pay {formatIdr(booking.netPayableIdr)} via DOKU Checkout
          </Button>
        </CardContent>
      </Card>

      {wiseEligible ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Wise Bank Transfer (1P &gt; IDR 15,000,000)
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs text-muted-foreground">
              Canonical IDR amount is locked for 6 hours. Exact reference match
              required.
            </p>
            <Button
              variant="outline"
              onClick={handleWiseTransfer}
              disabled={submitting}
            >
              Generate Wise Reference (ES-WISE-XXXX)
            </Button>
          </CardContent>
        </Card>
      ) : null}
    </div>
  )
}
