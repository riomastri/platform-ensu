import { formatIdr } from '@encounter/shared'
import {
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
import { Link, createFileRoute, useRouter } from '@tanstack/react-router'

import {
  getSupplierDashboardFn,
  updateSupplierScheduleQuotaFn,
} from '#/server/supplier.functions'

export const Route = createFileRoute('/_supplier/supplier/')({
  loader: async () => getSupplierDashboardFn(),
  component: SupplierDashboardScreen,
})

function SupplierDashboardScreen() {
  const data = Route.useLoaderData()
  const router = useRouter()

  const handleToggleBlackout = async (
    scheduleId: string,
    totalCapacity: number,
    isBlackout: boolean,
  ) => {
    await updateSupplierScheduleQuotaFn({
      data: { scheduleId, totalCapacity, isBlackout: !isBlackout },
    })
    await router.invalidate()
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-heading text-2xl font-bold">
            {data.supplier?.displayName ?? 'Supplier Dashboard'}
          </h1>
          <p className="text-xs text-muted-foreground">
            KYB Status: {data.supplier?.kybStatus} • Urgent SLA:{' '}
            {data.supplier?.isUrgentApproved ? 'Approved' : 'Standard 4h'}
          </p>
        </div>
      </div>

      <Tabs defaultValue="requests">
        <TabsList>
          <TabsTrigger value="requests">
            Bookings ({data.bookings.length})
          </TabsTrigger>
          <TabsTrigger value="schedules">
            Manual Quota & Blackout ({data.schedules.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="requests" className="mt-4 space-y-4">
          {data.bookings.map((b) => (
            <Card key={b.id}>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle className="text-base">{b.bookingCode}</CardTitle>
                <Badge>{b.bookingStatus}</Badge>
              </CardHeader>
              <CardContent className="flex items-center justify-between text-sm">
                <div>
                  <p>
                    {b.serviceStartDate} → {b.serviceEndDate} •{' '}
                    {formatIdr(b.supplierNetIdr)} net
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Traveler PII:{' '}
                    {b.travelerContact.email &&
                    b.travelerContact.email !== '[HIDDEN_UNTIL_CONFIRMED]'
                      ? b.travelerContact.email
                      : 'Masked until BOOKING_CONFIRMED'}
                  </p>
                </div>
                <Link to="/supplier/bookings/$id" params={{ id: b.id }}>
                  <Button size="sm">Open Detail</Button>
                </Link>
              </CardContent>
            </Card>
          ))}
        </TabsContent>

        <TabsContent value="schedules" className="mt-4 space-y-3">
          {data.schedules.map((s) => (
            <Card key={s.id}>
              <CardContent className="flex items-center justify-between py-4 text-sm">
                <div>
                  <strong>{s.serviceDate}</strong> ({s.slotLabel}) —{' '}
                  {s.capacityBasis}
                  <div className="text-xs text-muted-foreground">
                    Committed: {s.committedCapacity} / Total: {s.totalCapacity}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant={s.isBlackout ? 'destructive' : 'outline'}
                  onClick={() =>
                    void handleToggleBlackout(
                      s.id,
                      s.totalCapacity,
                      s.isBlackout,
                    )
                  }
                >
                  {s.isBlackout ? 'Blackout Active' : 'Mark Blackout'}
                </Button>
              </CardContent>
            </Card>
          ))}
        </TabsContent>
      </Tabs>
    </div>
  )
}
