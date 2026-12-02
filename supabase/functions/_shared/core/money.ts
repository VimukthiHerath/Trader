// Money is held as integer minor units (cents) so that sums are exact and repeatable.

/**
 * Read an amount the way it was printed, in either convention:
 *   "5,550.00" and "5.550,00" -> 5550      "844,96" (every SWIFT message) -> 844.96      "12,5" -> 12.5
 *   "1,234" -> 1234 (three digits after one comma is a thousands separator)               "1.234.567" -> 1234567
 * Anything with no digits is null. When both separators appear, the LAST one is the decimal point.
 */
export function parseDecimal(input: string): number | null {
  const negative = /^\s*[-(]/.test(input) || /-\s*\d/.test(input.slice(0, 4))
  const s = input.replace(/[^\d.,]/g, '')
  if (!/\d/.test(s)) return null
  const lastDot = s.lastIndexOf('.')
  const lastComma = s.lastIndexOf(',')
  let whole = s
  let frac = ''
  if (lastDot >= 0 && lastComma >= 0) {
    const dec = Math.max(lastDot, lastComma)
    whole = s.slice(0, dec)
    frac = s.slice(dec + 1)
  } else if (lastComma >= 0) {
    const parts = s.split(',')
    // several commas, or exactly three digits after the only one: thousands. Otherwise the comma is the decimal point.
    if (parts.length === 2 && parts[1].length !== 3) { whole = parts[0]; frac = parts[1] }
  } else if (lastDot >= 0) {
    const parts = s.split('.')
    if (parts.length === 2) { whole = parts[0]; frac = parts[1] } // a single dot is the decimal point
  }
  const n = Number(`${whole.replace(/[.,]/g, '') || '0'}${frac ? '.' + frac.replace(/[.,]/g, '') : ''}`)
  return Number.isFinite(n) ? (negative ? -n : n) : null
}

/** Convert a number or numeric string to integer cents. Returns null if not a number. */
export function toCents(input: number | string | null | undefined): number | null {
  if (input === null || input === undefined) return null
  let n: number
  if (typeof input === 'number') {
    n = input
  } else {
    const parsed = parseDecimal(input)
    if (parsed === null) return null
    n = parsed
  }
  if (!Number.isFinite(n)) return null
  // Work from a fixed 4-dp string to avoid binary float artefacts (1.005 * 100 = 100.49999...).
  const sign = n < 0 ? -1 : 1
  const s = Math.abs(n).toFixed(4).replace('.', '')
  return sign * Math.round(Number(s) / 100)
}

export function fromCents(cents: number): number {
  return cents / 100
}

/** Parse a user-typed amount ("1,234.50") to a number, or null. */
export function parseAmount(input: string | number | null | undefined): number | null {
  const c = toCents(input)
  return c === null ? null : c / 100
}

export function formatCents(cents: number | null, currency?: string | null): string {
  if (cents === null) return '—'
  const neg = cents < 0
  const abs = Math.abs(cents)
  const whole = Math.floor(abs / 100)
  const frac = String(abs % 100).padStart(2, '0')
  const body = `${whole.toLocaleString('en-US')}.${frac}`
  return `${neg ? '-' : ''}${currency ? currency + ' ' : ''}${body}`
}

/** Multiply cents by a percentage (e.g. 1.5) and round half up to a cent. */
export function pctOfCents(cents: number, pct: number): number {
  return Math.round((cents * Math.round(pct * 10000)) / 1_000_000)
}

/** Multiply cents by an exchange rate with 6dp precision. */
export function mulRate(cents: number, rate: number): number {
  return Math.round((cents * Math.round(rate * 1_000_000)) / 1_000_000)
}
