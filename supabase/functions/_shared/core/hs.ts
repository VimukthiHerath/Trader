// HS code helpers: lookups against reference data and the agent's own history.
// Nothing here classifies authoritatively. It only suggests; the agent confirms.
import type { ChapterNote, ControlRow, HsHistoryRow, SclRow, TariffRow } from './types.ts'

export function digits(code: string | null | undefined): string {
  return (code ?? '').replace(/\D/g, '')
}

/** 94054200 -> 9405.42.00 (display only). */
export function formatHs(code: string | null | undefined): string {
  const d = digits(code)
  if (d.length <= 4) return d
  if (d.length <= 6) return `${d.slice(0, 4)}.${d.slice(4)}`
  return `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6)}`
}

/** Longest reference row whose code is a prefix of the shipment code (or equal). */
function longestPrefix<T extends { hs_code: string }>(code: string, rows: T[]): T | null {
  const d = digits(code)
  if (!d) return null
  let best: T | null = null
  let bestLen = -1
  for (const r of rows) {
    const rc = digits(r.hs_code)
    if (rc && d.startsWith(rc) && rc.length > bestLen) {
      best = r
      bestLen = rc.length
    }
  }
  return best
}

export function lookupTariff(code: string, tariff: TariffRow[]): TariffRow | null {
  return longestPrefix(code, tariff)
}

/**
 * A real tariff line carries a unit and duty rates. A heading (3824.99) is just a title with lines under it:
 * it has no rates of its own, so it must never be read as "no duty".
 */
export function isTariffLine(row: TariffRow): boolean {
  return !!row.unit || [row.cid_pct, row.pal_pct, row.sscl_pct, row.vat_pct].some((v) => v !== null && v !== undefined) || Object.keys(row.raw ?? {}).length > 0
}

/** The exact tariff lines under a heading or a short code, e.g. every 3824.99.xx under 3824.99. */
export function childLines(code: string, tariff: TariffRow[], limit = 40): TariffRow[] {
  const d = digits(code)
  if (d.length < 4) return []
  return tariff.filter((r) => {
    const rd = digits(r.hs_code)
    return rd.length > d.length && rd.startsWith(d) && isTariffLine(r)
  }).slice(0, limit)
}

export function lookupControl(code: string, control: ControlRow[]): ControlRow | null {
  return longestPrefix(code, control)
}

export function lookupScl(code: string, scl: SclRow[]): SclRow | null {
  return longestPrefix(code, scl)
}

export function chapterHint(code: string, notes: ChapterNote[]): ChapterNote | null {
  const ch = digits(code).slice(0, 2)
  return notes.find((n) => n.chapter === ch) ?? null
}

const STOP = new Set([
  'the', 'and', 'for', 'with', 'of', 'in', 'to', 'a', 'an', 'new', 'used', 'other', 'others', 'type', 'model', 'size', 'grade',
  'pcs', 'pc', 'nos', 'set', 'sets', 'carton', 'cartons', 'bag', 'bags', 'kg', 'kgs',
])

function stem(w: string): string {
  return w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w
}

export function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w))
    .map(stem)
}

export interface HsCandidate {
  hs_code: string
  description: string
  score: number
  /** The invoice line this suggestion is for, when suggesting per line. */
  for_line?: string
}

interface TariffIndex {
  sets: Set<string>[]
  idf: Map<string, number>
}
// Building the index tokenises every tariff line, so do it once per loaded tariff, not on every edit.
const indexCache = new WeakMap<TariffRow[], TariffIndex>()

function indexFor(tariff: TariffRow[]): TariffIndex {
  const hit = indexCache.get(tariff)
  if (hit) return hit
  const sets = tariff.map((r) => new Set(tokens(r.description)))
  const df = new Map<string, number>()
  for (const s of sets) for (const t of s) df.set(t, (df.get(t) ?? 0) + 1)
  const n = Math.max(1, tariff.length)
  const idf = new Map<string, number>()
  for (const [t, c] of df) idf.set(t, Math.log(1 + n / c))
  const made = { sets, idf }
  indexCache.set(tariff, made)
  return made
}

/**
 * Keyword match between the goods description and tariff descriptions, weighting rare words (such as "LED")
 * above common ones (such as "tube"). Deterministic; no model involved. Only ever a suggestion.
 */
/**
 * Everyday trade wording vs the words the Tariff uses. Edit freely: it only affects suggestions, never a decision.
 * A synonym counts for a bit less than the word the agent actually wrote.
 */
export const SYNONYMS: Record<string, string[]> = {
  bulb: ['lamp'], lamp: ['bulb'], floodlight: ['flood', 'light'], spotlight: ['spot', 'light'], downlight: ['light', 'luminaire'],
  streetlight: ['street', 'light'], light: ['luminaire', 'lighting'], tyre: ['tire'], tire: ['tyre'], laptop: ['portable', 'computer'],
  mobile: ['telephone', 'cellular'], phone: ['telephone'], cellphone: ['telephone', 'cellular'], tv: ['television'],
  fridge: ['refrigerator'], aircon: ['air', 'conditioning'], shirt: ['shirts', 'garment'], tshirt: ['shirt', 'knitted'],
  pant: ['trousers'], jeans: ['trousers', 'denim'], sneaker: ['footwear'], shoe: ['footwear'], bag: ['sack', 'bags'], tube: ['pipe'],
  bolt: ['screw', 'bolts'], nut: ['nuts'], battery: ['accumulator', 'cell'], charger: ['charging'], cable: ['wire', 'conductor'],
  tablet: ['computer'], rice: ['cereal'], sugar: ['sucrose'], tea: ['tea'], chilli: ['capsicum'], chili: ['capsicum'], onion: ['onions'],
}
const SYNONYM_WEIGHT = 0.6

export function suggestCodes(description: string, tariff: TariffRow[], limit = 5): HsCandidate[] {
  const base = [...new Set(tokens(description))]
  if (!base.length || !tariff.length) return []
  const { sets, idf } = indexFor(tariff)
  const weight = (t: string) => idf.get(t) ?? Math.log(1 + tariff.length) // a word no tariff line uses can't match anything
  // The agent's own words count fully; synonyms add (a smaller) chance of a match but are not required.
  const want = new Map<string, number>(base.map((t) => [t, weight(t)]))
  for (const t of base) for (const s of SYNONYMS[t] ?? []) if (!want.has(s) && idf.has(s)) want.set(s, weight(s) * SYNONYM_WEIGHT)
  const total = base.reduce((s, t) => s + weight(t), 0)
  const out: HsCandidate[] = []
  tariff.forEach((row, i) => {
    let got = 0
    for (const [t, w] of want) if (sets[i].has(t)) got += w
    if (got > 0) out.push({ hs_code: row.hs_code, description: row.description, score: got / total })
  })
  // Equal scores: prefer the more specific (longer) code.
  return out
    .sort((a, b) => b.score - a.score || digits(b.hs_code).length - digits(a.hs_code).length || a.hs_code.localeCompare(b.hs_code))
    .slice(0, limit)
}

/**
 * Tariff descriptions are whole paragraphs ("Luminaires and lighting fittings including ... - Other ... - Other"). For a list
 * the agent can scan, keep the start of the heading and the last meaningful part: "Luminaires and lighting fittings… — Other,
 * designed for use solely with LED light sources".
 */
export function shortDescription(desc: string, tailMax = 70): string {
  const parts = desc.split(' - ').map((s) => s.trim()).filter(Boolean)
  const trim = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s)
  if (parts.length <= 1) return trim(desc, 110)
  const head = trim(parts[0].replace(/[.;:]\s*$/, ''), 44)
  const meaningful = parts.slice(1).filter((p) => !/^other\.?$/i.test(p))
  const tail = meaningful[meaningful.length - 1] ?? parts[parts.length - 1]
  return `${head} — ${trim(tail.replace(/[.;:]\s*$/, ''), tailMax)}`
}

export function supplierKey(name: string): string {
  return name.toLowerCase().replace(/\b(co|ltd|limited|inc|llc|pvt|corp|corporation|company)\b/g, ' ').replace(/[^a-z0-9]/g, '')
}

/** A stable key for "this product from this supplier". */
export function productKey(description: string): string {
  return [...new Set(tokens(description))].sort().slice(0, 4).join('-')
}

export function lookupHistory(supplier: string, description: string, history: HsHistoryRow[]): HsHistoryRow | null {
  const s = supplierKey(supplier)
  const p = productKey(description)
  if (!s || !p) return null
  const hits = history.filter((h) => h.supplier === s && h.product_key === p)
  return hits.sort((a, b) => b.times_used - a.times_used)[0] ?? null
}
