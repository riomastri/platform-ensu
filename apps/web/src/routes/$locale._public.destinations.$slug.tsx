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
import { Link, createFileRoute } from '@tanstack/react-router'

import {
  buildPublicSeoHeadLinks,
  getPublicAppOriginFromMatches,
} from '#/routes/$locale._public'
import { getDestinationDetailFn } from '#/server/catalog.functions'

export const Route = createFileRoute('/$locale/_public/destinations/$slug')({
  loader: async ({ params }) => {
    return getDestinationDetailFn({ data: { slug: params.slug } })
  },
  head: ({ matches, match, params }) => ({
    links: buildPublicSeoHeadLinks({
      appOrigin: getPublicAppOriginFromMatches(matches),
      pathname: match.pathname,
      locale: params.locale,
    }),
  }),
  component: DestinationPageScreen,
})

function DestinationPageScreen() {
  const { locale, slug } = Route.useParams()
  const safeLocale: Locale = locale === 'id' ? 'id' : 'en'
  const data = Route.useLoaderData()

  const title =
    (safeLocale === 'id'
      ? (data.region?.nameId ?? data.province?.nameId)
      : (data.region?.nameEn ?? data.province?.nameEn)) ?? slug

  return (
    <div className="space-y-8">
      <section className="space-y-2">
        <Badge variant="secondary">Destination & Transit Hub</Badge>
        <h1 className="font-heading text-3xl font-bold">{title}</h1>
        <p className="text-sm text-muted-foreground">
          Protomaps PMTiles + MapLibre GL corridor map & verified experiences.
        </p>
      </section>

      <div
        id="sumatra-pmtiles-map"
        className="flex h-64 items-center justify-center rounded-xl border bg-muted/40 text-sm text-muted-foreground"
      >
        MapLibre GL / Protomaps PMTiles Viewport ({slug})
      </div>

      {data.transitHubs.length > 0 ? (
        <section className="space-y-3">
          <h2 className="font-heading text-xl font-semibold">Transit Hubs</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {data.transitHubs.map((hub) => (
              <Card key={hub.id}>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">{hub.name}</CardTitle>
                </CardHeader>
                <CardContent className="text-xs text-muted-foreground">
                  <p>
                    Code: <strong>{hub.code}</strong> ({hub.hubType})
                  </p>
                  {hub.requiresHMinus1 ? (
                    <Badge variant="destructive" className="mt-2">
                      H-1 Padang Arrival Required
                    </Badge>
                  ) : null}
                </CardContent>
              </Card>
            ))}
          </div>
        </section>
      ) : null}

      <section className="space-y-3">
        <h2 className="font-heading text-xl font-semibold">
          Available Experiences
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {data.experiences.map((exp) => (
            <Card key={exp.id}>
              <CardHeader>
                <CardTitle className="text-base">
                  {safeLocale === 'id' ? exp.titleId : exp.titleEn}
                </CardTitle>
              </CardHeader>
              <CardContent className="flex items-center justify-between">
                <span className="font-semibold text-primary">
                  {formatIdr(exp.basePriceIdr)}
                </span>
                <Link
                  to="/$locale/experiences/$slug"
                  params={{ locale: safeLocale, slug: exp.slug }}
                >
                  <Button size="sm" variant="outline">
                    Explore
                  </Button>
                </Link>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>
    </div>
  )
}
