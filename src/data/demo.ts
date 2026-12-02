// Demo Mode data. Everything here is FICTIONAL: invented companies, invoice numbers and B/L numbers.
// Pre-generated "readings" stand in for the AI so the full flow can be demoed without a key.
import type { DocRecord, DocType, ExtractedDocument, InvoiceLine, PackingLine, ReadValue } from '@core/types.ts'
import { toCents } from '@core/money.ts'

export interface DemoScenario {
  id: 'simple' | 'complex'
  title: string
  blurb: string
  importer: string
  files: { name: string; type: DocType }[]
  extracted: (ids: Record<string, string>) => ExtractedDocument[]
}

const rv = (value: string | number | null, confidence: number | null = 0.97, page: number | null = 1): ReadValue => ({ value, confidence, page })

function sumCents(lines: { amount: number | null }[]): string {
  const c = lines.reduce((s, l) => s + (toCents(l.amount) ?? 0), 0)
  return (c / 100).toFixed(2)
}

function inv(description: string, hs: string | null, quantity: number, unit: string, unit_price: number, page = 1): InvoiceLine {
  const amount = (Math.round(quantity * unit_price * 100) / 100)
  return { description, hs_code: hs, quantity, unit, unit_price, amount, page }
}

// ---------------------------------------------------------------- simple shipment
const simpleLines: InvoiceLine[] = [
  inv('LED panel light 600x600mm 40W', null, 600, 'PCS', 11.5),
  inv('LED downlight 12W round', null, 1200, 'PCS', 2.35),
  inv('LED street light 100W', null, 150, 'PCS', 38.4),
]
const simplePacking: PackingLine[] = [
  { description: 'LED panel light 600x600mm 40W', quantity: 50, unit: 'CTNS', net_weight: 1250, gross_weight: 1385, page: 1 },
  { description: 'LED downlight 12W round', quantity: 30, unit: 'CTNS', net_weight: 780, gross_weight: 860, page: 1 },
  { description: 'LED street light 100W', quantity: 25, unit: 'CTNS', net_weight: 1050, gross_weight: 1175, page: 1 },
]

const SIMPLE_PRINTED_TOTAL = (Number(sumCents(simpleLines)) + 0.5).toFixed(2) // deliberate 0.50 re-add gap

export const SIMPLE: DemoScenario = {
  id: 'simple',
  title: 'Simple shipment',
  blurb: 'LED lighting by sea from China. Has a small invoice gap, an FOB freight flag, and an HS code taken from the B/L.',
  importer: 'Lanka Brightwave Imports (Pvt) Ltd',
  files: [
    { name: 'DEMO-INV-2024-0418 commercial invoice.pdf', type: 'commercial_invoice' },
    { name: 'packing list DEMO-PL-0418.pdf', type: 'packing_list' },
    { name: 'BL DEMOBL240915001.pdf', type: 'bill_of_lading' },
    { name: 'TT swift advice 0418.pdf', type: 'payment_advice' },
  ],
  extracted: (ids): ExtractedDocument[] => [
    {
      doc_id: ids.commercial_invoice,
      type: 'commercial_invoice',
      fields: {
        invoice_no: rv('DEMO-INV-2024-0418'),
        invoice_date: rv('2024-09-12', 0.78),
        currency: rv('USD', 0.99),
        incoterm: rv('FOB', 0.96),
        payment_terms: rv('T/T 30% advance, 70% before shipment', 0.93),
        exporter_name: rv('Shenhai Optoelectronics Co., Ltd', 0.98),
        consignee_name: rv('Lanka Brightwave Imports (Pvt) Ltd', 0.98),
        consignee_tin: rv('DEMO-TIN-0001', 0.9),
        country_origin: rv('China', 0.97),
        invoice_total: rv(SIMPLE_PRINTED_TOTAL, 0.99),
        goods_description: rv('LED lighting fittings', 0.9),
      },
      invoice_lines: simpleLines,
    },
    {
      doc_id: ids.packing_list,
      type: 'packing_list',
      fields: {
        exporter_name: rv('Shenhai Optoelectronics Co., Ltd'),
        consignee_name: rv('Lanka Brightwave Imports (Pvt) Ltd'),
        container_no: rv('DMOU4829175', 0.95),
        marks: rv('LBI / COLOMBO / C/NO 1-105', 0.82),
        total_packages: rv('105 cartons', 0.96),
        gross_weight: rv(3420, 0.95),
        net_weight: rv(3080, 0.95),
        volume: rv(14.2, 0.9),
        invoice_no: rv('DEMO-INV-2024-0418', 0.95),
        goods_description: rv('LED lighting products', 0.9),
      },
      packing_lines: simplePacking,
    },
    {
      doc_id: ids.bill_of_lading,
      type: 'bill_of_lading',
      fields: {
        bl_number: rv('DEMOBL240915001', 0.98),
        vessel: rv('MV Demo Pearl', 0.97),
        voyage: rv('012E', 0.9),
        port_loading: rv('Shanghai', 0.98),
        port_discharge: rv('Colombo', 0.98),
        container_no: rv('DMOU4829175', 0.96),
        marks: rv('LBI / COLOMBO / C/NO 1-105', 0.9),
        consignee_name: rv('LANKA BRIGHTWAVE IMPORTS (PVT) LTD', 0.97),
        shipper: rv('Shenhai Optoelectronics Co., Ltd', 0.97),
        country_export: rv('China', 0.95),
        gross_weight: rv(3420, 0.96),
        release_type: rv('Telex release', 0.88),
        hs_code: rv('9405.42', 0.9),
        total_packages: rv('105 cartons', 0.95),
        goods_description: rv('LED lighting fittings', 0.9),
        volume: rv(14.2, 0.9),
        freight_terms: rv('Freight collect', 0.9),
      },
    },
    {
      doc_id: ids.payment_advice,
      type: 'payment_advice',
      fields: { amount: rv(SIMPLE_PRINTED_TOTAL, 0.98), currency: rv('USD', 0.99), reference: rv('DEMOSWIFT0418', 0.9) },
    },
  ],
}

// ---------------------------------------------------------------- complex shipment
const parts: [string, string, number, number][] = [
  ['Brake pad set, front, sedan', '8708.30', 800, 6.4],
  ['Brake pad set, rear, sedan', '8708.30', 600, 5.2],
  ['Brake disc 280mm', '8708.30', 400, 11.75],
  ['Brake caliper repair kit', '8708.30', 900, 2.1],
  ['Oil filter, spin-on', '8421.23', 3000, 0.82],
  ['Oil filter, cartridge type', '8421.23', 1800, 1.15],
  ['Fuel filter, inline', '8421.23', 1500, 0.95],
  ['Starter motor 12V 1.4kW', '8511.40', 120, 34.5],
  ['Starter motor 12V 2.0kW', '8511.40', 80, 41.0],
  ['Starter motor solenoid', '8511.40', 300, 6.75],
  ['Engine mount bracket', '8708.99', 450, 8.9],
  ['Wheel hub bearing assembly', '8708.99', 380, 14.6],
  ['Radiator hose, upper', '8708.99', 700, 3.3],
  ['Exhaust gasket set', '8708.99', 1000, 1.85],
]
const complexLines: InvoiceLine[] = parts.map(([d, hs, q, p]) => inv(d, hs, q, 'PCS', p))
const complexPacking: PackingLine[] = parts.map(([d, , q]) => ({ description: d, quantity: q, unit: 'PCS', net_weight: null, gross_weight: null, page: 1 }))
const COMPLEX_TOTAL = sumCents(complexLines)

export const COMPLEX: DemoScenario = {
  id: 'complex',
  title: 'Multi-part shipment',
  blurb: 'Automotive spares from Japan. 14 lines and 4 HS codes, so the output is a spreadsheet.',
  importer: 'Galle Road Auto Spares (Pvt) Ltd',
  files: [
    { name: 'KMP-DEMO-7731 invoice.pdf', type: 'commercial_invoice' },
    { name: 'KMP-DEMO-7731 packing.pdf', type: 'packing_list' },
    { name: 'BL DEMOBL7731.pdf', type: 'bill_of_lading' },
    { name: 'remittance 7731.pdf', type: 'payment_advice' },
  ],
  extracted: (ids): ExtractedDocument[] => [
    {
      doc_id: ids.commercial_invoice,
      type: 'commercial_invoice',
      fields: {
        invoice_no: rv('KMP-DEMO-7731'),
        invoice_date: rv('2024-10-02', 0.95),
        currency: rv('USD', 0.99),
        incoterm: rv('CIF', 0.97),
        payment_terms: rv('T/T in advance', 0.93),
        exporter_name: rv('Kanto Motors Parts Co., Ltd', 0.98),
        consignee_name: rv('Galle Road Auto Spares (Pvt) Ltd', 0.98),
        consignee_tin: rv('DEMO-TIN-0002', 0.92),
        country_origin: rv('Japan', 0.97),
        invoice_total: rv(COMPLEX_TOTAL, 0.99),
        goods_description: rv('Automotive spare parts', 0.92),
      },
      invoice_lines: complexLines,
    },
    {
      doc_id: ids.packing_list,
      type: 'packing_list',
      fields: {
        exporter_name: rv('Kanto Motors Parts Co., Ltd'),
        consignee_name: rv('Galle Road Auto Spares (Pvt) Ltd'),
        container_no: rv('DMOU7731004', 0.96),
        marks: rv('GRAS / COLOMBO / 1-62', 0.93),
        total_packages: rv('62 cartons', 0.95),
        gross_weight: rv(5120, 0.95),
        net_weight: rv(4680, 0.95),
        volume: rv(21.6, 0.9),
        invoice_no: rv('KMP-DEMO-7731', 0.95),
        goods_description: rv('Automotive spare parts', 0.92),
      },
      packing_lines: complexPacking,
    },
    {
      doc_id: ids.bill_of_lading,
      type: 'bill_of_lading',
      fields: {
        bl_number: rv('DEMOBL7731', 0.98),
        vessel: rv('MV Demo Harmony', 0.97),
        voyage: rv('044W', 0.92),
        port_loading: rv('Yokohama', 0.98),
        port_discharge: rv('Colombo', 0.98),
        container_no: rv('DMOU7731004', 0.96),
        marks: rv('GRAS / COLOMBO / 1-62', 0.93),
        consignee_name: rv('GALLE ROAD AUTO SPARES (PVT) LTD', 0.97),
        shipper: rv('Kanto Motors Parts Co., Ltd', 0.97),
        country_export: rv('Japan', 0.95),
        gross_weight: rv(5120, 0.96),
        release_type: rv('Original B/L', 0.9),
        total_packages: rv('62 cartons', 0.95),
        goods_description: rv('Automotive spare parts', 0.92),
        volume: rv(21.6, 0.9),
        freight_terms: rv('Freight prepaid', 0.92),
      },
    },
    {
      doc_id: ids.payment_advice,
      type: 'payment_advice',
      fields: { amount: rv(COMPLEX_TOTAL, 0.98), currency: rv('USD', 0.99), reference: rv('DEMOSWIFT7731', 0.9) },
    },
  ],
}

export const SCENARIOS = [SIMPLE, COMPLEX]

/** Guess a document type from its file name. Used for the pre-suggestion in demo mode. */
export function suggestTypeFromName(name: string): DocType {
  const n = name.toLowerCase()
  if (/proforma|pro-forma|\bpi\b/.test(n)) return 'proforma_invoice'
  if (/pack|\bpl\b/.test(n)) return 'packing_list'
  if (/\bb\/?l\b|bill.?of.?lading|\bbl[-_ \d]|\bbl\./.test(n) || n.startsWith('bl')) return 'bill_of_lading'
  if (/swift|\btt\b|remit|payment|advice/.test(n)) return 'payment_advice'
  if (/freight/.test(n)) return 'freight_proof'
  if (/insur/.test(n)) return 'insurance'
  if (/origin|\bcoo\b|form ?[a-z]\b/.test(n)) return 'certificate_of_origin'
  if (/permit|licen[cs]e/.test(n)) return 'permit'
  if (/delivery.?order|\bdo\b/.test(n)) return 'delivery_order'
  if (/inv|commercial/.test(n)) return 'commercial_invoice'
  return 'other'
}

export function demoDocs(s: DemoScenario): { docs: DocRecord[]; ids: Record<string, string> } {
  const ids: Record<string, string> = {}
  const docs: DocRecord[] = s.files.map((f) => {
    const id = crypto.randomUUID()
    ids[f.type] = id
    return { id, type: f.type, name: f.name, suggested_type: f.type }
  })
  return { docs, ids }
}
