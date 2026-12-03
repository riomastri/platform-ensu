import { QueryClient, isServer } from '@tanstack/react-query'
import { createRouter as createTanStackRouter } from '@tanstack/react-router'
import { setupRouterSsrQueryIntegration } from '@tanstack/react-router-ssr-query'
import {
  isExcludedPath,
  toInternalPathname,
  toPublicPathname,
} from './lib/routing-i18n'
import { routeTree } from './routeTree.gen'

export function getRouter() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60 * 1000,
        // Wajib Infinity di sisi server untuk mencegah kebocoran memori AsyncLocalStorage saat SSR.
        gcTime: isServer ? Infinity : 5 * 60 * 1000,
      },
    },
  })

  const router = createTanStackRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    defaultPreload: 'intent',
    defaultPreloadStaleTime: 0,
    trailingSlash: 'never',
    rewrite: {
      input: ({ url }) => {
        if (isExcludedPath(url.pathname)) {
          return url
        }
        const rewritten = new URL(url.href)
        rewritten.pathname = toInternalPathname(rewritten.pathname)
        return rewritten
      },
      output: ({ url }) => {
        if (isExcludedPath(url.pathname)) {
          return url
        }
        const rewritten = new URL(url.href)
        rewritten.pathname = toPublicPathname(rewritten.pathname)
        return rewritten
      },
    },
  })

  setupRouterSsrQueryIntegration({
    router,
    queryClient,
  })

  return router
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
