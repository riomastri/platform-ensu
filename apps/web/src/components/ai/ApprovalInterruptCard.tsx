import {
  Badge,
  Button,
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@encounter/ui'
import { ShieldCheck, XCircle } from 'lucide-react'

export interface ApprovalInterruptCardProps {
  toolCallId: string
  toolName: string
  input: Record<string, unknown>
  onApprove: (toolCallId: string) => void
  onDeny: (toolCallId: string) => void
  isSubmitting?: boolean
}

export function ApprovalInterruptCard({
  toolCallId,
  toolName,
  input,
  onApprove,
  onDeny,
  isSubmitting = false,
}: ApprovalInterruptCardProps) {
  return (
    <Card className="border-amber-300 bg-amber-50/70 dark:bg-amber-950/20">
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck className="size-4 text-amber-600" />
            <span>Konfirmasi Tindakan / Action Approval Required</span>
          </CardTitle>
          <Badge variant="outline">{toolName}</Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-2 text-xs text-muted-foreground">
        <p>
          AI Concierge meminta persetujuan Anda sebelum membuat permintaan
          pemesanan resmi (<code>{toolName}</code>).
        </p>
        <pre className="overflow-x-auto rounded-md bg-background p-2 text-[11px] text-foreground">
          {JSON.stringify(input, null, 2)}
        </pre>
      </CardContent>
      <CardFooter className="flex gap-2">
        <Button
          size="sm"
          disabled={isSubmitting}
          onClick={() => onApprove(toolCallId)}
        >
          Konfirmasi & Lanjutkan
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={isSubmitting}
          onClick={() => onDeny(toolCallId)}
        >
          <XCircle className="mr-1 size-3.5" />
          Batalkan
        </Button>
      </CardFooter>
    </Card>
  )
}
