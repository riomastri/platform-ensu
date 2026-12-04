import '@tanstack/react-start/server-only'

import {
  account,
  getAuthDb,
  invitation,
  member,
  organization,
  session,
  user,
  verification,
} from '@encounter/db'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { organization as organizationPlugin } from 'better-auth/plugins'
import { tanstackStartCookies } from 'better-auth/tanstack-start'

import { getBetterAuthSecret, getBetterAuthUrl } from './auth-env.server'

function createAuth() {
  return betterAuth({
    appName: process.env.APP_TITLE?.trim() || 'Platform Encounter Sumatra',
    baseURL: getBetterAuthUrl(),
    secret: getBetterAuthSecret(),
    database: drizzleAdapter(getAuthDb(), {
      provider: 'pg',
      schema: {
        user,
        session,
        account,
        verification,
        organization,
        member,
        invitation,
      },
    }),
    user: {
      additionalFields: {
        role: {
          type: 'string',
          defaultValue: 'traveler',
          input: false,
        },
      },
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      autoSignIn: true,
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      cookieCache: {
        enabled: true,
        maxAge: 5 * 60,
      },
    },
    rateLimit: {
      enabled: true,
      window: 15 * 60,
      max: 10,
    },
    plugins: [
      organizationPlugin(),
      // Wajib diletakkan paling akhir di array plugins agar hook cookie TanStack Start berjalan setelah plugin lain.
      tanstackStartCookies(),
    ],
  })
}

let cachedAuth: ReturnType<typeof createAuth> | null = null

export function getAuth() {
  cachedAuth ??= createAuth()
  return cachedAuth
}
