import * as React from 'react'
import { AlertTriangle, CheckCircle2, ChevronDown, CircleX, PartyPopper } from 'lucide-react'
import { REQUIRED_FIELDS } from '@core/rules.ts'
import { DOC_LABELS, type Issue, type ReviewField, type ReviewState } from '@core/types.ts'
import { Button } from '@/components/ui/button.tsx'
import { Card, Input } from '@/components/ui/primitives.tsx'
import { cn } from '@/lib/utils.ts'

interface Props {
  issues: Issue[]
  review: ReviewState
  onResolve: (id: string, resolved: boolean) => void
  onWaive: (doc: NonNullable<Issue['doc_a']>) => void
  onJump: (field: string) => void
  /** Open the "add a document" dialog (optionally for a specific document type). */
  onAddDoc: (doc: NonNullable<Issue['doc_a']> | null) => void
  /** Fix a value right inside the issue, without hunting for it further down the page. */
  onEdit: (key: string, value: string) => void
  onVerify: (key: string, verified: boolean) => void
}

/** One value to correct or confirm in place: the box, and the one-click "it's right" for a value we were unsure of. */
function FixRow({ f, note, missing, onEdit, onVerify }: { f: ReviewField; note?: string; missing: boolean; onEdit: (v: string) => void; onVerify: () => void }) {
  const [draft, setDraft] = React.useState(f.value)
  React.useEffect(() => setDraft(f.value), [f.value])
  const where = f.source && f.source !== 'agent' && f.source !== 'settings' ? `${DOC_LABELS[f.source]}${f.page ? `, page ${f.page}` : ''}` : ''
  return (
    <div className="grid grid-cols-[130px_1fr_auto] items-start gap-x-3 gap-y-0.5 py-1.5">
      <label htmlFor={`fix-${f.key}`} className="pt-2 text-[13px] text-ink-2">{f.label}</label>
      <div className="min-w-0">
        <Input
          id={`fix-${f.key}`}
          value={draft}
          placeholder={missing ? 'Type it in' : ''}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => { if (draft.trim() !== f.value) onEdit(draft) }}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
          className={cn(missing ? 'border-bad/50 bg-bad-soft/40' : 'border-warn/50 bg-warn-soft/40')}
        />
        {(where || note) && <p className="mt-0.5 text-xs text-ink-mute">{note ?? `Read from ${where}`}</p>}
      </div>
      {!missing && f.value && <Button size="sm" variant="subtle" onClick={onVerify}>It's right</Button>}
    </div>
  )
}

export function IssuesPanel({ issues, review, onResolve, onWaive, onJump, onAddDoc, onEdit, onVerify }: Props) {
  const [showPassed, setShowPassed] = React.useState(false)
  const open = issues.filter((i) => i.severity !== 'green' && i.status === 'open')
  const closed = issues.filter((i) => i.severity !== 'green' && i.status === 'resolved')
  const passed = issues.filter((i) => i.severity === 'green')
  const order = { red: 0, amber: 1, green: 2 }
  open.sort((a, b) => order[a.severity] - order[b.severity])

  return (
    <Card className="overflow-hidden" id="issues-panel">
      <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
        <h2 className="text-[15px] font-semibold">Needs checking</h2>
        <span className="text-xs text-ink-mute">{open.length === 0 ? 'Nothing open' : `${open.length} open`}</span>
      </div>

      {open.length === 0 ? (
        <div className="flex items-center gap-3 px-5 py-5 text-sm text-ink-2">
          <PartyPopper className="h-5 w-5 text-ok" /> Everything we can check looks fine. Finish the customs value and confirm the HS code below.
        </div>
      ) : (
        <ul className="divide-y divide-line">
          {open.map((i) => (
            <li key={i.id} className="flex gap-3 px-5 py-4">
              <span className="mt-0.5 shrink-0">{i.severity === 'red' ? <CircleX className="h-5 w-5 text-bad" /> : <AlertTriangle className="h-5 w-5 text-warn" />}</span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{i.title}</p>
                <p className="mt-0.5 text-[13px] leading-relaxed text-ink-mute">{i.explanation}</p>
                {i.id === 'verify_fields' && (
                  <div className="mt-2 divide-y divide-line/60 rounded-lg border border-line px-3">
                    {Object.values(review.fields).filter((f) => f.state === 'verify').map((f) => (
                      <FixRow key={f.key} f={f} note={review.notes?.[f.key]} missing={false} onEdit={(v) => onEdit(f.key, v)} onVerify={() => onVerify(f.key, true)} />
                    ))}
                  </div>
                )}
                {i.id === 'missing_fields' && (
                  <div className="mt-2 divide-y divide-line/60 rounded-lg border border-line px-3">
                    {REQUIRED_FIELDS.filter((k) => review.fields[k] && review.fields[k].value === '').map((k) => (
                      <FixRow key={k} f={review.fields[k]} missing onEdit={(v) => onEdit(k, v)} onVerify={() => undefined} />
                    ))}
                  </div>
                )}
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {i.kind === 'missing_doc' && i.doc_a && <Button size="sm" onClick={() => onAddDoc(i.doc_a)}>Add it</Button>}
                  {i.kind === 'freight' && <Button size="sm" variant="outline" onClick={() => onAddDoc('freight_proof')}>Add the freight invoice</Button>}
                  {i.field && i.id !== 'verify_fields' && i.id !== 'missing_fields' && <Button size="sm" variant="outline" onClick={() => onJump(i.field as string)}>{i.kind === 'freight' ? 'Enter it myself' : 'Go to it'}</Button>}
                  {i.can_resolve && <Button size="sm" variant="subtle" onClick={() => onResolve(i.id, true)}>I've checked, it's fine</Button>}
                  {i.kind === 'missing_doc' && i.severity === 'amber' && i.doc_a && (
                    <Button size="sm" variant="ghost" onClick={() => onWaive(i.doc_a as NonNullable<Issue['doc_a']>)}>
                      {i.doc_a === 'freight_proof' ? "I'll enter freight myself" : 'Not needed for this one'}
                    </Button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {(passed.length > 0 || closed.length > 0) && (
        <div className="border-t border-line">
          <button onClick={() => setShowPassed((v) => !v)} className="flex w-full items-center justify-between px-5 py-3 text-[13px] text-ink-mute hover:text-ink">
            <span className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-ok" /> {passed.length + closed.length} checks passed or cleared</span>
            <ChevronDown className={cn('h-4 w-4 transition-transform', showPassed && 'rotate-180')} />
          </button>
          {showPassed && (
            <ul className="space-y-2 px-5 pb-4">
              {passed.map((i) => (
                <li key={i.id} className="flex gap-2.5 text-[13px]">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-ok" />
                  <span><span className="font-medium">{i.title}.</span> <span className="text-ink-mute">{i.explanation}</span></span>
                </li>
              ))}
              {closed.map((i) => (
                <li key={i.id} className="flex items-start gap-2.5 text-[13px]">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-ink-faint" />
                  <span className="flex-1"><span className="font-medium">{i.title}.</span> <span className="text-ink-mute">You marked this as checked.</span></span>
                  <button className="text-accent hover:underline" onClick={() => onResolve(i.id, false)}>Reopen</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  )
}
