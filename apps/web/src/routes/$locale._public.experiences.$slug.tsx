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
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'

import {
  buildPublicSeoHeadLinks,
  getPublicAppOriginFromMatches,
} from '#/routes/$locale._public'
import { createBookingRequestFn } from '#/server/booking.functions'
import { getExperienceDetailFn } from '#/server/catalog.functions'

export const Route = createFileRoute('/$locale/_public/experiences/$slug')({
  loader: async ({ params }) => {
    return getExperienceDetailFn({ data: { slug: params.slug } })
  },
  head: ({ matches, match, params }) => ({
    links: buildPublicSeoHeadLinks({
      appOrigin: getPublicAppOriginFromMatches(matches),
      pathname: match.pathname,
      locale: params.locale,
    }),
  }),
  component: ExperienceDetailScreen,
})

function ExperienceDetailScreen() {
  const { locale } = Route.useParams()
  const safeLocale: Locale = locale === 'id' ? 'id' : 'en'
  const data = Route.useLoaderData()
  const navigate = useNavigate()

  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [paxCount, setPaxCount] = useState(2)
  const [unitCount, setUnitCount] = useState(1)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  if (!data) {
    return <div className="py-12 text-center">Experience not found.</div>
  }

  const { experience, supplier } = data

  const handleRequestBooking = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg(null)
    setSubmitting(true)
    try {
      const res = await createBookingRequestFn({
        data: {
          experienceId: experience.id,
          serviceStartDate: startDate,
          serviceEndDate: endDate || startDate,
          paxCount,
          unitCount,
        },
      })
      await navigate({
        to: '/$locale/bookings/$id/status',
        params: { locale: safeLocale, id: res.bookingId },
      })
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to submit booking.'
      if (msg.includes('UNAUTHORIZED')) {
        await navigate({
          to: '/$locale/auth',
          params: { locale: safeLocale },
          search: { redirect: window.location.pathname },
        })
        return
      }
      setErrorMsg(msg)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="grid gap-8 lg:grid-cols-3">
      <div className="space-y-6 lg:col-span-2">
        <div className="flex flex-wrap gap-2">
          <Badge>{experience.operatorTier}</Badge>
          <Badge variant="outline">{experience.inventoryMode}</Badge>
          {experience.isHighRisk ? (
            <Badge variant="secondary">Insured Adventure</Badge>
          ) : null}
          {experience.isFrozenSafety ? (
            <Badge variant="destructive">Emergency Safety Freeze</Badge>
          ) : null}
        </div>

        <h1 className="font-heading text-3xl font-bold">
          {safeLocale === 'id' ? experience.titleId : experience.titleEn}
        </h1>
        <p className="text-muted-foreground">
          {safeLocale === 'id' ? experience.summaryId : experience.summaryEn}
        </p>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Operator & Booking Rules
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p>
              Operator: <strong>{supplier.displayName}</strong>
            </p>
            <p className="text-xs text-muted-foreground">
              Supplier direct contact is masked until{' '}
              <code>BOOKING_CONFIRMED</code>.
            </p>
            <p>
              Minimum advance notice:{' '}
              <strong>{experience.minimumAdvanceHours} hours</strong>
            </p>
          </CardContent>
        </Card>
      </div>

      <div>
        <Card>
          <CardHeader>
            <CardTitle className="text-xl text-primary">
              {formatIdr(experience.basePriceIdr)}
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              IDR-only checkout • Request-to-Book
            </p>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleRequestBooking} className="space-y-4">
              {errorMsg ? (
                <Alert variant="destructive">
                  <AlertDescription>{errorMsg}</AlertDescription>
                </Alert>
              ) : null}

              <div className="space-y-1">
                <Label htmlFor="startDate">Start Date</Label>
                <Input
                  id="startDate"
                  type="date"
                  required
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="endDate">End Date</Label>
                <Input
                  id="endDate"
                  type="date"
                  required
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="pax">Pax</Label>
                  <Input
                    id="pax"
                    type="number"
                    min={1}
                    max={50}
                    value={paxCount}
                    onChange={(e) => setPaxCount(Number(e.target.value))}
                  />
                </div>
                {experience.inventoryMode === 'PER_UNIT' ? (
                  <div className="space-y-1">
                    <Label htmlFor="units">Units</Label>
                    <Input
                      id="units"
                      type="number"
                      min={1}
                      max={20}
                      value={unitCount}
                      onChange={(e) => setUnitCount(Number(e.target.value))}
                    />
                  </div>
                ) : null}
              </div>

              <Button
                type="submit"
                className="w-full"
                disabled={submitting || experience.isFrozenSafety}
              >
                {submitting ? 'Submitting...' : 'Request to Book'}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
