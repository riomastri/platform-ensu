import '@tanstack/react-start/server-only'

import {
  db,
  getAuthDb,
  member,
  suppliers,
  withTenantContext,
} from '@encounter/db'
import type { UserRole } from '@encounter/shared'
import { getRequest } from '@tanstack/react-start/server'
import { and, eq, inArray } from 'drizzle-orm'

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

export async function resolveSupplierMembershipForUser(
  userId: string,
  activeOrganizationId: string | null,
): Promise<{ organizationId: string; supplierId: string } | null> {
  const authDb = getAuthDb()
  const memberRows = await authDb
    .select({ organizationId: member.organizationId })
    .from(member)
    .where(
      and(
        eq(member.userId, userId),
        activeOrganizationId
          ? eq(member.organizationId, activeOrganizationId)
          : undefined,
      ),
    )
    .limit(10)

  const orgIds = memberRows.map((row) => row.organizationId)
  if (orgIds.length === 0) {
    return null
  }

  return withTenantContext(
    db,
    { actorRole: 'traveler', userId },
    async (tx) => {
      const rows = await tx
        .select({
          organizationId: suppliers.organizationId,
          supplierId: suppliers.id,
        })
        .from(suppliers)
        .where(inArray(suppliers.organizationId, orgIds))
        .limit(1)
      return rows.at(0) ?? null
    },
  )
}

export async function requireSupplierActor(): Promise<{
  actor: AuthenticatedActor
  supplierId: string
  organizationId: string
}> {
  const actor = await requireAuthenticatedUser()

  const membership = await resolveSupplierMembershipForUser(
    actor.userId,
    actor.activeOrganizationId,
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
