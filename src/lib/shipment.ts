// Glue between a stored shipment and the reasoning layer.
import { analyse, type Analysis } from '@core/analyse.ts'
import type { HsHistoryRow, ReferenceData, ShipmentStatus } from '@core/types.ts'
import type { ShipmentRecord } from './types.ts'

export function analyseRecord(rec: ShipmentRecord, ref: ReferenceData, history: HsHistoryRow[]): Analysis | null {
  if (!rec.review) return null
  return analyse({ review: rec.review, extracted: rec.extracted, docs: rec.docs, ref, history, read: true })
}

export function statusFor(rec: ShipmentRecord, a: Analysis | null, done: boolean): ShipmentStatus {
  if (done) return 'done'
  if (!a) return 'needs_checking'
  return a.readiness.ready ? 'ready' : 'needs_checking'
}

export const STATUS_LABEL: Record<ShipmentStatus, string> = {
  needs_checking: 'Needs checking',
  ready: 'Ready',
  done: 'Done',
}
