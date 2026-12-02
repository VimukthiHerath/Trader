import { toCents, pctOfCents, mulRate } from './money.ts'
import { FREIGHT_NOTIONAL_PCT, INCOTERM_ADDITIONS, INSURANCE_NOTIONAL_PCT } from './rules.ts'
import type { Incoterm } from './types.ts'

export interface CustomsValueInput {
  invoice_value: number | string | null
  incoterm: string | null
  freight: number | string | null
  insurance: number | string | null
  other: number | string | null
  exchange_rate: number | string | null
  insurance_pct?: number
  freight_pct?: number
}

export interface CustomsValueResult {
  invoice_cents: number | null
  /** The price without freight and insurance. Notional freight and insurance are a percentage of this. */
  fob_cents: number | null
  freight_cents: number
  insurance_cents: number
  other_cents: number
  cif_cents: number | null
  cif_lkr_cents: number | null
  /** Plain-words notes on anything that is not final or not an actual figure. */
  open_items: string[]
  /** Freight was needed but no actual figure exists, so the notional percentage of FOB was used. */
  freight_is_notional: boolean
  insurance_is_notional: boolean
  /** The % of FOB used (or that would be used) for a notional freight. */
  freight_pct_used: number
  adds_freight: boolean
  adds_insurance: boolean
  note: string | null
  complete: boolean
}

export function isIncoterm(v: string | null): v is Incoterm {
  return !!v && v in INCOTERM_ADDITIONS
}

/**
 * Invoice value + freight + insurance + other = CIF.
 * FOB-type terms add freight and insurance; CFR/CNF add insurance only; CIF adds nothing.
 *
 * Freight and insurance use the ACTUAL figure when there is one (from a document or entered by the agent). When there
 * is none, the notional rate is used: freight 15% and insurance 1.5%, both of the FOB value (see rules.ts).
 */
export function computeCustomsValue(input: CustomsValueInput): CustomsValueResult {
  const invoice = toCents(input.invoice_value)
  const term = input.incoterm ? input.incoterm.toUpperCase().trim() : null
  const open: string[] = []
  const rule = isIncoterm(term) ? INCOTERM_ADDITIONS[term] : null

  if (invoice === null) open.push('Invoice value is missing.')
  if (!rule) open.push(term ? `Incoterm "${term}" is not recognised.` : 'Incoterm is missing, so we cannot tell what to add.')

  const freightGiven = toCents(input.freight)
  const insuranceGiven = toCents(input.insurance)
  const other = toCents(input.other) ?? 0

  const addsFreight = rule?.freight ?? false
  const addsInsurance = rule?.insurance ?? false

  // FOB value: the invoice price with any freight / insurance that the Incoterm already put inside it taken back out
  // (only when we know those amounts; otherwise the invoice value is the best FOB figure we have).
  let fob = invoice
  if (fob !== null && rule) {
    if (!rule.freight && freightGiven !== null) fob -= freightGiven
    if (!rule.insurance && insuranceGiven !== null) fob -= insuranceGiven
  }

  // A rate that isn't a sensible percentage is ignored rather than trusted.
  const freightPct = input.freight_pct !== undefined && Number.isFinite(input.freight_pct) && input.freight_pct >= 0 && input.freight_pct <= 100 ? input.freight_pct : FREIGHT_NOTIONAL_PCT
  let freight = 0
  let freightNotional = false
  if (addsFreight && fob !== null) {
    if (freightGiven !== null) freight = freightGiven
    else {
      freight = pctOfCents(fob, freightPct)
      freightNotional = true
      open.push(`Freight is a notional ${freightPct}% of the FOB value. Enter the actual freight if you have it.`)
    }
  }

  let insurance = 0
  let insuranceNotional = false
  if (addsInsurance && fob !== null) {
    if (insuranceGiven !== null) insurance = insuranceGiven
    else {
      insurance = pctOfCents(fob, input.insurance_pct ?? INSURANCE_NOTIONAL_PCT)
      insuranceNotional = true
    }
  }

  const complete = invoice !== null && !!rule
  const cif = invoice === null ? null : invoice + freight + insurance + other

  const rate = input.exchange_rate === null || input.exchange_rate === '' ? null : Number(input.exchange_rate)
  const rateOk = rate !== null && Number.isFinite(rate) && rate > 0
  if (!rateOk) open.push('Exchange rate is not entered yet.')

  return {
    invoice_cents: invoice,
    fob_cents: fob,
    freight_cents: freight,
    insurance_cents: insurance,
    other_cents: other,
    cif_cents: cif,
    cif_lkr_cents: cif !== null && rateOk ? mulRate(cif, rate as number) : null,
    open_items: open,
    freight_is_notional: freightNotional,
    insurance_is_notional: insuranceNotional,
    freight_pct_used: freightPct,
    adds_freight: addsFreight,
    adds_insurance: addsInsurance,
    note: rule?.note ?? null,
    complete,
  }
}
