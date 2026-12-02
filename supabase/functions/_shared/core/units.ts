// Unit-aware quantity comparison. Bags and cartons are not directly comparable.

const ALIASES: Record<string, string> = {
  pc: 'PCS', pcs: 'PCS', piece: 'PCS', pieces: 'PCS', unit: 'PCS', units: 'PCS', nos: 'PCS', no: 'PCS', set: 'SETS', sets: 'SETS',
  ctn: 'CARTONS', ctns: 'CARTONS', carton: 'CARTONS', cartons: 'CARTONS', box: 'CARTONS', boxes: 'CARTONS',
  bag: 'BAGS', bags: 'BAGS', sack: 'BAGS', sacks: 'BAGS',
  kg: 'KGS', kgs: 'KGS', kilo: 'KGS', kilos: 'KGS', kilogram: 'KGS', kilograms: 'KGS',
  mt: 'MT', ton: 'MT', tons: 'MT', tonne: 'MT', tonnes: 'MT',
  plt: 'PALLETS', pallet: 'PALLETS', pallets: 'PALLETS',
  m: 'M', mtr: 'M', meter: 'M', meters: 'M', metre: 'M', metres: 'M',
  ltr: 'LTR', ltrs: 'LTR', litre: 'LTR', litres: 'LTR', liter: 'LTR', liters: 'LTR', l: 'LTR',
  roll: 'ROLLS', rolls: 'ROLLS', drum: 'DRUMS', drums: 'DRUMS', pkg: 'PACKAGES', pkgs: 'PACKAGES', package: 'PACKAGES', packages: 'PACKAGES',
}

export function normaliseUnit(unit: string | null | undefined): string {
  if (!unit) return 'UNSPECIFIED'
  const k = unit.trim().toLowerCase().replace(/\./g, '')
  return ALIASES[k] ?? k.toUpperCase()
}

export interface QtyLine {
  quantity: number | null
  unit: string | null
}

/** Sum quantities per normalised unit. Uses thousandths to avoid float drift. */
export function sumByUnit(lines: QtyLine[]): Record<string, number> {
  const milli: Record<string, number> = {}
  for (const l of lines) {
    if (l.quantity === null || l.quantity === undefined) continue
    const u = normaliseUnit(l.unit)
    milli[u] = (milli[u] ?? 0) + Math.round(l.quantity * 1000)
  }
  const out: Record<string, number> = {}
  for (const [u, m] of Object.entries(milli)) out[u] = m / 1000
  return out
}

export type QtyComparison =
  | { result: 'match'; detail: string }
  | { result: 'mismatch'; detail: string; unit: string; a: number; b: number }
  | { result: 'not_comparable'; detail: string }
  | { result: 'no_data'; detail: string }

export function describeTotals(t: Record<string, number>): string {
  const parts = Object.entries(t).map(([u, q]) => `${q.toLocaleString('en-US')} ${u.toLowerCase()}`)
  return parts.length ? parts.join(' + ') : 'nothing'
}

/**
 * Compare two sets of totals. Same unit on both sides and different numbers = a real mismatch.
 * Different units (bags vs cartons) = we cannot compare, so we ask the agent rather than call it an error.
 */
export function compareQuantities(a: Record<string, number>, b: Record<string, number>): QtyComparison {
  const ua = Object.keys(a)
  const ub = Object.keys(b)
  if (!ua.length || !ub.length) return { result: 'no_data', detail: 'One side has no quantities.' }
  const shared = ua.filter((u) => ub.includes(u) && u !== 'UNSPECIFIED')
  for (const u of shared) {
    if (a[u] !== b[u]) {
      return { result: 'mismatch', unit: u, a: a[u], b: b[u], detail: `${a[u]} vs ${b[u]} ${u.toLowerCase()}` }
    }
  }
  const unmatchedA = ua.filter((u) => !shared.includes(u))
  const unmatchedB = ub.filter((u) => !shared.includes(u))
  if (unmatchedA.length || unmatchedB.length) {
    return {
      result: 'not_comparable',
      detail: `Invoice counts ${describeTotals(a)}; packing list counts ${describeTotals(b)}.`,
    }
  }
  return { result: 'match', detail: describeTotals(a) }
}
