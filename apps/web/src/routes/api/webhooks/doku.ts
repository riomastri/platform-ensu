import { createFileRoute } from '@tanstack/react-router'

import { handleDokuWebhookPost } from '#/server/doku-webhook.server'

export const Route = createFileRoute('/api/webhooks/doku')({
  server: {
    handlers: {
      POST: async ({ request }) => handleDokuWebhookPost(request),
    },
  },
})
