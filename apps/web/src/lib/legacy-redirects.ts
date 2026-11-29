export const LEGACY_301_REDIRECTS: Record<string, string> = {
  '/12days-mentawai-tribe-orangutan-toba-lake':
    '/en/experiences/12-days-mentawai-orangutan-toba-expedition',
  '/15-days-holiday-mentawai-orangutan-pulauweh':
    '/en/experiences/15-days-mentawai-orangutan-pulau-weh',
  '/private-driver-sumatra': '/en/experiences?category=private-transfer',
  '/our-destination': '/en/destinations/west-sumatra',
  '/about-us': '/en/',
}

export function resolveLegacyRedirect(pathname: string): string | null {
  const normalized =
    pathname.length > 1 && pathname.endsWith('/')
      ? pathname.slice(0, -1)
      : pathname
  return LEGACY_301_REDIRECTS[normalized] ?? null
}
