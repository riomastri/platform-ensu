import { FAMILY_MAX_DRIVE_HOURS_PER_DAY } from '@encounter/shared'
import {
  isDestinationBlocked,
  isDriveHoursExceededForFamily,
  isPacuJawiDateValidWib,
  requiresMentawaiHMinus1,
} from '../safety'

export interface DraftItineraryStop {
  destinationSlug: string
  activityTitle: string
  serviceDate: string // YYYY-MM-DD
  estimatedDriveHours?: number
  isFrozenSafety?: boolean
  hasPadangHMinus1Buffer?: boolean
  hasSyahbandarPermitCheck?: boolean
}

export interface DraftItineraryInput {
  paxProfile: 'family' | 'couple' | 'solo' | 'group'
  stops: DraftItineraryStop[]
}

export interface ItineraryValidationResult {
  valid: boolean
  violations: string[]
  requiredProtocols: string[]
}

const ORANGUTAN_BIOSECURITY_PROTOCOL =
  'Orangutan Biosecurity Protocol: maintain >=10m distance, zero physical contact, no feeding, and wear surgical mask if experiencing mild respiratory symptoms.'

/**
 * Validator deterministik non-LLM (`validate_itinerary` Tool #10).
 * Menegakkan seluruh aturan keselamatan Sumatra sebelum draft disajikan ke traveler.
 */
export function validateItinerary(
  draft: DraftItineraryInput,
): ItineraryValidationResult {
  const violations: string[] = []
  const requiredProtocols: string[] = []
  let hasOrangutanZone = false

  for (const stop of draft.stops) {
    const slugLower = stop.destinationSlug.toLowerCase()
    const titleLower = stop.activityTitle.toLowerCase()

    if (
      isDestinationBlocked(stop.destinationSlug) ||
      titleLower.includes('marapi')
    ) {
      violations.push(
        `Blocked destination: Gunung Marapi (${stop.destinationSlug}) is permanently closed for safety.`,
      )
    }

    if (stop.isFrozenSafety) {
      violations.push(
        `Safety freeze active on ${stop.destinationSlug} (${stop.activityTitle}).`,
      )
    }

    if (slugLower.includes('pacu-jawi') || titleLower.includes('pacu jawi')) {
      if (!isPacuJawiDateValidWib(stop.serviceDate)) {
        violations.push(
          `Pacu Jawi on ${stop.serviceDate} is invalid: Pacu Jawi only operates on Saturdays (WIB).`,
        )
      }
    }

    if (requiresMentawaiHMinus1(stop.destinationSlug)) {
      if (!stop.hasPadangHMinus1Buffer) {
        violations.push(
          `Mentawai stop (${stop.destinationSlug}) requires mandatory H-1 arrival buffer in Padang.`,
        )
      }
      if (!stop.hasSyahbandarPermitCheck) {
        requiredProtocols.push(
          'Mentawai ferry/charter departure is subject to Syahbandar harbor permit and BMKG sea-state clearance.',
        )
      }
    }

    if (
      typeof stop.estimatedDriveHours === 'number' &&
      isDriveHoursExceededForFamily(draft.paxProfile, stop.estimatedDriveHours)
    ) {
      violations.push(
        `Daily driving duration (${stop.estimatedDriveHours}h) exceeds family limit of ${FAMILY_MAX_DRIVE_HOURS_PER_DAY}h/day on ${stop.serviceDate}.`,
      )
    }

    if (
      slugLower.includes('bukit-lawang') ||
      slugLower.includes('ketambe') ||
      titleLower.includes('orangutan')
    ) {
      hasOrangutanZone = true
    }
  }

  if (hasOrangutanZone) {
    requiredProtocols.push(ORANGUTAN_BIOSECURITY_PROTOCOL)
  }

  return {
    valid: violations.length === 0,
    violations,
    requiredProtocols,
  }
}
