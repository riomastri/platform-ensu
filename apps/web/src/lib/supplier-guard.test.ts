import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Route as AdminRoute } from '#/routes/_admin'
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

  it('redirects unauthenticated requests to unprefixed /auth with sanitized return location without checking supplier membership', async () => {
    const beforeLoad = SupplierRoute.options.beforeLoad
    expect(beforeLoad).toBeTypeOf('function')

    getCurrentSessionMock.mockResolvedValueOnce(null)

    await expect(
      beforeLoad?.({
        location: {
          pathname: '/supplier/orders',
          searchStr: '?status=pending&tag=a&tag=b',
          hash: '',
        },
      } as never),
    ).rejects.toMatchObject({
      options: {
        to: '/$locale/auth',
        params: { locale: 'en' },
        search: { redirect: '/supplier/orders?status=pending&tag=a&tag=b' },
      },
    })
    expect(getSupplierMembershipMock).not.toHaveBeenCalled()
  })

  it('sanitizes unsafe return locations to / on supplier unauthenticated redirect', async () => {
    const beforeLoad = SupplierRoute.options.beforeLoad
    getCurrentSessionMock.mockResolvedValueOnce(null)

    await expect(
      beforeLoad?.({
        location: {
          pathname: '//evil.com',
          searchStr: '',
          hash: '',
        },
      } as never),
    ).rejects.toMatchObject({
      options: {
        to: '/$locale/auth',
        params: { locale: 'en' },
        search: { redirect: '/' },
      },
    })
  })

  it('redirects authenticated non-supplier users to unprefixed /', async () => {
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
        params: { locale: 'en' },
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

  it('emits noindex, nofollow metadata on supplier routes', () => {
    const head = SupplierRoute.options.head
    expect(head).toBeTypeOf('function')

    const result = head?.({
      matches: [{ pathname: '/supplier' }],
      match: { pathname: '' },
    } as never)
    expect(result).toEqual({
      meta: [{ name: 'robots', content: 'noindex, nofollow' }],
    })
  })
})

describe('AdminRoute beforeLoad guard', () => {
  beforeEach(() => {
    getCurrentSessionMock.mockReset()
    getSupplierMembershipMock.mockReset()
  })

  it('redirects unauthenticated requests to unprefixed /auth with sanitized return location', async () => {
    const beforeLoad = AdminRoute.options.beforeLoad
    expect(beforeLoad).toBeTypeOf('function')

    getCurrentSessionMock.mockResolvedValueOnce(null)

    await expect(
      beforeLoad?.({
        location: {
          pathname: '/admin/catalog',
          searchStr: '?tab=kyb',
          hash: '',
        },
      } as never),
    ).rejects.toMatchObject({
      options: {
        to: '/$locale/auth',
        params: { locale: 'en' },
        search: { redirect: '/admin/catalog?tab=kyb' },
      },
    })
  })

  it('redirects authenticated users without admin/travel_ops/cs role to unprefixed /', async () => {
    const beforeLoad = AdminRoute.options.beforeLoad
    getCurrentSessionMock.mockResolvedValueOnce({
      user: {
        id: 'user-3',
        email: 'traveler@example.com',
        name: 'Traveler',
        role: 'traveler',
      },
      activeOrganizationId: null,
    })

    await expect(beforeLoad?.({} as never)).rejects.toMatchObject({
      options: {
        to: '/$locale',
        params: { locale: 'en' },
      },
    })
  })

  it('allows admin, travel_ops, and cs roles and emits noindex, nofollow metadata', async () => {
    const beforeLoad = AdminRoute.options.beforeLoad
    const session = {
      user: {
        id: 'admin-1',
        email: 'ops@encountersumatra.com',
        name: 'Ops',
        role: 'travel_ops' as const,
      },
      activeOrganizationId: null,
    }
    getCurrentSessionMock.mockResolvedValueOnce(session)

    await expect(beforeLoad?.({} as never)).resolves.toEqual({ session })

    const head = AdminRoute.options.head
    expect(
      head?.({
        matches: [{ pathname: '/admin/operations' }],
        match: { pathname: '' },
      } as never),
    ).toEqual({
      meta: [{ name: 'robots', content: 'noindex, nofollow' }],
    })
  })
})
