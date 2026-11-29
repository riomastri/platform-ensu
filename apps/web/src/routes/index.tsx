import { createFileRoute, redirect } from '@tanstack/react-router'

export const Route = createFileRoute('/')({
  beforeLoad: () => {
    const browserLang =
      typeof window !== 'undefined' && typeof navigator !== 'undefined'
        ? navigator.language.toLowerCase()
        : 'en'
    const locale = browserLang.startsWith('id') ? 'id' : 'en'
    throw redirect({
      to: '/$locale',
      params: { locale },
      statusCode: 302,
    })
  },
  component: () => null,
})
