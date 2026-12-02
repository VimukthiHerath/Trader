import * as React from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, ChevronDown, FilePlus2, FileSearch, History as HistoryIcon, MoreHorizontal, RotateCcw, ScanText, Sparkles, Trash2, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button.tsx'
import { analyse } from '@core/analyse.ts'
import { countDifferences } from '@core/compare.ts'
import { ComparePanel } from '@/components/review/ComparePanel.tsx'
import { editField, setVerified } from '@core/build.ts'
import { digits } from '@core/hs.ts'
import type { CustomsInputs, DocType, HsChoice, InvoiceLine, ReviewState } from '@core/types.ts'
import { Badge, Card, Spinner } from '@/components/ui/primitives.tsx'
import { DocViewer } from '@/components/DocViewer.tsx'
import { CustomsPanel } from '@/components/review/CustomsPanel.tsx'
import { FieldsPanel } from '@/components/review/FieldsPanel.tsx'
import { HsPanel } from '@/components/review/HsPanel.tsx'
import { IssuesPanel } from '@/components/review/IssuesPanel.tsx'
import { OutputPanel } from '@/components/review/OutputPanel.tsx'
import { useApp } from '@/lib/app.tsx'
import { addDocuments, persist, readAgain, readMore, rebuildFromSaved, unreadDocs } from '@/lib/flow.ts'
import { ConfirmDialog } from '@/components/ConfirmDialog.tsx'
import { STATUS_LABEL } from '@/lib/shipment.ts'
import type { ShipmentRecord, UploadItem } from '@/lib/types.ts'
import { AddDocuments } from '@/components/AddDocuments.tsx'
import { formatDate } from '@/lib/utils.ts'

export function ReviewPage() {
  const { id } = useParams()
  const nav = useNavigate()
  const { store, ref, history, settings, toast, refreshHistory } = useApp()
  const [rec, setRec] = React.useState<ShipmentRecord | null>(null)
  const [activeDoc, setActiveDoc] = React.useState<string | null>(null)
  const [showAudit, setShowAudit] = React.useState(false)
  const [showDocs, setShowDocs] = React.useState(true)
  const [showAllValues, setShowAllValues] = React.useState(false)
  const [view, setView] = React.useState<'review' | 'compare'>('review')
  const [adding, setAdding] = React.useState<{ wanted: DocType | null } | null>(null)
  const [addBusy, setAddBusy] = React.useState(false)
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const [confirm, setConfirm] = React.useState<'again' | 'rebuild' | 'delete' | null>(null)
  const [actionBusy, setActionBusy] = React.useState(false)
  const latest = React.useRef<ShipmentRecord | null>(null)
  const timer = React.useRef<number | undefined>(undefined)
  // True only while the agent has an edit that has not been saved yet. Nothing is ever written otherwise.
  const dirty = React.useRef(false)

  React.useEffect(() => {
    if (!id) return
    let off = false
    store.get(id).then((r) => {
      if (off) return
      if (!r) return nav('/', { replace: true })
      if (!r.review || r.stage !== 'review') return nav(`/shipments/${id}/reading`, { replace: true })
      latest.current = r
      setRec(r)
      setActiveDoc(r.docs[0]?.id ?? null)
    }).catch((e) => { if (!off) { setLoadError(e instanceof Error ? e.message : 'Could not load this shipment.'); toast(e instanceof Error ? e.message : 'Could not load this shipment.') } })
    return () => { off = true }
  }, [id, store, nav, toast])

  // Save shortly after the last edit, so typing never waits on the network.
  const flush = React.useCallback(async () => {
    const cur = latest.current
    if (!cur?.review || !ref || !dirty.current) return
    try {
      dirty.current = false
      const saved = await persist(store, cur, cur.review, ref, history)
      latest.current = { ...(latest.current as ShipmentRecord), status: saved.status, goods: saved.goods, reference: saved.reference }
      setRec((c) => (c ? { ...c, status: saved.status, goods: saved.goods, reference: saved.reference } : c))
    } catch (e) {
      dirty.current = true // still unsaved: try again on the next edit or when leaving
      toast(e instanceof Error ? `Couldn't save: ${e.message}` : "Couldn't save your last change.")
    }
  }, [store, ref, history, toast])

  // Save any pending edit when leaving the screen.
  const flushRef = React.useRef(flush)
  flushRef.current = flush
  React.useEffect(() => () => { window.clearTimeout(timer.current); void flushRef.current() }, [])

  const log = React.useCallback((action: string, detail: string) => {
    const cur = latest.current
    if (!cur) return
    const entry = { at: new Date().toISOString(), who: 'You', action, detail }
    latest.current = { ...cur, audit: [...cur.audit, entry] }
    setRec(latest.current)
    void store.addAudit(cur, action, detail).catch(() => undefined)
  }, [store])

  const change = React.useCallback((mut: (r: ReviewState) => ReviewState, audit?: [string, string]) => {
    const cur = latest.current
    if (!cur?.review) return
    const next = { ...cur, review: mut(cur.review) }
    latest.current = next
    dirty.current = true
    setRec(next)
    if (audit) log(audit[0], audit[1])
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void flush(), 350)
  }, [flush, log])

  const analysis = React.useMemo(
    () => (rec?.review && ref ? analyse({ review: rec.review, extracted: rec.extracted, docs: rec.docs, ref, history, read: true }) : null),
    [rec?.review, rec?.extracted, rec?.docs, ref, history],
  )

  if (loadError) {
    return (
      <div className="mx-auto max-w-lg py-20 text-center">
        <h1 className="text-xl font-semibold">We couldn't open this shipment</h1>
        <p className="mt-2 text-sm text-ink-mute">{loadError}</p>
        <div className="mt-5 flex justify-center gap-2">
          <Button onClick={() => window.location.reload()}>Try again</Button>
          <Button variant="outline" asChild><Link to="/">Back to shipments</Link></Button>
        </div>
      </div>
    )
  }
  if (!rec || !rec.review || !analysis || !ref) {
    return <div className="flex justify-center py-24"><Spinner className="h-5 w-5" /></div>
  }
  const unread = unreadDocs(rec)
  // Safety net: documents were read but every value is blank, so something went wrong earlier. Offer a one-click rebuild.
  const looksWiped = rec.extracted.length > 0 && !Object.values(rec.review.fields).some((f) => f.value && f.source !== 'agent' && f.source !== 'settings')
  const review = rec.review
  const currency = review.fields.currency?.value ?? ''
  const supplier = review.fields.exporter_name?.value ?? ''

  const jump = (field: string) => {
    const plainValue = field !== 'hs' && field !== 'freight'
    if (plainValue) setShowAllValues(true) // the value's box only exists in the full form, so open it first
    window.setTimeout(() => {
      const target = field === 'hs' ? '#hs-panel' : field === 'freight' ? '#customs-panel' : `#field-${field}`
      document.querySelector(target)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      window.setTimeout(() => {
        const input = field === 'freight' ? document.getElementById('freight') : field === 'hs' ? document.getElementById('hs-code') : document.getElementById(`in-${field}`)
        input?.focus()
      }, 350)
    }, plainValue ? 120 : 0)
  }

  const goTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  const setHs = (choice: HsChoice | null, what: string) => {
    change((r) => ({ ...r, hs: choice }), [what, choice ? `${choice.code} (${choice.source}${choice.confirmed ? ', confirmed' : ''})` : 'Cleared'])
    if (choice?.confirmed) {
      void store.recordHs(supplier, review.fields.goods_description?.value ?? '', choice.code).then(() => refreshHistory())
    }
  }

  const setLineHs = (i: number, code: string) =>
    change((r) => {
      const map = { ...r.line_hs }
      if (digits(code)) map[i] = { code: code.trim(), source: 'agent', confirmed: false }
      else delete map[i]
      return { ...r, line_hs: map }
    })

  const confirmLine = (i: number | 'all', v: boolean) => {
    change((r) => {
      const map = { ...r.line_hs }
      const idx = i === 'all' ? Object.keys(map).map(Number) : [i]
      for (const k of idx) if (map[k]) map[k] = { ...map[k], confirmed: v }
      return { ...r, line_hs: map }
    }, ['HS codes confirmed', i === 'all' ? 'All lines' : `Line ${i + 1}`])
    if (v) {
      const idx = i === 'all' ? Object.keys(review.line_hs).map(Number) : [i]
      for (const k of idx) {
        const code = review.line_hs[k]?.code
        if (code) void store.recordHs(supplier, review.invoice_lines[k]?.description ?? '', code)
      }
      void refreshHistory()
    }
  }

  const doAdd = async (items: UploadItem[]) => {
    window.clearTimeout(timer.current)
    await flush() // save any edit still waiting, so the merge starts from the latest state
    const cur = latest.current
    if (!cur || !ref) return
    setAddBusy(true)
    try {
      const { rec: next, warnings } = await addDocuments(store, cur, items, settings, ref, history)
      latest.current = next
      dirty.current = false
      setRec(next)
      setActiveDoc(items[0].id)
      setAdding(null)
      toast(warnings.length ? `Added, but not all of it could be read: ${warnings[0]}` : items.length > 1 ? 'Documents added and read' : 'Document added and read')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not add the document.')
    } finally {
      setAddBusy(false)
    }
  }

  const swapIn = (next: ShipmentRecord) => {
    latest.current = next
    dirty.current = false
    setRec(next)
    setActiveDoc(next.docs[0]?.id ?? null)
  }

  const runAction = async (kind: 'again' | 'rebuild' | 'delete' | 'retry') => {
    const cur = latest.current
    if (!cur || !ref) return
    window.clearTimeout(timer.current)
    dirty.current = false // these actions replace the working copy; an unsaved edit is deliberately dropped
    setActionBusy(true)
    try {
      if (kind === 'delete') {
        await store.remove(cur.id)
        toast('Shipment deleted')
        nav('/', { replace: true })
        return
      }
      if (kind === 'retry') {
        const { rec: next, warnings } = await readMore(store, cur, [], unreadDocs(cur).map((d) => d.id), settings, ref, history)
        swapIn(next)
        toast(warnings.length ? `Still could not read: ${warnings[0]}` : 'Read the missing documents')
      } else if (kind === 'rebuild') {
        swapIn(await rebuildFromSaved(store, cur, settings, ref, history))
        toast('Rebuilt from the saved readings')
      } else {
        swapIn(await readAgain(store, cur, settings, ref, history))
        toast('Documents read again')
      }
      setConfirm(null)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'That did not work.')
    } finally {
      setActionBusy(false)
    }
  }

  const setDone = async (done: boolean) => {
    window.clearTimeout(timer.current)
    await flush() // the server checks what is saved, so save any edit still waiting first
    const cur = latest.current
    if (!cur) return
    try {
      if (store.verifyOnServer) {
        // Live: the SERVER decides. It re-runs every check and only says "done" if everything passes.
        const v = await store.verifyOnServer(cur.id, done ? 'done' : 'reopen')
        const status = v.status as ShipmentRecord['status']
        latest.current = { ...cur, status }
        setRec(latest.current)
        if (done && status !== 'done') {
          toast('The server found something still open, so this is not marked done yet.')
          return
        }
      } else {
        // Demo Mode has no server: the browser's own checks decide.
        latest.current = { ...cur, status: done ? 'done' : analysis.readiness.ready ? 'ready' : 'needs_checking' }
        setRec(latest.current)
        await store.save(latest.current, analysis.issues)
      }
      // Record exactly which Customs data the figures came from, so a later update never changes the story.
      const used = ref?.is_sample ? 'sample reference data' : (ref?.versions ?? []).filter((v) => v.kind !== 'chapter_notes').map((v) => v.label).join('; ')
      log(done ? 'Marked as done' : 'Reopened', done ? `Prepared data ready to key into ASYCUDA. Reference data used: ${used || 'unknown'}.` : '')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save.')
    }
  }

  return (
    <div className="rise pb-16">
      {adding &&<AddDocuments wanted={adding.wanted} demo={store.kind === 'demo' || rec.demo_reading} importer={rec.importer} busy={addBusy} onAdd={(items) => void doAdd(items)} onClose={() => !addBusy && setAdding(null)} />}
      <Link to="/" className="mb-4 inline-flex items-center gap-1.5 text-sm text-ink-mute transition-colors hover:text-ink"><ArrowLeft className="h-4 w-4" /> Shipments</Link>

      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold tabular">{rec.reference || 'New shipment'}</h1>
            <Badge tone={rec.status === 'ready' ? 'ok' : rec.status === 'done' ? 'neutral' : 'warn'}>{STATUS_LABEL[rec.status]}</Badge>
          </div>
          <p className="mt-1 text-sm text-ink-mute">{rec.importer} · {rec.goods || 'Goods not read'} · {formatDate(rec.created_at)}{review.asycuda_ref ? ` · ASYCUDA ${review.asycuda_ref}` : ''}</p>
        </div>
        <div className="flex items-center gap-1">
          <Button variant="outline" size="sm" onClick={() => setAdding({ wanted: null })}><FilePlus2 className="h-4 w-4" /> Add a document</Button>
          <details className="relative">
            <summary className="flex h-8 w-8 cursor-pointer list-none items-center justify-center rounded-lg text-ink-2 hover:bg-ink/5" aria-label="More actions"><MoreHorizontal className="h-4 w-4" /></summary>
            <div className="absolute right-0 z-20 mt-1 w-64 rounded-xl border border-line bg-white p-1 text-sm shadow-pop">
              <button className="flex w-full items-start gap-2 rounded-lg px-3 py-2 text-left hover:bg-ink/5" onClick={(e) => { (e.currentTarget.closest('details') as HTMLDetailsElement).open = false; setConfirm('rebuild') }}>
                <RotateCcw className="mt-0.5 h-4 w-4 text-ink-faint" /><span>Rebuild from the saved readings<span className="block text-xs text-ink-mute">Free. Discards your edits.</span></span>
              </button>
              <button className="flex w-full items-start gap-2 rounded-lg px-3 py-2 text-left hover:bg-ink/5" onClick={(e) => { (e.currentTarget.closest('details') as HTMLDetailsElement).open = false; setConfirm('again') }}>
                <ScanText className="mt-0.5 h-4 w-4 text-ink-faint" /><span>Read the documents again<span className="block text-xs text-ink-mute">Uses the reader again. Discards your edits.</span></span>
              </button>
              <button className="flex w-full items-start gap-2 rounded-lg px-3 py-2 text-left text-bad hover:bg-bad-soft" onClick={(e) => { (e.currentTarget.closest('details') as HTMLDetailsElement).open = false; setConfirm('delete') }}>
                <Trash2 className="mt-0.5 h-4 w-4" /><span>Delete this shipment</span>
              </button>
            </div>
          </details>
          <button onClick={() => setShowDocs((v) => !v)} className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm text-ink-2 hover:bg-ink/5 lg:hidden">
            <FileSearch className="h-4 w-4" /> {showDocs ? 'Hide' : 'Show'} documents
          </button>
        </div>
      </div>

      {confirm && (
        <ConfirmDialog
          title={confirm === 'delete' ? 'Delete this shipment?' : confirm === 'again' ? 'Read the documents again?' : 'Rebuild from the saved readings?'}
          body={
            confirm === 'delete'
              ? 'The shipment, its values and the original files will be removed for good. This cannot be undone.'
              : confirm === 'again'
                ? 'Every document is read again and the review is rebuilt. Anything you edited, verified or confirmed on this shipment is lost.'
                : 'The review is rebuilt from what was already read. No new reading is needed. Anything you edited, verified or confirmed on this shipment is lost.'
          }
          confirmLabel={confirm === 'delete' ? 'Delete it' : confirm === 'again' ? 'Read again' : 'Rebuild'}
          danger={confirm === 'delete'}
          busy={actionBusy}
          onConfirm={() => void runAction(confirm)}
          onCancel={() => !actionBusy && setConfirm(null)}
        />
      )}

      {looksWiped && (
        <div className="mb-5 flex flex-wrap items-center gap-3 rounded-xl border border-bad-line bg-bad-soft px-4 py-3 text-[13px] text-bad">
          <TriangleAlert className="h-4 w-4 shrink-0" />
          <p className="min-w-0 flex-1"><b>The saved values for this shipment are empty,</b> although its documents were read. They can be rebuilt from the saved readings, with no new reading needed.</p>
          <Button size="sm" onClick={() => void runAction('rebuild')} disabled={actionBusy}>Rebuild now</Button>
        </div>
      )}

      {unread.length > 0 && !looksWiped && (
        <div className="mb-5 flex flex-wrap items-center gap-3 rounded-xl border border-warn-line bg-warn-soft px-4 py-3 text-[13px] text-warn">
          <TriangleAlert className="h-4 w-4 shrink-0" />
          <p className="min-w-0 flex-1"><b>{unread.length === 1 ? 'One document has' : `${unread.length} documents have`} not been read:</b> {unread.map((d) => d.name).join(', ')}. Nothing from {unread.length === 1 ? 'it' : 'them'} is in the values below.</p>
          <Button size="sm" variant="outline" className="bg-white" onClick={() => void runAction('retry')} disabled={actionBusy}>
            {actionBusy ? <Spinner /> : 'Try reading again'}
          </Button>
        </div>
      )}

      {rec.demo_reading && (
        <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-warn-line bg-warn-soft px-4 py-3 text-[13px] text-warn">
          <Sparkles className="mt-0.5 h-4 w-4 shrink-0" />
          <p><b>Demo reading.</b> The values below are invented sample data for the document types you added. No document was read by AI. The checks, customs value and output are the real calculations.</p>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className={showDocs ? 'block' : 'hidden lg:block'}>
          <div className="lg:sticky lg:top-20 lg:h-[calc(100vh-6.5rem)]">
            <DocViewer rec={rec} store={store} activeId={activeDoc} onActive={setActiveDoc} />
          </div>
        </div>

        <div className="space-y-5">
          {/* Two views of the same shipment: the full review, or just the three documents set against each other. */}
          <div className="inline-flex rounded-lg bg-ink/5 p-0.5 text-sm" role="tablist">
            {([['review', 'Review'], ['compare', `Compare documents${countDifferences(analysis.comparison) ? ` · ${countDifferences(analysis.comparison)}` : ''}`]] as const).map(([k, label]) => (
              <button
                key={k}
                role="tab"
                aria-selected={view === k}
                onClick={() => setView(k)}
                className={`rounded-md px-3.5 py-1.5 font-medium transition-colors ${view === k ? 'bg-white text-ink shadow-card' : 'text-ink-mute hover:text-ink'}`}
              >
                {label}
              </button>
            ))}
          </div>

          {view === 'compare' && <ComparePanel rows={analysis.comparison} docs={rec.docs} />}

          {view === 'review' && <>
          <IssuesPanel
            issues={analysis.issues}
            review={review}
            onJump={jump}
            onEdit={(k, v) => change((r) => editField(r, k, v), ['Edited field', `${review.fields[k]?.label}: ${v || 'cleared'}`])}
            onVerify={(k, v) => change((r) => setVerified(r, k, v), [v ? 'Verified' : 'Unverified', review.fields[k]?.label ?? k])}
            onAddDoc={(d) => setAdding({ wanted: d })}
            onResolve={(iid, resolved) =>
              change((r) => ({ ...r, resolved_issues: resolved ? [...new Set([...r.resolved_issues, iid])] : r.resolved_issues.filter((x) => x !== iid) }), [resolved ? 'Marked checked' : 'Reopened check', iid])
            }
            onWaive={(doc: DocType) =>
              change((r) => ({ ...r, waivers: [...r.waivers.filter((w) => w.doc !== doc), { doc, reason: 'Agent will handle without it', at: new Date().toISOString() }] }), ['Document not needed', doc])
            }
          />

          <FieldsPanel
            review={review}
            analysis={analysis}
            currency={currency}
            expanded={showAllValues}
            onExpand={setShowAllValues}
            onEdit={(k, v) => change((r) => editField(r, k, v), ['Edited field', `${review.fields[k]?.label}: ${v || 'cleared'}`])}
            onVerify={(k, v) => change((r) => setVerified(r, k, v), [v ? 'Verified' : 'Unverified', review.fields[k]?.label ?? k])}
            onLines={(lines: InvoiceLine[]) => change((r) => ({ ...r, invoice_lines: lines }), ['Edited invoice lines', `${lines.length} lines`])}
            onLineHs={setLineHs}
            onConfirmLineHs={confirmLine}
          />

          <CustomsPanel
            review={review}
            analysis={analysis}
            currency={currency}
            claimsPreference={review.claims_preference}
            onPreference={(v) => change((r) => ({ ...r, claims_preference: v }), ['Preferential rate', v ? 'Claiming a preferential rate' : 'Not claiming a preferential rate'])}
            onChange={(patch: Partial<CustomsInputs>, what) => change((r) => ({ ...r, customs: { ...r.customs, ...patch } }), ['Customs value', `${what} updated`])}
          />

          <HsPanel review={review} analysis={analysis} refData={ref} onHs={setHs} />

          <OutputPanel
            review={review}
            analysis={analysis}
            settings={settings}
            reference={rec.reference}
            done={rec.status === 'done'}
            toast={toast}
            onLog={log}
            onDone={(d) => void setDone(d)}
            importer={rec.importer}
            createdAt={rec.created_at}
            asycudaRef={review.asycuda_ref ?? ''}
            onAsycudaRef={(v) => change((r) => ({ ...r, asycuda_ref: v }), ['ASYCUDA registration number', v || 'cleared'])}
            onEditField={(k, v) => change((r) => editField(r, k, v), ['Edited field', `${review.fields[k]?.label}: ${v || 'cleared'}`])}
            onRate={(v) => change((r) => ({ ...r, customs: { ...r.customs, exchange_rate: v } }), ['Customs value', 'Exchange rate updated'])}
          />

          <Card className="overflow-hidden">
            <button onClick={() => setShowAudit((v) => !v)} className="flex w-full items-center justify-between px-5 py-3.5 text-left">
              <span className="flex items-center gap-2 text-[15px] font-semibold"><HistoryIcon className="h-4 w-4 text-ink-faint" /> History</span>
              <span className="flex items-center gap-2 text-xs text-ink-mute">{rec.audit.length} entries <ChevronDown className={`h-4 w-4 transition-transform ${showAudit ? 'rotate-180' : ''}`} /></span>
            </button>
            {showAudit && (
              <ul className="max-h-72 divide-y divide-line/60 overflow-auto border-t border-line text-[13px]">
                {[...rec.audit].reverse().map((a, i) => (
                  <li key={i} className="flex gap-3 px-5 py-2">
                    <span className="w-[120px] shrink-0 text-xs text-ink-faint tabular">{new Date(a.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                    <span><span className="font-medium">{a.action}</span>{a.detail && <span className="text-ink-mute"> · {a.detail}</span>}</span>
                  </li>
                ))}
                {rec.audit.length === 0 && <li className="px-5 py-3 text-ink-mute">Nothing yet.</li>}
              </ul>
            )}
          </Card>
          </>}
        </div>
      </div>

      {/* Always in reach: what is left, and the two places an agent goes next. No scrolling to find them. */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-3 px-5 py-2.5">
          <p className="min-w-0 truncate text-sm" aria-live="polite">
            {view === 'compare' ? (
              // Comparing is its own job: it doesn't care about the payment advice, HS code or exchange rate.
              countDifferences(analysis.comparison) === 0
                ? <span className="font-medium text-ok">The documents agree</span>
                : <span className="font-medium text-ink">{countDifferences(analysis.comparison)} {countDifferences(analysis.comparison) === 1 ? 'difference' : 'differences'} between the documents</span>
            ) : analysis.readiness.ready ? (
              <span className="font-medium text-ok">Ready for ASYCUDA</span>
            ) : (
              <>
                <span className="font-medium text-ink">{analysis.readiness.blockers.length} {analysis.readiness.blockers.length === 1 ? 'thing' : 'things'} left</span>
                <span className="text-ink-mute"> · next: {analysis.readiness.blockers[0]}</span>
              </>
            )}
          </p>
          <div className="flex items-center gap-2">
            {view === 'compare' ? (
              <Button size="sm" onClick={() => { setView('review'); window.scrollTo({ top: 0 }) }}>Back to review</Button>
            ) : (
              <>
                {!analysis.readiness.ready && <Button size="sm" variant="outline" onClick={() => goTo('issues-panel')}>Next thing to check</Button>}
                <Button size="sm" onClick={() => goTo('output-panel')}>{rec.status === 'done' ? 'Show the fields' : 'Go to ASYCUDA fields'}</Button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
