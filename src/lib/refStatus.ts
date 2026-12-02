import type { ReferenceData, ReferenceVersion } from '@core/types.ts'

/** Customs republishes these about twice a year, but we only raise a flag once the data is a year old. Admins only. */
export const STALE_AFTER_MONTHS = 12

export interface RefIssue {
  level: 'warn' | 'bad'
  message: string
}

function monthsSince(iso: string, now: Date): number {
  const d = new Date(iso)
  return (now.getFullYear() - d.getFullYear()) * 12 + (now.getMonth() - d.getMonth()) + (now.getDate() < d.getDate() ? -1 : 0)
}

const KIND: Record<ReferenceVersion['kind'], string> = {
  tariff: 'Tariff Guide',
  control_list: 'Import Control List',
  scl: 'SCL chart',
  chapter_notes: 'Chapter notes',
}
export const kindName = (k: ReferenceVersion['kind']) => KIND[k]

/** What is out of date, in plain words. Empty means everything is current. */
export function refIssues(ref: ReferenceData | null, now = new Date()): RefIssue[] {
  if (!ref) return []
  if (ref.is_sample) return [{ level: 'warn', message: 'Tariff rates and the control list are sample placeholders. Import the official Customs files (see Settings).' }]
  const out: RefIssue[] = []
  for (const v of ref.versions ?? []) {
    if (v.kind === 'chapter_notes') continue
    if (v.valid_until && new Date(v.valid_until) < now) {
      out.push({ level: 'bad', message: `The ${KIND[v.kind]} expired on ${new Date(v.valid_until).toLocaleDateString('en-GB')}. Import the new one.` })
    } else if (v.effective_date && monthsSince(v.effective_date, now) >= STALE_AFTER_MONTHS) {
      out.push({ level: 'warn', message: `The ${KIND[v.kind]} is dated ${new Date(v.effective_date).toLocaleDateString('en-GB')}, over ${STALE_AFTER_MONTHS} months ago. Check whether Customs has published a newer one.` })
    }
  }
  return out
}
