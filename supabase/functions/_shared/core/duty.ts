import { pctOfCents } from './money.ts'
import { DEEMED_UPLIFT_FOR_EXCISE_PCT, DEEMED_UPLIFT_FOR_VAT_SSCL_PCT } from './rules.ts'
import { isTariffLine, lookupScl, lookupTariff } from './hs.ts'
import type { ReferenceData, TariffRow } from './types.ts'

export interface DutyLine {
  label: string
  basis: string
  cents: number
}

export interface DutyEstimate {
  available: boolean
  reason: string | null
  lines: DutyLine[]
  total_cents: number
  /** True when rates come from sample data, not the official Tariff Guide. */
  sample_rates: boolean
  mode: 'ad_valorem' | 'scl'
}

interface Rate {
  /** The percentage, or null when the cell holds something that is not a plain percentage (e.g. "Rs.5/= per kg"). */
  pct: number | null
  /** The cell as printed. Empty when the cell is blank. */
  text: string
}

/** A blank cell means "no such charge". Free / Ex / Nil is 0%. "20%" is 20. Anything else is kept as printed, not guessed. */
export function parseRate(cell: string | null | undefined): Rate {
  const text = (cell ?? '').trim()
  if (!text) return { pct: 0, text: '' }
  const compact = text.replace(/\s+/g, '') // the PDFs sometimes print "1 8 %" or "E x"
  if (/^(free|ex|exempt|nil)$/i.test(compact)) return { pct: 0, text }
  const m = compact.match(/^(\d+(?:\.\d+)?)%$/)
  return m ? { pct: Number(m[1]), text } : { pct: null, text }
}

/** Every rate for one tariff line, read from the table (never hardcoded). General (non-preferential) columns only. */
export function ratesOf(row: TariffRow) {
  const raw = row.raw ?? {}
  const fromRaw = (...keys: string[]): Rate => {
    for (const k of keys) if (raw[k] !== undefined && String(raw[k]).trim()) return parseRate(raw[k])
    const surcharge = keys.includes('surchargeoncustomsduty') ? Object.keys(raw).find((k) => k.startsWith('surcharge')) : undefined
    return surcharge ? parseRate(raw[surcharge]) : { pct: 0, text: '' }
  }
  // The four numeric columns were parsed when the tariff was imported; fall back to the printed cell if one is missing.
  const col = (v: number | null | undefined, ...keys: string[]): Rate => (v !== null && v !== undefined ? { pct: Number(v), text: '' } : fromRaw(...keys))
  return {
    cid: col(row.cid_pct, 'genduty'),
    cess: fromRaw('cess_gen', 'cess'),
    pal: col(row.pal_pct, 'pal_gen'),
    excise: fromRaw('excisespd'),
    surcharge: fromRaw('surchargeoncustomsduty'),
    vat: col(row.vat_pct, 'vat'),
    sscl: col(row.sscl_pct, 'sscl'),
  }
}

/**
 * One line of the rates on a tariff line, for showing next to a code before the agent commits to it:
 * "CID 20% · CESS 10% · PAL 7.5% · VAT 18% · SSCL 2.5%". A rate that isn't a plain percentage is shown as printed.
 */
export function ratesLine(row: TariffRow | null): string {
  if (!row) return ''
  if (!isTariffLine(row)) return 'A heading: pick an exact line under it'
  const r = ratesOf(row)
  const parts: string[] = []
  const add = (label: string, x: Rate) => {
    if (x.pct === null) parts.push(`${label} ${x.text}`)
    else if (x.pct > 0) parts.push(`${label} ${x.pct}%`)
  }
  add('CID', r.cid)
  add('CESS', r.cess)
  add('PAL', r.pal)
  add('Excise', r.excise)
  add('Surcharge', r.surcharge)
  add('VAT', r.vat)
  add('SSCL', r.sscl)
  return parts.length ? parts.join(' · ') : 'No duty or taxes listed'
}

/**
 * Estimate only. ASYCUDA's assessment is the real charge. Every rate comes from the tariff row for the HS code.
 *
 *   CID       d = CIF × CID
 *   CESS      c = CIF × CESS
 *   PAL       p = CIF × PAL
 *   Excise    e = (CIF + 15% of CIF + d + c + p) × Excise      (0 when not excisable)
 *   Surcharge s = d × Surcharge                                 (0 when not applicable)
 *   VAT       (CIF + 10% of CIF + d + c + p + e + s) × VAT
 *   SSCL      (CIF + 10% of CIF + d + c + p + e + s) × SSCL     (same base as VAT)
 *   SCL       quantity × SCL rate, and it REPLACES the whole set above when the HS code is on the SCL list.
 *
 * The 10% and 15% are Customs' deemed-value additions inside these bases. They are not freight or insurance and are
 * never added to the CIF value, so nothing is counted twice.
 */
export function estimateDuty(args: {
  cif_lkr_cents: number | null
  hs_code: string | null
  net_weight_kg: number | null
  ref: ReferenceData
}): DutyEstimate {
  const { cif_lkr_cents: cif, hs_code: hs, ref } = args
  const none = (reason: string): DutyEstimate => ({
    available: false, reason, lines: [], total_cents: 0, sample_rates: ref.is_sample, mode: 'ad_valorem',
  })
  if (cif === null) return none('Enter the exchange rate and finish the customs value first.')
  if (!hs) return none('Confirm the HS code first.')

  const scl = lookupScl(hs, ref.scl)
  const row = lookupTariff(hs, ref.tariff)

  // ----- SCL: replaces the normal value-based set
  if (scl) {
    // Old rows (and the demo sample) have only a per-kg rate and no rule: treat that as per_kg.
    const rule = scl.rule ?? (scl.rate_per_kg !== null ? 'per_kg' : 'other')
    const kgMissing = (rule === 'per_kg' || rule === 'higher_of') && scl.rate_per_kg == null
    const pctMissing = (rule === 'pct' || rule === 'higher_of') && scl.rate_pct == null
    if (rule === 'other' || kgMissing || pctMissing) {
      return none(`This code is on the SCL list with a rate we can't work out automatically: "${scl.rate_text ?? 'see the SCL chart'}". Check it in ASYCUDA.`)
    }
    const needsKg = rule === 'per_kg' || rule === 'higher_of'
    if (needsKg && args.net_weight_kg === null) return none('This code is on the SCL list, which is charged per kg. Net weight is needed.')
    const perKg = needsKg ? Math.round((scl.rate_per_kg ?? 0) * (args.net_weight_kg ?? 0) * 100) : 0
    const perPct = rule === 'pct' || rule === 'higher_of' ? pctOfCents(cif, scl.rate_pct ?? 0) : 0
    const sclCents = rule === 'higher_of' ? Math.max(perKg, perPct) : rule === 'pct' ? perPct : perKg
    const basis =
      rule === 'higher_of'
        ? `higher of ${scl.rate_pct}% of CIF or ${scl.rate_per_kg} per kg × ${args.net_weight_kg} kg`
        : rule === 'pct' ? `${scl.rate_pct}% of CIF` : `${scl.rate_per_kg} per kg × ${args.net_weight_kg} kg`
    return {
      available: true,
      reason: 'This code is on the SCL list, so SCL is charged instead of the normal duties and taxes.',
      lines: [{ label: 'SCL', basis, cents: sclCents }],
      total_cents: sclCents,
      sample_rates: ref.is_sample,
      mode: 'scl',
    }
  }

  // ----- the normal value-based set
  if (!row) return none('This HS code is not in the tariff table yet.')
  // A heading has no rates of its own. Calculating on it would quietly show "no duty", so ask for the exact line instead.
  if (!isTariffLine(row)) return none(`${hs} is a heading, not a tariff line, so it has no rates of its own. Pick the exact 8-digit line under it to see the duties.`)
  const r = ratesOf(row)
  const pct = (x: Rate) => x.pct ?? 0

  const d = pctOfCents(cif, pct(r.cid))
  const c = pctOfCents(cif, pct(r.cess))
  const p = pctOfCents(cif, pct(r.pal))
  const exciseBase = cif + pctOfCents(cif, DEEMED_UPLIFT_FOR_EXCISE_PCT) + d + c + p
  const e = pctOfCents(exciseBase, pct(r.excise))
  const s = pctOfCents(d, pct(r.surcharge))
  const vatSsclBase = cif + pctOfCents(cif, DEEMED_UPLIFT_FOR_VAT_SSCL_PCT) + d + c + p + e + s
  const vat = pctOfCents(vatSsclBase, pct(r.vat))
  const sscl = pctOfCents(vatSsclBase, pct(r.sscl))

  const all: { label: string; rate: Rate; cents: number; basis: string }[] = [
    { label: 'CID', rate: r.cid, cents: d, basis: `${r.cid.pct}% of CIF` },
    { label: 'CESS', rate: r.cess, cents: c, basis: `${r.cess.pct}% of CIF` },
    { label: 'PAL', rate: r.pal, cents: p, basis: `${r.pal.pct}% of CIF` },
    { label: 'Excise (SPD)', rate: r.excise, cents: e, basis: `${r.excise.pct}% of (CIF + ${DEEMED_UPLIFT_FOR_EXCISE_PCT}% + CID + CESS + PAL)` },
    { label: 'Surcharge', rate: r.surcharge, cents: s, basis: `${r.surcharge.pct}% of CID` },
    { label: 'VAT', rate: r.vat, cents: vat, basis: `${r.vat.pct}% of (CIF + ${DEEMED_UPLIFT_FOR_VAT_SSCL_PCT}% + CID + CESS + PAL + Excise + Surcharge)` },
    { label: 'SSCL', rate: r.sscl, cents: sscl, basis: `${r.sscl.pct}% of the same base as VAT` },
  ]
  const lines: DutyLine[] = all.filter((x) => x.rate.pct !== null && x.rate.pct > 0).map(({ label, basis, cents }) => ({ label, basis, cents }))

  // A cell that is filled in but is not a plain percentage (a specific "Rs per kg" duty, "12% or Rs.160 per unit") can't be
  // turned into a number safely, so the estimate says what it left out rather than silently dropping it.
  const unparsed = all.filter((x) => x.rate.pct === null).map((x) => `${x.label} "${x.rate.text}"`)
  return {
    available: true,
    reason: unparsed.length ? `Not worked out: ${unparsed.join(', ')}. Check these in ASYCUDA.` : null,
    lines,
    total_cents: lines.reduce((sum, l) => sum + l.cents, 0),
    sample_rates: ref.is_sample || !!row.placeholder,
    mode: 'ad_valorem',
  }
}
