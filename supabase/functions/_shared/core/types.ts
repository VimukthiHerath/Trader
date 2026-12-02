// Shared by the browser (demo mode / instant previews) and the Edge Functions.
// No imports from Deno or the DOM: this folder is plain, deterministic TypeScript.

export type DocType =
  | 'commercial_invoice'
  | 'packing_list'
  | 'bill_of_lading'
  | 'payment_advice'
  | 'freight_proof'
  | 'certificate_of_origin'
  | 'permit'
  | 'proforma_invoice'
  | 'delivery_order'
  | 'insurance'
  | 'other'

export const DOC_LABELS: Record<DocType, string> = {
  commercial_invoice: 'Commercial invoice',
  packing_list: 'Packing list',
  bill_of_lading: 'Bill of lading / Airway bill',
  payment_advice: 'Proof of payment (TT, LC or other)',
  freight_proof: 'Freight proof',
  certificate_of_origin: 'Certificate of origin',
  permit: 'Permit or licence',
  proforma_invoice: 'Proforma invoice',
  delivery_order: 'Delivery order',
  insurance: 'Insurance certificate',
  other: 'Other',
}

/** One value the reading layer pulled out of a document. */
export interface ReadValue {
  value: string | number | null
  /** 0..1 as reported by the extractor. null = extractor gave none. */
  confidence: number | null
  page: number | null
}

export interface InvoiceLine {
  description: string
  hs_code: string | null
  quantity: number | null
  unit: string | null
  unit_price: number | null
  /** The amount printed on the document for this line. We re-add these. */
  amount: number | null
  page: number | null
}

export interface PackingLine {
  description: string
  quantity: number | null
  unit: string | null
  net_weight: number | null
  gross_weight: number | null
  page: number | null
}

/** Output of the reading layer for one document: typed JSON only. */
export interface ExtractedDocument {
  doc_id: string
  type: DocType
  fields: Record<string, ReadValue>
  invoice_lines?: InvoiceLine[]
  packing_lines?: PackingLine[]
}

export interface DocRecord {
  id: string
  type: DocType
  name: string
  /** What the AI suggested, so we can show when the agent corrected it. */
  suggested_type?: DocType
  /** Storage path of the original upload (live mode). */
  file_path?: string
}

export type FieldGroup = 'who' | 'shipment' | 'money' | 'goods'

export type FieldState = 'ok' | 'verify' | 'missing'

export interface ReviewField {
  key: string
  label: string
  group: FieldGroup
  value: string
  source: DocType | 'settings' | 'agent' | null
  page: number | null
  confidence: number | null
  state: FieldState
  verified: boolean
  edited: boolean
}

export type Incoterm = 'EXW' | 'FCA' | 'FAS' | 'FOB' | 'CFR' | 'CNF' | 'CPT' | 'CIF' | 'CIP' | 'DAP' | 'DPU' | 'DDP'

export interface CustomsInputs {
  /** Agent-entered daily Customs rate (LKR per 1 unit of invoice currency). */
  exchange_rate: string
  /** Agent-entered or document-derived amounts, in invoice currency. Empty = not known. */
  freight: string
  insurance: string
  other: string
  /** The company's own notional freight rate, as a % of FOB, used only when there is no actual freight. Empty = the default in rules.ts. */
  freight_pct?: string
  freight_from: DocType | 'agent' | null
  insurance_from: DocType | 'agent' | null
}

export interface HsChoice {
  code: string
  /** Where the code came from. */
  source: 'commercial_invoice' | 'bill_of_lading' | 'permit' | 'history' | 'suggestion' | 'agent'
  confirmed: boolean
}

export interface Waiver {
  doc: DocType
  reason: string
  at: string
}

export type ShipmentStatus = 'needs_checking' | 'ready' | 'done'

export interface ReviewState {
  fields: Record<string, ReviewField>
  invoice_lines: InvoiceLine[]
  packing_lines: PackingLine[]
  proforma_total: number | null
  payment_amount: number | null
  payment_currency: string | null
  customs: CustomsInputs
  hs: HsChoice | null
  /** Per-line HS confirmations, used on multi-part shipments. */
  line_hs: Record<number, HsChoice>
  claims_preference: boolean
  waivers: Waiver[]
  /** Issue ids the agent has marked as "checked, fine". */
  resolved_issues: string[]
  /** Plain-words notes on individual values, by field key (e.g. "Printed as 20 MT. Converted to kilograms."). */
  notes?: Record<string, string>
  /** The registration number ASYCUDA gave the CusDec, so the job can be found again. Typed by the agent. */
  asycuda_ref?: string
}

export type IssueSeverity = 'red' | 'amber' | 'green'

export interface Issue {
  /** Stable id so "resolved" survives recomputation. */
  id: string
  kind:
    | 'payment'
    | 'invoice_total'
    | 'quantity'
    | 'consignee'
    | 'container'
    | 'marks'
    | 'weight'
    | 'missing_field'
    | 'missing_doc'
    | 'freight'
    | 'hs'
    | 'control'
    | 'currency'
    | 'proforma'
    | 'compare'
  severity: IssueSeverity
  title: string
  explanation: string
  doc_a: DocType | null
  doc_b: DocType | null
  value_a: string | null
  value_b: string | null
  /** Field key to jump to in the review form. */
  field?: string
  /** If true, the agent can tick "checked, fine" to close it. */
  can_resolve: boolean
  status: 'open' | 'resolved'
}

export interface TariffRow {
  hs_code: string
  description: string
  cid_pct: number | null
  pal_pct: number | null
  sscl_pct: number | null
  vat_pct: number | null
  placeholder?: boolean
  unit?: string | null
  /** Every rate cell as printed in the Tariff Guide (cess, surcharge, preferential rates, ...). */
  raw?: Record<string, string> | null
}

export type ControlStatus = 'licence' | 'restricted' | 'banned' | 'quarantine'

export interface ControlRow {
  hs_code: string
  status: ControlStatus
  authority: string | null
  note: string | null
  description?: string | null
  licence?: boolean
  suspended?: boolean
  banned?: boolean
  animal_quarantine?: boolean
  plant_quarantine?: boolean
}

export interface SclRow {
  hs_code: string
  /** Rupees per kg, when the rate is (or includes) a per-kg amount. */
  rate_per_kg: number | null
  rate_pct?: number | null
  /** per_kg, pct, higher_of ("10% or Rs. 400/kg, whichever is higher") or other (shown as printed). */
  rule?: 'per_kg' | 'pct' | 'higher_of' | 'other' | null
  rate_text?: string | null
  valid_until?: string | null
  description?: string | null
}

export interface ChapterNote {
  chapter: string
  title: string
  notes?: string | null
}

/** Which Customs publication the reference data came from, and how fresh it is. */
export interface ReferenceVersion {
  kind: 'tariff' | 'control_list' | 'scl' | 'chapter_notes'
  label: string
  effective_date: string | null
  valid_until: string | null
  imported_at: string
  is_sample: boolean
}

export interface ReferenceData {
  tariff: TariffRow[]
  control_list: ControlRow[]
  scl: SclRow[]
  chapter_notes: ChapterNote[]
  /** True when rates are sample data and not the official Tariff Guide. */
  is_sample: boolean
  /** The active version of each dataset. Absent for the built-in demo sample. */
  versions?: ReferenceVersion[]
}

export interface HsHistoryRow {
  supplier: string
  product_key: string
  hs_code: string
  times_used: number
}

export interface AgentSettings {
  agent_name: string
  agent_tin: string
  office_of_entry: string
  export_format: 'xlsx' | 'csv'
}
