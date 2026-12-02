// Reasoning layer, step 1: turn the reading layer's typed JSON into one reviewable record.
// Pure and deterministic. Nothing is invented: a field with no source stays empty.
import { LOW_CONFIDENCE, SOURCE_PRIORITY, VOLUME_AS_M3, WEIGHT_TO_KG } from './rules.ts'
// (parseDecimal / toCents / normaliseCurrency below: amounts and currencies are read the way documents actually print them)
import { parseDecimal, toCents } from './money.ts'
import { digits } from './hs.ts'
import type {
  AgentSettings, DocType, ExtractedDocument, FieldGroup, HsChoice, InvoiceLine, PackingLine, ReadValue, ReviewField, ReviewState,
} from './types.ts'

interface FieldDef {
  key: string
  label: string
  group: FieldGroup
  /** The key used inside each document's extraction. */
  from: Partial<Record<DocType, string>>
}

export const FIELD_DEFS: FieldDef[] = [
  // Who & where
  { key: 'importer_name', label: 'Importer', group: 'who', from: {} },
  { key: 'importer_tin', label: 'Importer TIN', group: 'who', from: { commercial_invoice: 'consignee_tin' } },
  { key: 'agent_name', label: 'Clearing agent', group: 'who', from: {} },
  { key: 'agent_tin', label: 'Clearing agent TIN', group: 'who', from: {} },
  { key: 'exporter_name', label: 'Exporter', group: 'who', from: { commercial_invoice: 'exporter_name', packing_list: 'exporter_name', bill_of_lading: 'shipper' } },
  { key: 'country_export', label: 'Country of export', group: 'who', from: { bill_of_lading: 'country_export', commercial_invoice: 'exporter_country' } },
  { key: 'country_origin', label: 'Country of origin', group: 'who', from: { commercial_invoice: 'country_origin', certificate_of_origin: 'country_origin', packing_list: 'country_origin' } },
  // Shipment
  { key: 'vessel', label: 'Vessel', group: 'shipment', from: { bill_of_lading: 'vessel' } },
  { key: 'voyage', label: 'Voyage', group: 'shipment', from: { bill_of_lading: 'voyage' } },
  { key: 'port_loading', label: 'Port of loading', group: 'shipment', from: { bill_of_lading: 'port_loading' } },
  { key: 'port_discharge', label: 'Port of discharge', group: 'shipment', from: { bill_of_lading: 'port_discharge' } },
  { key: 'bl_number', label: 'B/L number', group: 'shipment', from: { bill_of_lading: 'bl_number' } },
  { key: 'container_no', label: 'Container', group: 'shipment', from: { bill_of_lading: 'container_no', packing_list: 'container_no' } },
  { key: 'marks', label: 'Marks & numbers', group: 'shipment', from: { packing_list: 'marks', bill_of_lading: 'marks' } },
  { key: 'release_type', label: 'Release type', group: 'shipment', from: { bill_of_lading: 'release_type' } },
  // Money
  { key: 'invoice_no', label: 'Invoice number', group: 'money', from: { commercial_invoice: 'invoice_no' } },
  { key: 'invoice_date', label: 'Invoice date', group: 'money', from: { commercial_invoice: 'invoice_date' } },
  { key: 'currency', label: 'Currency', group: 'money', from: { commercial_invoice: 'currency', payment_advice: 'currency' } },
  { key: 'incoterm', label: 'Incoterm', group: 'money', from: { commercial_invoice: 'incoterm', bill_of_lading: 'incoterm' } },
  { key: 'incoterm_place', label: 'Incoterm place', group: 'money', from: {} },
  { key: 'payment_terms', label: 'Payment terms', group: 'money', from: { commercial_invoice: 'payment_terms' } },
  { key: 'payment_amount', label: 'Payment (TT / SWIFT)', group: 'money', from: { payment_advice: 'amount' } },
  { key: 'invoice_value', label: 'Invoice value', group: 'money', from: { commercial_invoice: 'invoice_total' } },
  // Goods
  { key: 'goods_description', label: 'Goods description', group: 'goods', from: { commercial_invoice: 'goods_description' } },
  { key: 'packages', label: 'Packages', group: 'goods', from: { packing_list: 'total_packages' } },
  { key: 'gross_weight', label: 'Gross weight (kg)', group: 'goods', from: { packing_list: 'gross_weight', bill_of_lading: 'gross_weight' } },
  { key: 'net_weight', label: 'Net weight (kg)', group: 'goods', from: { packing_list: 'net_weight' } },
  { key: 'volume', label: 'Volume (m³)', group: 'goods', from: { packing_list: 'volume', bill_of_lading: 'volume' } },
]

const str = (v: ReadValue['value']) => (v === null || v === undefined ? '' : String(v).trim())

const INCOTERM_CODES = /\b(EXW|FCA|FAS|FOB|CFR|CNF|CPT|CIF|CIP|DAP|DPU|DDP)\b/i
const MONEY_FIELDS = new Set(['invoice_value', 'payment_amount'])
const WEIGHT_FIELDS = new Set(['gross_weight', 'net_weight'])

export interface Normalised {
  value: string
  changed: boolean
  /** Plain words for the agent when we converted or could not read the unit. */
  note?: string
  /** True when the agent must look at this value before relying on it (unit converted, or unit not understood). */
  check?: boolean
}

/** "CIF Colombo" -> "Colombo". The place printed after an Incoterm, or '' when there is none. */
export function incotermPlace(raw: string): string {
  return raw.replace(INCOTERM_CODES, ' ').replace(/^[\s,.\-:()]+|[\s,.\-:()]+$/g, '').replace(/\s+/g, ' ').trim()
}

/** Round to `dp` places and drop trailing zeros: 907.18500000001 -> "907.185", 20000 -> "20000". Weights 3 places, volumes 4. */
const plain = (n: number, dp = 3) => String(Number(n.toFixed(dp)))

/**
 * Documents write the currency a dozen ways ("US$", "U.S. Dollars", "RMB", "€"). Customs wants the ISO code, and a mismatch
 * between "USD" and "US$" must never be raised as if it were a real difference. Unknown spellings are left as printed and flagged.
 */
const CURRENCY_NAMES: Record<string, string> = {
  'us$': 'USD', 'u.s.$': 'USD', usd: 'USD', usdollar: 'USD', usdollars: 'USD', 'u.s.dollar': 'USD', 'u.s.dollars': 'USD',
  unitedstatesdollar: 'USD', unitedstatesdollars: 'USD', 'us$.': 'USD',
  eur: 'EUR', '€': 'EUR', euro: 'EUR', euros: 'EUR',
  gbp: 'GBP', '£': 'GBP', poundsterling: 'GBP', poundssterling: 'GBP',
  lkr: 'LKR', rs: 'LKR', 'rs.': 'LKR', slrs: 'LKR', srilankarupees: 'LKR', srilankanrupees: 'LKR',
  cny: 'CNY', rmb: 'CNY', 'rmb¥': 'CNY', yuan: 'CNY', renminbi: 'CNY', cnh: 'CNY',
  inr: 'INR', '₹': 'INR', indianrupees: 'INR', jpy: 'JPY', aud: 'AUD', sgd: 'SGD', aed: 'AED', thb: 'THB', myr: 'MYR', hkd: 'HKD', cad: 'CAD', chf: 'CHF', krw: 'KRW', vnd: 'VND', idr: 'IDR', pkr: 'PKR', bdt: 'BDT', nzd: 'NZD',
}
export function normaliseCurrency(raw: string): { code: string; known: boolean } {
  const key = raw.trim().toLowerCase().replace(/\s+/g, '')
  if (CURRENCY_NAMES[key]) return { code: CURRENCY_NAMES[key], known: true }
  if (/^[a-z]{3}$/i.test(raw.trim())) return { code: raw.trim().toUpperCase(), known: true } // already an ISO-shaped code
  return { code: raw.trim(), known: false }
}

/**
 * Documents print "CIF Colombo" and "820 KGS". Customs maths needs a plain code and a plain number, so we
 * clean those here, in code. Weights are converted to kilograms from their printed unit (a packing list in tonnes must
 * never be read as kilograms). If a unit isn't understood the value is kept exactly as printed and flagged to check.
 */
export function normaliseValue(key: string, raw: string): Normalised {
  const v = raw.trim()
  if (!v) return { value: v, changed: false }

  if (key === 'incoterm') {
    const m = v.match(INCOTERM_CODES)
    return m ? { value: m[1].toUpperCase(), changed: m[1].toUpperCase() !== v } : { value: v, changed: false }
  }

  if (WEIGHT_FIELDS.has(key)) {
    const m = v.match(/^\s*([\d.,]*\d)\s*([A-Za-z.]*)\s*$/)
    const n = m ? parseDecimal(m[1]) : null // reads "1,080.5", "1.080,5" and "1080,5" alike
    if (!m || n === null) return { value: v, changed: false, check: /\d/.test(v), note: /\d/.test(v) ? `We could not read the unit in "${v}". Check the weight.` : undefined }
    const unit = m[2].toLowerCase().replace(/\./g, '')
    if (!unit) return { value: plain(n), changed: plain(n) !== v } // a bare number is taken as kilograms
    const factor = WEIGHT_TO_KG[unit]
    if (factor === undefined) return { value: v, changed: false, check: true, note: `We don't recognise the unit "${m[2]}" on "${v}", so it is left as printed. Check the weight.` }
    if (factor === 1) return { value: plain(n), changed: plain(n) !== v }
    return { value: plain(n * factor), changed: true, check: true, note: `Printed as ${v}. Converted to kilograms.` }
  }

  if (key === 'currency') {
    const c = normaliseCurrency(v)
    return c.known
      ? { value: c.code, changed: c.code !== v }
      : { value: v, changed: false, check: true, note: `We don't recognise "${v}" as a currency. Type the 3-letter code, for example USD.` }
  }

  if (key === 'volume') {
    const m = v.match(/^\s*([\d.,]+)\s*([A-Za-z0-9³².]*)\s*$/)
    const n = m ? parseDecimal(m[1]) : null
    if (!m || n === null) return { value: v, changed: false, check: /\d/.test(v), note: /\d/.test(v) ? `We could not read the unit in "${v}". Check the volume.` : undefined }
    const unit = m[2].toLowerCase().replace(/\s/g, '')
    if (!unit || VOLUME_AS_M3.includes(unit)) return { value: plain(n, 4), changed: plain(n, 4) !== v }
    return { value: v, changed: false, check: true, note: `Printed as ${v}, which is not cubic metres. Left as printed. Check the volume.` }
  }

  if (MONEY_FIELDS.has(key)) {
    // One amount with a currency code or symbol around it ("USD 5,550.00", "US$844.96", "844,96"). Either decimal convention.
    const m = v.match(/^[^\d\-]*(-?[\d.,]*\d)\s*[A-Za-z.$]*$/)
    const n = m ? parseDecimal(m[1]) : null
    if (n !== null) {
      // keep two decimals when the amount has at most two, so "5550.00" stays "5550.00" and "844,96" becomes "844.96"
      const out = Math.abs(n * 100 - Math.round(n * 100)) < 1e-6 ? n.toFixed(2) : String(n)
      return { value: out, changed: out !== v }
    }
  }
  return { value: v, changed: false }
}

export function stateFor(value: string, confidence: number | null, verified: boolean): ReviewField['state'] {
  if (!value) return 'missing'
  if (verified) return 'ok'
  if (confidence === null || confidence < LOW_CONFIDENCE) return 'verify'
  return 'ok'
}

function pick(def: FieldDef, extracted: ExtractedDocument[]): { read: ReadValue; doc: DocType } | null {
  const order = SOURCE_PRIORITY[def.key] ?? (Object.keys(def.from) as DocType[])
  for (const t of order) {
    const k = def.from[t]
    if (!k) continue
    for (const d of extracted.filter((x) => x.type === t)) {
      const rv = d.fields[k]
      if (rv && str(rv.value) !== '') return { read: rv, doc: t }
    }
  }
  return null
}

function sumWeights(lines: PackingLine[], key: 'net_weight' | 'gross_weight'): number | null {
  let total = 0
  let any = false
  for (const l of lines) {
    const c = toCents(l[key])
    if (c !== null) {
      total += c
      any = true
    }
  }
  return any ? total / 100 : null
}

export interface BuildContext {
  importer_name: string
  settings: AgentSettings
  /** The TIN from an earlier shipment for this same importer, used only when no document gave one. */
  importer_tin?: string
}

export function buildReview(extracted: ExtractedDocument[], ctx: BuildContext): ReviewState {
  const invoice_lines: InvoiceLine[] = extracted.filter((d) => d.type === 'commercial_invoice').flatMap((d) => d.invoice_lines ?? [])
  const packing_lines: PackingLine[] = extracted.filter((d) => d.type === 'packing_list').flatMap((d) => d.packing_lines ?? [])
  const proforma = extracted.find((d) => d.type === 'proforma_invoice')
  const payment = extracted.find((d) => d.type === 'payment_advice')

  const fields: Record<string, ReviewField> = {}
  const notes: Record<string, string> = {}
  let incotermRaw: { text: string; source: ReviewField['source']; page: number | null; confidence: number | null } | null = null
  for (const def of FIELD_DEFS) {
    let value = ''
    let source: ReviewField['source'] = null
    let page: number | null = null
    let confidence: number | null = null

    if (def.key === 'importer_name') {
      value = ctx.importer_name.trim()
      source = 'agent'
      confidence = 1
    } else if (def.key === 'agent_name') {
      value = ctx.settings.agent_name
      source = 'settings'
      confidence = 1
    } else if (def.key === 'agent_tin') {
      value = ctx.settings.agent_tin
      source = 'settings'
      confidence = 1
    } else {
      const hit = pick(def, extracted)
      if (hit) {
        value = str(hit.read.value)
        source = hit.doc
        page = hit.read.page
        confidence = hit.read.confidence
        // The exporter's country is a good guess for the country of export, not a fact: make the agent look.
        if (def.key === 'country_export' && hit.doc === 'commercial_invoice') confidence = Math.min(confidence ?? 1, LOW_CONFIDENCE - 0.01)
      } else if (def.key === 'goods_description' && invoice_lines.length) {
        // Derived from the invoice lines we read: not invented, and labelled as such.
        value = [...new Set(invoice_lines.map((l) => l.description.trim()).filter(Boolean))].slice(0, 3).join('; ')
        source = 'commercial_invoice'
        page = invoice_lines[0].page
        confidence = 0.9
      } else if (def.key === 'net_weight' && packing_lines.length) {
        const w = sumWeights(packing_lines, 'net_weight')
        if (w !== null) {
          value = String(w)
          source = 'packing_list'
          page = packing_lines[0].page
          confidence = 0.9
        }
      } else if (def.key === 'gross_weight' && packing_lines.length) {
        const w = sumWeights(packing_lines, 'gross_weight')
        if (w !== null) {
          value = String(w)
          source = 'packing_list'
          page = packing_lines[0].page
          confidence = 0.9
        }
      }
    }
    if (def.key === 'incoterm') incotermRaw = { text: value, source, page, confidence }
    if (source && source !== 'agent' && source !== 'settings') {
      const n = normaliseValue(def.key, value)
      value = n.value
      if (n.note) notes[def.key] = n.note
      // A value we converted or couldn't read the unit of must be looked at: it can never show as "fine".
      if (n.check) confidence = Math.min(confidence ?? 1, LOW_CONFIDENCE - 0.01)
    }
    if (def.key === 'incoterm') value = value.toUpperCase()
    if (def.key === 'currency') value = value.toUpperCase()

    if (def.key === 'incoterm_place') {
      // The place printed after the Incoterm on the document ("CIF Colombo" -> "Colombo"). Left empty if none is printed;
      // Box 20 then falls back to the right port for that Incoterm.
      const place = incotermRaw ? incotermPlace(incotermRaw.text) : ''
      if (place && incotermRaw) {
        value = place
        source = incotermRaw.source
        page = incotermRaw.page
        confidence = incotermRaw.confidence
      }
    }

    fields[def.key] = {
      key: def.key,
      label: def.label,
      group: def.group,
      value,
      source,
      page,
      confidence,
      state: stateFor(value, confidence, false),
      verified: false,
      edited: false,
    }
  }

  // The importer's TIN is rarely on an invoice. If we have keyed this importer before, offer the same TIN, and say so.
  const tin = fields.importer_tin
  if (tin && !tin.value && ctx.importer_tin?.trim()) {
    fields.importer_tin = { ...tin, value: ctx.importer_tin.trim(), source: 'agent', confidence: 1, state: 'ok' }
    notes.importer_tin = 'From your earlier shipments for this importer. Check it is still right.'
  }

  // Customs inputs. Amounts only come from uploaded documents; otherwise left blank for the agent.
  const freightDoc = extracted.find((d) => d.type === 'freight_proof')
  const freightRead = freightDoc?.fields['amount']
  const invFreight = extracted.find((d) => d.type === 'commercial_invoice')?.fields['freight_charge']
  const invInsurance = extracted.find((d) => d.type === 'commercial_invoice')?.fields['insurance_charge']
  const invOther = extracted.find((d) => d.type === 'commercial_invoice')?.fields['other_charge']
  // An insurance certificate gives the actual premium, used instead of the notional 1.5%. Only when it is in the invoice
  // currency (or does not say), so a figure in another currency is never added to the wrong total.
  const insDoc = extracted.find((d) => d.type === 'insurance')
  const insAmt = insDoc?.fields['amount']
  const insCcyRaw = insDoc?.fields['currency']?.value
  const insCcy = insCcyRaw && str(insCcyRaw) ? normaliseCurrency(str(insCcyRaw)).code.toUpperCase() : ''
  const insFromCert = insAmt && str(insAmt.value) && (!insCcy || insCcy === fields.currency?.value.toUpperCase()) ? str(insAmt.value) : ''

  const freight = freightRead && str(freightRead.value) ? str(freightRead.value) : invFreight && str(invFreight.value) ? str(invFreight.value) : ''
  const freight_from: DocType | null = freightRead && str(freightRead.value) ? 'freight_proof' : invFreight && str(invFreight.value) ? 'commercial_invoice' : null

  // HS carried forward from a document: labelled with its source, never confirmed automatically.
  let hs: HsChoice | null = null
  const lineWithHs = invoice_lines.find((l) => digits(l.hs_code))
  const blHs = extracted.find((d) => d.type === 'bill_of_lading')?.fields['hs_code']
  const permitHs = extracted.find((d) => d.type === 'permit')?.fields['hs_code']
  if (lineWithHs?.hs_code) hs = { code: lineWithHs.hs_code, source: 'commercial_invoice', confirmed: false }
  else if (blHs && str(blHs.value)) hs = { code: str(blHs.value), source: 'bill_of_lading', confirmed: false }
  else if (permitHs && str(permitHs.value)) hs = { code: str(permitHs.value), source: 'permit', confirmed: false }

  const line_hs: Record<number, HsChoice> = {}
  invoice_lines.forEach((l, i) => {
    if (digits(l.hs_code)) line_hs[i] = { code: l.hs_code as string, source: 'commercial_invoice', confirmed: false }
  })

  const payAmount = payment?.fields['amount']
  return {
    fields,
    invoice_lines,
    packing_lines,
    proforma_total: proforma?.fields['total'] && toCents(proforma.fields['total'].value as string | number) !== null ? (toCents(proforma.fields['total'].value as string | number) as number) / 100 : null,
    // An amount may be printed "844,96" (SWIFT) or "5.550,00": read it in whichever convention it uses, never with Number().
    payment_amount: payAmount && toCents(payAmount.value as string | number) !== null ? (toCents(payAmount.value as string | number) as number) / 100 : null,
    payment_currency: payment?.fields['currency'] && str(payment.fields['currency'].value) ? normaliseCurrency(str(payment.fields['currency'].value)).code.toUpperCase() : null,
    customs: {
      exchange_rate: '',
      freight,
      insurance: invInsurance && str(invInsurance.value) ? str(invInsurance.value) : insFromCert,
      other: invOther && str(invOther.value) ? str(invOther.value) : '',
      freight_from,
      insurance_from: invInsurance && str(invInsurance.value) ? 'commercial_invoice' : insFromCert ? 'insurance' : null,
    },
    hs,
    line_hs,
    claims_preference: false,
    waivers: [],
    resolved_issues: [],
    notes,
  }
}

/**
 * After more documents are added and read, bring their values in WITHOUT losing the agent's work.
 * The agent's own edits, verified ticks, confirmed HS codes, customs inputs, waivers and "checked, fine" ticks all stay.
 * Empty or still-unedited values are refreshed from the documents. Invoice/packing lines are replaced only when a
 * new invoice / packing list was added (otherwise the agent may have corrected them).
 */
export function mergeReview(old: ReviewState, fresh: ReviewState, opts: { invoiceChanged: boolean; packingChanged: boolean }): ReviewState {
  const fields: Record<string, ReviewField> = { ...fresh.fields }
  for (const [k, o] of Object.entries(old.fields)) {
    const f = fresh.fields[k]
    if (!f) {
      fields[k] = o
    } else if (o.edited || o.source === 'agent') {
      fields[k] = o // the agent's own value always wins
    } else if (o.verified && o.value === f.value) {
      fields[k] = { ...f, verified: true, state: stateFor(f.value, f.confidence, true) } // still the same value: stays verified
    }
  }
  const keepLines = !opts.invoiceChanged
  return {
    ...fresh,
    fields,
    invoice_lines: keepLines ? old.invoice_lines : fresh.invoice_lines,
    packing_lines: opts.packingChanged ? fresh.packing_lines : old.packing_lines,
    proforma_total: fresh.proforma_total ?? old.proforma_total,
    payment_amount: fresh.payment_amount ?? old.payment_amount,
    payment_currency: fresh.payment_currency ?? old.payment_currency,
    customs: {
      exchange_rate: old.customs.exchange_rate,
      freight: old.customs.freight || fresh.customs.freight,
      freight_from: old.customs.freight ? old.customs.freight_from : fresh.customs.freight_from,
      insurance: old.customs.insurance || fresh.customs.insurance,
      insurance_from: old.customs.insurance ? old.customs.insurance_from : fresh.customs.insurance_from,
      other: old.customs.other || fresh.customs.other,
      freight_pct: old.customs.freight_pct,
    },
    hs: old.hs ?? fresh.hs,
    line_hs: keepLines ? old.line_hs : { ...fresh.line_hs, ...old.line_hs },
    claims_preference: old.claims_preference,
    waivers: old.waivers,
    resolved_issues: old.resolved_issues,
    asycuda_ref: old.asycuda_ref,
    // Notes follow their field: a value the agent typed has no conversion note any more.
    notes: Object.fromEntries(Object.entries({ ...(fresh.notes ?? {}), ...(old.notes ?? {}) }).filter(([k]) => !fields[k]?.edited)),
  }
}

export function editField(review: ReviewState, key: string, value: string): ReviewState {
  const f = review.fields[key]
  if (!f) return review
  const v = value.trim()
  const { [key]: _dropped, ...otherNotes } = review.notes ?? {} // the agent typed it, so a unit-conversion note no longer applies
  return {
    ...review,
    notes: otherNotes,
    fields: {
      ...review.fields,
      [key]: { ...f, value: v, edited: true, verified: !!v, source: v ? 'agent' : f.source, state: v ? 'ok' : 'missing' },
    },
  }
}

export function setVerified(review: ReviewState, key: string, verified: boolean): ReviewState {
  const f = review.fields[key]
  if (!f) return review
  return { ...review, fields: { ...review.fields, [key]: { ...f, verified, state: stateFor(f.value, f.confidence, verified) } } }
}
