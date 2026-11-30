import { useState } from 'react'
import type { FormEvent } from 'react'
import { formatIdr } from '@encounter/shared'
import type { InventoryMode } from '@encounter/shared'
import { cn } from 'cn'
import { Button } from './button'
import { Input } from './input'
import { Label } from './label'

export interface BookingFormValues {
  startDate: string
  endDate: string
  paxCount: number
  unitCount: number
}

export interface BookingFormProps {
  experienceTitle: string
  basePriceIdr: number
  inventoryMode: InventoryMode
  maxPaxPerUnit?: number | null
  isFrozenSafety?: boolean
  disabledReason?: string | null
  onSubmit: (values: BookingFormValues) => void | Promise<void>
  className?: string
}

export function BookingForm({
  experienceTitle,
  basePriceIdr,
  inventoryMode,
  maxPaxPerUnit,
  isFrozenSafety = false,
  disabledReason,
  onSubmit,
  className,
}: BookingFormProps) {
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [paxCount, setPaxCount] = useState(1)
  const [unitCount, setUnitCount] = useState(1)
  const [submitting, setSubmitting] = useState(false)

  const estimatedTotal =
    inventoryMode === 'PER_UNIT'
      ? basePriceIdr * unitCount
      : basePriceIdr * paxCount

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (isFrozenSafety || submitting) return
    setSubmitting(true)
    try {
      await onSubmit({
        startDate,
        endDate: endDate || startDate,
        paxCount,
        unitCount,
      })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form
      data-slot="booking-form"
      onSubmit={handleSubmit}
      className={cn(
        'flex flex-col gap-4 rounded-xl border border-border bg-card p-5',
        className,
      )}
    >
      <div>
        <h3 className="text-base font-semibold">{experienceTitle}</h3>
        <p className="text-sm text-muted-foreground">
          {formatIdr(basePriceIdr)} /{' '}
          {inventoryMode === 'PER_UNIT' ? 'unit' : 'pax'}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ensu-booking-start">Start Date</Label>
          <Input
            id="ensu-booking-start"
            type="date"
            required
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ensu-booking-end">End Date</Label>
          <Input
            id="ensu-booking-end"
            type="date"
            value={endDate}
            min={startDate || undefined}
            onChange={(e) => setEndDate(e.target.value)}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ensu-booking-pax">Participants (Pax)</Label>
          <Input
            id="ensu-booking-pax"
            type="number"
            min={1}
            max={
              inventoryMode === 'PER_UNIT' && maxPaxPerUnit
                ? unitCount * maxPaxPerUnit
                : undefined
            }
            required
            value={paxCount}
            onChange={(e) =>
              setPaxCount(
                Math.max(1, Number.parseInt(e.target.value || '1', 10)),
              )
            }
          />
        </div>

        {inventoryMode === 'PER_UNIT' ? (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ensu-booking-unit">Units</Label>
            <Input
              id="ensu-booking-unit"
              type="number"
              min={1}
              required
              value={unitCount}
              onChange={(e) =>
                setUnitCount(
                  Math.max(1, Number.parseInt(e.target.value || '1', 10)),
                )
              }
            />
          </div>
        ) : null}
      </div>

      <div className="flex items-center justify-between border-t border-border pt-3 text-sm">
        <span className="text-muted-foreground">Estimated Total (IDR)</span>
        <span className="font-semibold">{formatIdr(estimatedTotal)}</span>
      </div>

      {disabledReason ? (
        <p className="text-xs font-medium text-destructive">{disabledReason}</p>
      ) : null}

      <Button
        type="submit"
        disabled={isFrozenSafety || submitting || !startDate}
        className="w-full"
      >
        {submitting ? 'Submitting...' : 'Request to Book'}
      </Button>
    </form>
  )
}
