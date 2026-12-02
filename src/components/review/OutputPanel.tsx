import * as React from 'react'
import { Link } from 'react-router-dom'
import { ArrowDown, CheckCircle2, ClipboardCopy, Download, Info, Pencil, Printer, RotateCcw } from 'lucide-react'
import type { Analysis } from '@core/analyse.ts'
import { buildCusdec, buildLineSheet, cusdecAsText, type CusdecBox } from '@core/output.ts'
import { formatCents } from '@core/money.ts'
import type { AgentSettings, ReviewState } from '@core/types.ts'
import { Button } from '@/components/ui/button.tsx'
import { Badge, Card, Input } from '@/components/ui/primitives.tsx'
import { exportCsv, exportXlsx } from '@/lib/export.ts'
import { printSummary } from '@/lib/print.ts'
import { cn, copyText, formatDate } from '@/lib/utils.ts'

interface Props {
  review: ReviewState
  analysis: Analysis
  settings: AgentSettings
  reference: string
  done: boolean
  toast: (m: string) => void
  onLog: (action: string, detail: string) => void
  onDone: (done: boolean) => void
  importer: string
  createdAt: string
  asycudaRef: string
  onAsycudaRef: (v: string) => void
  onEditField: (key: string, value: string) => void
  onRate: (value: string) => void
}

function AsycudaRefInput({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [d, setD] = React.useState(value)
  React.useEffect(() => setD(value), [value])
  return (
    <Input
      id="asycuda-ref"
      value={d}
      placeholder="e.g. C 123456 2026"
      onChange={(e) => setD(e.target.value)}
      onBlur={() => { if (d.trim() !== value) onCommit(d.trim()) }}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
    />
  )
}

export function OutputPanel({ review, analysis, settings, reference, done, toast, onLog, onDone, importer, createdAt, asycudaRef, onAsycudaRef, onEditField, onRate }: Props) {
  const sheet = analysis.path === 'spreadsheet'
  const { ready, blockers } = analysis.readiness
  const sections = React.useMemo(() => buildCusdec(review, analysis), [review, analysis])
  const rows = React.useMemo(() => buildLineSheet(review), [review])
  const ccy = review.fields.currency?.value ?? ''

  function printNow() {
    const c = analysis.customs
    try {
      printSummary({
        reference, importer, date: formatDate(createdAt), asycudaRef, agentName: settings.agent_name, sections, currency: ccy,
        rows: sheet ? rows : undefined,
        stillToDo: ready ? [] : blockers,
        customs: [
          { label: 'Invoice value', value: formatCents(c.invoice_cents, ccy) },
          { label: `Freight${c.freight_is_notional ? ' (estimated)' : ''}`, value: c.adds_freight ? formatCents(c.freight_cents, ccy) : 'Included in price' },
          { label: `Insurance${c.insurance_is_notional ? ' (estimated)' : ''}`, value: c.adds_insurance ? formatCents(c.insurance_cents, ccy) : 'Included in price' },
          { label: 'Other charges', value: c.other_cents ? formatCents(c.other_cents, ccy) : '—' },
          { label: 'CIF value', value: formatCents(c.cif_cents, ccy) },
          { label: 'Exchange rate', value: review.customs.exchange_rate || 'Not entered' },
          { label: 'CIF value in LKR', value: c.cif_lkr_cents === null ? '—' : formatCents(c.cif_lkr_cents, 'LKR') },
        ],
      })
      onLog('Printed', 'Summary printed or saved as PDF.')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not open the print preview.')
    }
  }

  async function copy(text: string, what: string) {
    toast((await copyText(text)) ? `Copied ${what}` : 'Could not copy. Select the text and copy it yourself.')
  }

  async function exportAs(kind: 'xlsx' | 'csv') {
    try {
      if (kind === 'xlsx') await exportXlsx(review, analysis, reference)
      else exportCsv(review, reference)
      onLog('Exported', `${rows.length} lines as ${kind.toUpperCase()}.`)
      toast(`Downloaded the ${kind === 'xlsx' ? 'Excel' : 'CSV'} file`)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not create the file.')
    }
  }

  return (
    <Card className="overflow-hidden" id="output-panel">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
        <div>
          <h2 className="text-[15px] font-semibold">Ready for ASYCUDA</h2>
          <p className="text-xs text-ink-mute">{sheet ? `Spreadsheet: ${analysis.path_reason}` : 'Laid out by CusDec box number.'}</p>
        </div>
        {ready ? <Badge tone="ok"><CheckCircle2 className="h-3.5 w-3.5" /> Ready</Badge> : <Badge tone="warn">{blockers.length} to do first</Badge>}
      </div>

      {!ready && (
        <div className="border-b border-line bg-warn-soft/60 px-5 py-3.5">
          <p className="text-[13px] font-medium text-warn">Before this is ready:</p>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-[13px] text-ink-2">
            {blockers.map((b, i) => <li key={i}>{b}</li>)}
          </ul>
          <p className="mt-2 text-xs text-ink-mute">You can still copy or export now; amber items are the ones you'll finish yourself.</p>
        </div>
      )}

      {sheet ? (
        <div className="px-5 py-4">
          <div className="scroll-thin max-h-[300px] overflow-auto rounded-lg border border-line">
            <table className="w-full min-w-[560px] text-[13px]">
              <thead className="sticky top-0 bg-canvas text-left text-xs text-ink-mute">
                <tr><th className="px-3 py-2">#</th><th className="py-2">Description</th><th className="py-2">HS code</th><th className="py-2 text-right">Qty</th><th className="py-2">Unit</th><th className="px-3 py-2 text-right">Value ({ccy})</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.line} className="border-t border-line/60">
                    <td className="px-3 py-1.5 text-ink-faint tabular">{r.line}</td>
                    <td className="py-1.5 pr-2">{r.description}</td>
                    <td className={cn('py-1.5 tabular', !r.hs_confirmed && 'text-warn')}>{r.hs_code || '—'}</td>
                    <td className="py-1.5 text-right tabular">{r.quantity ?? '—'}</td>
                    <td className="py-1.5 pl-2">{r.unit}</td>
                    <td className="px-3 py-1.5 text-right tabular">{r.amount === null ? '—' : r.amount.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button variant={settings.export_format === 'xlsx' ? 'default' : 'outline'} onClick={() => void exportAs('xlsx')}><Download className="h-4 w-4" /> Excel (.xlsx)</Button>
            <Button variant={settings.export_format === 'csv' ? 'default' : 'outline'} onClick={() => void exportAs('csv')}><Download className="h-4 w-4" /> CSV</Button>
            <span className="ml-auto text-xs text-ink-mute tabular">{rows.length} lines · CIF {formatCents(analysis.customs.cif_cents, ccy)}</span>
          </div>
        </div>
      ) : (
        <div>
          <div className="flex justify-end border-b border-line/60 px-5 py-2">
            <Button size="sm" variant="subtle" onClick={() => { void copy(cusdecAsText(sections), 'everything'); onLog('Copied', 'All CusDec fields copied.') }}>
              <ClipboardCopy className="h-3.5 w-3.5" /> Copy all
            </Button>
          </div>
          {sections.map((s) => (
            <section key={s.title}>
              <h3 className="bg-canvas/70 px-5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-mute">{s.title}</h3>
              <ul className="divide-y divide-line/60">
                {s.boxes.map((b, i) => (
                  <BoxRow
                    key={`${b.box}-${b.label}-${i}`}
                    b={b}
                    current={b.edit?.kind === 'field' ? review.fields[b.edit.key]?.value ?? '' : b.edit?.kind === 'rate' ? review.customs.exchange_rate : ''}
                    onSave={(v) => (b.edit?.kind === 'field' ? onEditField(b.edit.key, v) : b.edit?.kind === 'rate' ? onRate(v) : undefined)}
                    onCopy={() => void copy(b.value, b.label.toLowerCase())}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      <div className="space-y-3 border-t border-line bg-canvas/60 px-5 py-4">
        <p className="flex gap-2 text-[13px] text-ink-2">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
          We prepare the data only. You create and submit the CusDec in ASYCUDA; Customs returns the assessment and duty.
        </p>

        {/* "Done" means one thing, said plainly: you have keyed this into ASYCUDA. */}
        <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto]">
          <div>
            <label htmlFor="asycuda-ref" className="mb-1.5 block text-[13px] font-medium text-ink-2">
              ASYCUDA registration number <span className="font-normal text-ink-faint">(optional, so you can find this job later)</span>
            </label>
            <AsycudaRefInput value={asycudaRef} onCommit={onAsycudaRef} />
          </div>
          <Button variant="outline" onClick={() => printNow()}><Printer className="h-4 w-4" /> Print or save as PDF</Button>
        </div>

        <div className="flex flex-wrap items-center gap-3 border-t border-line pt-3">
          {done ? (
            <>
              <Badge tone="neutral"><CheckCircle2 className="h-3.5 w-3.5" /> Keyed into ASYCUDA{asycudaRef ? ` · ${asycudaRef}` : ''}</Badge>
              <Button size="sm" variant="ghost" onClick={() => onDone(false)}><RotateCcw className="h-3.5 w-3.5" /> Reopen</Button>
            </>
          ) : (
            <>
              <Button disabled={!ready} onClick={() => onDone(true)} title={ready ? '' : 'Finish the items above first'}>
                <CheckCircle2 className="h-4 w-4" /> I've keyed this into ASYCUDA
              </Button>
              <p className="text-xs text-ink-mute">
                {ready ? 'Marks this shipment finished. It leaves your "Needs checking" list, and you can reopen it any time.' : 'Available once everything above is done.'}
              </p>
            </>
          )}
        </div>
      </div>
    </Card>
  )
}

function BoxRow({ b, current, onSave, onCopy }: { b: CusdecBox; current: string; onSave: (v: string) => void; onCopy: () => void }) {
  const agent = b.status === 'agent'
  const [editing, setEditing] = React.useState(false)
  const [draft, setDraft] = React.useState(current)
  const typed = b.edit?.kind === 'field' || b.edit?.kind === 'rate'
  const start = () => { setDraft(current); setEditing(true) }
  const save = () => { if (draft.trim() !== current) onSave(draft.trim()); setEditing(false) }
  const jump = () => {
    if (b.edit?.kind !== 'goto') return
    document.getElementById(b.edit.target)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  return (
    <li className={cn('group grid grid-cols-[56px_1fr_auto] items-center gap-x-3 px-5 py-2', agent && 'bg-warn-soft/50')}>
      <span className="text-center text-[11px] font-semibold text-ink-faint tabular">{b.box ? `Box ${b.box}` : ''}</span>
      <div className="min-w-0">
        <p className="text-xs text-ink-mute">{b.label}</p>
        {editing ? (
          <Input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setEditing(false) }}
            aria-label={`Edit ${b.label}`}
            className="mt-0.5 h-8"
          />
        ) : (
          <p className={cn('truncate text-sm font-medium tabular', !b.value && 'text-ink-faint')}>{b.value || 'To fill in ASYCUDA'}</p>
        )}
        {b.note && !editing && (
          <p className={cn('text-xs', agent ? 'text-warn' : 'text-ink-faint')}>
            {b.note}
            {/* Boxes that come from Settings link straight there, so nobody has to hunt for it. */}
            {/Settings/.test(b.note) && <> <Link to="/settings" className="font-medium text-accent underline underline-offset-2">Open Settings</Link></>}
          </p>
        )}
      </div>
      <div className="flex items-center gap-1">
        {typed && !editing && (
          <button onClick={start} className="flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-accent hover:bg-accent-soft" aria-label={`${b.value ? 'Edit' : 'Add'} ${b.label}`}>
            <Pencil className="h-3.5 w-3.5" /> {b.value ? 'Edit' : 'Add'}
          </button>
        )}
        {b.edit?.kind === 'goto' && (
          <button onClick={jump} className="flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-accent hover:bg-accent-soft" aria-label={`Go to where ${b.label} is set`}>
            <ArrowDown className="h-3.5 w-3.5" /> Change
          </button>
        )}
        <button
          onClick={onCopy}
          disabled={!b.value}
          className="rounded-md p-1.5 text-ink-faint opacity-0 transition hover:bg-ink/5 hover:text-ink focus:opacity-100 group-hover:opacity-100 disabled:hidden"
          aria-label={`Copy ${b.label}`}
        >
          <ClipboardCopy className="h-4 w-4" />
        </button>
      </div>
    </li>
  )
}
