import { formatIdr } from '@encounter/shared'
import type { Locale } from '@encounter/shared'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
} from '@encounter/ui'
import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { z } from 'zod'

import {
  buildPublicSeoHeadLinks,
  getPublicAppOriginFromMatches,
} from '#/routes/$locale._public'
import { searchExperiencesFn } from '#/server/catalog.functions'

const searchSchema = z.object({
  q: z.string().optional(),
  category: z.string().optional(),
})

export const Route = createFileRoute('/$locale/_public/experiences/')({
  validateSearch: searchSchema,
  loaderDeps: ({ search }) => search,
  loader: async ({ params, deps }) => {
    const locale: Locale = params.locale === 'id' ? 'id' : 'en'
    return searchExperiencesFn({
      data: {
        locale,
        q: deps.q,
        category: deps.category,
      },
    })
  },
  head: ({ matches, match, params }) => ({
    links: buildPublicSeoHeadLinks({
      appOrigin: getPublicAppOriginFromMatches(matches),
      pathname: match.pathname,
      locale: params.locale,
    }),
  }),
  component: SearchResultsScreen,
})

function SearchResultsScreen() {
  const { locale } = Route.useParams()
  const safeLocale: Locale = locale === 'id' ? 'id' : 'en'
  const search = Route.useSearch()
  const results = Route.useLoaderData()
  const navigate = useNavigate({ from: Route.fullPath })
  const [query, setQuery] = useState(search.q ?? '')

  const handleFilter = (e: React.FormEvent) => {
    e.preventDefault()
    void navigate({
      search: (prev) => ({ ...prev, q: query.trim() || undefined }),
    })
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-heading text-3xl font-bold">
            {safeLocale === 'id'
              ? 'Cari Pengalaman Sumatra'
              : 'Search Sumatra Experiences'}
          </h1>
          <p className="text-sm text-muted-foreground">
            Request-to-Book • IDR-only • Verified Operators
          </p>
        </div>

        <form onSubmit={handleFilter} className="flex gap-2">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Mentawai, Padang, Bukittinggi..."
          />
          <Button type="submit">Search</Button>
        </form>
      </div>

      {results.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            No matching experiences found. Try asking AI Concierge below.
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {results.map((exp) => (
            <Card key={exp.id}>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <Badge variant="outline">{exp.category}</Badge>
                  <Badge
                    variant={
                      exp.operatorTier === '1P' ? 'default' : 'secondary'
                    }
                  >
                    {exp.operatorTier}
                  </Badge>
                </div>
                <CardTitle className="mt-2 text-lg">
                  {safeLocale === 'id' ? exp.titleId : exp.titleEn}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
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
                    <Button size="sm">View</Button>
                  </Link>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
