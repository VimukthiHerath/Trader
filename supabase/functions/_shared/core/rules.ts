// Every business rule that a person might want to change lives in this file.
import type { DocType, Incoterm } from './types.ts'

/** Notional insurance: 1.5% of the FOB value. Confirmed as insurance (not freight). Used only when no actual figure is known. */
export const INSURANCE_NOTIONAL_PCT = 1.5

/**
 * Notional freight: 15% of the FOB value, used only when the Incoterm leaves freight out of the price AND no actual
 * freight is on a document or entered by the agent.
 * TODO(verify): confirm the 15% against the current budget year. It changes with the budget, so it lives here only.
 */
export const FREIGHT_NOTIONAL_PCT = 15

/**
 * Customs' deemed-value additions used inside the duty bases (never added to the customs value itself, and never
 * the same thing as freight or insurance, so there is no double counting).
 */
export const DEEMED_UPLIFT_FOR_EXCISE_PCT = 15
export const DEEMED_UPLIFT_FOR_VAT_SSCL_PCT = 10

/** What gets added to the invoice value to reach CIF, per Incoterm. */
export const INCOTERM_ADDITIONS: Record<Incoterm, { freight: boolean; insurance: boolean; note?: string }> = {
  FOB: { freight: true, insurance: true },
  CFR: { freight: false, insurance: true },
  CNF: { freight: false, insurance: true },
  CIF: { freight: false, insurance: false },
  // TODO(confirm): the brief only specifies FOB / CFR / CNF / CIF. The rest follow the same logic:
  FCA: { freight: true, insurance: true },
  FAS: { freight: true, insurance: true },
  EXW: { freight: true, insurance: true, note: 'Ex-works: also add any inland charges under "Other".' },
  CPT: { freight: false, insurance: true },
  CIP: { freight: false, insurance: false },
  DAP: { freight: false, insurance: false },
  DPU: { freight: false, insurance: false },
  DDP: { freight: false, insurance: false },
}

/**
 * The place named after an Incoterm in Box 20 ("FOB Shanghai", "CIF Colombo"): the place of LOADING for the terms where
 * the seller's duty ends at origin, the place of DESTINATION for the terms that carry on to Sri Lanka. A place printed on the
 * invoice always wins; this is only used when the invoice names none.
 */
export const INCOTERM_NAMED_PLACE: Record<Incoterm, 'loading' | 'destination'> = {
  EXW: 'loading', FCA: 'loading', FAS: 'loading', FOB: 'loading',
  CFR: 'destination', CNF: 'destination', CIF: 'destination', CPT: 'destination', CIP: 'destination',
  DAP: 'destination', DPU: 'destination', DDP: 'destination',
}

/** Weight units we convert to kilograms. Any other unit is left as printed and flagged, never silently read as kg. */
export const WEIGHT_TO_KG: Record<string, number> = {
  kg: 1, kgs: 1, kilo: 1, kilos: 1, kilogram: 1, kilograms: 1,
  mt: 1000, t: 1000, ton: 1000, tons: 1000, tonne: 1000, tonnes: 1000, // metric tonnes
  g: 0.001, gm: 0.001, gms: 0.001, gram: 0.001, grams: 0.001,
  lb: 0.45359237, lbs: 0.45359237, pound: 0.45359237, pounds: 0.45359237,
}

/** Volume units that already mean cubic metres. Anything else is left as printed and flagged. */
export const VOLUME_AS_M3 = ['cbm', 'm3', 'm³', 'cum', 'cu.m', 'cubicmeter', 'cubicmeters', 'cubicmetre', 'cubicmetres']

/** Incoterms where the gate asks for freight proof (freight is outside the price). */
export const FREIGHT_PROOF_INCOTERMS: Incoterm[] = ['FOB', 'FCA']

/**
 * "Which document wins" on a value conflict. First entry wins; later ones are used as fallback.
 * Change it here and every screen and check follows.
 */
export const SOURCE_PRIORITY: Record<string, DocType[]> = {
  // Value and invoice facts: Commercial Invoice
  invoice_no: ['commercial_invoice'],
  invoice_date: ['commercial_invoice'],
  currency: ['commercial_invoice', 'payment_advice'],
  incoterm: ['commercial_invoice', 'bill_of_lading'],
  invoice_value: ['commercial_invoice'],
  exporter_name: ['commercial_invoice', 'packing_list', 'bill_of_lading'],
  country_origin: ['commercial_invoice', 'certificate_of_origin', 'packing_list'],
  // Packing and weights: Packing List
  gross_weight: ['packing_list', 'bill_of_lading'],
  net_weight: ['packing_list'],
  volume: ['packing_list', 'bill_of_lading'],
  marks: ['packing_list', 'bill_of_lading'],
  // Transport: Bill of Lading
  vessel: ['bill_of_lading'],
  voyage: ['bill_of_lading'],
  port_loading: ['bill_of_lading'],
  port_discharge: ['bill_of_lading'],
  bl_number: ['bill_of_lading'],
  container_no: ['bill_of_lading', 'packing_list'],
  country_export: ['bill_of_lading', 'commercial_invoice'],
  release_type: ['bill_of_lading'],
  consignee_name: ['commercial_invoice', 'bill_of_lading', 'packing_list'],
}

/** A shipment goes down the spreadsheet path when it has more than this many invoice lines... */
export const EXCEL_MAX_SIMPLE_LINES = 10
/** ...or more than this many distinct HS codes. */
export const EXCEL_MAX_SIMPLE_HS = 1

/** A value read below this confidence is shown as "Needs verification". */
export const LOW_CONFIDENCE = 0.85

/** Gross weight on the packing list vs the B/L may differ by this much before we flag it. */
export const WEIGHT_TOLERANCE_PCT = 0.5
/** Volume (cubic metres) is rounded more loosely on shipping documents, so it gets a wider margin. */
export const VOLUME_TOLERANCE_PCT = 2

/** Payment advice is not asked for when the invoice says no payment is due. */
export const NO_PAYMENT_TERMS = /free of charge|\bfoc\b|no commercial value|no charge|sample/i

/** Largest single upload. The reader also enforces this on the server, so it can't be bypassed from the browser. */
export const MAX_UPLOAD_MB = 10
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024
/** Documents one company may have read per day (override on the server with the DAILY_READ_LIMIT secret). */
export const DAILY_READ_LIMIT = 150
/** Most documents the reader will take in one request. */
export const MAX_DOCS_PER_REQUEST = 12

/** Document types the reading layer has a schema for. Anything else (e.g. "Other") is stored but never read. */
export const READABLE_DOC_TYPES: DocType[] = [
  'commercial_invoice', 'proforma_invoice', 'packing_list', 'bill_of_lading', 'payment_advice',
  'freight_proof', 'certificate_of_origin', 'permit', 'delivery_order', 'insurance',
]

/** Fields a CusDec cannot be prepared without. A blank one shows up under "Needs checking". */
export const REQUIRED_FIELDS: string[] = [
  'importer_name', 'exporter_name', 'country_export', 'country_origin',
  'vessel', 'bl_number', 'port_loading', 'port_discharge', 'container_no',
  'invoice_no', 'invoice_date', 'currency', 'incoterm', 'invoice_value',
  'goods_description', 'gross_weight', 'net_weight',
]

/** Which fields each document is the only source for: shown when the gate stops on a missing document. */
export const DOC_BLOCKS: Partial<Record<DocType, string[]>> = {
  commercial_invoice: ['Invoice number and date', 'Invoice value and currency', 'Incoterm', 'Goods and invoice lines', 'Exporter'],
  packing_list: ['Packages and quantities', 'Net and gross weight', 'Volume', 'Marks and numbers'],
  bill_of_lading: ['Vessel and voyage', 'B/L number', 'Ports', 'Container number', 'Release type'],
  payment_advice: ['Payment check against the invoice'],
  freight_proof: ['Freight amount for the customs value'],
  certificate_of_origin: ['Preferential duty claim'],
  permit: ['Permit or licence number'],
}
