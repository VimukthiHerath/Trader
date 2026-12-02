import { toCents, formatCents } from './money.ts'
import type { InvoiceLine } from './types.ts'

export interface ReAddResult {
  status: 'ok' | 'gap' | 'unreadable' | 'no_total'
  computed_cents: number
  printed_cents: number | null
  /** printed - computed. Positive = the invoice prints more than its lines add up to. */
  gap_cents: number
  missing_amount_lines: number[]
}

/** Re-add every printed line amount and compare with the printed total. Any gap, however small, is a gap. */
export function reAddInvoice(lines: InvoiceLine[], printedTotal: number | string | null): ReAddResult {
  let sum = 0
  const missing: number[] = []
  lines.forEach((l, i) => {
    const c = toCents(l.amount)
    if (c === null) missing.push(i)
    else sum += c
  })
  const printed = toCents(printedTotal)
  if (printed === null) {
    return { status: 'no_total', computed_cents: sum, printed_cents: null, gap_cents: 0, missing_amount_lines: missing }
  }
  if (missing.length) {
    return { status: 'unreadable', computed_cents: sum, printed_cents: printed, gap_cents: printed - sum, missing_amount_lines: missing }
  }
  const gap = printed - sum
  return { status: gap === 0 ? 'ok' : 'gap', computed_cents: sum, printed_cents: printed, gap_cents: gap, missing_amount_lines: missing }
}

export function describeGap(r: ReAddResult, currency: string): string {
  if (r.status === 'gap') {
    const dir = r.gap_cents > 0 ? 'more' : 'less'
    return `The lines add up to ${formatCents(r.computed_cents, currency)} but the invoice prints ${formatCents(r.printed_cents, currency)}, which is ${formatCents(Math.abs(r.gap_cents), currency)} ${dir} than the lines.`
  }
  return ''
}
