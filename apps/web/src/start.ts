import {
  createCsrfMiddleware,
  createMiddleware,
  createStart,
} from '@tanstack/react-start'

import { resolveLegacyRedirect } from './lib/legacy-redirects'

const legacyRedirectMiddleware = createMiddleware().server(
  async ({ request, next }) => {
    const url = new URL(request.url)
    const redirectTarget = resolveLegacyRedirect(url.pathname)

    if (redirectTarget) {
      return new Response(null, {
        status: 301,
        headers: {
          Location: redirectTarget,
        },
      })
    }

    return next()
  },
)

const localeHeaderMiddleware = createMiddleware().server(
  async ({ request, next }) => {
    const url = new URL(request.url)
    const firstSegment = url.pathname.split('/')[1]
    const locale = firstSegment === 'id' ? 'id' : 'en'

    return next({
      context: {
        locale,
      },
    })
  },
)

const csrfServerFnMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === 'serverFn',
})

export const startInstance = createStart(() => ({
  requestMiddleware: [
    legacyRedirectMiddleware,
    localeHeaderMiddleware,
    csrfServerFnMiddleware,
  ],
}))
