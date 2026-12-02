// The last Customs exchange rate the agent used for each currency, kept in this browser. It is only ever OFFERED
// ("Last used: 300.25 on 2 Dec"), never filled in silently, because the rate is the agent's own entry from Customs.
const KEY = 'tradeflow.last_rates'

export interface LastRate {
  rate: string
  at: string
}

export function getLastRate(currency: string): LastRate | null {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, LastRate>
    return all[currency.toUpperCase()] ?? null
  } catch {
    return null
  }
}

export function saveLastRate(currency: string, rate: string) {
  const n = Number(rate)
  if (!currency || !(n > 0)) return
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, LastRate>
    all[currency.toUpperCase()] = { rate: String(n), at: new Date().toISOString() }
    localStorage.setItem(KEY, JSON.stringify(all))
  } catch {
    /* storage blocked: the app works the same without the reminder */
  }
}

/** How far the entered rate is from the last one, as a percentage. null when there is nothing to compare. */
export function rateDifferencePct(entered: string, last: LastRate | null): number | null {
  const a = Number(entered)
  const b = Number(last?.rate)
  if (!(a > 0) || !(b > 0)) return null
  return Math.abs(a - b) / b * 100
}

// The notional freight % each importer's shipments used last. Freight rates differ by company, so this is offered
// ("Last used for ACME: 12%"), never filled in silently.
const FREIGHT_KEY = 'tradeflow.last_freight_pct'
const importerKey = (importer: string) => importer.toLowerCase().replace(/[^a-z0-9]/g, '')

export function getLastFreightPct(importer: string): string | null {
  const k = importerKey(importer)
  if (!k) return null
  try {
    return (JSON.parse(localStorage.getItem(FREIGHT_KEY) ?? '{}') as Record<string, string>)[k] ?? null
  } catch {
    return null
  }
}

export function saveLastFreightPct(importer: string, pct: string) {
  const k = importerKey(importer)
  const n = Number(pct)
  if (!k || !(n >= 0 && n <= 100) || pct.trim() === '') return
  try {
    const all = JSON.parse(localStorage.getItem(FREIGHT_KEY) ?? '{}') as Record<string, string>
    all[k] = String(n)
    localStorage.setItem(FREIGHT_KEY, JSON.stringify(all))
  } catch {
    /* storage blocked: the app works the same without the reminder */
  }
}

/** Beyond this, a rate is probably a typo (3000 for 300) and the agent is asked to look at it again. */
export const RATE_WARN_PCT = 5
