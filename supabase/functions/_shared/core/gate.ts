// Document completeness gate: is the uploaded set enough for a CusDec?
import { DOC_BLOCKS, FREIGHT_PROOF_INCOTERMS, NO_PAYMENT_TERMS } from './rules.ts'
import { DOC_LABELS } from './types.ts'
import type { ControlStatus, DocRecord, DocType, Waiver } from './types.ts'

export type GateSeverity = 'stop' | 'needs' | 'ok' | 'info' | 'pending'

export interface GateItem {
  doc: DocType
  label: string
  kind: 'core' | 'conditional' | 'note'
  present: boolean
  /** null = we cannot tell yet (needs the documents to be read first). */
  required: boolean | null
  /** The condition, in plain words. */
  condition: string
  reason: string
  blocks: string[]
  waived: boolean
  severity: GateSeverity
}

export interface GateContext {
  /** Set once the documents have been read. Before that, conditional items show as "pending". */
  read: boolean
  incoterm: string | null
  payment_terms: string | null
  control_status: ControlStatus | null
  claims_preference: boolean
  waivers: Waiver[]
}

export const CORE_DOCS: DocType[] = ['commercial_invoice', 'packing_list', 'bill_of_lading']

export function checkGate(docs: DocRecord[], ctx: GateContext): GateItem[] {
  const has = (t: DocType) => docs.some((d) => d.type === t)
  const waived = (t: DocType) => ctx.waivers.some((w) => w.doc === t)
  const items: GateItem[] = []

  for (const t of CORE_DOCS) {
    const present = has(t)
    items.push({
      doc: t,
      label: DOC_LABELS[t],
      kind: 'core',
      present,
      required: true,
      condition: 'Always needed',
      reason: present
        ? 'Uploaded.'
        : `A CusDec cannot be prepared without it. Add the ${DOC_LABELS[t].toLowerCase()}. Without it we can't fill: ${(DOC_BLOCKS[t] ?? []).join(', ').toLowerCase()}.`,
      blocks: present ? [] : DOC_BLOCKS[t] ?? [],
      waived: false,
      severity: present ? 'ok' : 'stop',
    })
  }

  const conditional = (
    doc: DocType,
    condition: string,
    required: boolean | null,
    why: string,
  ) => {
    const present = has(doc)
    const w = waived(doc)
    let severity: GateSeverity
    if (present) severity = 'ok'
    else if (required === null) severity = 'pending'
    else if (required) severity = w ? 'info' : 'needs'
    else severity = 'info'
    items.push({
      doc,
      label: DOC_LABELS[doc],
      kind: 'conditional',
      present,
      required,
      condition,
      reason: present ? 'Uploaded.' : required === null ? "We'll tell you after reading whether this is needed." : required ? why : `Not needed here. ${condition}.`,
      blocks: !present && required && !w ? DOC_BLOCKS[doc] ?? [] : [],
      waived: w && !present,
      severity,
    })
  }

  // Payment advice
  const noPay = ctx.payment_terms ? NO_PAYMENT_TERMS.test(ctx.payment_terms) : false
  conditional(
    'payment_advice',
    'Needed unless the invoice says no payment is due',
    ctx.read ? !noPay : null,
    'Customs can ask for proof that the invoice value was paid. Add the TT or SWIFT advice so we can match it to the invoice total.',
  )

  // Freight proof
  const term = ctx.incoterm?.toUpperCase() ?? null
  conditional(
    'freight_proof',
    'Needed for FOB or FCA, where freight is not in the price',
    ctx.read ? (term ? FREIGHT_PROOF_INCOTERMS.includes(term as never) : null) : null,
    `The Incoterm is ${term}, so freight is not in the invoice price and has to be added to the customs value. Add the freight invoice or enter the freight yourself.`,
  )

  // Certificate of origin
  conditional(
    'certificate_of_origin',
    'Needed only if you are claiming preferential duty',
    ctx.read ? ctx.claims_preference : null,
    'You are claiming preferential duty, which needs a certificate of origin.',
  )

  // Permit or licence
  const status = ctx.control_status
  // 'restricted' means the Import Control List marks the code "Suspended (SL)": the licence requirement is suspended,
  // so we tell the agent but do not demand a permit. TODO(confirm): check this reading of "SL" with Customs.
  const permitReq = status === 'licence' || status === 'quarantine'
  conditional(
    'permit',
    'Needed only if the HS code is restricted on the Import Control List',
    ctx.read ? (status === null ? (ctx.read ? false : null) : permitReq) : null,
    status === 'quarantine'
      ? 'This HS code is under quarantine control. A quarantine permit is needed before release.'
      : 'This HS code needs a licence or permit under the Import Control List. Add it.',
  )
  if (status === 'restricted') {
    const p = items.find((i) => i.doc === 'permit')!
    p.reason = 'The Import Control List marks this code as suspended (SL), so no licence is asked for here. Check the current position with Customs.'
  }
  if (status === 'banned') {
    const p = items.find((i) => i.doc === 'permit')!
    p.required = true
    p.severity = 'stop'
    p.reason = 'This HS code is banned on the Import Control List. Check the code; a permit may not be obtainable.'
  }

  // Insurance: the certificate gives the real premium. Without it the notional 1.5% of FOB is used, so nothing is blocked.
  const insHas = has('insurance')
  items.push({
    doc: 'insurance',
    label: DOC_LABELS.insurance,
    kind: 'note',
    present: insHas,
    required: false,
    condition: 'Gives the actual insurance for the customs value',
    reason: insHas ? 'Uploaded.' : 'Add the insurance certificate to use the actual premium. Without it, the notional insurance rate is used and marked as an estimate.',
    blocks: [],
    waived: false,
    severity: 'info',
  })

  // Delivery order: noted, never blocks
  items.push({
    doc: 'delivery_order',
    label: DOC_LABELS.delivery_order,
    kind: 'note',
    present: has('delivery_order'),
    required: false,
    condition: 'Needed to collect the cargo, not to lodge the entry',
    reason: has('delivery_order') ? 'Uploaded.' : 'You need this to collect the cargo. It can follow the entry, so nothing is blocked.',
    blocks: [],
    waived: false,
    severity: 'info',
  })

  return items
}

export function gateBlocksStart(items: GateItem[]): GateItem[] {
  return items.filter((i) => i.kind === 'core' && !i.present)
}

export function gateOpen(items: GateItem[]): GateItem[] {
  return items.filter((i) => i.severity === 'stop' || i.severity === 'needs')
}
