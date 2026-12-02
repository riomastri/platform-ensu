import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Route as SupplierRoute } from '#/routes/_supplier'
import type * as AuthFunctions from '#/server/auth.functions'

const { getCurrentSessionMock, getSupplierMembershipMock } = vi.hoisted(() => ({
  getCurrentSessionMock: vi.fn(),
  getSupplierMembershipMock: vi.fn(),
}))

vi.mock('#/server/auth.functions', async (importOriginal) => {
  const actual = await importOriginal<typeof AuthFunctions>()
  return {
    ...actual,
    getCurrentSessionFn: getCurrentSessionMock,
    getSupplierMembershipFn: getSupplierMembershipMock,
  }
})

describe('SupplierRoute beforeLoad guard', () => {
  beforeEach(() => {
    getCurrentSessionMock.mockReset()
    getSupplierMembershipMock.mockReset()
  })

  it('redirects unauthenticated requests to /$locale/auth without checking supplier membership', async () => {
    const beforeLoad = SupplierRoute.options.beforeLoad
    expect(beforeLoad).toBeTypeOf('function')

    getCurrentSessionMock.mockResolvedValueOnce(null)

    await expect(beforeLoad?.({} as never)).rejects.toMatchObject({
      options: {
        to: '/$locale/auth',
        params: { locale: 'id' },
      },
    })
    expect(getSupplierMembershipMock).not.toHaveBeenCalled()
  })

  it('redirects authenticated non-supplier users to /$locale', async () => {
    const beforeLoad = SupplierRoute.options.beforeLoad
    expect(beforeLoad).toBeTypeOf('function')

    getCurrentSessionMock.mockResolvedValueOnce({
      user: {
        id: 'user-1',
        email: 'traveler@example.com',
        name: 'Traveler',
        role: 'traveler',
      },
      activeOrganizationId: null,
    })
    getSupplierMembershipMock.mockResolvedValueOnce(null)

    await expect(beforeLoad?.({} as never)).rejects.toMatchObject({
      options: {
        to: '/$locale',
        params: { locale: 'id' },
      },
    })
    expect(getSupplierMembershipMock).toHaveBeenCalledTimes(1)
  })

  it('returns session and supplier membership when user belongs to a supplier organization', async () => {
    const beforeLoad = SupplierRoute.options.beforeLoad
    expect(beforeLoad).toBeTypeOf('function')

    const session = {
      user: {
        id: 'user-2',
        email: 'ops@sumatra-operator.id',
        name: 'Operator',
        role: 'traveler' as const,
      },
      activeOrganizationId: 'org-1',
    }
    const supplier = {
      organizationId: 'org-1',
      supplierId: 'sup-1',
    }

    getCurrentSessionMock.mockResolvedValueOnce(session)
    getSupplierMembershipMock.mockResolvedValueOnce(supplier)

    await expect(beforeLoad?.({} as never)).resolves.toEqual({
      session,
      supplier,
    })
    expect(getSupplierMembershipMock).toHaveBeenCalledTimes(1)
  })
})
