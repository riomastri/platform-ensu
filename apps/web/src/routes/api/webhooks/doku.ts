import { randomUUID } from 'node:crypto'

import {
  bookingStatusAuditLogs,
  bookings,
  db,
  itineraryOrders,
  notificationsOutbox,
  payments,
  withTenantContext,
} from '@encounter/db'
import {
  build1pBookingLedgerPostings,
  build3pBookingLedgerPostings,
  buildItineraryOrderLedgerPostings,
  postDoubleEntryJournalTx,
} from '@encounter/domain/finance'
import { commitHoldTx } from '@encounter/domain/inventory'
import { redeemItineraryCreditTx } from '@encounter/domain/itineraries'
import { generateOpaqueVoucherToken } from '@encounter/domain/booking'
import { verifyDokuWebhook } from '@encounter/integrations/doku'
import { createFileRoute } from '@tanstack/react-router'
import { eq } from 'drizzle-orm'

import { enqueueJobInTx } from '#/lib/boss.server'

export const Route = createFileRoute('/api/webhooks/doku')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const rawBody = await request.text()
        const headers: Record<string, string | undefined> = {
          'client-id': request.headers.get('client-id') ?? undefined,
          'request-id': request.headers.get('request-id') ?? undefined,
          'request-timestamp':
            request.headers.get('request-timestamp') ?? undefined,
          signature: request.headers.get('signature') ?? undefined,
        }

        // Kontrol 1, 2, 4, 5, 6: HMAC-SHA256, Request-Timestamp, Request-Id, Client-Id, nominal IDR, status.
        const verified = await verifyDokuWebhook({ rawBody, headers })
        if (!verified.valid || !verified.requestId || !verified.orderId) {
          return Response.json(
            {
              error:
                verified.reason ?? 'Invalid DOKU webhook signature or headers.',
            },
            { status: 401 },
          )
        }

        const expectedClientId = process.env.DOKU_CLIENT_ID?.trim()
        if (
          expectedClientId &&
          verified.clientId &&
          verified.clientId !== expectedClientId
        ) {
          return Response.json(
            { error: 'Client-Id mismatch.' },
            { status: 401 },
          )
        }

        const result = await withTenantContext(
          db,
          { actorRole: 'worker' },
          async (tx) => {
            // Proteksi replay Request-Id
            const existingReplayRows = await tx
              .select({ id: payments.id })
              .from(payments)
              .where(eq(payments.dokuRequestId, verified.requestId!))
              .limit(1)
            const existingReplay = existingReplayRows.at(0)

            if (existingReplay) {
              return {
                status: 200 as const,
                body: { ok: true, idempotent: true },
              }
            }

            const paymentRows = await tx
              .select()
              .from(payments)
              .where(eq(payments.gatewayReference, verified.orderId!))
              .for('update')
              .limit(1)
            const payment = paymentRows.at(0)

            if (!payment) {
              return {
                status: 404 as const,
                body: { error: 'Payment record not found.' },
              }
            }

            if (payment.paymentReconciliationStatus === 'MATCHED') {
              return {
                status: 200 as const,
                body: { ok: true, idempotent: true },
              }
            }

            if (
              verified.currency !== 'IDR' ||
              verified.amountIdr !== BigInt(payment.expectedIdr)
            ) {
              return {
                status: 409 as const,
                body: { error: 'Currency or IDR amount mismatch.' },
              }
            }

            if (verified.paymentStatus !== 'SUCCESS') {
              await tx
                .update(payments)
                .set({
                  dokuRequestId: verified.requestId!,
                  paymentStatus: verified.paymentStatus ?? 'FAILED',
                  paymentReconciliationStatus:
                    verified.paymentStatus === 'FAILED'
                      ? 'REJECTED'
                      : 'PENDING',
                })
                .where(eq(payments.id, payment.id))
              return {
                status: 200 as const,
                body: { ok: true, paymentStatus: verified.paymentStatus },
              }
            }

            // Booking payment vs Ready-Made Itinerary PDF order
            if (payment.bookingId) {
              const bookingRows = await tx
                .select()
                .from(bookings)
                .where(eq(bookings.id, payment.bookingId))
                .for('update')
                .limit(1)
              const booking = bookingRows.at(0)

              if (!booking) {
                return {
                  status: 404 as const,
                  body: { error: 'Booking not found.' },
                }
              }

              // Dilarang auto-reactivate jika sudah EXPIRED!
              if (booking.bookingStatus === 'EXPIRED') {
                await tx
                  .update(payments)
                  .set({
                    dokuRequestId: verified.requestId!,
                    paymentReconciliationStatus: 'MANUAL_REVIEW',
                    actualReceivedIdr: Number(verified.amountIdr),
                    paymentStatus: 'LATE_WEBHOOK_POST_EXPIRED',
                  })
                  .where(eq(payments.id, payment.id))
                return {
                  status: 409 as const,
                  body: {
                    error:
                      'Booking already expired; routed to Admin MANUAL_REVIEW.',
                  },
                }
              }

              await commitHoldTx(tx, booking.id)
              await redeemItineraryCreditTx(tx, booking.id)

              const voucherCode = `ES-VCH-${booking.bookingCode.replace(/^ES-/, '')}`
              const voucherToken = generateOpaqueVoucherToken()

              await tx
                .update(payments)
                .set({
                  dokuRequestId: verified.requestId!,
                  paymentReconciliationStatus: 'MATCHED',
                  paymentStatus: 'SUCCESS',
                  paymentChannel:
                    verified.paymentChannel ?? payment.paymentChannel,
                  splitSettlementStatus:
                    verified.splitSettlementStatus ??
                    payment.splitSettlementStatus,
                  actualReceivedIdr: Number(verified.amountIdr),
                  paidAt: new Date(),
                })
                .where(eq(payments.id, payment.id))

              await tx
                .update(bookings)
                .set({
                  bookingStatus: 'BOOKING_CONFIRMED',
                  settlementStatus: 'HELD',
                  webVoucherCode: voucherCode,
                  webVoucherToken: voucherToken,
                })
                .where(eq(bookings.id, booking.id))

              await tx.insert(bookingStatusAuditLogs).values({
                bookingId: booking.id,
                actorUserId: null,
                actorRole: 'worker',
                fromState: booking.bookingStatus,
                toState: 'BOOKING_CONFIRMED',
                notes: `DOKU webhook confirmed (${verified.requestId}).`,
              })

              const postings =
                booking.operatorTier === '1P'
                  ? build1pBookingLedgerPostings({
                      bookingId: booking.id,
                      cashAccount: 'CASH_DOKU_CLEARING',
                      netPayableIdr: booking.netPayableIdr,
                      pdfCreditAppliedIdr: booking.pdfCreditAppliedIdr,
                      grossTotalIdr: booking.grossTotalIdr,
                      communityShareIdr: booking.communityShareIdr,
                      supplierId: booking.supplierId,
                    })
                  : build3pBookingLedgerPostings({
                      bookingId: booking.id,
                      supplierId: booking.supplierId,
                      netPayableIdr: booking.netPayableIdr,
                      pdfCreditAppliedIdr: booking.pdfCreditAppliedIdr,
                      supplierNetIdr: booking.supplierNetIdr,
                      platformCommissionIdr: booking.platformCommissionIdr,
                    })

              await postDoubleEntryJournalTx(tx, randomUUID(), postings)

              const outboxRows = await tx
                .insert(notificationsOutbox)
                .values({
                  bookingId: booking.id,
                  recipientUserId: booking.userId,
                  channel: 'email',
                  templateCode: 'BOOKING_CONFIRMED',
                  payloadJson: {
                    bookingId: booking.id,
                    bookingCode: booking.bookingCode,
                    voucherCode,
                  },
                })
                .returning({ id: notificationsOutbox.id })
              const outbox = outboxRows.at(0)

              await enqueueJobInTx(
                tx,
                'voucher.generate-pdf',
                { bookingId: booking.id },
                {
                  singletonKey: `voucher-pdf:${booking.id}`,
                  retryLimit: 5,
                  retryBackoff: true,
                },
              )
              if (outbox) {
                await enqueueJobInTx(
                  tx,
                  'notify.dispatch',
                  { outboxId: outbox.id },
                  {
                    singletonKey: `notify:${outbox.id}`,
                    retryLimit: 5,
                    retryBackoff: true,
                  },
                )
              }

              return {
                status: 200 as const,
                body: { ok: true, bookingConfirmed: true },
              }
            }

            if (payment.itineraryOrderId) {
              const orderRows = await tx
                .select()
                .from(itineraryOrders)
                .where(eq(itineraryOrders.id, payment.itineraryOrderId))
                .for('update')
                .limit(1)
              const order = orderRows.at(0)

              if (!order) {
                return {
                  status: 404 as const,
                  body: { error: 'Itinerary order not found.' },
                }
              }

              await tx
                .update(payments)
                .set({
                  dokuRequestId: verified.requestId!,
                  paymentReconciliationStatus: 'MATCHED',
                  paymentStatus: 'SUCCESS',
                  actualReceivedIdr: Number(verified.amountIdr),
                  paidAt: new Date(),
                })
                .where(eq(payments.id, payment.id))

              await tx
                .update(itineraryOrders)
                .set({ orderStatus: 'PAID' })
                .where(eq(itineraryOrders.id, order.id))

              await postDoubleEntryJournalTx(
                tx,
                randomUUID(),
                buildItineraryOrderLedgerPostings({
                  itineraryOrderId: order.id,
                  priceIdr: Number(verified.amountIdr),
                }),
              )

              await enqueueJobInTx(
                tx,
                'itinerary.generate-pdf',
                { orderId: order.id },
                {
                  singletonKey: `itinerary-pdf:${order.id}`,
                  retryLimit: 5,
                  retryBackoff: true,
                },
              )

              return {
                status: 200 as const,
                body: { ok: true, itineraryPaid: true },
              }
            }

            return {
              status: 400 as const,
              body: { error: 'Orphan payment record.' },
            }
          },
        )

        return Response.json(result.body, { status: result.status })
      },
    },
  },
})
