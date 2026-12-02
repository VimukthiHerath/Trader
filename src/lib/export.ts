import type { Analysis } from '@core/analyse.ts'
import { buildLineSheet, lineSheetCsv } from '@core/output.ts'
import type { ReviewState } from '@core/types.ts'
import { download } from './utils.ts'

function baseName(reference: string): string {
  return (reference || 'shipment').replace(/[^\w\-]+/g, '_')
}

export function exportCsv(review: ReviewState, reference: string) {
  const rows = buildLineSheet(review)
  const csv = lineSheetCsv(rows, review.fields.currency?.value || '')
  // BOM so Excel opens UTF-8 correctly.
  download(`${baseName(reference)}-lines.csv`, new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }))
}

export async function exportXlsx(review: ReviewState, analysis: Analysis, reference: string) {
  const XLSX = await import('xlsx')
  const ccy = review.fields.currency?.value || ''
  const rows = buildLineSheet(review)
  const lines = [
    ['Line', 'Description', 'HS code', 'HS confirmed', 'Quantity', 'Unit', `Unit price (${ccy})`, `Value (${ccy})`],
    ...rows.map((r) => [r.line, r.description, r.hs_code, r.hs_confirmed ? 'Yes' : 'No', r.quantity, r.unit, r.unit_price, r.amount]),
  ]
  const f = (k: string) => review.fields[k]?.value ?? ''
  const c = analysis.customs
  const shipment = [
    ['Importer', f('importer_name')],
    ['Exporter', f('exporter_name')],
    ['Invoice number', f('invoice_no')],
    ['Invoice date', f('invoice_date')],
    ['Currency', ccy],
    ['Incoterm', f('incoterm')],
    ['Invoice value', f('invoice_value')],
    ['Freight', c.adds_freight ? c.freight_cents / 100 : 'Included in price'],
    ['Insurance', c.adds_insurance ? c.insurance_cents / 100 : 'Included in price'],
    ['Other charges', c.other_cents / 100],
    ['CIF value', c.cif_cents === null ? '' : c.cif_cents / 100],
    ['Exchange rate', review.customs.exchange_rate],
    ['B/L number', f('bl_number')],
    ['Vessel', f('vessel')],
    ['Container', f('container_no')],
    ['Gross weight (kg)', f('gross_weight')],
    ['Net weight (kg)', f('net_weight')],
    [],
    ['Prepared by TradeFlow AI. Data only: create and submit the CusDec in ASYCUDA.'],
  ]
  const wb = XLSX.utils.book_new()
  const ws1 = XLSX.utils.aoa_to_sheet(lines)
  ws1['!cols'] = [{ wch: 6 }, { wch: 44 }, { wch: 12 }, { wch: 14 }, { wch: 10 }, { wch: 8 }, { wch: 16 }, { wch: 16 }]
  XLSX.utils.book_append_sheet(wb, ws1, 'Lines')
  const ws2 = XLSX.utils.aoa_to_sheet(shipment)
  ws2['!cols'] = [{ wch: 22 }, { wch: 40 }]
  XLSX.utils.book_append_sheet(wb, ws2, 'Shipment')
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
  download(`${baseName(reference)}-lines.xlsx`, new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
}
