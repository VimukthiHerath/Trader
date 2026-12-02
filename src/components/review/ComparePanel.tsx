import * as React from 'react'
import { AlertTriangle, CheckCircle2, CircleHelp, CircleX, Minus } from 'lucide-react'
import { COMPARE_DOCS, countDifferences, sortComparison, type CompareDoc, type CompareRow, type CompareStatus } from '@core/compare.ts'
import { DOC_LABELS, type DocRecord } from '@core/types.ts'
import { Card } from '@/components/ui/primitives.tsx'
import { cn } from '@/lib/utils.ts'

const SHORT: Record<CompareDoc, string> = { commercial_invoice: 'Invoice', packing_list: 'Packing list', bill_of_lading: 'B/L or AWB' }

const STATUS: Record<CompareStatus, { icon: React.ReactNode; label: string; row: string }> = {
  mismatch: { icon: <CircleX className="h-4 w-4 text-bad" />, label: 'Differs', row: 'bg-bad-soft/60' },
  check: { icon: <AlertTriangle className="h-4 w-4 text-warn" />, label: 'Check', row: 'bg-warn-soft/60' },
  match: { icon: <CheckCircle2 className="h-4 w-4 text-ok" />, label: 'Agrees', row: '' },
  single: { icon: <Minus className="h-4 w-4 text-ink-faint" />, label: 'One document only', row: '' },
  none: { icon: <CircleHelp className="h-4 w-4 text-ink-faint" />, label: 'Not found', row: '' },
}

export function ComparePanel({ rows, docs }: { rows: CompareRow[]; docs: DocRecord[] }) {
  const [onlyDifferences, setOnlyDifferences] = React.useState(false)
  const have = (t: CompareDoc) => docs.some((d) => d.type === t)
  const sorted = React.useMemo(() => sortComparison(rows), [rows])
  const diffs = countDifferences(rows)
  const shown = onlyDifferences ? sorted.filter((r) => r.status === 'mismatch' || r.status === 'check') : sorted
  const missingDocs = COMPARE_DOCS.filter((t) => !have(t))

  return (
    <Card className="overflow-hidden" id="compare-panel">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
        <div>
          <h2 className="text-[15px] font-semibold">Compare the documents</h2>
          <p className={cn('text-xs', diffs ? 'font-medium text-warn' : 'text-ink-mute')}>
            {diffs === 0 ? 'Everything they show in common agrees.' : `${diffs} ${diffs === 1 ? 'difference' : 'differences'} to look at, listed first.`}
          </p>
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-[13px] text-ink-2">
          <input type="checkbox" className="h-4 w-4 accent-accent" checked={onlyDifferences} onChange={(e) => setOnlyDifferences(e.target.checked)} />
          Show only differences
        </label>
      </div>

      {missingDocs.length > 0 && (
        <p className="border-b border-line bg-warn-soft/60 px-5 py-2 text-[13px] text-warn">
          No {missingDocs.map((t) => DOC_LABELS[t].toLowerCase()).join(' or ')} was added, so rows that need {missingDocs.length > 1 ? 'them' : 'it'} can't be compared.
        </p>
      )}

      <div className="scroll-thin overflow-x-auto">
        <table className="w-full min-w-[640px] text-[13px]">
          <thead>
            <tr className="border-b border-line bg-canvas/70 text-left text-xs text-ink-mute">
              <th className="w-[190px] px-5 py-2 font-medium">What</th>
              {COMPARE_DOCS.map((t) => <th key={t} className="px-3 py-2 font-medium">{SHORT[t]}</th>)}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const st = STATUS[r.status]
              return (
                <React.Fragment key={r.key}>
                  <tr className={cn('border-b border-line/60 align-top', st.row)}>
                    {/* The verdict icon leads the row, so it is never pushed off-screen on a narrow window. */}
                    <td className="px-5 py-2.5 font-medium text-ink-2">
                      <span className="flex items-start gap-2" title={st.label}>
                        <span className="mt-0.5 shrink-0">{st.icon}</span>
                        <span>{r.label}</span>
                      </span>
                    </td>
                    {COMPARE_DOCS.map((t) => (
                      <td key={t} className={cn('px-3 py-2.5 tabular', r.cells[t] ? 'text-ink' : 'text-ink-faint', (r.status === 'mismatch' || r.status === 'check') && r.cells[t] && 'font-medium')}>
                        {!have(t) ? <span className="text-xs">No document</span> : r.cells[t] ? (
                          // A bill of lading prints the shipper with its whole address: show two lines, the rest on hover.
                          <span className="line-clamp-2 break-words" title={r.cells[t] ?? undefined}>{r.cells[t]}</span>
                        ) : '—'}
                      </td>
                    ))}
                  </tr>
                  {(r.status === 'mismatch' || r.status === 'check') && r.note && (
                    <tr className={cn('border-b border-line/60', st.row)}>
                      <td colSpan={4} className={cn('px-5 pb-2.5 pl-12 text-xs', r.status === 'mismatch' ? 'text-bad' : 'text-warn')}>{r.note}</td>
                    </tr>
                  )}
                </React.Fragment>
              )
            })}
            {shown.length === 0 && <tr><td colSpan={4} className="px-5 py-10 text-center text-ink-mute">No differences. Everything the documents show in common agrees.</td></tr>}
          </tbody>
        </table>
      </div>

      <p className="border-t border-line bg-canvas/60 px-5 py-3 text-xs leading-relaxed text-ink-mute">
        Weights are compared in kilograms and volumes in cubic metres, whatever unit each document printed. Company names ignore "Pvt", "Ltd" and capitals.
        A row only compares documents that actually show it. "One document only" means there is nothing to compare it with.
      </p>
    </Card>
  )
}
