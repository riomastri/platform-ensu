import { formatIdr } from '@encounter/shared'
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@encounter/ui'
import { createFileRoute, useRouter } from '@tanstack/react-router'

import {
  approveAndExecuteRefundFn,
  executeLateCancelT4SettlementFn,
  getAdminOperationsFn,
} from '#/server/admin-ops.functions'

export const Route = createFileRoute('/_admin/admin/operations')({
  loader: async () => getAdminOperationsFn(),
  component: AdminOperationsScreen,
})

function AdminOperationsScreen() {
  const data = Route.useLoaderData()
  const router = useRouter()

  const handleT4Settle = async (bookingId: string) => {
    await executeLateCancelT4SettlementFn({ data: { bookingId } })
    await router.invalidate()
  }

  const handleExecuteRefund = async (refundId: string) => {
    await approveAndExecuteRefundFn({ data: { refundId } })
    await router.invalidate()
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="font-heading text-2xl font-bold">
          Admin & CS Operations
        </h1>
        <Badge>Role: {data.actorRole}</Badge>
      </div>

      {data.splitFallbackPayments.length > 0 ? (
        <Alert variant="destructive">
          <AlertDescription>
            RED ALERT: {data.splitFallbackPayments.length} DOKU payment(s) fell
            back to platform default account (
            <code>FALLBACK_DEFAULT_ACCOUNT</code>
            ). Manual supplier payout reconciliation required!
          </AlertDescription>
        </Alert>
      ) : null}

      <Tabs defaultValue="bookings">
        <TabsList>
          <TabsTrigger value="bookings">
            Bookings ({data.recentBookings.length})
          </TabsTrigger>
          <TabsTrigger value="wise">
            Wise Review ({data.manualReviewPayments.length})
          </TabsTrigger>
          <TabsTrigger value="disputes">
            Disputes & Refunds (
            {data.openDisputes.length + data.pendingRefunds.length})
          </TabsTrigger>
          <TabsTrigger value="ai">
            AI Escalations & Quota ({data.openEscalations.length})
          </TabsTrigger>
          <TabsTrigger value="ledger">
            Ledger ({data.recentLedger.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="bookings" className="mt-4 space-y-3">
          {data.recentBookings.map((b) => (
            <Card key={b.id}>
              <CardContent className="flex items-center justify-between py-4 text-sm">
                <div>
                  <strong>{b.bookingCode}</strong> — {b.bookingStatus} /{' '}
                  {b.settlementStatus}
                  <div className="text-xs text-muted-foreground">
                    Gross {formatIdr(b.grossTotalIdr)} | Supplier Net{' '}
                    {formatIdr(b.supplierNetIdr)}
                  </div>
                </div>
                {b.operatorTier === '3P' && b.settlementStatus === 'HELD' ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void handleT4Settle(b.id)}
                  >
                    Settle Late-Cancel T4
                  </Button>
                ) : null}
              </CardContent>
            </Card>
          ))}
        </TabsContent>

        <TabsContent value="wise" className="mt-4 space-y-3">
          {data.manualReviewPayments.map((p) => (
            <Card key={p.id}>
              <CardContent className="flex items-center justify-between py-4 text-sm">
                <div>
                  <strong>{p.wiseRefCode ?? p.id}</strong> — Expected{' '}
                  {formatIdr(p.expectedIdr)} / Received{' '}
                  {formatIdr(p.actualReceivedIdr ?? 0)}
                </div>
                <Badge variant="destructive">{p.paymentStatus}</Badge>
              </CardContent>
            </Card>
          ))}
        </TabsContent>

        <TabsContent value="disputes" className="mt-4 space-y-3">
          {data.pendingRefunds.map((r) => (
            <Card key={r.id}>
              <CardContent className="flex items-center justify-between py-4 text-sm">
                <span>
                  Refund {r.reasonType} — {formatIdr(r.refundAmountIdr)} (
                  {r.status})
                </span>
                {r.status !== 'EXECUTED' && data.actorRole === 'admin' ? (
                  <Button
                    size="sm"
                    onClick={() => void handleExecuteRefund(r.id)}
                  >
                    Approve & Execute Refund
                  </Button>
                ) : null}
              </CardContent>
            </Card>
          ))}
        </TabsContent>

        <TabsContent value="ai" className="mt-4 space-y-3">
          {data.openEscalations.map((e) => (
            <Card key={e.id}>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">
                  {e.category} — {e.status}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                {e.summaryScrubbed}
              </CardContent>
            </Card>
          ))}
        </TabsContent>

        <TabsContent value="ledger" className="mt-4 space-y-2">
          {data.recentLedger.map((entry) => (
            <Card key={entry.id}>
              <CardContent className="flex items-center justify-between py-3 text-xs">
                <span>
                  <strong>{entry.accountCode}</strong> ({entry.direction})
                </span>
                <span className="font-mono">{formatIdr(entry.amountIdr)}</span>
              </CardContent>
            </Card>
          ))}
        </TabsContent>
      </Tabs>
    </div>
  )
}
