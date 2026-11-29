import {
  FAMILY_MAX_DRIVE_HOURS_PER_DAY,
  GUNUNG_MARAPI_BLOCKED_SLUG,
  PACU_JAWI_DAY_OF_WEEK_WIB,
} from '@encounter/shared'

export function isDestinationBlocked(slug: string): boolean {
  const normalized = slug.trim().toLowerCase()
  return (
    normalized === GUNUNG_MARAPI_BLOCKED_SLUG ||
    normalized.includes('gunung-marapi') ||
    normalized.includes('marapi-volcano')
  )
}

/**
 * Memeriksa apakah tanggal `YYYY-MM-DD` jatuh pada hari Sabtu di zona waktu WIB (UTC+7).
 * Pacu Jawi hanya diselenggarakan pada hari Sabtu.
 */
export function isPacuJawiDateValidWib(dateIso: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso.trim())
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  // Construct UTC date at 12:00 WIB (05:00 UTC) to avoid any midnight boundary drift
  const utcDate = new Date(Date.UTC(year, month - 1, day, 5, 0, 0))
  if (
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() !== month - 1 ||
    utcDate.getUTCDate() !== day
  ) {
    return false
  }
  return utcDate.getUTCDay() === PACU_JAWI_DAY_OF_WEEK_WIB
}

export function requiresMentawaiHMinus1(destinationSlug: string): boolean {
  const normalized = destinationSlug.trim().toLowerCase()
  return (
    normalized.includes('mentawai') ||
    normalized.includes('siberut') ||
    normalized.includes('sipora') ||
    normalized.includes('pagai')
  )
}

export function isDriveHoursExceededForFamily(
  paxProfile: 'family' | 'couple' | 'solo' | 'group',
  estimatedDailyDriveHours: number,
): boolean {
  if (paxProfile !== 'family') return false
  return estimatedDailyDriveHours > FAMILY_MAX_DRIVE_HOURS_PER_DAY
}

export function evaluateEmergencyFreeze(isFrozenSafety: boolean): {
  allowed: boolean
  reason?: string
} {
  if (isFrozenSafety) {
    return {
      allowed: false,
      reason:
        'Experience is currently under Emergency Availability Freeze (BMKG/Syahbandar).',
    }
  }
  return { allowed: true }
}
