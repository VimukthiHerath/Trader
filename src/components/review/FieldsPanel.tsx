import * as React from 'react'
import { Check, CircleAlert, CircleHelp, Plus, Trash2 } from 'lucide-react'
import type { Analysis } from '@core/analyse.ts'
import { formatHs } from '@core/hs.ts'
import { formatCents } from '@core/money.ts'
import { describeTotals } from '@core/units.ts'
import { REQUIRED_FIELDS } from '@core/rules.ts'
import { DOC_LABELS, type FieldGroup, type InvoiceLine, type ReviewField, type ReviewState } from '@core/types.ts'
import { Card, Input } from '@/components/ui/primitives.tsx'
import { Button } from '@/components/ui/button.tsx'
import { cn } from '@/lib/utils.ts'

const GROUPS: { id: FieldGroup; title: string }[] = [
  { id: 'who', title: 'Who and where' },
  { id: 'shipment', title: 'Shipment' },
  { id: 'money', title: 'Money' },
  { id: 'goods', title: 'Goods' },
]

function sourceLabel(f: ReviewField): string {
  if (f.source === 'agent') return 'Entered by you'
  if (f.source === 'settings') return 'From your settings'
  if (!f.source) return ''
  return `${DOC_LABELS[f.source]}${f.page ? `, page ${f.page}` : ''}`
}

function FieldRow({ f, note, onEdit, onVerify, readOnly }: { f: ReviewField; note?: string; onEdit: (v: string) => void; onVerify: (v: boolean) => void; readOnly?: boolean }) {
  const [draft, setDraft] = React.useState(f.value)
  React.useEffect(() => setDraft(f.value), [f.value])
  const fromSettings = f.source === 'settings'
  const placeholder = fromSettings ? 'Set it once in Settings' : f.state === 'missing' ? 'Not found in document' : ''
  return (
    <div id={`field-${f.key}`} className="grid grid-cols-[150px_1fr] items-start gap-x-4 gap-y-1 px-5 py-2.5 sm:grid-cols-[170px_1fr_auto]">
      <label htmlFor={`in-${f.key}`} className="pt-2 text-[13px] text-ink-2">{f.label}</label>
      <div className="min-w-0">
        <Input
          id={`in-${f.key}`}
          value={draft}
          readOnly={readOnly}
          placeholder={placeholder}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => { if (draft.trim() !== f.value) onEdit(draft) }}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
          className={cn(
            f.state === 'missing' && !fromSettings && 'border-bad/50 bg-bad-soft/50 placeholder:text-bad/70',
            f.state === 'verify' && 'border-warn/50 bg-warn-soft/50',
          )}
        />
        <p className="mt-1 flex items-center gap-1.5 text-xs text-ink-faint">
          {f.state === 'missing' && !fromSettings && <><CircleHelp className="h-3 w-3 text-bad" /> <span className="text-bad">Not found in document</span></>}
          {f.state === 'verify' && <><CircleAlert className="h-3 w-3 text-warn" /> <span className="text-warn">Needs verification</span></>}
          {f.state === 'ok' && f.value && <Check className="h-3 w-3 text-ok" />}
          {sourceLabel(f) && <span>· {sourceLabel(f)}</span>}
        </p>
        {note && <p className="mt-0.5 text-xs font-medium text-warn">{note}</p>}
      </div>
      {f.value && f.source !== 'settings' && (
        <label className="flex cursor-pointer items-center gap-1.5 pt-2 text-xs text-ink-mute sm:justify-self-end">
          <input type="checkbox" className="h-3.5 w-3.5 accent-accent" checked={f.verified} onChange={(e) => onVerify(e.target.checked)} /> Verified
        </label>
      )}
    </div>
  )
}

interface Props {
  review: ReviewState
  analysis: Analysis
  currency: string
  /** Show the full editable form instead of the short summary. */
  expanded: boolean
  onExpand: (v: boolean) => void
  onEdit: (key: string, value: string) => void
  onVerify: (key: string, v: boolean) => void
  onLines: (lines: InvoiceLine[]) => void
  onLineHs: (i: number, code: string) => void
  onConfirmLineHs: (i: number | 'all', v: boolean) => void
}

export function FieldsPanel({ review, analysis, currency, expanded, onExpand, onEdit, onVerify, onLines, onLineHs, onConfirmLineHs }: Props) {
  const fields = Object.values(review.fields)
  const filled = fields.filter((f) => f.value && f.source !== 'settings')
  const re = analysis.re_add
  const q = analysis.quantities
  const sheet = analysis.path === 'spreadsheet'

  const setLine = (i: number, patch: Partial<InvoiceLine>) => onLines(review.invoice_lines.map((l, k) => (k === i ? { ...l, ...patch } : l)))
  const num = (s: string): number | null => (s.trim() === '' || Number.isNaN(Number(s.replace(/,/g, ''))) ? null : Number(s.replace(/,/g, '')))

  return (
    <div className="space-y-5">
      <Card className="overflow-hidden" id="values-panel">
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <div>
            <h2 className="text-[15px] font-semibold">What we read</h2>
            <p className="text-xs text-ink-mute">
              {expanded
                ? 'Every value is editable. Tick "Verified" once you\'ve checked it against the document.'
                : `${filled.length} values read. Anything we weren't sure about is under "Needs checking" above.`}
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={() => onExpand(!expanded)}>{expanded ? 'Show summary' : 'Edit any value'}</Button>
        </div>
        {!expanded && (
          <div className="px-5 py-3">
            {GROUPS.map((g) => {
              const items = fields.filter((f) => f.group === g.id && (f.value || (f.state === 'missing' && REQUIRED_FIELDS.includes(f.key))))
              if (!items.length) return null
              return (
                <section key={g.id} className="py-2">
                  <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-mute">{g.title}</h3>
                  <dl className="grid gap-x-8 gap-y-1 sm:grid-cols-2">
                    {items.map((f) => (
                      <div key={f.key} className="flex min-w-0 items-baseline justify-between gap-3 border-b border-line/50 py-1 text-[13px]">
                        <dt className="shrink-0 text-ink-mute">{f.label}</dt>
                        <dd className={cn('min-w-0 truncate text-right font-medium tabular', f.state === 'verify' && 'text-warn', f.state === 'missing' && 'text-bad')} title={f.value}>
                          {f.value || 'Missing'}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </section>
              )
            })}
            <div className="mt-1 border-t border-line/60 pt-2 text-xs text-ink-mute">
              Quantity: invoice {describeTotals(q.invoice)}; packing list {describeTotals(q.packing)}.
            </div>
          </div>
        )}
        {expanded && GROUPS.map((g) => (
          <section key={g.id} className="border-b border-line last:border-0">
            <h3 className="bg-canvas/70 px-5 py-2 text-[11px] font-semibold uppercase tracking-wider text-ink-mute">{g.title}</h3>
            <div className="divide-y divide-line/60 py-1">
              {fields.filter((f) => f.group === g.id).map((f) => (
                <FieldRow key={f.key} f={f} note={review.notes?.[f.key]} onEdit={(v) => onEdit(f.key, v)} onVerify={(v) => onVerify(f.key, v)} readOnly={f.source === 'settings'} />
              ))}
              {g.id === 'goods' && (
                <div className="grid grid-cols-[150px_1fr] gap-x-4 px-5 py-2.5 text-[13px] sm:grid-cols-[170px_1fr]">
                  <span className="text-ink-2">Quantity</span>
                  <div className="space-y-0.5">
                    <p><span className="text-ink-mute">On invoice:</span> <span className="font-medium tabular">{describeTotals(q.invoice)}</span></p>
                    <p><span className="text-ink-mute">On packing list:</span> <span className="font-medium tabular">{describeTotals(q.packing)}</span></p>
                    <p className="text-xs text-ink-faint">Counted from the lines. Bags and cartons aren't compared directly.</p>
                  </div>
                </div>
              )}
            </div>
          </section>
        ))}
      </Card>

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <div>
            <h2 className="text-[15px] font-semibold">Invoice lines</h2>
            <p className="text-xs text-ink-mute">We re-added these ourselves.</p>
          </div>
          <Button size="sm" variant="outline" onClick={() => onLines([...review.invoice_lines, { description: '', hs_code: null, quantity: null, unit: null, unit_price: null, amount: null, page: null }])}>
            <Plus className="h-3.5 w-3.5" /> Add a line
          </Button>
        </div>
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full min-w-[640px] text-[13px]">
            <thead>
              <tr className="border-b border-line text-left text-xs text-ink-mute">
                <th className="w-8 px-3 py-2 font-medium">#</th>
                <th className="px-2 py-2 font-medium">Description</th>
                {sheet && <th className="w-[130px] px-2 py-2 font-medium">HS code</th>}
                <th className="w-[84px] px-2 py-2 text-right font-medium">Qty</th>
                <th className="w-[72px] px-2 py-2 font-medium">Unit</th>
                <th className="w-[110px] px-2 py-2 text-right font-medium">Amount ({currency || '—'})</th>
                <th className="w-8" />
              </tr>
            </thead>
            <tbody>
              {review.invoice_lines.map((l, i) => {
                const hs = review.line_hs[i]
                return (
                  <tr key={i} className="border-b border-line/60 align-top">
                    <td className="px-3 py-1.5 pt-3 text-ink-faint tabular">{i + 1}</td>
                    <td className="px-2 py-1.5"><CellInput value={l.description} onCommit={(v) => setLine(i, { description: v })} /></td>
                    {sheet && (
                      <td className="px-2 py-1.5">
                        <div className="flex items-center gap-1.5">
                          <CellInput value={hs?.code ? formatHs(hs.code) : ''} placeholder="HS code" onCommit={(v) => onLineHs(i, v)} className="tabular" />
                          <input type="checkbox" aria-label={`Confirm HS code for line ${i + 1}`} title="Confirm" className="h-4 w-4 shrink-0 accent-accent" checked={!!hs?.confirmed} disabled={!hs?.code} onChange={(e) => onConfirmLineHs(i, e.target.checked)} />
                        </div>
                      </td>
                    )}
                    <td className="px-2 py-1.5"><CellInput right value={l.quantity === null ? '' : String(l.quantity)} onCommit={(v) => setLine(i, { quantity: num(v) })} /></td>
                    <td className="px-2 py-1.5"><CellInput value={l.unit ?? ''} onCommit={(v) => setLine(i, { unit: v || null })} /></td>
                    <td className="px-2 py-1.5"><CellInput right value={l.amount === null ? '' : l.amount.toFixed(2)} onCommit={(v) => setLine(i, { amount: num(v) })} className="tabular" /></td>
                    <td className="pr-3 pt-2.5"><button className="text-ink-faint hover:text-bad" aria-label={`Remove line ${i + 1}`} onClick={() => onLines(review.invoice_lines.filter((_, k) => k !== i))}><Trash2 className="h-3.5 w-3.5" /></button></td>
                  </tr>
                )
              })}
              {review.invoice_lines.length === 0 && <tr><td colSpan={7} className="px-5 py-6 text-center text-ink-mute">No invoice lines were read.</td></tr>}
            </tbody>
            <tfoot>
              <tr className="border-t border-line bg-canvas/60 text-[13px]">
                <td colSpan={sheet ? 5 : 4} className="px-3 py-2 text-right text-ink-mute">Lines add up to</td>
                <td className="px-2 py-2 text-right font-semibold tabular">{formatCents(re.computed_cents)}</td>
                <td />
              </tr>
              <tr className="bg-canvas/60 text-[13px]">
                <td colSpan={sheet ? 5 : 4} className="px-3 py-2 text-right text-ink-mute">Invoice prints</td>
                <td className="px-2 py-2 text-right font-semibold tabular">{re.printed_cents === null ? '—' : formatCents(re.printed_cents)}</td>
                <td />
              </tr>
              <tr className={cn('text-[13px]', re.status === 'ok' ? 'bg-ok-soft text-ok' : re.status === 'gap' ? 'bg-bad-soft text-bad' : 'bg-warn-soft text-warn')}>
                <td colSpan={sheet ? 5 : 4} className="px-3 py-2 text-right font-medium">
                  {re.status === 'ok' ? 'Matches' : re.status === 'gap' ? 'Difference' : 'Cannot compare yet'}
                </td>
                <td className="px-2 py-2 text-right font-semibold tabular">{re.status === 'gap' ? formatCents(re.gap_cents) : re.status === 'ok' ? '0.00' : '—'}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
        {sheet && review.invoice_lines.length > 0 && (
          <div className="flex items-center justify-between border-t border-line px-5 py-3 text-[13px]">
            <span className="text-ink-mute">Codes from the invoice are the exporting country's. Tick each one once you've checked it for Sri Lanka.</span>
            <Button size="sm" variant="subtle" onClick={() => onConfirmLineHs('all', true)}>Confirm all codes</Button>
          </div>
        )}
      </Card>
    </div>
  )
}

function CellInput({ value, onCommit, right, placeholder, className }: { value: string; onCommit: (v: string) => void; right?: boolean; placeholder?: string; className?: string }) {
  const [d, setD] = React.useState(value)
  React.useEffect(() => setD(value), [value])
  return (
    <input
      value={d}
      placeholder={placeholder}
      onChange={(e) => setD(e.target.value)}
      onBlur={() => { if (d !== value) onCommit(d) }}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
      className={cn('h-8 w-full rounded-md border border-transparent bg-transparent px-2 text-[13px] transition-colors hover:border-line-strong focus:border-accent focus:bg-white focus:outline-none focus:ring-2 focus:ring-accent/20', right && 'text-right', className)}
    />
  )
}
