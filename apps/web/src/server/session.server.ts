import '@tanstack/react-start/server-only'

import { db, member, suppliers, withTenantContext } from '@encounter/db'
import type { UserRole } from '@encounter/shared'
import { getRequest } from '@tanstack/react-start/server'
import { and, eq } from 'drizzle-orm'

import { getAuth } from '#/lib/auth.server'

export interface AuthenticatedActor {
  userId: string
  email: string
  name: string
  role: UserRole
  activeOrganizationId: string | null
}

export async function requireAuthenticatedUser(): Promise<AuthenticatedActor> {
  const request = getRequest()
  const auth = getAuth()
  const sessionData = await auth.api.getSession({ headers: request.headers })
  if (!sessionData?.user) {
    throw new Error('UNAUTHORIZED: Authentication required.')
  }

  const rawRole = (sessionData.user as { role?: string }).role ?? 'traveler'
  const role: UserRole =
    rawRole === 'admin' || rawRole === 'travel_ops' || rawRole === 'cs'
      ? rawRole
      : 'traveler'

  return {
    userId: sessionData.user.id,
    email: sessionData.user.email,
    name: sessionData.user.name,
    role,
    activeOrganizationId:
      (sessionData.session as { activeOrganizationId?: string | null })
        .activeOrganizationId ?? null,
  }
}

export async function requireStaffRole(
  allowedRoles: readonly UserRole[],
): Promise<AuthenticatedActor> {
  const actor = await requireAuthenticatedUser()
  if (!allowedRoles.includes(actor.role)) {
    throw new Error('FORBIDDEN: Insufficient staff role.')
  }
  return actor
}

export async function requireSupplierActor(): Promise<{
  actor: AuthenticatedActor
  supplierId: string
  organizationId: string
}> {
  const actor = await requireAuthenticatedUser()

  const membership = await withTenantContext(
    db,
    { actorRole: 'admin' },
    async (tx) => {
      const rows = await tx
        .select({
          organizationId: member.organizationId,
          supplierId: suppliers.id,
        })
        .from(member)
        .innerJoin(
          suppliers,
          eq(suppliers.organizationId, member.organizationId),
        )
        .where(
          and(
            eq(member.userId, actor.userId),
            actor.activeOrganizationId
              ? eq(member.organizationId, actor.activeOrganizationId)
              : undefined,
          ),
        )
        .limit(1)
      return rows.at(0) ?? null
    },
  )

  if (!membership) {
    throw new Error(
      'FORBIDDEN: Active supplier organization membership required.',
    )
  }

  return {
    actor,
    supplierId: membership.supplierId,
    organizationId: membership.organizationId,
  }
}
