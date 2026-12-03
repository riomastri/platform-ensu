import { formatIdr } from '@encounter/shared'
import type { Locale } from '@encounter/shared'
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
import { Link, createFileRoute } from '@tanstack/react-router'

import { getMyBookingsHubFn } from '#/server/booking.functions'
import { getItineraryDownloadUrlFn } from '#/server/itineraries.functions'

export const Route = createFileRoute('/$locale/_traveler/bookings/')({
  loader: async () => getMyBookingsHubFn(),
  component: MyBookingsScreen,
})

function MyBookingsScreen() {
  const { locale } = Route.useParams()
  const safeLocale: Locale = locale === 'id' ? 'id' : 'en'
  const data = Route.useLoaderData()

  const handleDownloadPdf = async (orderId: string) => {
    const res = await getItineraryDownloadUrlFn({ data: { orderId } })
    window.open(res.signedUrl, '_blank', 'noopener,noreferrer')
  }

  return (
    <div className="space-y-6">
      <h1 className="font-heading text-3xl font-bold">My Bookings & Library</h1>

      <Tabs defaultValue="bookings">
        <TabsList>
          <TabsTrigger value="bookings">
            Bookings ({data.bookings.length})
          </TabsTrigger>
          <TabsTrigger value="itineraries">
            PDF Library ({data.itineraryOrders.length})
          </TabsTrigger>
          <TabsTrigger value="escalations">
            AI Escalations ({data.escalations.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="bookings" className="mt-4 space-y-4">
          {data.bookings.map((b) => (
            <Card key={b.id}>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle className="text-base">{b.bookingCode}</CardTitle>
                <Badge>{b.bookingStatus}</Badge>
              </CardHeader>
              <CardContent className="flex items-center justify-between text-sm">
                <span>
                  {b.serviceStartDate} → {b.serviceEndDate} •{' '}
                  {formatIdr(b.netPayableIdr)}
                </span>
                <div className="flex gap-2">
                  <Link
                    to="/$locale/bookings/$id"
                    params={{ locale: safeLocale, id: b.id }}
                  >
                    <Button size="sm" variant="outline">
                      Manage
                    </Button>
                  </Link>
                  {b.bookingStatus === 'BOOKING_CONFIRMED' ? (
                    <Link
                      to="/$locale/bookings/$id/voucher"
                      params={{ locale: safeLocale, id: b.id }}
                    >
                      <Button size="sm">Voucher</Button>
                    </Link>
                  ) : null}
                </div>
              </CardContent>
            </Card>
          ))}
        </TabsContent>

        <TabsContent value="itineraries" className="mt-4 space-y-4">
          {data.itineraryOrders.map((ord) => (
            <Card key={ord.id}>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle className="text-base">
                  Order {ord.id.slice(0, 8)}
                </CardTitle>
                <Badge variant="secondary">{ord.creditStatus}</Badge>
              </CardHeader>
              <CardContent className="flex items-center justify-between text-sm">
                <span>Status: {ord.orderStatus}</span>
                {ord.orderStatus === 'PDF_READY' ? (
                  <Button
                    size="sm"
                    onClick={() => void handleDownloadPdf(ord.id)}
                  >
                    Download Signed PDF
                  </Button>
                ) : null}
              </CardContent>
            </Card>
          ))}
        </TabsContent>

        <TabsContent value="escalations" className="mt-4 space-y-4">
          {data.escalations.map((esc) => (
            <Card key={esc.id}>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle className="text-base">{esc.category}</CardTitle>
                <Badge>{esc.status}</Badge>
              </CardHeader>
              <CardContent className="text-sm text-muted-foreground">
                {esc.summaryScrubbed}
              </CardContent>
            </Card>
          ))}
        </TabsContent>
      </Tabs>
    </div>
  )
}
