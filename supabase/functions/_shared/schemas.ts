// JSON schemas for the reading layer: one per document type. The model only fills these in.
// Every field comes back as { value, confidence, page } so low-confidence values can be flagged for the agent.
import type { DocType } from './core/types.ts'

const fieldList: Partial<Record<DocType, string[]>> = {
  commercial_invoice: [
    'invoice_no', 'invoice_date', 'currency', 'incoterm', 'payment_terms', 'exporter_name', 'exporter_country', 'consignee_name',
    'consignee_tin', 'country_origin', 'invoice_total', 'freight_charge', 'insurance_charge', 'other_charge', 'goods_description',
    'gross_weight', 'net_weight',
  ],
  proforma_invoice: ['invoice_no', 'invoice_date', 'currency', 'total', 'exporter_name', 'consignee_name'],
  packing_list: [
    'exporter_name', 'consignee_name', 'container_no', 'marks', 'total_packages', 'gross_weight', 'net_weight', 'volume', 'country_origin',
    'invoice_no', 'goods_description',
  ],
  bill_of_lading: [
    'bl_number', 'vessel', 'voyage', 'port_loading', 'port_discharge', 'container_no', 'marks', 'shipper', 'consignee_name', 'country_export',
    'gross_weight', 'volume', 'release_type', 'freight_terms', 'hs_code', 'incoterm',
    'total_packages', 'goods_description', 'net_weight',
  ],
  payment_advice: ['amount', 'currency', 'date', 'reference'],
  freight_proof: ['amount', 'currency', 'invoice_no'],
  certificate_of_origin: ['country_origin', 'certificate_no'],
  permit: ['permit_no', 'hs_code', 'valid_until'],
  delivery_order: ['do_number'],
  insurance: ['amount', 'currency', 'policy_no', 'insured_value'],
}

const valueField = {
  type: 'object',
  properties: {
    value: { type: ['string', 'number', 'null'], description: 'Exactly as printed on the document. null if not present. Never guess.' },
    confidence: { type: 'number', minimum: 0, maximum: 1, description: 'How sure you are that you read this correctly.' },
    page: { type: ['integer', 'null'], description: 'Page number it was found on.' },
  },
  required: ['value', 'confidence', 'page'],
}

const invoiceLine = {
  type: 'object',
  properties: {
    description: { type: 'string' },
    hs_code: { type: ['string', 'null'] },
    quantity: { type: ['number', 'null'] },
    unit: { type: ['string', 'null'] },
    unit_price: { type: ['number', 'null'] },
    amount: { type: ['number', 'null'], description: 'The line total as PRINTED. Do not calculate it.' },
    page: { type: ['integer', 'null'] },
  },
  required: ['description', 'hs_code', 'quantity', 'unit', 'unit_price', 'amount', 'page'],
}

const packingLine = {
  type: 'object',
  properties: {
    description: { type: 'string' },
    quantity: { type: ['number', 'null'] },
    unit: { type: ['string', 'null'] },
    net_weight: { type: ['number', 'null'] },
    gross_weight: { type: ['number', 'null'] },
    page: { type: ['integer', 'null'] },
  },
  required: ['description', 'quantity', 'unit', 'net_weight', 'gross_weight', 'page'],
}

export function schemaFor(type: DocType): Record<string, unknown> | null {
  const keys = fieldList[type]
  if (!keys) return null
  const properties: Record<string, unknown> = {
    fields: {
      type: 'object',
      properties: Object.fromEntries(keys.map((k) => [k, valueField])),
      required: keys,
    },
  }
  const required = ['fields']
  if (type === 'commercial_invoice') {
    properties.invoice_lines = { type: 'array', items: invoiceLine }
    required.push('invoice_lines')
  }
  if (type === 'packing_list') {
    properties.packing_lines = { type: 'array', items: packingLine }
    required.push('packing_lines')
  }
  return { type: 'object', properties, required }
}

export const READ_TYPES: DocType[] = Object.keys(fieldList) as DocType[]

export const DOC_TYPES: DocType[] = [
  'commercial_invoice', 'packing_list', 'bill_of_lading', 'payment_advice', 'freight_proof',
  'certificate_of_origin', 'permit', 'proforma_invoice', 'delivery_order', 'insurance', 'other',
]
