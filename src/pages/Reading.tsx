import * as React from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Check, FileText } from 'lucide-react'
import { DOC_LABELS } from '@core/types.ts'
import { Button } from '@/components/ui/button.tsx'
import { Card, Spinner } from '@/components/ui/primitives.tsx'
import { useApp } from '@/lib/app.tsx'
import { readAndBuild } from '@/lib/flow.ts'
import type { ShipmentRecord } from '@/lib/types.ts'
import { cn } from '@/lib/utils.ts'

const STAGES = [
  'Reading each document',
  'Picking out the information',
  'Re-adding the invoice',
  'Comparing the documents',
  'Getting it ready for ASYCUDA',
]

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

export function ReadingPage() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const { store, live, settings, ref, history, toast } = useApp()
  const nav = useNavigate()
  const [rec, setRec] = React.useState<ShipmentRecord | null>(null)
  const [stage, setStage] = React.useState(0)
  const [error, setError] = React.useState<string | null>(null)
  const started = React.useRef(false)

  React.useEffect(() => {
    if (!id || !ref || started.current) return
    started.current = true
    void (async () => {
      try {
        const r = await store.get(id)
        if (!r) { nav('/', { replace: true }); return }
        if (r.stage === 'review') { nav(`/shipments/${id}`, { replace: true }); return }
        setRec(r)
        const scenario = params.get('sample') === 'complex' ? 'complex' : 'simple'
        // Stages 1-2 are the reading layer; 3-5 are plain code. In Demo Mode the sequence is simulated and labelled as such.
        const work = readAndBuild(store, r, settings, ref, history, scenario)
        setStage(0)
        await wait(live ? 600 : 900)
        setStage(1)
        const done = await work
        for (let s = 2; s < STAGES.length; s++) {
          setStage(s)
          await wait(live ? 250 : 550)
        }
        setStage(STAGES.length)
        await wait(350)
        nav(`/shipments/${done.id}`, { replace: true })
      } catch (e) {
        const m = e instanceof Error ? e.message : 'Something went wrong while reading.'
        setError(m)
        toast(m)
      }
    })()
  }, [id, ref, store, settings, history, live, nav, params, toast])

  return (
    <div className="rise mx-auto max-w-xl pt-8">
      <h1 className="text-2xl font-semibold">{error ? "We couldn't finish reading" : 'Reading your documents'}</h1>
      {!live && <p className="mt-1 text-sm text-warn">Demo mode: this is a short simulated sequence using sample data. Your files are not read.</p>}
      {error && (
        <div className="mt-3 rounded-lg bg-bad-soft px-3 py-3 text-sm text-bad">
          <p>{error}</p>
          <div className="mt-3 flex gap-2">
            <Button size="sm" onClick={() => window.location.reload()}>Try again</Button>
            <Button size="sm" variant="outline" className="bg-white text-ink" onClick={() => nav('/new')}>Start a new shipment</Button>
            {rec && <Button size="sm" variant="outline" className="bg-white text-bad" onClick={async () => { await store.remove(rec.id).catch(() => undefined); nav('/') }}>Delete this one</Button>}
          </div>
        </div>
      )}

      <Card className="mt-6 p-2">
        <ul>
          {STAGES.map((s, i) => {
            const state = i < stage ? 'done' : i === stage && !error ? 'active' : 'todo'
            return (
              <li key={s} className={cn('flex items-center gap-3 rounded-lg px-4 py-3.5 transition-colors', state === 'active' && 'bg-accent-soft/60')}>
                <span className={cn('flex h-6 w-6 items-center justify-center rounded-full text-xs', state === 'done' ? 'bg-ok text-white' : state === 'active' ? 'bg-white ring-1 ring-accent-ring' : 'bg-ink/5 text-ink-faint')}>
                  {state === 'done' ? <Check className="h-3.5 w-3.5" /> : state === 'active' ? <Spinner className="h-3.5 w-3.5 text-accent" /> : i + 1}
                </span>
                <span className={cn('text-[15px]', state === 'todo' ? 'text-ink-faint' : 'font-medium text-ink')}>{s}</span>
              </li>
            )
          })}
        </ul>
      </Card>

      {rec && (
        <ul className="mt-5 space-y-1.5 text-[13px] text-ink-mute">
          {rec.docs.map((d) => (
            <li key={d.id} className="flex items-center gap-2">
              <FileText className="h-3.5 w-3.5" /> <span className="truncate">{d.name}</span> <span className="text-ink-faint">· {DOC_LABELS[d.type]}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
