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
import { createFileRoute, useRouter } from '@tanstack/react-router'

import {
  approveSupplierKybFn,
  getAdminCatalogFn,
  getKybDocPresignedUrlFn,
  toggleExperienceSafetyFreezeFn,
} from '#/server/admin-catalog.functions'

export const Route = createFileRoute('/_admin/admin/catalog')({
  loader: async () => getAdminCatalogFn(),
  component: AdminCatalogScreen,
})

function AdminCatalogScreen() {
  const data = Route.useLoaderData()
  const router = useRouter()

  const handleToggleFreeze = async (
    experienceId: string,
    isFrozenSafety: boolean,
  ) => {
    await toggleExperienceSafetyFreezeFn({
      data: { experienceId, isFrozenSafety: !isFrozenSafety },
    })
    await router.invalidate()
  }

  const handleApproveKyb = async (supplierId: string) => {
    await approveSupplierKybFn({
      data: {
        supplierId,
        kybStatus: 'APPROVED',
        isActive: true,
        isUrgentApproved: true,
      },
    })
    await router.invalidate()
  }

  const handleViewKybDoc = async (r2Key: string) => {
    const res = await getKybDocPresignedUrlFn({ data: { r2Key } })
    window.open(res.url, '_blank', 'noopener,noreferrer')
  }

  return (
    <div className="space-y-6">
      <h1 className="font-heading text-2xl font-bold">
        Admin Catalog, KYB & Safety Freeze
      </h1>

      <Tabs defaultValue="experiences">
        <TabsList>
          <TabsTrigger value="experiences">
            Experiences ({data.experiences.length})
          </TabsTrigger>
          <TabsTrigger value="suppliers">
            Suppliers & KYB ({data.suppliers.length})
          </TabsTrigger>
          <TabsTrigger value="docs">
            KYB Docs ({data.kybDocs.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="experiences" className="mt-4 space-y-3">
          {data.experiences.map((exp) => (
            <Card key={exp.id}>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle className="text-base">{exp.titleEn}</CardTitle>
                <div className="flex gap-2">
                  <Badge variant="outline">
                    {exp.inventoryMode} / {exp.capacityBasis}
                  </Badge>
                  <Badge
                    variant={exp.isFrozenSafety ? 'destructive' : 'secondary'}
                  >
                    {exp.isFrozenSafety
                      ? 'FROZEN (BMKG/Syahbandar)'
                      : exp.status}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="flex items-center justify-between text-sm">
                <span>
                  {formatIdr(exp.basePriceIdr)} • Tier {exp.operatorTier}
                </span>
                <Button
                  size="sm"
                  variant={exp.isFrozenSafety ? 'outline' : 'destructive'}
                  onClick={() =>
                    void handleToggleFreeze(exp.id, exp.isFrozenSafety)
                  }
                >
                  {exp.isFrozenSafety
                    ? 'Lift Safety Freeze'
                    : 'Emergency Safety Freeze'}
                </Button>
              </CardContent>
            </Card>
          ))}
        </TabsContent>

        <TabsContent value="suppliers" className="mt-4 space-y-3">
          {data.suppliers.map((sup) => (
            <Card key={sup.id}>
              <CardContent className="flex items-center justify-between py-4 text-sm">
                <div>
                  <strong>{sup.displayName}</strong>
                  <div className="text-xs text-muted-foreground">
                    KYB: {sup.kybStatus} | Active: {String(sup.isActive)} |
                    Urgent: {String(sup.isUrgentApproved)}
                  </div>
                </div>
                {sup.kybStatus !== 'APPROVED' ? (
                  <Button
                    size="sm"
                    onClick={() => void handleApproveKyb(sup.id)}
                  >
                    Approve KYB + Urgent
                  </Button>
                ) : (
                  <Badge>APPROVED</Badge>
                )}
              </CardContent>
            </Card>
          ))}
        </TabsContent>

        <TabsContent value="docs" className="mt-4 space-y-3">
          {data.kybDocs.map((doc) => (
            <Card key={doc.id}>
              <CardContent className="flex items-center justify-between py-4 text-sm">
                <span>
                  {doc.docType} — Policy: {doc.insurancePolicyRef ?? 'N/A'}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void handleViewKybDoc(doc.r2PrivateKey)}
                >
                  Presigned R2 View
                </Button>
              </CardContent>
            </Card>
          ))}
        </TabsContent>
      </Tabs>
    </div>
  )
}
