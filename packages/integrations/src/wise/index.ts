import { evaluateWiseMatch } from '@encounter/domain/payments'
import { WISE_1P_THRESHOLD_IDR } from '@encounter/shared'
import type { MutationIngestor, WiseBankMutation } from './port'

export * from './port'

export function isEligibleForWise1P(input: {
  operatorTier: '1P' | '3P'
  netPayableIdr: number
}): boolean {
  return (
    input.operatorTier === '1P' && input.netPayableIdr > WISE_1P_THRESHOLD_IDR
  )
}

export function generateWiseReferenceCode(
  bookingCode: string,
  attemptId?: string,
): string {
  const bookingSuffix =
    bookingCode
      .replace(/[^A-Z0-9]/gi, '')
      .slice(-6)
      .toUpperCase() || '000001'

  if (!attemptId) {
    return `ES-WISE-${bookingSuffix}`
  }

  const attemptSuffix = attemptId
    .replace(/[^A-Z0-9]/gi, '')
    .slice(-8)
    .toUpperCase()

  return `ES-WISE-${bookingSuffix}${attemptSuffix}`
}

/**
 * Adaptor Wise Anchor (`VQ-01b`):
 * Saat feed otomatis belum aktif, `pollIncomingIdrMutations` mengembalikan array kosong (no-op aman)
 * dan Admin memakai rekonsiliasi manual atau CSV statement di Layar 17.
 */
export class WiseAnchorIngestor implements MutationIngestor {
  private readonly apiToken: string | undefined

  constructor(apiToken: string | undefined = process.env.WISE_API_TOKEN) {
    this.apiToken = apiToken
  }

  async pollIncomingIdrMutations(_since: Date): Promise<WiseBankMutation[]> {
    if (!this.apiToken || this.apiToken.startsWith('replace-')) {
      return []
    }
    // Feed otomatis diaktifkan pasca-penutupan VQ-01b
    return []
  }

  parseCsvStatement(csvContent: string): WiseBankMutation[] {
    const lines = csvContent
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)

    if (lines.length <= 1) return []

    const mutations: WiseBankMutation[] = []
    for (let i = 1; i < lines.length; i += 1) {
      const cols = lines[i]?.split(',').map((c) => c.trim()) ?? []
      if (cols.length < 4) continue
      const [mutationId, dateStr, amountStr, description] = cols
      const amountIdr = Number.parseInt(amountStr, 10)
      if (!mutationId || !Number.isFinite(amountIdr) || amountIdr <= 0) continue

      const refMatch = /ES-WISE-[A-Z0-9]+/i.exec(description)
      mutations.push({
        mutationId,
        referenceCode: refMatch ? refMatch[0].toUpperCase() : '',
        amountIdr,
        currency: 'IDR',
        receivedAt: new Date(dateStr),
        rawDescription: description,
      })
    }
    return mutations
  }
}

export { evaluateWiseMatch }
export const wiseAnchorIngestor = new WiseAnchorIngestor()
