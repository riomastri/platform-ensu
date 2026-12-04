import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'

import { getAuth } from '#/lib/auth.server'
import { resolveSupplierMembershipForUser } from './session.server'

export const getCurrentSessionFn = createServerFn({ method: 'GET' }).handler(
  async () => {
    const request = getRequest()
    const auth = getAuth()
    const sessionData = await auth.api.getSession({ headers: request.headers })
    if (!sessionData?.user) return null
    return {
      user: {
        id: sessionData.user.id,
        email: sessionData.user.email,
        name: sessionData.user.name,
        role: ((sessionData.user as { role?: string }).role ?? 'traveler') as
          'traveler' | 'cs' | 'travel_ops' | 'admin',
      },
      activeOrganizationId:
        (sessionData.session as { activeOrganizationId?: string | null })
          .activeOrganizationId ?? null,
    }
  },
)

export const getSupplierMembershipFn = createServerFn({
  method: 'GET',
}).handler(async () => {
  const request = getRequest()
  const auth = getAuth()
  const sessionData = await auth.api.getSession({ headers: request.headers })
  if (!sessionData?.user) return null

  const activeOrganizationId =
    (sessionData.session as { activeOrganizationId?: string | null })
      .activeOrganizationId ?? null

  return resolveSupplierMembershipForUser(
    sessionData.user.id,
    activeOrganizationId,
  )
})
