import {
  WORKER_QUEUES,
  createBossEnqueueJob,
  createBossInstance,
  createWorkerDb,
  createWorkerPool,
} from './boss'
import { handleComplaintWindowElapsedJob } from './jobs/complaint-window'
import { handleDokuReconcileJob } from './jobs/doku-reconcile'
import { handleItineraryPdfJob } from './jobs/itinerary-pdf'
import { handleNotifyDispatchJob } from './jobs/notify'
import { handlePaymentTimeoutJob } from './jobs/payment-timeout'
import { handleRagSyncJob } from './jobs/rag-sync'
import { handleReviewTimeoutJob } from './jobs/review-timeout'
import { handleVoucherPdfJob } from './jobs/voucher-pdf'
import { handleWisePollMutationsJob } from './jobs/wise-reconcile'
import type { VoucherPdfPayload } from './jobs/voucher-pdf'
import type { ReviewTimeoutPayload } from './jobs/review-timeout'
import type { RagSyncPayload } from './jobs/rag-sync'
import type { PaymentTimeoutPayload } from './jobs/payment-timeout'
import type { NotifyDispatchPayload } from './jobs/notify'
import type { ItineraryPdfPayload } from './jobs/itinerary-pdf'
import type { ComplaintWindowElapsedPayload } from './jobs/complaint-window'

async function startWorker() {
  const pool = createWorkerPool()
  const db = createWorkerDb(pool)
  const boss = createBossInstance()

  boss.on('error', (error) => {
    console.error('[worker] pg-boss error:', error)
  })

  await boss.start()

  for (const queueName of Object.values(WORKER_QUEUES)) {
    await boss.createQueue(queueName)
  }

  await boss.work<ReviewTimeoutPayload>(
    WORKER_QUEUES.BOOKING_REVIEW_TIMEOUT,
    async (jobs) => {
      for (const job of jobs) {
        await handleReviewTimeoutJob(db, job.data)
      }
    },
  )

  await boss.work<PaymentTimeoutPayload>(
    WORKER_QUEUES.BOOKING_PAYMENT_TIMEOUT,
    async (jobs) => {
      for (const job of jobs) {
        await handlePaymentTimeoutJob(db, job.data)
      }
    },
  )

  await boss.work<VoucherPdfPayload>(
    WORKER_QUEUES.VOUCHER_GENERATE_PDF,
    async (jobs) => {
      for (const job of jobs) {
        await handleVoucherPdfJob(db, job.data)
      }
    },
  )

  await boss.work<ItineraryPdfPayload>(
    WORKER_QUEUES.ITINERARY_GENERATE_PDF,
    async (jobs) => {
      for (const job of jobs) {
        await handleItineraryPdfJob(db, job.data)
      }
    },
  )

  await boss.work<NotifyDispatchPayload>(
    WORKER_QUEUES.NOTIFY_DISPATCH,
    async (jobs) => {
      for (const job of jobs) {
        await handleNotifyDispatchJob(db, job.data)
      }
    },
  )

  const enqueueJob = createBossEnqueueJob(boss)

  await boss.work(WORKER_QUEUES.DOKU_RECONCILE, async () => {
    await handleDokuReconcileJob(db, { enqueueJob })
  })

  await boss.work(WORKER_QUEUES.WISE_POLL_MUTATIONS, async () => {
    await handleWisePollMutationsJob(db, { enqueueJob })
  })

  await boss.work<ComplaintWindowElapsedPayload>(
    WORKER_QUEUES.COMPLAINT_WINDOW_ELAPSED,
    async (jobs) => {
      for (const job of jobs) {
        await handleComplaintWindowElapsedJob(db, job.data)
      }
    },
  )

  await boss.work<RagSyncPayload>(WORKER_QUEUES.AI_RAG_SYNC, async (jobs) => {
    for (const job of jobs) {
      await handleRagSyncJob(db, job.data)
    }
  })

  await boss.schedule(WORKER_QUEUES.DOKU_RECONCILE, '*/5 * * * *')
  await boss.schedule(WORKER_QUEUES.WISE_POLL_MUTATIONS, '*/5 * * * *')
  await boss.schedule(WORKER_QUEUES.AI_RAG_SYNC, '0 */6 * * *')

  console.info('[worker] pg-boss v12 worker started with 9 registered queues.')

  const shutdown = async () => {
    console.info('[worker] Shutting down gracefully...')
    await boss.stop()
    await pool.end()
    process.exit(0)
  }

  process.on('SIGINT', () => void shutdown())
  process.on('SIGTERM', () => void shutdown())
}

startWorker().catch((error) => {
  console.error('[worker] Fatal startup error:', error)
  process.exit(1)
})
