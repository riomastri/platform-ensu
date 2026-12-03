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

import { getMessages } from '#/lib/i18n'
import {
  buildPublicSeoHeadLinks,
  getPublicAppOriginFromMatches,
} from '#/routes/$locale._public'
import { getHomepageCatalogFn } from '#/server/catalog.functions'

export const Route = createFileRoute('/$locale/_public/')({
  loader: async ({ params }) => {
    const locale: Locale = params.locale === 'id' ? 'id' : 'en'
    return getHomepageCatalogFn({ data: { locale } })
  },
  head: ({ matches, match, params }) => ({
    links: buildPublicSeoHeadLinks({
      appOrigin: getPublicAppOriginFromMatches(matches),
      pathname: match.pathname,
      locale: params.locale,
    }),
  }),
  component: HomepageScreen,
})

function HomepageScreen() {
  const { locale } = Route.useParams()
  const safeLocale: Locale = locale === 'id' ? 'id' : 'en'
  const t = getMessages(safeLocale)
  const data = Route.useLoaderData()

  return (
    <div className="space-y-12">
      <section className="rounded-2xl border bg-card p-8 shadow-sm sm:p-12">
        <Badge variant="secondary" className="mb-4">
          Wave 1: West Sumatra & Mentawai
        </Badge>
        <h1 className="font-heading text-3xl font-bold tracking-tight sm:text-5xl">
          {t.hero.title}
        </h1>
        <p className="mt-4 max-w-2xl text-base text-muted-foreground sm:text-lg">
          {t.hero.subtitle}
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link to="/$locale/experiences" params={{ locale: safeLocale }}>
            <Button size="lg">{t.hero.ctaExplore}</Button>
          </Link>
          <Link
            to="/$locale/itineraries/$slug"
            params={{ locale: safeLocale, slug: 'west-sumatra-7d' }}
          >
            <Button size="lg" variant="outline">
              Ready-Made Itinerary PDF
            </Button>
          </Link>
        </div>
      </section>

      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-heading text-2xl font-bold">
            {safeLocale === 'id'
              ? 'Pengalaman Terkurasi'
              : 'Curated Experiences'}
          </h2>
          <Link
            to="/$locale/experiences"
            params={{ locale: safeLocale }}
            className="text-sm font-medium text-primary hover:underline"
          >
            View all
          </Link>
        </div>
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {data.experiences.map((exp) => (
            <Card key={exp.id}>
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <Badge
                    variant={
                      exp.operatorTier === '1P' ? 'default' : 'secondary'
                    }
                  >
                    {exp.operatorTier === '1P' ? 'Signature 1P' : 'Verified 3P'}
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    {exp.inventoryMode}
                  </span>
                </div>
                <CardTitle className="mt-2 text-lg">
                  {safeLocale === 'id' ? exp.titleId : exp.titleEn}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <p className="line-clamp-2 text-sm text-muted-foreground">
                  {safeLocale === 'id' ? exp.summaryId : exp.summaryEn}
                </p>
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-primary">
                    {formatIdr(exp.basePriceIdr)}
                  </span>
                  <Link
                    to="/$locale/experiences/$slug"
                    params={{ locale: safeLocale, slug: exp.slug }}
                  >
                    <Button size="sm" variant="outline">
                      Details
                    </Button>
                  </Link>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      <section className="space-y-4">
        <h2 className="font-heading text-2xl font-bold">
          {safeLocale === 'id' ? 'Destinasi Wave 1' : 'Wave 1 Destinations'}
        </h2>
        <div className="grid gap-4 sm:grid-cols-3">
          {data.regions.map((reg) => (
            <Link
              key={reg.id}
              to="/$locale/destinations/$slug"
              params={{ locale: safeLocale, slug: reg.slug }}
              className="rounded-xl border bg-card p-5 transition hover:border-primary"
            >
              <div className="text-xs uppercase text-muted-foreground">
                {reg.adminType}
              </div>
              <div className="mt-1 font-heading text-lg font-semibold">
                {safeLocale === 'id' ? reg.nameId : reg.nameEn}
              </div>
            </Link>
          ))}
        </div>
      </section>
    </div>
  )
}
