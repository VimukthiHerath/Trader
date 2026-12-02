import * as React from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, FileText, Sparkles, Trash2, UploadCloud } from 'lucide-react'
import { checkGate, gateBlocksStart } from '@core/gate.ts'
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_MB } from '@core/rules.ts'
import { DOC_LABELS, type DocType } from '@core/types.ts'
import { Button } from '@/components/ui/button.tsx'
import { Badge, Card, Input, Label, Select, Spinner } from '@/components/ui/primitives.tsx'
import { GatePanel } from '@/components/GatePanel.tsx'
import { SCENARIOS, suggestTypeFromName } from '@/data/demo.ts'
import { useApp } from '@/lib/app.tsx'
import { newRecord } from '@/lib/flow.ts'
import type { ShipmentRecord, UploadItem } from '@/lib/types.ts'
import { cn } from '@/lib/utils.ts'

const ACCEPT = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png'
const TYPES = Object.keys(DOC_LABELS) as DocType[]

export function NewShipmentPage() {
  const { store, live, toast } = useApp()
  const nav = useNavigate()
  const [importer, setImporter] = React.useState('')
  const [reference, setReference] = React.useState('')
  const [items, setItems] = React.useState<UploadItem[]>([])
  const [drag, setDrag] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [scenario, setScenario] = React.useState<'simple' | 'complex'>('simple')
  // Importers done before: typing a name offers them, so repeat clients are two keystrokes, not a full retype.
  const [known, setKnown] = React.useState<{ name: string; tin: string }[]>([])
  // Document types we're confident about show as plain text with a "Change" link; the dropdown is for the exceptions.
  const [changing, setChanging] = React.useState<Set<string>>(new Set())
  React.useEffect(() => { void store.importers().then(setKnown).catch(() => undefined) }, [store])
  const draft = React.useRef<ShipmentRecord | null>(null)
  const input = React.useRef<HTMLInputElement>(null)

  const gate = checkGate(items.map((i) => ({ id: i.id, type: i.type, name: i.name })), {
    read: false, incoterm: null, payment_terms: null, control_status: null, claims_preference: false, waivers: [],
  })
  const stops = gateBlocksStart(gate)
  const canStart = items.length > 0 && stops.length === 0 && importer.trim().length > 1 && !busy

  async function addFiles(list: FileList | File[]) {
    const typed = Array.from(list).filter((f) => /\.(pdf|jpe?g|png)$/i.test(f.name) || /^(application\/pdf|image\/(jpeg|png))$/.test(f.type))
    const files = typed.filter((f) => f.size <= MAX_UPLOAD_BYTES)
    if (typed.length < list.length) toast('Only PDF, JPG and PNG files are accepted. Others were skipped.')
    else if (files.length < typed.length) toast(`Files over ${MAX_UPLOAD_MB} MB were skipped. Reduce or split them.`)
    if (!files.length) return
    const fresh: UploadItem[] = files.map((file) => {
      const t = suggestTypeFromName(file.name)
      return { id: crypto.randomUUID(), name: file.name, type: t, suggested_type: t, file }
    })
    setItems((cur) => [...cur, ...fresh])
    if (live) {
      // Live mode: upload the originals now so the AI can suggest each document's type.
      try {
        if (!draft.current) {
          draft.current = newRecord(importer.trim() || 'New shipment')
          await store.save(draft.current)
        }
        const rec = draft.current
        rec.docs = [...rec.docs, ...fresh.map((i) => ({ id: i.id, type: i.type, name: i.name, suggested_type: i.suggested_type }))]
        await store.save(rec)
        await store.attachFiles(rec, fresh)
        const types = await store.classify(rec, fresh)
        setItems((cur) => cur.map((it) => {
          const k = fresh.findIndex((f) => f.id === it.id)
          // Only replace the guess if the agent hasn't already changed it.
          return k >= 0 && it.type === it.suggested_type ? { ...it, type: types[k], suggested_type: types[k] } : it
        }))
      } catch (e) {
        toast(e instanceof Error ? `Upload problem: ${e.message}` : 'Upload problem.')
      }
    }
  }

  function loadSample(id: 'simple' | 'complex') {
    const s = SCENARIOS.find((x) => x.id === id)!
    setScenario(id)
    setImporter(s.importer)
    setItems(s.files.map((f) => ({ id: crypto.randomUUID(), name: f.name, type: f.type, suggested_type: f.type })))
  }

  async function start() {
    setBusy(true)
    try {
      const base = draft.current ?? newRecord(importer.trim())
      const rec: ShipmentRecord = {
        ...base,
        importer: importer.trim(),
        reference: reference.trim(),
        docs: items.map((i) => ({ id: i.id, type: i.type, name: i.name, suggested_type: i.suggested_type, file_path: base.docs.find((d) => d.id === i.id)?.file_path })),
        stage: 'reading',
      }
      await store.save(rec)
      if (!live) await store.attachFiles(rec, items)
      await store.addAudit(rec, 'Started shipment', `${items.length} documents added.`)
      nav(`/shipments/${rec.id}/reading?sample=${scenario}`)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not start.')
      setBusy(false)
    }
  }

  return (
    <div className="rise mx-auto max-w-5xl">
      <h1 className="text-2xl font-semibold">New shipment</h1>
      <p className="mt-1 text-sm text-ink-mute">Add the documents. We'll tell you straight away if anything the CusDec needs is missing.</p>

      {!live && (
        <div className="mt-5 flex flex-wrap items-center gap-2 rounded-xl border border-warn-line bg-warn-soft px-4 py-3 text-[13px] text-warn">
          <Sparkles className="h-4 w-4" />
          <span className="font-medium">Demo mode.</span>
          <span>Your files are not read. Reading uses sample data for the document types you add.</span>
          <span className="ml-auto flex gap-2">
            {SCENARIOS.map((s) => (
              <Button key={s.id} size="sm" variant="outline" className="bg-white" onClick={() => loadSample(s.id)}>Use the {s.id === 'simple' ? 'simple' : 'multi-part'} sample</Button>
            ))}
          </span>
        </div>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-5">
          <Card className="p-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="importer">Importer</Label>
                <Input id="importer" list="importers-list" placeholder="Company name on the CusDec" value={importer} onChange={(e) => setImporter(e.target.value)} autoFocus autoComplete="off" />
                <datalist id="importers-list">{known.map((k) => <option key={k.name} value={k.name}>{k.tin ? `TIN ${k.tin}` : ''}</option>)}</datalist>
              </div>
              <div>
                <Label htmlFor="ref">Reference <span className="font-normal text-ink-faint">(optional)</span></Label>
                <Input id="ref" placeholder="We'll use the invoice number" value={reference} onChange={(e) => setReference(e.target.value)} />
              </div>
            </div>
          </Card>

          <div
            onDragOver={(e) => { e.preventDefault(); setDrag(true) }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); void addFiles(e.dataTransfer.files) }}
            onClick={() => input.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') input.current?.click() }}
            className={cn(
              'flex cursor-pointer flex-col items-center rounded-xl border-2 border-dashed bg-white px-6 py-12 text-center transition-colors',
              drag ? 'border-accent bg-accent-soft' : 'border-line-strong hover:border-accent/60 hover:bg-accent-soft/30',
            )}
          >
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-soft text-accent"><UploadCloud className="h-6 w-6" /></div>
            <p className="text-[15px] font-medium">Drop the shipment's documents here</p>
            <p className="mt-1 text-sm text-ink-mute">or click to choose. PDF, JPG or PNG. Add as many as you have.</p>
            <input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={(e) => { if (e.target.files) void addFiles(e.target.files); e.target.value = '' }} />
          </div>

          {items.length > 0 && (
            <Card className="divide-y divide-line">
              {items.map((it) => (
                <div key={it.id} className="flex items-center gap-3 px-4 py-3">
                  <FileText className="h-4 w-4 shrink-0 text-ink-faint" />
                  <span className="min-w-0 flex-1 truncate text-sm">{it.name}</span>
                  {it.type !== it.suggested_type && <Badge tone="accent">Changed by you</Badge>}
                  {it.type !== 'other' && !changing.has(it.id) ? (
                    <span className="flex shrink-0 items-center gap-2 text-sm">
                      <span className="font-medium">{DOC_LABELS[it.type]}</span>
                      <button className="text-xs text-accent hover:underline" onClick={() => setChanging((s) => new Set(s).add(it.id))}>Change</button>
                    </span>
                  ) : (
                    <Select aria-label={`Document type for ${it.name}`} value={it.type} onChange={(e) => setItems((c) => c.map((x) => (x.id === it.id ? { ...x, type: e.target.value as DocType } : x)))} className="w-52">
                      {TYPES.map((t) => <option key={t} value={t}>{DOC_LABELS[t]}</option>)}
                    </Select>
                  )}
                  <button onClick={() => setItems((c) => c.filter((x) => x.id !== it.id))} className="rounded-md p-1.5 text-ink-faint transition-colors hover:bg-bad-soft hover:text-bad" aria-label={`Remove ${it.name}`}>
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </Card>
          )}
        </div>

        {/* The button comes first and stays in view, so the one thing to click is never below the fold. */}
        <div className="space-y-4 lg:sticky lg:top-20 lg:self-start">
          <Button size="lg" className="w-full" disabled={!canStart} onClick={() => void start()}>
            {busy ? <Spinner className="text-white" /> : <>Start reading <ArrowRight className="h-4 w-4" /></>}
          </Button>
          {items.length > 0 && stops.length > 0 && (
            <p className="rounded-lg bg-bad-soft px-3 py-2 text-[13px] text-bad">
              Add the {stops.map((s) => s.label.toLowerCase()).join(', ')} to continue.
            </p>
          )}
          {items.length > 0 && stops.length === 0 && importer.trim().length < 2 && <p className="text-[13px] text-ink-mute">Enter the importer's name to continue.</p>}
          {items.length === 0 && <p className="text-[13px] text-ink-mute">Add the documents on the left, then start.</p>}

          <Card className="p-5">
            <h2 className="text-sm font-semibold">Needed for every shipment</h2>
            {/* Nothing is "missing" until something has been added: plain list first, red only after that. */}
            <GatePanel items={gate.filter((g) => g.kind === 'core')} neutral={items.length === 0} compact />
            <details className="mt-1 border-t border-line pt-2 text-[13px] text-ink-mute">
              <summary className="cursor-pointer select-none font-medium text-ink-2">Other documents we may ask for</summary>
              <p className="mt-1">After reading we'll tell you if any of these are needed for this shipment.</p>
              <GatePanel items={gate.filter((g) => g.kind !== 'core')} neutral terse />
            </details>
          </Card>
        </div>
      </div>
    </div>
  )
}
