export interface WiseBankMutation {
  mutationId: string
  referenceCode: string
  amountIdr: number
  currency: 'IDR'
  receivedAt: Date
  rawDescription: string
}

export interface MutationIngestor {
  pollIncomingIdrMutations: (since: Date) => Promise<WiseBankMutation[]>
  parseCsvStatement: (csvContent: string) => WiseBankMutation[]
}
