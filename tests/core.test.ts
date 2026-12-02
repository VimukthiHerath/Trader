import { describe, expect, it } from 'vitest'
import {
  analyse, buildComparison, childLines, isTariffLine, parseDecimal, countDifferences, sortComparison, buildReview, ratesLine, shortDescription, deliveryTerms, incotermPlace, mergeReview, normaliseValue, parseRate, checkGate, compareQuantities, computeCustomsValue, editField, estimateDuty, lookupControl, lookupHistory, mulRate,
  pctOfCents, productKey, reAddInvoice, suggestCodes, sumByUnit, supplierKey, toCents, buildCusdec, buildLineSheet, lineSheetCsv, setVerified,
} from '@core/index.ts'
import type { DocRecord, DocType, ExtractedDocument, ReferenceData } from '@core/types.ts'
import { COMPLEX, SIMPLE, type DemoScenario } from '@/data/demo.ts'
import { SAMPLE_REFERENCE } from '@/data/referenceSample.ts'

const settings = { agent_name: 'Demo Agent', agent_tin: 'DEMO-AGENT-TIN', office_of_entry: 'Colombo', export_format: 'xlsx' as const }

function load(s: DemoScenario, drop: DocType[] = []) {
  const docs: DocRecord[] = s.files.filter((f) => !drop.includes(f.type)).map((f, i) => ({ id: `d${i}`, type: f.type, name: f.name }))
  const ids: Record<string, string> = {}
  docs.forEach((d) => (ids[d.type] = d.id))
  const extracted: ExtractedDocument[] = s.extracted(ids).filter((e) => docs.some((d) => d.id === e.doc_id))
  const review = buildReview(extracted, { importer_name: s.importer, settings })
  return { docs, extracted, review }
}
const run = (s: DemoScenario, mut?: (r: ReturnType<typeof load>['review']) => ReturnType<typeof load>['review'], drop: DocType[] = []) => {
  const l = load(s, drop)
  const review = mut ? mut(l.review) : l.review
  return { ...l, review, a: analyse({ review, extracted: l.extracted, docs: l.docs, ref: SAMPLE_REFERENCE, history: [], read: true }) }
}

describe('money', () => {
  it('converts to cents without float artefacts', () => {
    expect(toCents(1.005)).toBe(101)
    expect(toCents('1,234.50')).toBe(123450)
    expect(toCents(0.1 + 0.2)).toBe(30)
    expect(toCents('abc')).toBeNull()
    expect(toCents(null)).toBeNull()
  })
  it('percentages and rates are exact', () => {
    expect(pctOfCents(10_000_000, 15)).toBe(1_500_000)
    expect(pctOfCents(1_000_000, 1.5)).toBe(15_000)
    expect(mulRate(1_548_050, 300.25)).toBe(464_802_013) // 1,548,050 × 300.25 = 464,802,012.5, rounded half up
  })
})

describe('adding a document after reading keeps the agent\'s work', () => {
  // Start with the simple shipment WITHOUT its payment advice, as an agent would have it, then add the advice.
  const before = load(SIMPLE, ['payment_advice'])
  const withAdvice = load(SIMPLE)
  const edited = (() => {
    let r = before.review
    r = editField(r, 'vessel', 'MV AGENT CORRECTED') // the agent fixed the vessel
    r = setVerified(r, 'invoice_no', true)
    r = { ...r, customs: { ...r.customs, freight: '850', freight_from: 'agent', exchange_rate: '300.25' }, hs: { code: '9405.42', source: 'agent', confirmed: true }, resolved_issues: ['quantity'], claims_preference: true }
    r = { ...r, invoice_lines: r.invoice_lines.map((l, i) => (i === 0 ? { ...l, amount: 6900.5 } : l)) } // corrected a line
    return r
  })()
  const merged = mergeReview(edited, withAdvice.review, { invoiceChanged: false, packingChanged: false })

  it('brings in the values from the new document', () => {
    expect(merged.payment_amount).toBe(15480.5)
    expect(merged.fields.payment_amount.value).toBe('15480.50')
  })
  it('keeps what the agent typed, verified, confirmed and entered', () => {
    expect(merged.fields.vessel.value).toBe('MV AGENT CORRECTED')
    expect(merged.fields.invoice_no.verified).toBe(true)
    expect(merged.customs).toMatchObject({ freight: '850', exchange_rate: '300.25', freight_from: 'agent' })
    expect(merged.hs).toMatchObject({ code: '9405.42', confirmed: true })
    expect(merged.resolved_issues).toEqual(['quantity'])
    expect(merged.claims_preference).toBe(true)
  })
  it('keeps corrected invoice lines unless a new invoice was added', () => {
    expect(merged.invoice_lines[0].amount).toBe(6900.5)
    const replaced = mergeReview(edited, withAdvice.review, { invoiceChanged: true, packingChanged: false })
    expect(replaced.invoice_lines[0].amount).toBe(6900)
  })
  it('the new document now satisfies the gate and the payment check runs', () => {
    const a = analyse({ review: merged, extracted: withAdvice.extracted, docs: withAdvice.docs, ref: SAMPLE_REFERENCE, history: [], read: true })
    expect(a.gate.find((g) => g.doc === 'payment_advice')?.severity).toBe('ok')
    expect(a.issues.find((i) => i.id === 'payment')).toBeDefined()
  })
})

describe('cleaning printed values', () => {
  it('reduces an Incoterm line to its code', () => {
    expect(normaliseValue('incoterm', 'CIF Colombo').value).toBe('CIF')
    expect(normaliseValue('incoterm', 'fob shanghai').value).toBe('FOB')
    expect(normaliseValue('incoterm', 'Ex Works').value).toBe('Ex Works') // not guessed
  })
  it('turns weights and amounts into plain numbers', () => {
    expect(normaliseValue('gross_weight', '820 KGS').value).toBe('820')
    expect(normaliseValue('volume', '6.5 CBM').value).toBe('6.5')
    expect(normaliseValue('invoice_value', 'USD 5,550.00').value).toBe('5550.00')
    expect(normaliseValue('net_weight', '1,234.5 kg').value).toBe('1234.5')
  })
  it('leaves anything ambiguous exactly as printed', () => {
    expect(normaliseValue('gross_weight', '820 KGS / 900 LBS').value).toBe('820 KGS / 900 LBS')
    expect(normaliseValue('vessel', 'MV TEST 2').value).toBe('MV TEST 2')
  })
})

describe('weights are converted, never silently misread', () => {
  it('converts tonnes to kilograms and says so', () => {
    const n = normaliseValue('gross_weight', '20 MT')
    expect(n.value).toBe('20000')
    expect(n.check).toBe(true)
    expect(n.note).toMatch(/20 MT.*kilograms/)
    expect(normaliseValue('net_weight', '1.5 tonnes').value).toBe('1500')
    expect(normaliseValue('net_weight', '3.42 t').value).toBe('3420')
  })
  it('converts pounds and grams', () => {
    expect(normaliseValue('gross_weight', '2,000 lbs').value).toBe('907.185')
    expect(normaliseValue('gross_weight', '500 g').value).toBe('0.5')
  })
  it('kilograms and bare numbers pass through without a flag', () => {
    for (const raw of ['820', '820 KGS', '820 kg', '820.0 Kgs.']) {
      const n = normaliseValue('gross_weight', raw)
      expect(n.value).toBe('820')
      expect(n.check).toBeUndefined()
    }
  })
  it('a unit it does not understand is left exactly as printed and flagged, never read as kilograms', () => {
    const n = normaliseValue('gross_weight', '5 pieces')
    expect(n.value).toBe('5 pieces')
    expect(n.check).toBe(true)
    expect(normaliseValue('net_weight', '2 cartons').value).toBe('2 cartons')
  })
  it('volume: cubic metres pass, other units are flagged', () => {
    expect(normaliseValue('volume', '6.5 CBM')).toMatchObject({ value: '6.5' })
    expect(normaliseValue('volume', '6.5 CBM').check).toBeUndefined()
    const cuft = normaliseValue('volume', '230 cu ft')
    expect(cuft.value).toBe('230 cu ft')
    expect(cuft.check).toBe(true)
  })
  it('a converted weight shows up as "needs verification" with its note, and the cross-check compares like with like', () => {
    const base = load(SIMPLE)
    const ext = base.extracted.map((e) =>
      e.type === 'packing_list' ? { ...e, fields: { ...e.fields, gross_weight: { value: '3.42 MT', confidence: 0.99, page: 1 } } } : e,
    )
    const review = buildReview(ext, { importer_name: SIMPLE.importer, settings })
    expect(review.fields.gross_weight.value).toBe('3420')
    expect(review.fields.gross_weight.state).toBe('verify')
    expect(review.notes?.gross_weight).toMatch(/Converted to kilograms/)
    // B/L says 3420 KGS: the same weight, so no mismatch is raised
    const a = analyse({ review, extracted: ext, docs: base.docs, ref: SAMPLE_REFERENCE, history: [], read: true })
    expect(a.issues.find((i) => i.id === 'weight')).toBeUndefined()
  })
  it('a real weight difference between documents is still caught, in kilograms', () => {
    const base = load(SIMPLE)
    const ext = base.extracted.map((e) =>
      e.type === 'packing_list' ? { ...e, fields: { ...e.fields, gross_weight: { value: '3.9 MT', confidence: 0.99, page: 1 } } } : e,
    )
    const review = buildReview(ext, { importer_name: SIMPLE.importer, settings })
    const a = analyse({ review, extracted: ext, docs: base.docs, ref: SAMPLE_REFERENCE, history: [], read: true })
    expect(a.issues.find((i) => i.id === 'weight')?.explanation).toMatch(/3900 kg vs bill of lading 3420 kg/)
  })
  it('an edit by the agent drops the conversion note', () => {
    const base = load(SIMPLE)
    const ext = base.extracted.map((e) =>
      e.type === 'packing_list' ? { ...e, fields: { ...e.fields, gross_weight: { value: '3.42 MT', confidence: 0.99, page: 1 } } } : e,
    )
    const review = buildReview(ext, { importer_name: SIMPLE.importer, settings })
    expect(editField(review, 'gross_weight', '3400').notes?.gross_weight).toBeUndefined()
  })
})

describe('lessons from real documents', () => {
  it('reads amounts in either convention, including SWIFT\'s decimal comma', () => {
    expect(parseDecimal('844,96')).toBe(844.96) // SWIFT MT103 field 32A
    expect(parseDecimal('5.550,00')).toBe(5550) // European
    expect(parseDecimal('5,550.00')).toBe(5550)
    expect(parseDecimal('1,234')).toBe(1234) // three digits after one comma: thousands
    expect(parseDecimal('1.234.567')).toBe(1234567)
    expect(parseDecimal('12,5')).toBe(12.5)
    expect(parseDecimal('USD 844,96')).toBe(844.96)
    expect(parseDecimal('no number')).toBeNull()
    expect(toCents('844,96')).toBe(84496)
    expect(toCents('5.550,00')).toBe(555000)
  })
  it('turns "US$", "RMB" and friends into ISO codes, and flags what it cannot place', () => {
    for (const raw of ['US$', 'USD', 'usd', 'U.S. Dollars', 'US Dollar']) expect(normaliseValue('currency', raw).value).toBe('USD')
    expect(normaliseValue('currency', 'RMB').value).toBe('CNY')
    expect(normaliseValue('currency', '€').value).toBe('EUR')
    const odd = normaliseValue('currency', '$')
    expect(odd.value).toBe('$')
    expect(odd.check).toBe(true)
  })
  it('"US$" on the invoice and "USD" on the payment advice are the same currency, not a mismatch', () => {
    const base = load(SIMPLE)
    const ext = base.extracted.map((e) =>
      e.type === 'commercial_invoice' ? { ...e, fields: { ...e.fields, currency: { value: 'US$', confidence: 0.99, page: 1 } } }
        : e.type === 'payment_advice' ? { ...e, fields: { ...e.fields, currency: { value: 'USD', confidence: 0.99, page: 1 }, amount: { value: '15480,50', confidence: 0.99, page: 1 } } } : e,
    )
    const review = buildReview(ext, { importer_name: SIMPLE.importer, settings })
    expect(review.fields.currency.value).toBe('USD')
    expect(review.payment_amount).toBe(15480.5) // "15480,50" read as 15,480.50, not 1,548,050
    const a = analyse({ review, extracted: ext, docs: base.docs, ref: SAMPLE_REFERENCE, history: [], read: true })
    expect(a.issues.find((i) => i.id === 'payment')?.severity).toBe('green')
    expect(a.issues.find((i) => i.kind === 'currency')).toBeUndefined()
  })
  it('keeps a volume\'s fourth decimal (2.8435 m³ is not 2.844)', () => {
    expect(normaliseValue('volume', '2.8435M3').value).toBe('2.8435')
    expect(normaliseValue('volume', '2.8435 CBM').value).toBe('2.8435')
  })
  it('reads European weights too', () => {
    expect(normaliseValue('gross_weight', '1.080,5 KGS').value).toBe('1080.5')
    expect(normaliseValue('gross_weight', '1080 KGS').value).toBe('1080')
  })
  it('a heading is not a tariff line, and never reads as "no duty"', () => {
    const heading = { hs_code: '3824.99', description: 'Prepared binders... - Other', cid_pct: null, pal_pct: null, sscl_pct: null, vat_pct: null, unit: null, raw: {} }
    const line = { hs_code: '3824.99.90', description: 'Prepared binders... - Other - Other', cid_pct: 0, pal_pct: 10, sscl_pct: 2.5, vat_pct: 18, unit: 'kg', raw: { genduty: 'Free', vat: '18%' } }
    const ref: ReferenceData = { ...SAMPLE_REFERENCE, is_sample: false, tariff: [heading, line] }
    expect(isTariffLine(heading)).toBe(false)
    expect(isTariffLine(line)).toBe(true)
    expect(childLines('3824.99', ref.tariff).map((r) => r.hs_code)).toEqual(['3824.99.90'])
    expect(ratesLine(heading)).toMatch(/heading/i)
    const d = estimateDuty({ cif_lkr_cents: 10_000_000, hs_code: '3824.99', net_weight_kg: null, ref })
    expect(d.available).toBe(false)
    expect(d.reason).toMatch(/heading/)
    expect(estimateDuty({ cif_lkr_cents: 10_000_000, hs_code: '3824.99.90', net_weight_kg: null, ref }).available).toBe(true)
  })
  it('the real tofu-cat-litter shipment: FOB, freight collect, B/L in a single pallet, comparing cleanly', () => {
    const ext = (type: DocType, fields: Record<string, string | number>, extra: Partial<ExtractedDocument> = {}): ExtractedDocument => ({
      doc_id: type, type, fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { value: v, confidence: 0.95, page: 1 }])), ...extra,
    })
    const docs: DocRecord[] = (['commercial_invoice', 'packing_list', 'bill_of_lading'] as DocType[]).map((t) => ({ id: t, type: t, name: t }))
    const extracted = [
      ext('commercial_invoice', { invoice_no: 'HSFS261013-02', currency: 'US$', incoterm: 'FOB XINGANG,CHINA', exporter_name: 'HAISEN HUACHONG IMPORT&EXPORT ZHUOZHOU CO., LTD', consignee_name: 'OCEAN FLOW (PVT) LTD.', invoice_total: '844.96' },
        { invoice_lines: [{ description: 'TOFU CAT LITTER', hs_code: null, quantity: 279, unit: 'bags', unit_price: 3.0285, amount: 844.96, page: 1 }] }),
      ext('packing_list', { invoice_no: 'HSFS261013-02', total_packages: '1 PALLETS', gross_weight: '1080KGS', net_weight: '1013KGS', volume: '2.8435M3', marks: 'GTJC26103761', consignee_name: 'OCEAN FLOW (PVT) LTD.' },
        { packing_lines: [{ description: 'TOFU CAT LITTER', quantity: 64, unit: 'cartons', net_weight: null, gross_weight: null, page: 1 }] }),
      ext('bill_of_lading', { shipper: 'HAISEN HUACHONG IMPORT&EXPORT ZHUOZHOU CO.,LTD ADD: NO.18 ZI QIANG ROAD, ZHUOZHOU CITY', consignee_name: 'OCEAN FLOW (PVT) LTD. 86/2, RANASOORA MAWATHA', total_packages: '1PALLET', gross_weight: '1080 KGS', volume: '2.8435CBM', marks: 'GTJC26103761', freight_terms: 'FREIGHT COLLECT', hs_code: '382499' }),
    ]
    const review = buildReview(extracted, { importer_name: 'Ocean Flow (Pvt) Ltd', settings })
    expect(review.fields.currency.value).toBe('USD')
    expect(review.fields.incoterm.value).toBe('FOB')
    expect(review.fields.incoterm_place.value).toBe('XINGANG,CHINA')
    expect(review.fields.volume.value).toBe('2.8435')
    const rows = buildComparison(extracted, review.invoice_lines, review.packing_lines)
    const st = (k: string) => rows.find((r) => r.key === k)!.status
    expect(st('exporter')).toBe('match') // the B/L adds the address; same company
    expect(st('consignee')).toBe('match')
    expect(st('packages')).toBe('match') // 1 PALLETS vs 1PALLET
    expect(st('gross')).toBe('match')
    expect(st('volume')).toBe('match')
    expect(st('freight_terms')).toBe('match') // FOB + collect is normal
    expect(st('quantity')).toBe('check') // 279 bags vs 64 cartons: a question for the agent, not an error
    const a = analyse({ review, extracted, docs, ref: SAMPLE_REFERENCE, history: [], read: true })
    expect(buildCusdec(review, a).flatMap((s) => s.boxes).find((b) => b.box === '20')?.value).toBe('FOB XINGANG,CHINA')
  })
})

describe('Compare view: the same facts across invoice, packing list and bill of lading', () => {
  type Edits = Partial<Record<DocType, Record<string, string | number | null>>>
  // Start from the sample shipment and change what each document says, to see what the comparison makes of it.
  const compare = (edits: Edits = {}, s: DemoScenario = SIMPLE, drop: DocType[] = []) => {
    const base = load(s, drop)
    const extracted = base.extracted.map((e) => {
      const patch = edits[e.type]
      if (!patch) return e
      const fields = { ...e.fields }
      for (const [k, v] of Object.entries(patch)) fields[k] = { value: v, confidence: 0.95, page: 1 }
      return { ...e, fields }
    })
    const review = buildReview(extracted, { importer_name: s.importer, settings })
    const rows = buildComparison(extracted, review.invoice_lines, review.packing_lines)
    const a = analyse({ review, extracted, docs: base.docs, ref: SAMPLE_REFERENCE, history: [], read: true })
    const row = (k: string) => rows.find((r) => r.key === k)!
    return { rows, row, a, review }
  }

  it('matching documents show as matching', () => {
    const { row } = compare()
    for (const k of ['exporter', 'consignee', 'invoice_no', 'description', 'packages', 'gross', 'volume', 'container', 'marks', 'freight_terms']) {
      expect(row(k).status, k).toBe('match')
    }
  })
  it('shows what each document said, in its own column', () => {
    const r = compare().row('packages')
    expect(r.cells).toEqual({ commercial_invoice: null, packing_list: '105 cartons', bill_of_lading: '105 cartons' })
  })
  it('a different exporter, package count, volume or invoice number is a mismatch', () => {
    const { row, a } = compare({
      bill_of_lading: { shipper: 'Some Other Trading Co', total_packages: '104 cartons', volume: 20 },
      packing_list: { invoice_no: 'DEMO-INV-9999' },
    })
    expect(row('exporter').status).toBe('mismatch')
    expect(row('packages').status).toBe('mismatch')
    expect(row('volume').status).toBe('mismatch')
    expect(row('invoice_no').status).toBe('mismatch')
    // ...and each one reaches the agent under "Needs checking"
    for (const k of ['exporter', 'packages', 'volume', 'invoice_no']) expect(a.issues.find((i) => i.id === `compare:${k}`)?.severity).toBe('amber')
  })
  it('weights are compared in kilograms, whatever unit each document printed', () => {
    expect(compare({ packing_list: { gross_weight: '3.42 MT' } }).row('gross').status).toBe('match')
    expect(compare({ packing_list: { gross_weight: '3.9 MT' } }).row('gross').status).toBe('mismatch')
    expect(compare({ packing_list: { net_weight: 3080 }, bill_of_lading: { net_weight: '3.1 MT' } }).row('net').status).toBe('mismatch') // 3,100 vs 3,080 kg
  })
  it('a unit it cannot read is a "check", never a silent match or a false mismatch', () => {
    const r = compare({ packing_list: { gross_weight: '5 pieces' } }).row('gross')
    expect(r.status).toBe('check')
    expect(r.note).toMatch(/unit we could not read/)
  })
  it('names are compared the way people read them (Pvt Ltd, capitals, punctuation)', () => {
    expect(compare({ bill_of_lading: { shipper: 'SHENHAI OPTOELECTRONICS CO., LTD.' } }).row('exporter').status).toBe('match')
    expect(compare({ bill_of_lading: { consignee_name: 'LANKA BRIGHTWAVE IMPORTS PRIVATE LIMITED' } }).row('consignee').status).toBe('match')
  })
  it('different words for the same country still match', () => {
    expect(compare({ commercial_invoice: { country_origin: "People's Republic of China" }, packing_list: { country_origin: 'China' } }).row('origin').status).toBe('match')
    expect(compare({ commercial_invoice: { country_origin: 'China' }, packing_list: { country_origin: 'Vietnam' } }).row('origin').status).toBe('mismatch')
  })
  it('goods descriptions are only doubted when they share almost no words', () => {
    expect(compare().row('description').status).toBe('match')
    const r = compare({ bill_of_lading: { goods_description: 'Frozen fish fillets' } }).row('description')
    expect(r.status).toBe('check')
    expect(r.note).toMatch(/different goods/)
  })
  it('pieces on the invoice vs cartons on the packing list is a question, not an error', () => {
    const r = compare().row('quantity')
    expect(r.status).toBe('check')
    expect(r.note).toMatch(/different units/)
    expect(compare({}, COMPLEX).row('quantity').status).toBe('match')
  })
  it('the invoice total row says whether the lines add up', () => {
    const r = compare().row('total')
    expect(r.status).toBe('mismatch')
    expect(r.note).toMatch(/15,480\.00.*15,480\.50/)
    expect(compare({}, COMPLEX).row('total').status).toBe('match')
  })
  it('HS code: the invoice lines and the B/L must share their first six digits', () => {
    const base = load(SIMPLE)
    const withInvoiceCodes = (blCode: string) => {
      const ext = base.extracted.map((e) =>
        e.type === 'commercial_invoice' ? { ...e, invoice_lines: (e.invoice_lines ?? []).map((l) => ({ ...l, hs_code: '9405.42.90' })) }
          : e.type === 'bill_of_lading' ? { ...e, fields: { ...e.fields, hs_code: { value: blCode, confidence: 0.9, page: 1 } } } : e,
      )
      const lines = ext.find((e) => e.type === 'commercial_invoice')!.invoice_lines!
      return buildComparison(ext, lines, []).find((r) => r.key === 'hs')!
    }
    expect(withInvoiceCodes('9405.42').status).toBe('match')
    expect(withInvoiceCodes('8708.30').status).toBe('mismatch')
  })
  it('freight terms: prepaid is normal for CIF and collect for FOB; the reverse is flagged for a look', () => {
    expect(compare().row('freight_terms').status).toBe('match') // FOB + collect
    const wrong = compare({ bill_of_lading: { freight_terms: 'Freight prepaid' } }).row('freight_terms')
    expect(wrong.status).toBe('check')
    expect(wrong.note).toMatch(/FOB.*collect.*prepaid/)
    expect(compare({ bill_of_lading: { freight_terms: 'Freight collect' } }, COMPLEX).row('freight_terms').status).toBe('check') // CIF + collect
    expect(compare({}, COMPLEX).row('freight_terms').status).toBe('match') // CIF + prepaid
  })
  it('with a document missing, its column is empty and nothing breaks', () => {
    const { rows, row } = compare({}, SIMPLE, ['bill_of_lading'])
    expect(rows.length).toBeGreaterThan(8)
    expect(row('packages').cells.bill_of_lading).toBeNull()
    expect(row('packages').status).toBe('single') // only the packing list shows it
    expect(row('container').status).toBe('single')
  })
  it('lists differences first, and counts them', () => {
    const { rows } = compare({ bill_of_lading: { shipper: 'Another Co' } })
    const sorted = sortComparison(rows)
    expect(sorted[0].status).toBe('mismatch')
    expect(['mismatch', 'check']).toContain(sorted[1].status)
    expect(countDifferences(rows)).toBeGreaterThanOrEqual(3) // exporter, quantity, total
  })
  it('rows that already have their own check do not appear twice under "Needs checking"', () => {
    const { a } = compare({ bill_of_lading: { container_no: 'ZZZZ9999999' } })
    expect(a.issues.filter((i) => i.kind === 'container')).toHaveLength(1)
    expect(a.issues.find((i) => i.id === 'compare:container')).toBeUndefined()
  })
})

describe('remembering, and never hiding an estimate', () => {
  it('an estimated freight or insurance makes the CIF box amber, with a note', () => {
    const { review, a } = run(SIMPLE) // FOB, no freight on any document
    const cif = buildCusdec(review, a).flatMap((s) => s.boxes).find((b) => b.label === 'CIF value')
    expect(cif?.status).toBe('agent')
    expect(cif?.note).toMatch(/estimated freight or insurance/)
  })
  it('an actual freight and insurance leave the CIF box un-flagged', () => {
    const { review } = run(SIMPLE, (r) => ({ ...r, customs: { ...r.customs, freight: '850', insurance: '120', freight_from: 'agent', insurance_from: 'agent' } }))
    const a = analyse({ review, extracted: load(SIMPLE).extracted, docs: load(SIMPLE).docs, ref: SAMPLE_REFERENCE, history: [], read: true })
    const cif = buildCusdec(review, a).flatMap((s) => s.boxes).find((b) => b.label === 'CIF value')
    expect(cif?.status).toBe('ready')
  })
  it('brings an importer\'s TIN across from an earlier shipment, and says so', () => {
    const base = load(SIMPLE)
    const review = buildReview(base.extracted, { importer_name: SIMPLE.importer, settings, importer_tin: 'TIN-FROM-LAST-TIME' })
    // The sample invoice names a TIN itself, so the document wins...
    expect(review.fields.importer_tin.value).toBe('DEMO-TIN-0001')
    // ...but with no TIN on the documents, the remembered one is used and flagged.
    const noTin = base.extracted.map((e) => (e.type === 'commercial_invoice' ? { ...e, fields: { ...e.fields, consignee_tin: { value: null, confidence: null, page: null } } } : e))
    const r2 = buildReview(noTin, { importer_name: SIMPLE.importer, settings, importer_tin: 'TIN-FROM-LAST-TIME' })
    expect(r2.fields.importer_tin.value).toBe('TIN-FROM-LAST-TIME')
    expect(r2.notes?.importer_tin).toMatch(/earlier shipments/)
    expect(buildReview(noTin, { importer_name: SIMPLE.importer, settings }).fields.importer_tin.value).toBe('')
  })
  it('the declarant box points at Settings when the agent name is not set yet', () => {
    const { review, a } = run(SIMPLE, (r) => ({ ...r, fields: { ...r.fields, agent_name: { ...r.fields.agent_name, value: '' } } }))
    const box = buildCusdec(review, a).flatMap((s) => s.boxes).find((b) => b.label === 'Declarant')
    expect(box?.status).toBe('agent')
    expect(box?.note).toMatch(/Settings/)
  })
})

describe('HS panel helpers: say what a code is before it is confirmed', () => {
  const full = 'Luminaires and lighting fittings including searchlights and spotlights and parts thereof, not elsewhere specified. - Other electric luminaires and lighting fittings - Other, designed for use solely with light-emitting diode (LED) light sources - Other'
  it('shortens a tariff paragraph to something scannable', () => {
    const s = shortDescription(full)
    expect(s.length).toBeLessThan(130)
    expect(s).toMatch(/^Luminaires and lighting fittings/)
    expect(s).toMatch(/designed for use solely with light-emitting diode/)
    expect(shortDescription('Live horses')).toBe('Live horses')
  })
  it('lists the rates on a line, hides zero charges, and shows specific duties as printed', () => {
    const row = { hs_code: '9405.42.90', description: 'x', cid_pct: 20, pal_pct: 7.5, sscl_pct: 2.5, vat_pct: 18, raw: { cess_gen: '10%' } }
    expect(ratesLine(row)).toBe('CID 20% · CESS 10% · PAL 7.5% · VAT 18% · SSCL 2.5%')
    const specific = { hs_code: '2106.90.10', description: 'x', cid_pct: null, pal_pct: 0, sscl_pct: 2.5, vat_pct: 18, raw: { genduty: 'Rs.75/= per kg' } }
    expect(ratesLine(specific)).toBe('CID Rs.75/= per kg · VAT 18% · SSCL 2.5%')
    expect(ratesLine(null)).toBe('')
    expect(ratesLine({ hs_code: '1', description: 'x', cid_pct: 0, pal_pct: 0, sscl_pct: 0, vat_pct: 0 })).toBe('No duty or taxes listed')
  })
})

describe('Box 20: delivery terms name the right place', () => {
  const f = (m: Record<string, string>) => (k: string) => m[k] ?? ''
  it('FOB-type terms use the port of loading', () => {
    for (const t of ['FOB', 'FCA', 'EXW', 'FAS']) expect(deliveryTerms(f({ incoterm: t, port_loading: 'Shenzhen', port_discharge: 'Colombo' }))).toBe(`${t} Shenzhen`)
  })
  it('CIF/CFR-type terms use the destination, not the port of loading', () => {
    for (const t of ['CIF', 'CFR', 'CNF', 'CPT', 'CIP', 'DAP', 'DDP']) expect(deliveryTerms(f({ incoterm: t, port_loading: 'Shenzhen', port_discharge: 'Colombo' }))).toBe(`${t} Colombo`)
  })
  it('a place printed on the invoice always wins', () => {
    expect(deliveryTerms(f({ incoterm: 'CIF', incoterm_place: 'Colombo (CMB)', port_loading: 'Shenzhen', port_discharge: 'Hambantota' }))).toBe('CIF Colombo (CMB)')
  })
  it('does not invent a place for an unknown term, or when there is no Incoterm', () => {
    expect(deliveryTerms(f({ incoterm: 'XYZ', port_loading: 'Shenzhen' }))).toBe('XYZ')
    expect(deliveryTerms(f({ port_loading: 'Shenzhen' }))).toBe('')
  })
  it('reads the place that follows the Incoterm', () => {
    expect(incotermPlace('CIF Colombo')).toBe('Colombo')
    expect(incotermPlace('FOB')).toBe('')
    expect(incotermPlace('CIF, Colombo Port.')).toBe('Colombo Port')
  })
  it('end to end: "CIF Colombo" on the invoice gives Box 20 "CIF Colombo", not the loading port', () => {
    const base = load(SIMPLE)
    const ext = base.extracted.map((e) => (e.type === 'commercial_invoice' ? { ...e, fields: { ...e.fields, incoterm: { value: 'CIF Colombo', confidence: 0.97, page: 1 } } } : e))
    const review = buildReview(ext, { importer_name: SIMPLE.importer, settings })
    expect(review.fields.incoterm.value).toBe('CIF')
    expect(review.fields.incoterm_place.value).toBe('Colombo')
    const a = analyse({ review, extracted: ext, docs: base.docs, ref: SAMPLE_REFERENCE, history: [], read: true })
    expect(buildCusdec(review, a).flatMap((s) => s.boxes).find((b) => b.box === '20')?.value).toBe('CIF Colombo')
  })
  it('with no place on the invoice, the demo shipments follow their Incoterm', () => {
    const box20 = (s: DemoScenario) => {
      const { review, a } = run(s)
      return buildCusdec(review, a).flatMap((x) => x.boxes).find((b) => b.box === '20')
    }
    expect(box20(SIMPLE)?.value).toBe('FOB Shanghai') // FOB: loading port
    expect(box20(COMPLEX)?.value).toBe('CIF Colombo') // CIF: destination, not Yokohama
    expect(box20(COMPLEX)?.note).toMatch(/port of discharge/)
  })
})

describe('invoice re-add', () => {
  const line = (amount: number | null) => ({ description: 'x', hs_code: null, quantity: 1, unit: 'PCS', unit_price: 1, amount, page: 1 })
  it('matches when lines equal the printed total', () => {
    expect(reAddInvoice([line(10.1), line(20.2)], 30.3).status).toBe('ok')
  })
  it('flags any gap, however small', () => {
    const r = reAddInvoice([line(10), line(20)], '30.01')
    expect(r.status).toBe('gap')
    expect(r.gap_cents).toBe(1)
  })
  it('does not call it a match when a line amount is unreadable', () => {
    expect(reAddInvoice([line(10), line(null)], 10).status).toBe('unreadable')
  })
  it('handles a missing printed total', () => {
    expect(reAddInvoice([line(10)], null).status).toBe('no_total')
  })
})

describe('quantities are unit-aware', () => {
  it('does not compare bags with cartons', () => {
    const r = compareQuantities(sumByUnit([{ quantity: 600, unit: 'bags' }]), sumByUnit([{ quantity: 30, unit: 'CTNS' }]))
    expect(r.result).toBe('not_comparable')
  })
  it('flags a real mismatch in the same unit', () => {
    const r = compareQuantities(sumByUnit([{ quantity: 100, unit: 'pcs' }]), sumByUnit([{ quantity: 99, unit: 'PC' }]))
    expect(r.result).toBe('mismatch')
  })
  it('matches equal totals regardless of unit spelling', () => {
    expect(compareQuantities(sumByUnit([{ quantity: 5, unit: 'pieces' }]), sumByUnit([{ quantity: 5, unit: 'PCS' }])).result).toBe('match')
  })
})

describe('customs value', () => {
  const base = { invoice_value: '10000.00', insurance: null, other: null, exchange_rate: '300' }
  it('FOB adds freight and insurance', () => {
    const c = computeCustomsValue({ ...base, incoterm: 'FOB', freight: '500', insurance: '100' })
    expect(c.cif_cents).toBe(1_060_000)
    expect(c.complete).toBe(true)
    expect(c.cif_lkr_cents).toBe(318_000_000)
  })
  it('FOB with no actual freight uses the notional 15% of FOB, and says so', () => {
    const c = computeCustomsValue({ ...base, incoterm: 'FOB', freight: null })
    expect(c.freight_is_notional).toBe(true)
    expect(c.freight_cents).toBe(150_000) // 15% of 10,000.00
    expect(c.insurance_cents).toBe(15_000) // 1.5% of the same FOB value
    expect(c.cif_cents).toBe(1_165_000)
    expect(c.complete).toBe(true)
  })
  it('the notional freight rate is an input: the company\'s own % replaces the default', () => {
    const c = computeCustomsValue({ ...base, incoterm: 'FOB', freight: null, freight_pct: 8 })
    expect(c.freight_is_notional).toBe(true)
    expect(c.freight_pct_used).toBe(8)
    expect(c.freight_cents).toBe(80_000) // 8% of 10,000.00
    expect(computeCustomsValue({ ...base, incoterm: 'FOB', freight: null, freight_pct: 0 }).freight_cents).toBe(0)
  })
  it('a nonsense freight % is ignored, not trusted', () => {
    for (const bad of [-5, 250, Number.NaN]) {
      const c = computeCustomsValue({ ...base, incoterm: 'FOB', freight: null, freight_pct: bad })
      expect(c.freight_pct_used).toBe(15)
    }
  })
  it('an insurance certificate in the invoice currency gives the actual insurance; another currency is ignored', () => {
    const l = load(SIMPLE)
    const ccy = l.review.fields.currency.value
    const mk = (amount: string, currency: string): ExtractedDocument => ({
      doc_id: 'ins', type: 'insurance', page_count: 1,
      fields: { amount: { value: amount, confidence: 0.95, page: 1 }, currency: { value: currency, confidence: 0.95, page: 1 } },
    } as ExtractedDocument)
    const strip = l.extracted.map((e) => (e.type === 'commercial_invoice' ? { ...e, fields: { ...e.fields, insurance_charge: { value: null, confidence: 1, page: 1 } } } : e))
    const ok = buildReview([...strip, mk('77.50', ccy)], { importer_name: SIMPLE.importer, settings })
    expect(ok.customs.insurance).toBe('77.50')
    expect(ok.customs.insurance_from).toBe('insurance')
    const other = buildReview([...strip, mk('77.50', ccy === 'EUR' ? 'USD' : 'EUR')], { importer_name: SIMPLE.importer, settings })
    expect(other.customs.insurance).toBe('')
  })
  it('an actual freight always replaces the notional one', () => {
    const c = computeCustomsValue({ ...base, incoterm: 'FOB', freight: '500' })
    expect(c.freight_is_notional).toBe(false)
    expect(c.freight_cents).toBe(50_000)
  })
  it('insurance is 1.5% of the FOB value, not of FOB plus freight', () => {
    const c = computeCustomsValue({ ...base, incoterm: 'FOB', freight: '500' })
    expect(c.insurance_is_notional).toBe(true)
    expect(c.insurance_cents).toBe(15_000)
  })
  it('CFR and CNF add insurance only, on the FOB value (the invoice less any known freight)', () => {
    for (const t of ['CFR', 'CNF']) {
      const unknownFreight = computeCustomsValue({ ...base, incoterm: t, freight: null })
      expect(unknownFreight.freight_cents).toBe(0)
      expect(unknownFreight.insurance_cents).toBe(15_000)
      const knownFreight = computeCustomsValue({ ...base, incoterm: t, freight: '999' })
      expect(knownFreight.freight_cents).toBe(0) // already inside the C&F price, never added again
      expect(knownFreight.fob_cents).toBe(900_100) // 10,000.00 less 999.00
      expect(knownFreight.insurance_cents).toBe(13_502) // 1.5% of 9,001.00, rounded half up
    }
  })
  it('CIF adds nothing', () => {
    const c = computeCustomsValue({ ...base, incoterm: 'CIF', freight: '999', insurance: '50' })
    expect(c.cif_cents).toBe(1_000_000)
  })
  it('an unknown incoterm is reported, not guessed', () => {
    const c = computeCustomsValue({ ...base, incoterm: null, freight: null })
    expect(c.complete).toBe(false)
    expect(c.open_items.join(' ')).toMatch(/Incoterm/)
  })
  it('no exchange rate means no LKR figure', () => {
    expect(computeCustomsValue({ ...base, incoterm: 'CIF', freight: null, exchange_rate: '' }).cif_lkr_cents).toBeNull()
  })
})

describe('document gate', () => {
  const docs = (types: DocType[]): DocRecord[] => types.map((t, i) => ({ id: String(i), type: t, name: t }))
  const ctx = { read: true, incoterm: null, payment_terms: null, control_status: null, claims_preference: false, waivers: [] }
  it('hard-stops on a missing core document and names what it blocks', () => {
    const g = checkGate(docs(['commercial_invoice', 'packing_list']), ctx)
    const bl = g.find((i) => i.doc === 'bill_of_lading')!
    expect(bl.severity).toBe('stop')
    expect(bl.blocks.length).toBeGreaterThan(0)
  })
  it('asks for freight proof only for FOB/FCA', () => {
    const core: DocType[] = ['commercial_invoice', 'packing_list', 'bill_of_lading']
    expect(checkGate(docs(core), { ...ctx, incoterm: 'FOB' }).find((i) => i.doc === 'freight_proof')!.severity).toBe('needs')
    expect(checkGate(docs(core), { ...ctx, incoterm: 'CIF' }).find((i) => i.doc === 'freight_proof')!.severity).toBe('info')
  })
  it('asks for a permit only when the HS code is restricted', () => {
    const core: DocType[] = ['commercial_invoice', 'packing_list', 'bill_of_lading']
    expect(checkGate(docs(core), { ...ctx, control_status: 'licence' }).find((i) => i.doc === 'permit')!.severity).toBe('needs')
    expect(checkGate(docs(core), { ...ctx, control_status: null }).find((i) => i.doc === 'permit')!.severity).toBe('info')
  })
  it('does not demand a permit when the control is only suspended (SL)', () => {
    const core: DocType[] = ['commercial_invoice', 'packing_list', 'bill_of_lading']
    const p = checkGate(docs(core), { ...ctx, control_status: 'restricted' }).find((i) => i.doc === 'permit')!
    expect(p.severity).toBe('info')
    expect(p.reason).toMatch(/suspended/i)
  })
  it('never blocks on a delivery order', () => {
    const d = checkGate(docs([]), ctx).find((i) => i.doc === 'delivery_order')!
    expect(d.kind).toBe('note')
    expect(d.blocks).toEqual([])
  })
  it('before reading, conditional items are pending, not required', () => {
    const g = checkGate(docs([]), { ...ctx, read: false })
    expect(g.find((i) => i.doc === 'freight_proof')!.severity).toBe('pending')
  })
})

describe('HS helpers', () => {
  it('suggests from the description', () => {
    expect(suggestCodes('LED panel light 600x600mm', SAMPLE_REFERENCE.tariff)[0].hs_code).toBe('9405.42')
  })
  it('control list matches by prefix', () => {
    expect(lookupControl('3004.90.10', SAMPLE_REFERENCE.control_list)?.status).toBe('licence')
    expect(lookupControl('9405.42', SAMPLE_REFERENCE.control_list)).toBeNull()
  })
  it('remembers codes per supplier and product', () => {
    const hist = [{ supplier: supplierKey('Shenhai Optoelectronics Co., Ltd'), product_key: productKey('LED panel light 600x600mm'), hs_code: '9405.42', times_used: 3 }]
    expect(lookupHistory('SHENHAI OPTOELECTRONICS CO LTD', 'LED panel light 600x600', hist)?.hs_code).toBe('9405.42')
    expect(lookupHistory('Someone else', 'LED panel light', hist)).toBeNull()
  })
})

describe('duty estimate: real Tariff Guide shapes', () => {
  const ref: ReferenceData = {
    ...SAMPLE_REFERENCE,
    is_sample: false,
    tariff: [
      { hs_code: '9405.42.10', description: 'x', cid_pct: 20, pal_pct: 7.5, sscl_pct: 2.5, vat_pct: 18, raw: { genduty: '20%', cess_gen: '10%', cess_sg: 'Free' } },
      { hs_code: '2106.90.10', description: 'x', cid_pct: null, pal_pct: 0, sscl_pct: 2.5, vat_pct: 18, raw: { genduty: 'Rs.75/= per kg', pal_gen: 'Ex' } },
    ],
    scl: [
      { hs_code: '0302', rate_per_kg: 400, rate_pct: 10, rule: 'higher_of', rate_text: '10% or Rs.400 per kg, whichever is higher' },
      { hs_code: '0713.40.11', rate_per_kg: null, rule: 'other', rate_text: 'Rs. 25 cents per kg' },
    ],
  }
  it('includes cess from the tariff row', () => {
    // CIF 100,000. CID 20% = 20,000. CESS 10% = 10,000. PAL 7.5% = 7,500.
    // VAT/SSCL base = 100,000 + 10% of CIF (10,000) + 20,000 + 10,000 + 7,500 = 147,500. VAT 18% = 26,550. SSCL 2.5% = 3,687.50.
    const d = estimateDuty({ cif_lkr_cents: 10_000_000, hs_code: '9405.42.10', net_weight_kg: null, ref })
    expect(d.lines.map((l) => [l.label, l.cents])).toEqual([['CID', 2_000_000], ['CESS', 1_000_000], ['PAL', 750_000], ['VAT', 2_655_000], ['SSCL', 368_750]])
    expect(d.sample_rates).toBe(false)
  })
  it('works the full stack: CID, CESS, PAL, excise on +15%, surcharge on CID, VAT and SSCL on +10%', () => {
    const full: ReferenceData = {
      ...ref,
      tariff: [{ hs_code: '8703.10.10', description: 'x', cid_pct: 20, pal_pct: 10, sscl_pct: 2.5, vat_pct: 18, raw: { cess_gen: '10%', excisespd: '25%', surchargeoncustomsduty: '50%' } }],
    }
    const d = estimateDuty({ cif_lkr_cents: 10_000_000, hs_code: '8703.10.10', net_weight_kg: null, ref: full })
    // CIF 100,000: d 20,000  c 10,000  p 10,000
    // excise = (100,000 + 15,000 + 20,000 + 10,000 + 10,000) x 25% = 38,750
    // surcharge = 20,000 x 50% = 10,000
    // base = 100,000 + 10,000 + 20,000 + 10,000 + 10,000 + 38,750 + 10,000 = 198,750 -> VAT 18% = 35,775, SSCL 2.5% = 4,968.75
    expect(d.lines.map((l) => [l.label, l.cents])).toEqual([
      ['CID', 2_000_000], ['CESS', 1_000_000], ['PAL', 1_000_000], ['Excise (SPD)', 3_875_000], ['Surcharge', 1_000_000], ['VAT', 3_577_500], ['SSCL', 496_875],
    ])
    expect(d.total_cents).toBe(12_949_375)
  })
  it('does not add the 10% / 15% deemed uplifts to the customs value itself', () => {
    const d = estimateDuty({ cif_lkr_cents: 10_000_000, hs_code: '9405.42.10', net_weight_kg: null, ref })
    // CID is on the plain CIF (20% of 100,000), not on CIF plus an uplift.
    expect(d.lines[0].cents).toBe(2_000_000)
  })
  it('an unlisted rate (blank cell) means no such charge', () => {
    const d = estimateDuty({ cif_lkr_cents: 10_000_000, hs_code: '9405.42.10', net_weight_kg: null, ref })
    expect(d.lines.some((l) => l.label === 'Excise (SPD)' || l.label === 'Surcharge')).toBe(false)
  })
  it('reads letter-spaced printed rates ("1 8 %", "E x")', () => {
    expect(parseRate('1 8 %').pct).toBe(18)
    expect(parseRate('E x').pct).toBe(0)
    expect(parseRate('').pct).toBe(0)
    expect(parseRate('Rs.5/= per kg').pct).toBeNull()
  })
  it('does not pretend to compute a specific (Rs per kg) duty', () => {
    const d = estimateDuty({ cif_lkr_cents: 10_000_000, hs_code: '2106.90.10', net_weight_kg: null, ref })
    expect(d.reason).toMatch(/CID "Rs\.75\/= per kg"/)
  })
  it('takes the higher of a % and a per-kg SCL', () => {
    // CIF LKR 100,000: 10% = 10,000. 100 kg x 400 = 40,000. The per-kg figure is higher.
    const d = estimateDuty({ cif_lkr_cents: 10_000_000, hs_code: '0302.10', net_weight_kg: 100, ref })
    expect(d.lines[0].cents).toBe(4_000_000)
    // 10 kg x 400 = 4,000 < 10,000 (10% of CIF): the percentage wins.
    expect(estimateDuty({ cif_lkr_cents: 10_000_000, hs_code: '0302.10', net_weight_kg: 10, ref }).lines[0].cents).toBe(1_000_000)
  })
  it('gives up honestly on an SCL rate it cannot read', () => {
    expect(estimateDuty({ cif_lkr_cents: 10_000_000, hs_code: '0713.40.11', net_weight_kg: 50, ref }).available).toBe(false)
  })
})

describe('duty estimate', () => {
  it('stacks the duties on the sample rates', () => {
    // CIF 100,000. CID 15% = 15,000. PAL 7.5% = 7,500. Base = 100,000 + 10,000 + 15,000 + 7,500 = 132,500.
    // VAT 18% = 23,850. SSCL 2.5% = 3,312.50.
    const d = estimateDuty({ cif_lkr_cents: 10_000_000, hs_code: '9405.42', net_weight_kg: null, ref: SAMPLE_REFERENCE })
    expect(d.lines.map((l) => [l.label, l.cents])).toEqual([['CID', 1_500_000], ['PAL', 750_000], ['VAT', 2_385_000], ['SSCL', 331_250]])
    expect(d.total_cents).toBe(4_966_250)
    expect(d.sample_rates).toBe(true)
  })
  it('SCL replaces the whole value-based set (no VAT, no CID on top)', () => {
    const d = estimateDuty({ cif_lkr_cents: 10_000_000, hs_code: '0713.20', net_weight_kg: 1000, ref: SAMPLE_REFERENCE })
    expect(d.mode).toBe('scl')
    expect(d.lines).toHaveLength(1)
    expect(d.lines[0].cents).toBe(2_500_000)
    expect(d.total_cents).toBe(2_500_000)
  })
  it('refuses to estimate without a confirmed code or a value', () => {
    expect(estimateDuty({ cif_lkr_cents: null, hs_code: '9405.42', net_weight_kg: null, ref: SAMPLE_REFERENCE }).available).toBe(false)
    expect(estimateDuty({ cif_lkr_cents: 1, hs_code: null, net_weight_kg: null, ref: SAMPLE_REFERENCE }).available).toBe(false)
  })
})

describe('simple demo shipment end to end', () => {
  const { a, review } = run(SIMPLE)
  const get = (id: string) => a.issues.find((i) => i.id === id)
  it('catches the deliberate 0.50 re-add gap', () => {
    expect(a.re_add.status).toBe('gap')
    expect(a.re_add.gap_cents).toBe(50)
    expect(get('invoice_total')?.severity).toBe('red')
  })
  it('payment equals the printed invoice total', () => expect(get('payment')?.severity).toBe('green'))
  it('FOB with no freight on any document: notional 15% is used, shown, and does not block', () => {
    expect(a.customs.freight_is_notional).toBe(true)
    expect(get('freight')?.severity).toBe('green')
    expect(a.readiness.blockers.join(' ')).not.toMatch(/freight/i)
    expect(a.gate.find((g) => g.doc === 'freight_proof')?.severity).toBe('needs')
  })
  it('carries the HS code from the B/L unconfirmed and says to verify it', () => {
    expect(review.hs).toMatchObject({ code: '9405.42', source: 'bill_of_lading', confirmed: false })
    expect(a.hs.verify_note).toMatch(/verify/i)
  })
  it('asks rather than errors on cartons vs pieces', () => {
    expect(a.quantities.result.result).toBe('not_comparable')
    expect(get('quantity')?.severity).toBe('amber')
  })
  it('uses the simple (CusDec) path and is not ready yet', () => {
    expect(a.path).toBe('cusdec')
    expect(a.readiness.ready).toBe(false)
  })
  it('is never auto-filled from a document that was not uploaded', () => {
    const noPayment = run(SIMPLE, undefined, ['payment_advice'])
    expect(noPayment.review.payment_amount).toBeNull()
    expect(noPayment.a.issues.find((i) => i.id === 'payment')).toBeUndefined()
  })
  it('hard-stops when the bill of lading is missing and leaves its fields empty', () => {
    const r = run(SIMPLE, undefined, ['bill_of_lading'])
    expect(r.review.fields.bl_number.value).toBe('')
    expect(r.review.fields.vessel.state).toBe('missing')
    expect(r.a.readiness.blockers.join(' ')).toMatch(/bill of lading/i)
  })
  it('can reach ready once the agent has done their part', () => {
    const r = run(SIMPLE, (rv) => {
      let x = rv
      // The agent checks the invoice and finds the first line was misread: 6900.50, not 6900.00.
      x = { ...x, invoice_lines: x.invoice_lines.map((l, i) => (i === 0 ? { ...l, amount: 6900.5 } : l)) }
      x = { ...x, customs: { ...x.customs, freight: '850', exchange_rate: '300.25', freight_from: 'agent' } }
      x = { ...x, hs: { code: '9405.42', source: 'bill_of_lading', confirmed: true }, resolved_issues: ['quantity'], waivers: [{ doc: 'freight_proof', reason: 'enters freight', at: '' }] }
      for (const k of Object.keys(x.fields)) x = setVerified(x, k, true)
      return x
    })
    expect(r.a.readiness.blockers).toEqual([])
    expect(r.a.readiness.ready).toBe(true)
  })
  it('lays the CusDec out by box number and marks agent fields amber', () => {
    const boxes = buildCusdec(review, a).flatMap((s) => s.boxes)
    expect(boxes.find((b) => b.box === '23')?.status).toBe('agent')
    expect(boxes.find((b) => b.box === '33')?.status).toBe('agent')
    expect(boxes.find((b) => b.box === '40')?.value).toBe('DEMOBL240915001')
    expect(boxes.find((b) => b.box === '17')?.value).toBe('Sri Lanka')
  })
})

describe('complex demo shipment', () => {
  const { a, review } = run(COMPLEX)
  it('goes down the spreadsheet path (many lines, several HS codes)', () => {
    expect(review.invoice_lines.length).toBe(14)
    expect(a.path).toBe('spreadsheet')
  })
  it('re-adds cleanly and the quantities agree', () => {
    expect(a.re_add.status).toBe('ok')
    expect(a.quantities.result.result).toBe('match')
  })
  it('CIF adds nothing, so no freight is estimated', () => {
    expect(a.customs.freight_is_notional).toBe(false)
    expect(a.customs.cif_cents).toBe(a.customs.invoice_cents)
  })
  it('exports one row per part, with a quoted CSV', () => {
    const rows = buildLineSheet(review)
    expect(rows).toHaveLength(14)
    const csv = lineSheetCsv([{ ...rows[0], description: 'Brake pad, "front"' }], 'USD')
    expect(csv).toContain('"Brake pad, ""front"""')
  })
})
