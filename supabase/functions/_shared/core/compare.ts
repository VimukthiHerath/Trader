// The Compare view: one row per fact, one column per document (invoice, packing list, bill of lading).
// Pure code. It reads what the reading layer saved for each document and decides, deterministically, whether
// the documents agree. It never edits anything.
import { normaliseValue } from './build.ts'
import { digits, formatHs, tokens } from './hs.ts'
import { reAddInvoice } from './invoice.ts'
import { formatCents, parseAmount } from './money.ts'
import { INCOTERM_NAMED_PLACE, VOLUME_TOLERANCE_PCT, WEIGHT_TOLERANCE_PCT } from './rules.ts'
import { compareQuantities, describeTotals, sumByUnit } from './units.ts'
import type { ExtractedDocument, Incoterm, InvoiceLine, PackingLine } from './types.ts'

export type CompareDoc = 'commercial_invoice' | 'packing_list' | 'bill_of_lading'
export const COMPARE_DOCS: CompareDoc[] = ['commercial_invoice', 'packing_list', 'bill_of_lading']

/**
 * match     the documents that show it agree
 * mismatch  they disagree (a real difference)
 * check     they can't be compared with confidence, or the combination is unusual: look at it
 * single    only one document shows it, so there is nothing to compare
 * none      no uploaded document shows it
 */
export type CompareStatus = 'match' | 'mismatch' | 'check' | 'single' | 'none'

export interface CompareRow {
  key: string
  label: string
  cells: Record<CompareDoc, string | null>
  status: CompareStatus
  /** Plain words about what differs or what to check. */
  note?: string
  /** True when a mismatch on this row should also appear under "Needs checking" (the others already have their own check). */
  issue: boolean
}

const present = (extracted: ExtractedDocument[], type: CompareDoc) => extracted.some((d) => d.type === type)

function read(extracted: ExtractedDocument[], type: CompareDoc, key: string): string {
  for (const d of extracted.filter((x) => x.type === type)) {
    const v = d.fields[key]?.value
    if (v !== null && v !== undefined && String(v).trim() !== '') return String(v).trim()
  }
  return ''
}

// ----------------------------------------------------------------------------- normalisers

const company = (s: string) => s.toLowerCase().replace(/\(?\b(pvt|private|ltd|limited|co|company|inc|plc|llc|corp|corporation)\b\.?\)?/g, '').replace(/[^a-z0-9]/g, '')
const alnum = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')
const marks = (s: string) => s.toUpperCase().replace(/\s+/g, ' ').trim()
const COUNTRY_ALIASES: Record<string, string> = {
  prc: 'china', 'peoplesrepublicofchina': 'china', 'prchina': 'china', 'republicofchina': 'china',
  uae: 'unitedarabemirates', usa: 'unitedstates', 'unitedstatesofamerica': 'unitedstates', uk: 'unitedkingdom', 'greatbritain': 'unitedkingdom',
  korea: 'southkorea', 'republicofkorea': 'southkorea', 'srilanka': 'srilanka',
}
const country = (s: string) => {
  const k = s.toLowerCase().replace(/[^a-z]/g, '')
  return COUNTRY_ALIASES[k] ?? k
}

/** Weight in kilograms from what the document printed ("20 MT", "820 KGS"), or null if it can't be read. */
function kg(raw: string): number | null {
  if (!raw) return null
  const n = normaliseValue('gross_weight', raw)
  // A unit we don't understand is left as printed ("5 pieces"), which is not a weight we can compare. A converted weight
  // ("20 MT" -> "20000") is a plain number and is fine.
  if (!/^\d+(\.\d+)?$/.test(n.value)) return null
  return parseAmount(n.value)
}
function m3(raw: string): number | null {
  if (!raw) return null
  const n = normaliseValue('volume', raw)
  if (n.check && !/^\d+(\.\d+)?$/.test(n.value)) return null
  return parseAmount(n.value)
}
const withinPct = (a: number, b: number, pct: number) => a === b || (Math.max(a, b) > 0 && (Math.abs(a - b) / Math.max(a, b)) * 100 <= pct)
const kgText = (n: number) => `${n.toLocaleString('en-US', { maximumFractionDigits: 3 })} kg`
const m3Text = (n: number) => `${n.toLocaleString('en-US', { maximumFractionDigits: 3 })} m³`

/** First whole number in "105 cartons" -> 105, plus the unit word. */
function packages(raw: string): { n: number; unit: string } | null {
  const m = raw.match(/(\d[\d,]*)\s*([A-Za-z]*)/)
  if (!m) return null
  return { n: Number(m[1].replace(/,/g, '')), unit: m[2].toLowerCase().replace(/s$/, '') }
}

function sameMeaning(a: string[], b: string[]): boolean {
  // Descriptions are worded differently on every document, so only a total lack of shared words counts as a doubt.
  const A = new Set(a), B = new Set(b)
  if (!A.size || !B.size) return true
  let shared = 0
  for (const t of A) if (B.has(t)) shared++
  return shared / Math.min(A.size, B.size) >= 0.25
}

// ----------------------------------------------------------------------------- the rows

interface Cell { display: string; norm: string | number | null }

type Getter = (type: CompareDoc) => Cell | null
interface Spec {
  key: string
  label: string
  get: Getter
  /** Do two cells agree? */
  agree: (a: Cell, b: Cell) => boolean | 'check'
  note: (cells: Cell[]) => string
  /** What to say when the two can't be compared with confidence (as opposed to clearly differing). */
  checkNote?: string
  issue: boolean
}

export function buildComparison(extracted: ExtractedDocument[], invoiceLines: InvoiceLine[], packingLines: PackingLine[]): CompareRow[] {
  const has = (t: CompareDoc) => present(extracted, t)
  const text = (key: Record<CompareDoc, string | null>, norm: (s: string) => string | number | null = (s) => s): Getter => (t) => {
    const k = key[t]
    if (!k) return null
    const v = read(extracted, t, k)
    return v ? { display: v, norm: norm(v) } : null
  }
  const eq = (a: Cell, b: Cell) => a.norm === b.norm
  const nameAgree = (a: Cell, b: Cell) => {
    const x = String(a.norm), y = String(b.norm)
    return x === y || x.includes(y) || y.includes(x)
  }
  const showAll = (cells: Cell[]) => cells.map((c) => `"${c.display}"`).join(' vs ')

  const specs: Spec[] = [
    {
      key: 'exporter', label: 'Exporter / shipper', issue: true,
      get: text({ commercial_invoice: 'exporter_name', packing_list: 'exporter_name', bill_of_lading: 'shipper' }, company),
      agree: nameAgree, note: (c) => `The seller is named differently: ${showAll(c)}.`,
    },
    {
      key: 'consignee', label: 'Consignee', issue: false,
      get: text({ commercial_invoice: 'consignee_name', packing_list: 'consignee_name', bill_of_lading: 'consignee_name' }, company),
      agree: nameAgree, note: (c) => `The buyer is named differently: ${showAll(c)}.`,
    },
    {
      key: 'invoice_no', label: 'Invoice number', issue: true,
      get: text({ commercial_invoice: 'invoice_no', packing_list: 'invoice_no', bill_of_lading: null }, alnum),
      agree: eq, note: (c) => `The invoice number does not match: ${showAll(c)}.`,
    },
    {
      key: 'origin', label: 'Country of origin', issue: true,
      get: text({ commercial_invoice: 'country_origin', packing_list: 'country_origin', bill_of_lading: null }, country),
      agree: eq, note: (c) => `The country of origin differs: ${showAll(c)}.`,
    },
    {
      key: 'description', label: 'Goods description', issue: false,
      get: (t) => {
        const fromLines = (lines: { description: string }[]) => [...new Set(lines.map((l) => l.description.trim()).filter(Boolean))].slice(0, 4).join('; ')
        const v = t === 'bill_of_lading'
          ? read(extracted, t, 'goods_description')
          : read(extracted, t, 'goods_description') || (t === 'commercial_invoice' ? fromLines(invoiceLines) : fromLines(packingLines))
        return v && has(t) ? { display: v, norm: v } : null
      },
      agree: (a, b) => (sameMeaning(tokens(String(a.norm)), tokens(String(b.norm))) ? true : 'check'),
      note: () => '',
      checkNote: 'The descriptions share almost no words. They may be describing different goods.',
    },
    {
      key: 'packages', label: 'Number of packages', issue: true,
      get: (t) => {
        const raw = t === 'packing_list' ? read(extracted, t, 'total_packages') : t === 'bill_of_lading' ? read(extracted, t, 'total_packages') : ''
        const p = raw ? packages(raw) : null
        return p ? { display: raw, norm: p.n } : null
      },
      agree: (a, b) => a.norm === b.norm,
      note: (c) => `The number of packages differs: ${showAll(c)}.`,
    },
    {
      key: 'gross', label: 'Gross weight', issue: false,
      get: (t) => {
        const raw = read(extracted, t, 'gross_weight')
        const n = kg(raw)
        return raw ? { display: n !== null ? kgText(n) : raw, norm: n } : null
      },
      agree: (a, b) => (a.norm === null || b.norm === null ? 'check' : withinPct(Number(a.norm), Number(b.norm), WEIGHT_TOLERANCE_PCT)),
      note: (c) => `The gross weights differ by more than ${WEIGHT_TOLERANCE_PCT}%: ${showAll(c)}.`,
      checkNote: 'One of the weights has a unit we could not read, so they could not be compared. Check them against the documents.',
    },
    {
      key: 'net', label: 'Net weight', issue: true,
      get: (t) => {
        const raw = read(extracted, t, 'net_weight')
        const n = kg(raw)
        return raw ? { display: n !== null ? kgText(n) : raw, norm: n } : null
      },
      agree: (a, b) => (a.norm === null || b.norm === null ? 'check' : withinPct(Number(a.norm), Number(b.norm), WEIGHT_TOLERANCE_PCT)),
      note: (c) => `The net weights differ by more than ${WEIGHT_TOLERANCE_PCT}%: ${showAll(c)}.`,
      checkNote: 'One of the weights has a unit we could not read, so they could not be compared. Check them against the documents.',
    },
    {
      key: 'volume', label: 'Volume', issue: true,
      get: (t) => {
        const raw = read(extracted, t, 'volume')
        const n = m3(raw)
        return raw ? { display: n !== null ? m3Text(n) : raw, norm: n } : null
      },
      agree: (a, b) => (a.norm === null || b.norm === null ? 'check' : withinPct(Number(a.norm), Number(b.norm), VOLUME_TOLERANCE_PCT)),
      note: (c) => `The volumes differ by more than ${VOLUME_TOLERANCE_PCT}%: ${showAll(c)}.`,
      checkNote: 'One of the volumes is not in cubic metres, so they could not be compared. Check them against the documents.',
    },
    {
      key: 'container', label: 'Container number', issue: false,
      get: text({ commercial_invoice: null, packing_list: 'container_no', bill_of_lading: 'container_no' }, alnum),
      agree: eq, note: (c) => `The container numbers differ: ${showAll(c)}.`,
    },
    {
      key: 'marks', label: 'Marks and numbers', issue: false,
      get: text({ commercial_invoice: null, packing_list: 'marks', bill_of_lading: 'marks' }, marks),
      agree: eq, note: (c) => `The marks differ: ${showAll(c)}.`,
    },
  ]

  const rows: CompareRow[] = []
  const emptyCells = (): Record<CompareDoc, string | null> => ({ commercial_invoice: null, packing_list: null, bill_of_lading: null })

  for (const s of specs) {
    const got: { doc: CompareDoc; cell: Cell }[] = []
    const cells = emptyCells()
    for (const t of COMPARE_DOCS) {
      if (!has(t)) continue
      const c = s.get(t)
      if (c) { cells[t] = c.display; got.push({ doc: t, cell: c }) }
    }
    rows.push(judge(s.key, s.label, cells, got.map((g) => g.cell), s.agree, s.note, s.issue, s.checkNote))
  }

  // ----- quantity: invoice lines vs packing list lines, unit-aware (bags and cartons are a question, not an error)
  {
    const cells = emptyCells()
    const inv = sumByUnit(invoiceLines)
    const pl = sumByUnit(packingLines)
    if (has('commercial_invoice') && Object.keys(inv).length) cells.commercial_invoice = describeTotals(inv)
    if (has('packing_list') && Object.keys(pl).length) cells.packing_list = describeTotals(pl)
    let status: CompareStatus = 'single'
    let note: string | undefined
    if (cells.commercial_invoice && cells.packing_list) {
      const r = compareQuantities(inv, pl)
      status = r.result === 'match' ? 'match' : r.result === 'mismatch' ? 'mismatch' : 'check'
      if (r.result === 'mismatch') note = `Both count in ${r.unit.toLowerCase()}, but the numbers differ.`
      if (r.result === 'not_comparable') note = 'The two are counted in different units (for example pieces and cartons), so they cannot be compared directly.'
    } else if (!cells.commercial_invoice && !cells.packing_list) status = 'none'
    rows.push({ key: 'quantity', label: 'Quantity', cells, status, note, issue: false })
  }

  // ----- HS code: lines on the invoice vs the code printed on the bill of lading (first 6 digits are the international part)
  {
    const cells = emptyCells()
    const invCodes = [...new Set(invoiceLines.map((l) => digits(l.hs_code)).filter((d) => d.length >= 4))]
    const blRaw = read(extracted, 'bill_of_lading', 'hs_code')
    if (has('commercial_invoice') && invCodes.length) cells.commercial_invoice = invCodes.slice(0, 4).map(formatHs).join(', ') + (invCodes.length > 4 ? '…' : '')
    if (has('bill_of_lading') && blRaw) cells.bill_of_lading = blRaw
    let status: CompareStatus = cells.commercial_invoice || cells.bill_of_lading ? 'single' : 'none'
    let note: string | undefined
    if (cells.commercial_invoice && cells.bill_of_lading) {
      const six = (d: string) => d.slice(0, 6)
      const bl = digits(blRaw)
      const agree = invCodes.some((c) => six(c) === six(bl) || (bl.length < 6 && c.startsWith(bl)))
      status = agree ? 'match' : 'mismatch'
      if (!agree) note = 'The HS codes do not share their first six digits. Either could be the exporting country\'s; confirm the right one for Sri Lanka.'
    }
    rows.push({ key: 'hs', label: 'HS code', cells, status, note, issue: true })
  }

  // ----- Incoterm vs freight terms on the B/L: prepaid for the terms where the seller pays freight, collect where the buyer does
  {
    const cells = emptyCells()
    const term = normaliseValue('incoterm', read(extracted, 'commercial_invoice', 'incoterm') || read(extracted, 'bill_of_lading', 'incoterm')).value.toUpperCase()
    const freight = read(extracted, 'bill_of_lading', 'freight_terms')
    if (has('commercial_invoice') && read(extracted, 'commercial_invoice', 'incoterm')) cells.commercial_invoice = term || read(extracted, 'commercial_invoice', 'incoterm')
    if (has('bill_of_lading') && freight) cells.bill_of_lading = freight
    let status: CompareStatus = cells.commercial_invoice || cells.bill_of_lading ? 'single' : 'none'
    let note: string | undefined
    if (cells.commercial_invoice && cells.bill_of_lading && term in INCOTERM_NAMED_PLACE) {
      const sellerPays = INCOTERM_NAMED_PLACE[term as Incoterm] === 'destination'
      const prepaid = /prepaid|pre-paid|paid/i.test(freight) && !/collect|to pay|payable at dest/i.test(freight)
      const collect = /collect|to pay|payable at dest/i.test(freight)
      if (prepaid || collect) {
        const fine = sellerPays ? prepaid : collect
        status = fine ? 'match' : 'check'
        if (!fine) note = `A ${term} shipment normally shows freight ${sellerPays ? 'prepaid' : 'collect'}, but the bill of lading says "${freight}". Confirm who paid the freight, because it changes the customs value.`
      }
    }
    rows.push({ key: 'freight_terms', label: 'Freight terms vs Incoterm', cells, status, note, issue: true })
  }

  // ----- invoice total: what it prints vs what its lines add up to
  {
    const cells = emptyCells()
    const printed = read(extracted, 'commercial_invoice', 'invoice_total')
    let status: CompareStatus = 'none'
    let note: string | undefined
    if (has('commercial_invoice') && printed) {
      const r = reAddInvoice(invoiceLines, printed)
      cells.commercial_invoice = `${printed} printed; lines add to ${formatCents(r.computed_cents)}`
      status = r.status === 'ok' ? 'match' : r.status === 'gap' ? 'mismatch' : 'check'
      if (r.status === 'gap') note = `The lines add up to ${formatCents(r.computed_cents)} but the invoice prints ${formatCents(r.printed_cents)}.`
      if (r.status === 'unreadable') note = 'Some line amounts could not be read, so the total could not be re-added.'
    }
    rows.push({ key: 'total', label: 'Invoice total', cells, status, note, issue: false })
  }

  return rows
}

function judge(
  key: string, label: string, cells: Record<CompareDoc, string | null>, got: Cell[],
  agree: Spec['agree'], note: Spec['note'], issue: boolean, checkNote?: string,
): CompareRow {
  if (got.length === 0) return { key, label, cells, status: 'none', issue }
  if (got.length === 1) return { key, label, cells, status: 'single', issue }
  let worst: CompareStatus = 'match'
  for (let i = 0; i < got.length; i++) {
    for (let j = i + 1; j < got.length; j++) {
      const r = agree(got[i], got[j])
      if (r === false) worst = 'mismatch'
      else if (r === 'check' && worst !== 'mismatch') worst = 'check'
    }
  }
  return { key, label, cells, status: worst, note: worst === 'match' ? undefined : worst === 'check' ? (checkNote ?? 'These could not be compared with confidence. Look at them.') : note(got), issue }
}

/** Mismatches first, then things to look at, then the rest, so the differences are the first thing seen. */
export function sortComparison(rows: CompareRow[]): CompareRow[] {
  const order: Record<CompareStatus, number> = { mismatch: 0, check: 1, match: 2, single: 3, none: 4 }
  return [...rows].sort((a, b) => order[a.status] - order[b.status])
}

export function countDifferences(rows: CompareRow[]): number {
  return rows.filter((r) => r.status === 'mismatch' || r.status === 'check').length
}
