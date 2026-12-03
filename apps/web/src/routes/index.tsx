import { createFileRoute, redirect } from '@tanstack/react-router'

import { negotiateRequestLocaleFn } from '#/server/locale.functions'

export const Route = createFileRoute('/')({
  beforeLoad: async () => {
    const locale = await negotiateRequestLocaleFn()
    throw redirect({
      to: '/$locale',
      params: { locale },
      statusCode: 302,
    })
  },
  component: () => null,
})
