import {
  finalizeBookingPaymentTx as finalizeBookingPaymentDomainTx,
  type BookingPaymentProvider,
  type DrizzleTx,
  type EnqueueJobInTxFn,
  type FinalizeBookingPaymentInput,
  type FinalizeBookingPaymentResult,
} from '@encounter/domain/payments'

import { enqueueJobInTx } from '#/lib/boss.server'

export type {
  BookingPaymentProvider,
  DrizzleTx,
  EnqueueJobInTxFn,
  FinalizeBookingPaymentInput,
  FinalizeBookingPaymentResult,
}

export interface FinalizeBookingPaymentDeps {
  enqueueJob?: typeof enqueueJobInTx
}

export async function finalizeBookingPaymentTx(
  tx: DrizzleTx,
  input: FinalizeBookingPaymentInput,
  deps?: FinalizeBookingPaymentDeps,
): Promise<FinalizeBookingPaymentResult> {
  return finalizeBookingPaymentDomainTx(tx, input, {
    enqueueJob: deps?.enqueueJob ?? enqueueJobInTx,
  })
}
