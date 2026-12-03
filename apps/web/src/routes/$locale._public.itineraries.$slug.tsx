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
  buildPublicSeoHeadLinks,
  getPublicAppOriginFromMatches,
} from '#/routes/$locale._public'
import { getItineraryProductDetailFn } from '#/server/catalog.functions'
import { createItineraryOrderCheckoutFn } from '#/server/itineraries.functions'

export const Route = createFileRoute('/$locale/_public/itineraries/$slug')({
  loader: async ({ params }) => {
    return getItineraryProductDetailFn({ data: { slug: params.slug } })
  },
  head: ({ matches, match, params }) => ({
    links: buildPublicSeoHeadLinks({
      appOrigin: getPublicAppOriginFromMatches(matches),
      pathname: match.pathname,
      locale: params.locale,
    }),
  }),
  component: ItineraryProductDetailScreen,
})

function ItineraryProductDetailScreen() {
  const { locale } = Route.useParams()
  const safeLocale: Locale = locale === 'id' ? 'id' : 'en'
  const product = Route.useLoaderData()
  const navigate = useNavigate()
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  if (!product) {
    return <div className="py-12 text-center">Itinerary product not found.</div>
  }

  const handleBuy = async () => {
    setLoading(true)
    setErrorMsg(null)
    try {
      const res = await createItineraryOrderCheckoutFn({
        data: { itineraryProductId: product.id },
      })
      window.location.href = res.checkoutUrl
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Checkout failed.'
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
      setLoading(false)
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Badge variant="secondary">
        Digital Product • Ready-Made Itinerary PDF
      </Badge>
      <h1 className="font-heading text-3xl font-bold">
        {safeLocale === 'id' ? product.titleId : product.titleEn}
      </h1>
      <p className="text-muted-foreground">
        {safeLocale === 'id' ? product.summaryId : product.summaryEn}
      </p>

      <Card>
        <CardHeader>
          <CardTitle className="text-2xl text-primary">
            {formatIdr(product.priceIdr)}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Single-use credit: can be applied toward one package booking of at
            least <strong>{formatIdr(product.minBookingThresholdIdr)}</strong>{' '}
            (subject to 3P margin cap).
          </p>
          {errorMsg ? (
            <Alert variant="destructive">
              <AlertDescription>{errorMsg}</AlertDescription>
            </Alert>
          ) : null}
          <Button size="lg" onClick={handleBuy} disabled={loading}>
            {loading
              ? 'Preparing DOKU Checkout...'
              : 'Buy PDF via DOKU Checkout'}
          </Button>
        </CardContent>
      </Card>
    </div>
  )
}
