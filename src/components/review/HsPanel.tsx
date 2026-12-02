import * as React from 'react'
import { BookOpen, CheckCircle2, History, ShieldAlert, Sparkles, TriangleAlert } from 'lucide-react'
import type { Analysis } from '@core/analyse.ts'
import { estimateDuty, ratesLine } from '@core/duty.ts'
import { childLines, digits, formatHs, isTariffLine, lookupControl, lookupScl, lookupTariff, shortDescription } from '@core/hs.ts'
import { formatCents, parseAmount } from '@core/money.ts'
import type { HsChoice, ReferenceData, ReviewState } from '@core/types.ts'
import { Button } from '@/components/ui/button.tsx'
import { Badge, Card, Input } from '@/components/ui/primitives.tsx'
import { useApp } from '@/lib/app.tsx'
import { cn } from '@/lib/utils.ts'

interface Props {
  review: ReviewState
  analysis: Analysis
  refData: ReferenceData
  onHs: (choice: HsChoice | null, what: string) => void
}

const SOURCE_TEXT: Record<HsChoice['source'], string> = {
  commercial_invoice: 'the invoice',
  bill_of_lading: 'the bill of lading',
  permit: 'the permit',
  history: 'your earlier shipments',
  suggestion: 'a suggestion',
  agent: 'you',
}

export function HsPanel({ review, analysis, refData: ref, onHs }: Props) {
  const h = analysis.hs
  const [code, setCode] = React.useState(h.code ?? '')
  const { store } = useApp()
  // Chapter notes are long, so they are fetched only when someone opens them (undefined = not asked for yet).
  const [notes, setNotes] = React.useState<Record<string, string | null>>({})
  const loadNotes = async (chapter: string) => {
    if (notes[chapter] !== undefined) return
    const text = await store.chapterNotes(chapter).catch(() => null)
    setNotes((n) => ({ ...n, [chapter]: text }))
  }
  React.useEffect(() => setCode(h.code ?? ''), [h.code])
  const sheet = analysis.path === 'spreadsheet'
  // Typed, or taken from a document, a code may stop at the heading. It can't be confirmed until an exact line is chosen.
  const lines = h.tariff && !isTariffLine(h.tariff) ? childLines(h.code ?? '', ref.tariff) : []
  const needsExactLine = !!h.tariff && !isTariffLine(h.tariff) && lines.length > 0

  const notInTable = !!code && !h.tariff && digits(code).length >= 4
  const nearby = notInTable
    ? (() => {
        const six = childLines(digits(code).slice(0, 6), ref.tariff)
        return six.length ? six : childLines(digits(code).slice(0, 4), ref.tariff)
      })()
    : []

  const ctl = h.control
  const status = ctl?.status ?? null
  const sheetCodes = [...new Set(review.invoice_lines.map((_, i) => digits(review.line_hs[i]?.code)).filter(Boolean))]
  const sheetControls = sheetCodes.map((c) => ({ code: c, row: lookupControl(c, ref.control_list) })).filter((x) => x.row)

  const net = parseAmount(review.fields.net_weight?.value)
  // Worked out only for a confirmed code (never for a guess), and only on the single-code path.
  const duty = review.hs?.confirmed ? estimateDuty({ cif_lkr_cents: analysis.customs.cif_lkr_cents, hs_code: review.hs.code, net_weight_kg: net, ref }) : null
  const onScl = h.code ? !!lookupScl(h.code, ref.scl) : false

  return (
    <Card className="overflow-hidden" id="hs-panel">
      <div className="border-b border-line px-5 py-3.5">
        <h2 className="text-[15px] font-semibold">HS code and compliance</h2>
        <p className="text-xs text-ink-mute">We suggest; you confirm. The app never classifies goods on its own authority.</p>
      </div>

      <div className="space-y-4 px-5 py-4">
        {sheet ? (
          <>
            <p className="text-[13px] text-ink-2">This shipment has {review.invoice_lines.length} lines and {sheetCodes.length} HS codes, so you confirm a code on each line in the table above.</p>
            {sheetControls.map(({ code: c, row }) => (
              <ControlBanner key={c} status={row!.status} code={c} note={row!.note} />
            ))}
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[180px] flex-1">
                <label htmlFor="hs-code" className="mb-1.5 block text-[13px] font-medium text-ink-2">HS code</label>
                <Input
                  id="hs-code"
                  value={code}
                  placeholder="e.g. 9405.42"
                  onChange={(e) => setCode(e.target.value)}
                  onBlur={() => {
                    if (digits(code) === digits(h.code)) return
                    onHs(digits(code) ? { code: code.trim(), source: 'agent', confirmed: false } : null, 'HS code')
                  }}
                  onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                  className="tabular"
                />
              </div>
              {review.hs?.confirmed ? (
                <Badge tone="ok" className="mb-2"><CheckCircle2 className="h-3.5 w-3.5" /> Confirmed</Badge>
              ) : (
                <Button
                  disabled={!digits(code) || needsExactLine}
                  title={needsExactLine ? 'Pick the exact line below first' : undefined}
                  onClick={() => onHs({ code: code.trim(), source: review.hs?.source ?? 'agent', confirmed: true }, 'HS code confirmed')}
                >
                  Confirm this code
                </Button>
              )}
            </div>

            {h.verify_note && (
              <p className="flex gap-2 rounded-lg bg-warn-soft px-3 py-2 text-[13px] text-warn"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" /> {h.verify_note}</p>
            )}
            {needsExactLine && (
              // A code from a bill of lading is usually only 6 digits. That's a heading with no rates, so pick the exact line.
              <div className="rounded-lg border border-warn-line bg-warn-soft/60 px-3 py-3 text-[13px]">
                <p className="font-medium text-warn">{formatHs(h.tariff!.hs_code)} is a heading, not a tariff line.</p>
                <p className="mt-0.5 text-ink-2">{lines.length} lines sit under it, each with its own duty. Pick the one that matches the goods:</p>
                <ul className="mt-2 max-h-72 space-y-1 overflow-auto scroll-thin">
                  {lines.map((c) => (
                    <li key={c.hs_code}>
                      <button
                        onClick={() => onHs({ code: c.hs_code, source: review.hs?.source ?? 'suggestion', confirmed: false }, 'HS code line chosen')}
                        className="flex w-full items-start gap-3 rounded-lg bg-white px-3 py-2 text-left ring-1 ring-line transition-colors hover:ring-accent"
                      >
                        <span className="w-[84px] shrink-0 font-semibold tabular">{formatHs(c.hs_code)}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-ink-2">{shortDescription(c.description, 110)}</span>
                          <span className="block text-xs tabular text-ink-mute">{ratesLine(c)}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {h.tariff && !needsExactLine && (
              <div className="rounded-lg border border-line bg-canvas/60 px-3 py-2.5 text-[13px]">
                <p className="text-ink-2" title={h.tariff.description}>
                  <span className="font-semibold tabular">{formatHs(h.tariff.hs_code)}</span> · {shortDescription(h.tariff.description, 110)}
                </p>
                <p className="mt-1 font-medium tabular text-ink">{ratesLine(h.tariff)}</p>
                <details className="mt-1">
                  <summary className="cursor-pointer text-xs text-accent">Full tariff wording</summary>
                  <p className="mt-1 text-xs leading-relaxed text-ink-mute">{h.tariff.description}</p>
                </details>
              </div>
            )}
            {notInTable && (
              // A code that matches no line (often a typed ".00" ending) gives no rates, so the duty can't be worked out. Show the real lines nearby.
              <div className="rounded-lg border border-warn-line bg-warn-soft/60 px-3 py-3 text-[13px]">
                <p className="font-medium text-warn">{formatHs(code)} isn't a line in the tariff, so there are no rates to show.</p>
                {nearby.length > 0 ? (
                  <>
                    <p className="mt-0.5 text-ink-2">These lines sit nearby. Pick the one that matches the goods:</p>
                    <ul className="mt-2 max-h-72 space-y-1 overflow-auto scroll-thin">
                      {nearby.map((c) => (
                        <li key={c.hs_code}>
                          <button
                            onClick={() => onHs({ code: c.hs_code, source: review.hs?.source ?? 'suggestion', confirmed: false }, 'HS code line chosen')}
                            className="flex w-full items-start gap-3 rounded-lg bg-white px-3 py-2 text-left ring-1 ring-line transition-colors hover:ring-accent"
                          >
                            <span className="w-[84px] shrink-0 font-semibold tabular">{formatHs(c.hs_code)}</span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-ink-2">{shortDescription(c.description, 110)}</span>
                              <span className="block text-xs tabular text-ink-mute">{ratesLine(c)}</span>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p className="mt-0.5 text-ink-2">Check the code. If it is right, the tariff data may not have it yet, and you will need to work the duty out in ASYCUDA.</p>
                )}
              </div>
            )}

            {h.history && h.history.hs_code && !review.hs?.confirmed && digits(h.history.hs_code) !== digits(h.code) && (() => {
              // The description and rates are on the button itself, so the one tap is an informed one.
              const row = lookupTariff(h.history.hs_code, ref.tariff)
              return (
                <button
                  onClick={() => onHs({ code: h.history!.hs_code, source: 'history', confirmed: true }, 'HS code from history')}
                  className="flex w-full items-start gap-3 rounded-lg border border-accent-ring bg-accent-soft px-3 py-2.5 text-left text-[13px] transition-colors hover:bg-accent-ring/50"
                >
                  <History className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                  <span className="min-w-0 flex-1">
                    <span className="block">You used <b className="tabular">{formatHs(h.history.hs_code)}</b> for this supplier's goods {h.history.times_used} {h.history.times_used === 1 ? 'time' : 'times'} before.</span>
                    {row ? (
                      <>
                        <span className="mt-0.5 block text-ink-2">{shortDescription(row.description, 100)}</span>
                        <span className="block font-medium tabular text-ink">{ratesLine(row)}</span>
                      </>
                    ) : <span className="block text-ink-mute">That code is not in the current tariff. Check it.</span>}
                  </span>
                  <span className="shrink-0 pt-0.5 font-medium text-accent">Confirm it</span>
                </button>
              )
            })()}

            {h.candidates.length > 0 && (
              <div>
                <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-ink-mute"><Sparkles className="h-3.5 w-3.5" /> Suggestions from the description</p>
                <ul className="space-y-1">
                  {h.candidates.map((c) => (
                    <li key={c.hs_code}>
                      <button
                        onClick={() => onHs({ code: c.hs_code, source: 'suggestion', confirmed: false }, 'HS code chosen')}
                        className={cn('flex w-full items-center gap-3 rounded-lg px-3 py-1.5 text-left text-[13px] transition-colors hover:bg-ink/5', digits(c.hs_code) === digits(h.code) && 'bg-ink/5')}
                      >
                        <span className="w-[80px] shrink-0 font-medium tabular">{formatHs(c.hs_code)}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-ink-2" title={c.description}>{shortDescription(c.description)}</span>
                          <span className="block truncate text-xs tabular text-ink-mute">{ratesLine(lookupTariff(c.hs_code, ref.tariff))}{c.for_line ? ` · for “${c.for_line}”` : ''}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {status && h.code && <ControlBanner status={status} code={h.code} note={ctl?.note ?? null} />}
          </>
        )}

        {h.chapter && (
          <div className="flex gap-2 text-[13px] text-ink-mute">
            <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-ink-faint" />
            <div className="min-w-0">
              <p>{h.chapter.title}{ref.is_sample && ' (Chapter titles only. Full chapter notes come with the Tariff Guide import.)'}</p>
              {!ref.is_sample && (
                <details className="mt-1" onToggle={(e) => { if ((e.currentTarget as HTMLDetailsElement).open) void loadNotes(h.chapter!.chapter) }}>
                  <summary className="cursor-pointer font-medium text-accent">Chapter notes</summary>
                  <pre className="scroll-thin mt-1.5 max-h-56 overflow-auto whitespace-pre-wrap rounded-lg bg-canvas px-3 py-2 font-sans text-xs leading-relaxed text-ink-2">
                    {notes[h.chapter.chapter] === undefined ? 'Loading…' : notes[h.chapter.chapter] ?? 'No notes for this chapter.'}
                  </pre>
                </details>
              )}
            </div>
          </div>
        )}
      </div>

      {!sheet && (
        <div className="border-t border-line bg-canvas/60 px-5 py-3.5">
          {/* Shown as soon as the code is confirmed: this is the number importers ask for. The breakdown is one click away. */}
          {!duty ? (
            <p className="text-[13px] text-ink-mute">Confirm the HS code to see the estimated duties and taxes.</p>
          ) : !duty.available ? (
            <p className="text-[13px] text-ink-mute"><span className="font-medium text-ink-2">Estimated duties and taxes:</span> {duty.reason}</p>
          ) : (
            <div>
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-[13px] font-semibold">Estimated duties and taxes</p>
                <p className="text-lg font-semibold tabular">{formatCents(duty.total_cents, 'LKR')}</p>
              </div>
              <details className="mt-1">
                <summary className="cursor-pointer text-xs text-accent">How it's worked out</summary>
                <table className="mt-2 w-full text-[13px]">
                  <tbody>
                    {duty.lines.map((l) => (
                      <tr key={l.label}>
                        <td className="py-0.5 font-medium">{l.label}</td>
                        <td className="py-0.5 text-ink-mute">{l.basis}</td>
                        <td className="py-0.5 text-right tabular">{formatCents(l.cents, 'LKR')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
              {duty.mode === 'scl' && onScl && <p className="mt-1.5 text-xs text-ink-mute">This code is on the SCL list, so the per-kg SCL rate is used.</p>}
              {duty.reason && duty.mode !== 'scl' && <p className="mt-1.5 text-xs text-warn">{duty.reason}</p>}
              {duty.sample_rates && <p className="mt-1.5 text-xs font-medium text-warn">These use sample placeholder rates, not the Tariff Guide.</p>}
              <p className="mt-1.5 text-xs text-ink-mute">An estimate only. ASYCUDA's assessment is the real charge.</p>
            </div>
          )}
        </div>
      )}
    </Card>
  )
}

function ControlBanner({ status, code, note }: { status: string; code: string; note: string | null }) {
  const bad = status === 'banned'
  const label = status === 'banned' ? 'Banned' : status === 'quarantine' ? 'Quarantine control' : status === 'restricted' ? 'Licence control suspended (SL)' : 'Licence needed'
  return (
    <div className={cn('flex gap-2.5 rounded-lg px-3 py-2.5 text-[13px]', bad ? 'bg-bad-soft text-bad' : status === 'restricted' ? 'bg-canvas text-ink-2' : 'bg-warn-soft text-warn')}>
      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
      <div>
        <p className="font-medium">{label}: {formatHs(code)} is on the Import Control List.</p>
        {note && <p className="mt-0.5 opacity-90">{note}</p>}
      </div>
    </div>
  )
}
