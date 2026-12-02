// Reasoning layer, step 3: the ASYCUDA-ready layout. We prepare data only; nothing here submits to Customs.
import type { Analysis } from './analyse.ts'
import { formatHs } from './hs.ts'
import { formatCents, toCents } from './money.ts'
import { INCOTERM_NAMED_PLACE } from './rules.ts'
import type { Incoterm, ReviewState } from './types.ts'

export interface CusdecBox {
  box: string
  label: string
  value: string
  /** 'agent' = amber: the agent still fills or confirms this in ASYCUDA. */
  status: 'ready' | 'agent'
  note?: string
  /** How the agent changes this box: type it here (a review field, or the exchange rate), or jump to the panel that works it out. */
  edit?: { kind: 'field'; key: string } | { kind: 'rate' } | { kind: 'goto'; target: string }
}

export interface CusdecSection {
  title: string
  boxes: CusdecBox[]
}

const isIncoterm = (v: string): v is Incoterm => v in INCOTERM_NAMED_PLACE

/**
 * Box 20: the Incoterm and its named place. The place printed on the invoice wins. Without one, it is the port of
 * loading for FOB-type terms and the port of discharge for CIF/CFR-type terms (CIF Colombo, FOB Shanghai).
 */
export function deliveryTerms(f: (k: string) => string): string {
  const term = f('incoterm').toUpperCase()
  if (!term) return ''
  const printed = f('incoterm_place')
  if (printed) return `${term} ${printed}`
  if (!isIncoterm(term)) return term
  const port = INCOTERM_NAMED_PLACE[term] === 'destination' ? f('port_discharge') : f('port_loading')
  return [term, port].filter(Boolean).join(' ')
}

function deliveryTermsNote(f: (k: string) => string): string | undefined {
  const term = f('incoterm').toUpperCase()
  if (!term || f('incoterm_place') || !isIncoterm(term)) return undefined
  return `Place taken from the bill of lading (${INCOTERM_NAMED_PLACE[term] === 'destination' ? 'port of discharge' : 'port of loading'}), as the invoice names none`
}

export function buildCusdec(review: ReviewState, a: Analysis): CusdecSection[] {
  const f = (k: string) => review.fields[k]?.value ?? ''
  const ccy = f('currency')
  const rate = review.customs.exchange_rate
  const box = (b: string, label: string, value: string, agent = false, note?: string, edit?: CusdecBox['edit']): CusdecBox => ({
    box: b, label, value, status: agent || !value ? 'agent' : 'ready', note, edit,
  })
  const fld = (key: string): CusdecBox['edit'] => ({ kind: 'field', key })
  const goto = (target: string): CusdecBox['edit'] => ({ kind: 'goto', target })
  const hsConfirmed = !!review.hs?.confirmed

  const money = a.customs
  const freightStr = !money.adds_freight ? 'Included in price' : formatCents(money.freight_cents, ccy)
  const insStr = money.adds_insurance ? formatCents(money.insurance_cents, ccy) : 'Included in price'

  return [
    {
      title: 'Parties',
      boxes: [
        box('1', 'Declaration type', '', true, 'You choose the regime in ASYCUDA'),
        box('2', 'Exporter', f('exporter_name'), false, undefined, fld('exporter_name')),
        box('8', 'Consignee', f('importer_name'), false, undefined, fld('importer_name')),
        box('8', 'Consignee TIN', f('importer_tin'), true, f('importer_tin') ? 'From the invoice — check it' : 'Add the importer TIN', fld('importer_tin')),
        box('14', 'Declarant', f('agent_name'), !f('agent_name'), f('agent_name') ? undefined : 'Set your name once in Settings'),
        box('14', 'Declarant TIN', f('agent_tin'), true, f('agent_tin') ? 'From your settings' : 'Set it once in Settings'),
      ],
    },
    {
      title: 'Countries and transport',
      boxes: [
        box('15', 'Country of export', f('country_export'), false, undefined, fld('country_export')),
        box('16', 'Country of origin', f('country_origin'), false, undefined, fld('country_origin')),
        box('17', 'Country of destination', 'Sri Lanka'),
        box('18', 'Vessel', f('vessel'), false, undefined, fld('vessel')),
        box('21', 'Voyage', f('voyage'), false, undefined, fld('voyage')),
        box('40', 'Previous document (B/L number)', f('bl_number'), false, undefined, fld('bl_number')),
        box('', 'Container', f('container_no'), false, undefined, fld('container_no')),
      ],
    },
    {
      title: 'Value',
      boxes: [
        box('20', 'Delivery terms', deliveryTerms(f), false, deliveryTermsNote(f), goto('values-panel')),
        box('22', 'Currency and invoice value', f('invoice_value') && ccy ? `${ccy} ${f('invoice_value')}` : '', false, undefined, fld('invoice_value')),
        box('23', 'Exchange rate', rate, !rate, rate ? 'Entered by you' : 'Enter the daily Customs rate', { kind: 'rate' }),
        box('42', 'Item price', f('invoice_value') && ccy ? `${ccy} ${f('invoice_value')}` : '', false, undefined, fld('invoice_value')),
        box('', 'Freight', freightStr, money.freight_is_notional, money.freight_is_notional ? `Notional ${money.freight_pct_used}% of FOB. Replace it with the actual freight if you have it` : undefined, goto('customs-panel')),
        box('', 'Insurance', insStr, money.insurance_is_notional, money.insurance_is_notional ? 'Notional 1.5% of FOB. Replace it with the actual figure if you have it' : undefined, goto('customs-panel')),
        box('', 'Other charges', money.other_cents ? formatCents(money.other_cents, ccy) : '', false, undefined, goto('customs-panel')),
        box('', 'CIF value', money.cif_cents !== null ? formatCents(money.cif_cents, ccy) : '', !money.complete || money.freight_is_notional || money.insurance_is_notional,
          money.freight_is_notional || money.insurance_is_notional ? 'Includes estimated freight or insurance' : undefined, goto('customs-panel')),
        box('', 'CIF value in LKR', money.cif_lkr_cents !== null ? formatCents(money.cif_lkr_cents, 'LKR') : '', true, 'Your rate × CIF. ASYCUDA works out the final figure', goto('customs-panel')),
      ],
    },
    {
      title: 'Goods',
      boxes: [
        box('31', 'Description of goods', f('goods_description'), false, undefined, fld('goods_description')),
        box('31', 'Marks and numbers', f('marks'), false, undefined, fld('marks')),
        box('31', 'Packages', f('packages'), false, undefined, fld('packages')),
        box('33', 'HS code', review.hs ? formatHs(review.hs.code) : '', !hsConfirmed, hsConfirmed ? 'Confirmed by you' : 'Confirm the code', goto('hs-panel')),
        box('35', 'Gross weight (kg)', f('gross_weight'), false, undefined, fld('gross_weight')),
        box('38', 'Net weight (kg)', f('net_weight'), false, undefined, fld('net_weight')),
      ],
    },
  ]
}

export function cusdecAsText(sections: CusdecSection[]): string {
  return sections
    .map((s) => `${s.title.toUpperCase()}\n` + s.boxes.map((b) => `${b.box ? `Box ${b.box} ` : ''}${b.label}: ${b.value || '—'}`).join('\n'))
    .join('\n\n')
}

export interface SheetRow {
  line: number
  description: string
  hs_code: string
  hs_confirmed: boolean
  quantity: number | null
  unit: string
  unit_price: number | null
  amount: number | null
}

export function buildLineSheet(review: ReviewState): SheetRow[] {
  return review.invoice_lines.map((l, i) => {
    const choice = review.line_hs[i]
    return {
      line: i + 1,
      description: l.description,
      hs_code: formatHs(choice?.code ?? l.hs_code),
      hs_confirmed: !!choice?.confirmed,
      quantity: l.quantity,
      unit: l.unit ?? '',
      unit_price: l.unit_price,
      amount: l.amount,
    }
  })
}

const csvCell = (v: string | number | null | boolean) => {
  const s = v === null ? '' : String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function lineSheetCsv(rows: SheetRow[], currency: string): string {
  const header = ['Line', 'Description', 'HS code', 'HS confirmed', 'Quantity', 'Unit', `Unit price (${currency})`, `Value (${currency})`]
  const body = rows.map((r) => [r.line, r.description, r.hs_code, r.hs_confirmed ? 'Yes' : 'No', r.quantity, r.unit, r.unit_price, r.amount])
  return [header, ...body].map((r) => r.map(csvCell).join(',')).join('\r\n')
}

/** Two numbers the agent can sanity check the sheet against. */
export function sheetTotals(rows: SheetRow[]): { amount_cents: number } {
  return { amount_cents: rows.reduce((s, r) => s + (toCents(r.amount) ?? 0), 0) }
}
