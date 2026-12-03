import { i18nConfig, isActiveLocale } from '@encounter/shared'
import type { ActiveLocale } from '@encounter/shared'
import {
  HeadContent,
  Scripts,
  createRootRoute,
  useMatches,
} from '@tanstack/react-router'
import { TanStackRouterDevtoolsPanel } from '@tanstack/react-router-devtools'
import { TanStackDevtools } from '@tanstack/react-devtools'

import appCss from '../styles.css?url'

export function resolveMatchedLocale(
  matches: ReadonlyArray<{ params?: unknown }>,
): ActiveLocale {
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    const params = matches[i]?.params as Record<string, unknown> | undefined
    if (params && 'locale' in params && isActiveLocale(params.locale)) {
      return params.locale
    }
  }
  return i18nConfig.defaultLocale
}

export const Route = createRootRoute({
  head: () => ({
    meta: [
      {
        charSet: 'utf-8',
      },
      {
        name: 'viewport',
        content: 'width=device-width, initial-scale=1',
      },
      {
        title: 'Encounter Sumatra | Curated Sumatra & Mentawai Experiences',
      },
    ],
    links: [
      {
        rel: 'stylesheet',
        href: appCss,
      },
      {
        rel: 'manifest',
        href: '/manifest.webmanifest',
      },
    ],
  }),
  shellComponent: RootDocument,
})

function RootDocument({ children }: { children: React.ReactNode }) {
  const matches = useMatches()
  const activeLocale = resolveMatchedLocale(matches)

  return (
    <html lang={activeLocale}>
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <TanStackDevtools
          config={{
            position: 'bottom-right',
          }}
          plugins={[
            {
              name: 'Tanstack Router',
              render: <TanStackRouterDevtoolsPanel />,
            },
          ]}
        />
        <Scripts />
      </body>
    </html>
  )
}
