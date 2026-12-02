// Reasoning layer, step 2: every check, in code. No model is involved from here on.
import { computeCustomsValue, type CustomsValueResult } from './customs.ts'
import { checkGate, CORE_DOCS, type GateItem } from './gate.ts'
import { chapterHint, digits, formatHs, lookupControl, lookupHistory, lookupTariff, suggestCodes, type HsCandidate } from './hs.ts'
import { describeGap, reAddInvoice, type ReAddResult } from './invoice.ts'
import { formatCents, parseAmount, parseDecimal, toCents } from './money.ts'
import { EXCEL_MAX_SIMPLE_HS, EXCEL_MAX_SIMPLE_LINES, REQUIRED_FIELDS, WEIGHT_TOLERANCE_PCT } from './rules.ts'
import { compareQuantities, sumByUnit, type QtyComparison } from './units.ts'
import { normaliseValue } from './build.ts'
import { buildComparison, type CompareRow } from './compare.ts'
import { DOC_LABELS } from './types.ts'
import type {
  ChapterNote, ControlRow, ControlStatus, DocRecord, DocType, ExtractedDocument, HsHistoryRow, Issue, ReferenceData, ReviewState, TariffRow,
} from './types.ts'

export interface HsPanel {
  code: string | null
  source: string | null
  confirmed: boolean
  tariff: TariffRow | null
  control: ControlRow | null
  candidates: HsCandidate[]
  history: HsHistoryRow | null
  chapter: ChapterNote | null
  /** A code taken from a document is the exporting country's, not binding for Sri Lanka. */
  verify_note: string | null
}

export interface Analysis {
  issues: Issue[]
  gate: GateItem[]
  re_add: ReAddResult
  quantities: { invoice: Record<string, number>; packing: Record<string, number>; result: QtyComparison }
  customs: CustomsValueResult
  hs: HsPanel
  path: 'cusdec' | 'spreadsheet'
  path_reason: string
  readiness: { ready: boolean; blockers: string[] }
  /** The same facts across invoice, packing list and bill of lading, for the Compare view. */
  comparison: CompareRow[]
}

const SOURCE_NAME: Record<string, string> = {
  commercial_invoice: 'the commercial invoice',
  bill_of_lading: 'the bill of lading',
  permit: 'the permit',
  history: 'your earlier shipments',
  suggestion: 'a suggestion',
  agent: 'you',
}

export function normName(s: string): string {
  return s.toLowerCase().replace(/\(?\b(pvt|private|ltd|limited|co|company|inc|plc|llc)\b\.?\)?/g, '').replace(/[^a-z0-9]/g, '')
}
const normContainer = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')
const normMarks = (s: string) => s.toUpperCase().replace(/\s+/g, ' ').trim()

function docRead(extracted: ExtractedDocument[], type: DocType, key: string): string {
  for (const d of extracted.filter((x) => x.type === type)) {
    const v = d.fields[key]?.value
    if (v !== null && v !== undefined && String(v).trim() !== '') return String(v).trim()
  }
  return ''
}

/** What goes into the HS panel and the control check. */
export function worstControl(rows: (ControlRow | null)[]): ControlStatus | null {
  const order: ControlStatus[] = ['banned', 'quarantine', 'licence', 'restricted']
  for (const s of order) if (rows.some((r) => r?.status === s)) return s
  return null
}

export function lineHsCodes(review: ReviewState): string[] {
  const codes = new Set<string>()
  review.invoice_lines.forEach((l, i) => {
    const c = digits(review.line_hs[i]?.code ?? l.hs_code)
    if (c) codes.add(c)
  })
  return [...codes]
}

export function decidePath(review: ReviewState): { path: 'cusdec' | 'spreadsheet'; reason: string } {
  const lines = review.invoice_lines.length
  const hs = lineHsCodes(review).length
  if (lines > EXCEL_MAX_SIMPLE_LINES) return { path: 'spreadsheet', reason: `${lines} invoice lines, so a spreadsheet is easier for bulk entry.` }
  if (hs > EXCEL_MAX_SIMPLE_HS) return { path: 'spreadsheet', reason: `${hs} different HS codes, so a spreadsheet is easier for bulk entry.` }
  return { path: 'cusdec', reason: 'One HS code and a short list of lines.' }
}

export interface AnalyseInput {
  review: ReviewState
  extracted: ExtractedDocument[]
  docs: DocRecord[]
  ref: ReferenceData
  history: HsHistoryRow[]
  /** False while documents are still being read. */
  read: boolean
}

export function analyse(input: AnalyseInput): Analysis {
  const { review, extracted, docs, ref, history } = input
  const f = (k: string) => review.fields[k]?.value ?? ''
  const currency = f('currency')
  const issues: Issue[] = []
  const add = (i: Omit<Issue, 'status'>) =>
    issues.push({ ...i, status: i.can_resolve && review.resolved_issues.includes(i.id) ? 'resolved' : 'open' })

  const { path, reason: path_reason } = decidePath(review)

  // ----- HS panel
  const hsCode = review.hs?.code ?? null
  const controlRows = path === 'spreadsheet'
    ? lineHsCodes(review).map((c) => lookupControl(c, ref.control_list))
    : [hsCode ? lookupControl(hsCode, ref.control_list) : null]
  const controlStatus = worstControl(controlRows)
  const control = controlRows.find((r) => r && r.status === controlStatus) ?? null
  const goods = f('goods_description')
  // Suggest per invoice line (each line is its own product), best two per line. Fall back to the goods description.
  const lineTexts = [...new Set(review.invoice_lines.map((l) => l.description.trim()).filter(Boolean))].slice(0, 6)
  let candidates: HsCandidate[]
  if (lineTexts.length > 1) {
    const seen = new Set<string>()
    candidates = []
    for (const text of lineTexts) {
      for (const c of suggestCodes(text, ref.tariff, 2)) {
        if (seen.has(c.hs_code)) continue
        seen.add(c.hs_code)
        candidates.push({ ...c, for_line: text })
      }
    }
  } else {
    candidates = suggestCodes(lineTexts[0] ?? goods, ref.tariff)
  }
  const hist = f('exporter_name') && goods ? lookupHistory(f('exporter_name'), goods, history) : null
  const hs: HsPanel = {
    code: hsCode,
    source: review.hs?.source ?? null,
    confirmed: !!review.hs?.confirmed,
    tariff: hsCode ? lookupTariff(hsCode, ref.tariff) : null,
    control: hsCode ? lookupControl(hsCode, ref.control_list) : null,
    candidates,
    history: hist,
    chapter: hsCode ? chapterHint(hsCode, ref.chapter_notes) : candidates[0] ? chapterHint(candidates[0].hs_code, ref.chapter_notes) : null,
    verify_note:
      review.hs && review.hs.source !== 'agent' && review.hs.source !== 'history' && !review.hs.confirmed
        ? `Taken from ${SOURCE_NAME[review.hs.source] ?? 'a document'}. A code on a document is the exporting country's, so verify it for Sri Lanka.`
        : null,
  }

  // ----- Gate
  const gate = checkGate(docs, {
    read: input.read,
    incoterm: f('incoterm') || null,
    payment_terms: f('payment_terms') || null,
    control_status: controlStatus,
    claims_preference: review.claims_preference,
    // Entering the freight amount yourself satisfies the freight-proof request.
    waivers: review.customs.freight.trim()
      ? [...review.waivers.filter((w) => w.doc !== 'freight_proof'), { doc: 'freight_proof' as DocType, reason: 'Freight entered by the agent', at: '' }]
      : review.waivers,
  })

  for (const g of gate) {
    if (g.present || g.kind === 'note') continue
    // Freight is asked for once, under "Freight needed for the customs value" below.
    if (g.doc === 'freight_proof') continue
    if (g.severity === 'stop') {
      add({
        id: `doc:${g.doc}`, kind: 'missing_doc', severity: 'red', title: `${g.label} is missing`, explanation: g.reason,
        doc_a: g.doc, doc_b: null, value_a: null, value_b: null, can_resolve: false,
      })
    } else if (g.severity === 'needs') {
      add({
        id: `doc:${g.doc}`, kind: 'missing_doc', severity: 'amber', title: `Add the ${g.label.toLowerCase()}`, explanation: g.reason,
        doc_a: g.doc, doc_b: null, value_a: null, value_b: null, can_resolve: false,
      })
    }
  }

  // ----- Invoice re-add
  const printed = f('invoice_value')
  const re_add = reAddInvoice(review.invoice_lines, printed === '' ? null : printed)
  if (docs.some((d) => d.type === 'commercial_invoice') && review.invoice_lines.length) {
    if (re_add.status === 'ok') {
      add({
        id: 'invoice_total', kind: 'invoice_total', severity: 'green', title: 'Invoice lines add up',
        explanation: `${review.invoice_lines.length} lines re-added to ${formatCents(re_add.computed_cents, currency)}, matching the printed total.`,
        doc_a: 'commercial_invoice', doc_b: null, value_a: formatCents(re_add.computed_cents), value_b: formatCents(re_add.printed_cents), can_resolve: false,
      })
    } else if (re_add.status === 'gap') {
      add({
        id: 'invoice_total', kind: 'invoice_total', severity: 'red', title: 'Invoice lines do not add up to the printed total',
        explanation: describeGap(re_add, currency) + ' Check the lines, or correct the invoice value below if we misread it.',
        doc_a: 'commercial_invoice', doc_b: null, value_a: formatCents(re_add.computed_cents, currency), value_b: formatCents(re_add.printed_cents, currency),
        field: 'invoice_value', can_resolve: false,
      })
    } else if (re_add.status === 'unreadable') {
      add({
        id: 'invoice_total', kind: 'invoice_total', severity: 'amber', title: 'Some invoice line amounts could not be read',
        explanation: `${re_add.missing_amount_lines.length} line(s) have no amount, so the re-add is incomplete. Fill them in under Invoice lines.`,
        doc_a: 'commercial_invoice', doc_b: null, value_a: null, value_b: null, can_resolve: false,
      })
    }
  }

  // ----- Payment
  if (review.payment_amount !== null && printed) {
    const pay = toCents(review.payment_amount)
    const inv = toCents(printed)
    const payCcy = (review.payment_currency ?? '').toUpperCase()
    if (payCcy && currency && payCcy !== currency.toUpperCase()) {
      add({
        id: 'payment', kind: 'currency', severity: 'red', title: 'Payment is in a different currency',
        explanation: `The payment advice is in ${payCcy} but the invoice is in ${currency.toUpperCase()}.`,
        doc_a: 'payment_advice', doc_b: 'commercial_invoice', value_a: payCcy, value_b: currency, can_resolve: false,
      })
    } else if (pay !== null && inv !== null && pay === inv) {
      add({
        id: 'payment', kind: 'payment', severity: 'green', title: 'Payment matches the invoice',
        explanation: `The payment advice (${formatCents(pay, currency)}) equals the invoice total.`,
        doc_a: 'payment_advice', doc_b: 'commercial_invoice', value_a: formatCents(pay), value_b: formatCents(inv), can_resolve: false,
      })
    } else if (pay !== null && inv !== null) {
      const diff = pay - inv
      add({
        id: 'payment', kind: 'payment', severity: 'red', title: 'Payment does not match the invoice',
        explanation: `The payment advice shows ${formatCents(pay, currency)} but the invoice total is ${formatCents(inv, currency)} (${formatCents(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'}). A part payment, bank charges or a wrong amount can cause this.`,
        doc_a: 'payment_advice', doc_b: 'commercial_invoice', value_a: formatCents(pay, currency), value_b: formatCents(inv, currency), field: 'invoice_value', can_resolve: true,
      })
    }
  }

  // ----- Quantities: invoice vs packing list, unit-aware
  const invQ = sumByUnit(review.invoice_lines)
  const packQ = sumByUnit(review.packing_lines)
  const qty = compareQuantities(invQ, packQ)
  if (qty.result === 'match') {
    add({
      id: 'quantity', kind: 'quantity', severity: 'green', title: 'Invoice and packing list quantities agree',
      explanation: `Both show ${qty.detail}.`, doc_a: 'commercial_invoice', doc_b: 'packing_list', value_a: null, value_b: null, can_resolve: false,
    })
  } else if (qty.result === 'mismatch') {
    add({
      id: 'quantity', kind: 'quantity', severity: 'red', title: 'Invoice and packing list quantities differ',
      explanation: `Both count in ${qty.unit.toLowerCase()}, but the invoice has ${qty.a} and the packing list has ${qty.b}.`,
      doc_a: 'commercial_invoice', doc_b: 'packing_list', value_a: String(qty.a), value_b: String(qty.b), can_resolve: true,
    })
  } else if (qty.result === 'not_comparable') {
    add({
      id: 'quantity', kind: 'quantity', severity: 'amber', title: 'Quantities are counted in different units',
      explanation: `${qty.detail} These are not directly comparable, so tick this once you've checked they refer to the same goods.`,
      doc_a: 'commercial_invoice', doc_b: 'packing_list', value_a: null, value_b: null, can_resolve: true,
    })
  }

  // ----- Proforma: reference only, never an error
  const proforma = review.proforma_total
  if (proforma !== null && printed && toCents(proforma) !== toCents(printed)) {
    add({
      id: 'proforma', kind: 'proforma', severity: 'green', title: 'Proforma differs from the invoice, which is fine',
      explanation: `The proforma (${formatCents(toCents(proforma), currency)}) is the order; the commercial invoice (${formatCents(toCents(printed), currency)}) is what shipped. We use the commercial invoice.`,
      doc_a: 'proforma_invoice', doc_b: 'commercial_invoice', value_a: null, value_b: null, can_resolve: false,
    })
  }

  // ----- Consignee consistency
  const names: { doc: DocType | 'agent'; name: string }[] = []
  if (f('importer_name')) names.push({ doc: 'agent', name: f('importer_name') })
  for (const t of ['commercial_invoice', 'packing_list', 'bill_of_lading'] as DocType[]) {
    const n = docRead(extracted, t, 'consignee_name')
    if (n) names.push({ doc: t, name: n })
  }
  if (names.length > 1) {
    const base = normName(names[0].name)
    const bad = names.slice(1).find((n) => {
      const a = normName(n.name)
      return a !== base && !a.includes(base) && !base.includes(a)
    })
    if (bad) {
      add({
        id: 'consignee', kind: 'consignee', severity: 'amber', title: 'Consignee name differs between documents',
        explanation: `"${names[0].name}" (${names[0].doc === 'agent' ? 'importer you entered' : DOC_LABELS[names[0].doc]}) vs "${bad.name}" (${bad.doc === 'agent' ? 'importer you entered' : DOC_LABELS[bad.doc]}).`,
        doc_a: names[0].doc === 'agent' ? null : names[0].doc, doc_b: bad.doc === 'agent' ? null : bad.doc, value_a: names[0].name, value_b: bad.name, field: 'importer_name', can_resolve: true,
      })
    } else {
      add({
        id: 'consignee', kind: 'consignee', severity: 'green', title: 'Consignee is consistent', explanation: 'The same consignee appears on every document that names one.',
        doc_a: null, doc_b: null, value_a: null, value_b: null, can_resolve: false,
      })
    }
  }

  // ----- Container and marks
  const cons: { doc: DocType; v: string }[] = []
  const marks: { doc: DocType; v: string }[] = []
  for (const t of ['bill_of_lading', 'packing_list', 'commercial_invoice'] as DocType[]) {
    const c = docRead(extracted, t, 'container_no')
    if (c) cons.push({ doc: t, v: c })
    const m = docRead(extracted, t, 'marks')
    if (m) marks.push({ doc: t, v: m })
  }
  if (cons.length > 1) {
    const bad = cons.slice(1).find((c) => normContainer(c.v) !== normContainer(cons[0].v))
    add(bad ? {
      id: 'container', kind: 'container', severity: 'red', title: 'Container number differs between documents',
      explanation: `${DOC_LABELS[cons[0].doc]} says ${cons[0].v}; ${DOC_LABELS[bad.doc]} says ${bad.v}.`,
      doc_a: cons[0].doc, doc_b: bad.doc, value_a: cons[0].v, value_b: bad.v, field: 'container_no', can_resolve: false,
    } : {
      id: 'container', kind: 'container', severity: 'green', title: 'Container number matches', explanation: `${cons[0].v} on every document that shows one.`,
      doc_a: null, doc_b: null, value_a: null, value_b: null, can_resolve: false,
    })
  }
  if (marks.length > 1) {
    const bad = marks.slice(1).find((m) => normMarks(m.v) !== normMarks(marks[0].v))
    add(bad ? {
      id: 'marks', kind: 'marks', severity: 'amber', title: 'Marks and numbers differ between documents',
      explanation: `${DOC_LABELS[marks[0].doc]}: "${marks[0].v}". ${DOC_LABELS[bad.doc]}: "${bad.v}".`,
      doc_a: marks[0].doc, doc_b: bad.doc, value_a: marks[0].v, value_b: bad.v, field: 'marks', can_resolve: true,
    } : {
      id: 'marks', kind: 'marks', severity: 'green', title: 'Marks and numbers match', explanation: 'The same marks appear on the packing list and bill of lading.',
      doc_a: null, doc_b: null, value_a: null, value_b: null, can_resolve: false,
    })
  }

  // ----- Gross weight: packing list vs B/L
  // Both weights are converted to kilograms first, so "20 MT" and "20,000 KGS" are the same weight, not a 1,000x difference.
  const kg = (raw: string) => (raw ? parseAmount(normaliseValue('gross_weight', raw).value) : null)
  const gwPack = kg(docRead(extracted, 'packing_list', 'gross_weight'))
  const gwBl = kg(docRead(extracted, 'bill_of_lading', 'gross_weight'))
  if (gwPack !== null && gwBl !== null && gwPack > 0) {
    const pct = (Math.abs(gwPack - gwBl) / gwPack) * 100
    if (pct > WEIGHT_TOLERANCE_PCT) {
      add({
        id: 'weight', kind: 'weight', severity: 'amber', title: 'Gross weight differs between packing list and B/L',
        explanation: `Packing list ${gwPack} kg vs bill of lading ${gwBl} kg. We use the packing list for weights.`,
        doc_a: 'packing_list', doc_b: 'bill_of_lading', value_a: String(gwPack), value_b: String(gwBl), field: 'gross_weight', can_resolve: true,
      })
    }
  }

  // ----- Compare: differences between documents that don't already have a check of their own
  const comparison = buildComparison(extracted, review.invoice_lines, review.packing_lines)
  for (const row of comparison) {
    if (!row.issue || (row.status !== 'mismatch' && row.status !== 'check')) continue
    const shown = (['commercial_invoice', 'packing_list', 'bill_of_lading'] as const).filter((d) => row.cells[d]).map((d) => `${DOC_LABELS[d]}: ${row.cells[d]}`).join(' · ')
    add({
      id: `compare:${row.key}`, kind: 'compare', severity: 'amber',
      title: row.status === 'mismatch' ? `${row.label} differs between documents` : `${row.label}: please check`,
      explanation: `${row.note ?? ''} ${shown}`.trim(),
      doc_a: null, doc_b: null, value_a: null, value_b: null, can_resolve: true,
    })
  }

  // ----- Missing fields (first-class)
  const missing = REQUIRED_FIELDS.filter((k) => review.fields[k] && review.fields[k].value === '')
  // A field whose only possible source document is absent is explained by the missing-document item instead.
  if (missing.length) {
    add({
      id: 'missing_fields', kind: 'missing_field', severity: 'red', title: `${missing.length} ${missing.length === 1 ? 'field' : 'fields'} not found in the documents`,
      explanation: `Not found: ${missing.map((k) => review.fields[k].label.toLowerCase()).join(', ')}. Type them in, or add the document that has them.`,
      doc_a: null, doc_b: null, value_a: null, value_b: null, field: missing[0], can_resolve: false,
    })
  }
  const verify = Object.values(review.fields).filter((x) => x.state === 'verify')
  if (verify.length) {
    add({
      id: 'verify_fields', kind: 'missing_field', severity: 'amber', title: `${verify.length} ${verify.length === 1 ? 'value needs' : 'values need'} verifying`,
      explanation: `We weren't sure about: ${verify.map((x) => x.label.toLowerCase()).join(', ')}. Open each one, check it against the document, and mark it verified.`,
      doc_a: null, doc_b: null, value_a: null, value_b: null, field: verify[0].key, can_resolve: false,
    })
  }

  // ----- Customs value
  const customs = computeCustomsValue({
    invoice_value: printed || null,
    incoterm: f('incoterm') || null,
    freight: review.customs.freight || null,
    insurance: review.customs.insurance || null,
    other: review.customs.other || null,
    exchange_rate: review.customs.exchange_rate || null,
    freight_pct: review.customs.freight_pct ? parseDecimal(review.customs.freight_pct) ?? undefined : undefined,
  })
  if (customs.freight_is_notional) {
    // Not a blocker: a notional freight is the agreed default when no actual figure exists. It is shown so the agent
    // knows the customs value rests on an estimate, and can replace it with the real freight at any time.
    add({
      id: 'freight', kind: 'freight', severity: 'green', title: `Freight estimated at ${customs.freight_pct_used}% of FOB`,
      explanation: `The Incoterm is ${f('incoterm')}, so freight is outside the invoice price, and no actual freight is on any document. A notional ${customs.freight_pct_used}% of the FOB value (${formatCents(customs.freight_cents, currency)}) is used. Add the freight invoice or type the actual freight under Customs value to replace it.`,
      doc_a: null, doc_b: null, value_a: null, value_b: null, field: 'freight', can_resolve: false,
    })
  }

  // ----- HS and control
  if (path === 'cusdec') {
    if (!hsCode) {
      add({
        id: 'hs', kind: 'hs', severity: 'amber', title: 'HS code needed',
        explanation: 'No HS code was found on the documents. Pick one of the suggestions or type it in.',
        doc_a: null, doc_b: null, value_a: null, value_b: null, field: 'hs', can_resolve: false,
      })
    } else if (!review.hs?.confirmed) {
      add({
        id: 'hs', kind: 'hs', severity: 'amber', title: `Confirm HS code ${formatHs(hsCode)}`,
        explanation: hs.verify_note ?? 'Confirm this is the right code for Sri Lanka.',
        doc_a: null, doc_b: null, value_a: null, value_b: null, field: 'hs', can_resolve: false,
      })
    }
  } else {
    const unconfirmed = review.invoice_lines.filter((_, i) => !review.line_hs[i]?.confirmed).length
    if (unconfirmed) {
      add({
        id: 'hs', kind: 'hs', severity: 'amber', title: `${unconfirmed} ${unconfirmed === 1 ? 'line needs' : 'lines need'} an HS code confirmed`,
        explanation: 'Check each code in the line-item table. Codes taken from documents are the exporting country\'s, so verify them for Sri Lanka.',
        doc_a: null, doc_b: null, value_a: null, value_b: null, field: 'hs', can_resolve: false,
      })
    }
  }
  if (controlStatus === 'banned') {
    add({
      id: 'control', kind: 'control', severity: 'red', title: 'This HS code is banned for import',
      explanation: `${control?.note ?? 'Listed as banned on the Import Control List.'} Check the code before going further.`,
      doc_a: null, doc_b: null, value_a: null, value_b: null, field: 'hs', can_resolve: false,
    })
  }

  // ----- Readiness
  const blockers: string[] = []
  for (const t of CORE_DOCS) if (!docs.some((d) => d.type === t)) blockers.push(`Add the ${DOC_LABELS[t].toLowerCase()}`)
  for (const i of issues) {
    if (i.severity === 'green' || i.status === 'resolved') continue
    if (i.id.startsWith('doc:') && i.severity === 'red') continue // already counted above
    blockers.push(i.title)
  }
  const rate = Number(review.customs.exchange_rate)
  if (!(rate > 0)) blockers.push('Enter the exchange rate')
  if (!customs.complete) blockers.push('Finish the customs value')

  return {
    issues,
    gate,
    re_add,
    quantities: { invoice: invQ, packing: packQ, result: qty },
    customs,
    hs,
    path,
    path_reason,
    readiness: { ready: blockers.length === 0, blockers },
    comparison,
  }
}
