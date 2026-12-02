import * as React from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ChevronRight, FilePlus2, FolderOpen, Search, Sparkles, Trash2 } from 'lucide-react'
import { ConfirmDialog } from '@/components/ConfirmDialog.tsx'
import type { ShipmentStatus } from '@core/types.ts'
import { Button } from '@/components/ui/button.tsx'
import { Badge, Card, EmptyState, Spinner } from '@/components/ui/primitives.tsx'
import { SCENARIOS } from '@/data/demo.ts'
import { useApp } from '@/lib/app.tsx'
import { createSample } from '@/lib/flow.ts'
import { STATUS_LABEL } from '@/lib/shipment.ts'
import type { ShipmentRecord } from '@/lib/types.ts'
import { cn, formatDate } from '@/lib/utils.ts'

const tone: Record<ShipmentStatus, 'warn' | 'ok' | 'neutral'> = { needs_checking: 'warn', ready: 'ok', done: 'neutral' }

export function ShipmentsPage() {
  const { store, live, toast } = useApp()
  const nav = useNavigate()
  const [rows, setRows] = React.useState<ShipmentRecord[] | null>(null)
  const [filter, setFilter] = React.useState<'all' | 'needs'>('all')
  const [query, setQuery] = React.useState('')
  const [toDelete, setToDelete] = React.useState<ShipmentRecord | null>(null)
  const [deleting, setDeleting] = React.useState(false)

  async function doDelete() {
    if (!toDelete) return
    setDeleting(true)
    try {
      await store.remove(toDelete.id)
      setRows((cur) => (cur ?? []).filter((r) => r.id !== toDelete.id))
      toast('Shipment deleted')
      setToDelete(null)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not delete it.')
    } finally {
      setDeleting(false)
    }
  }

  React.useEffect(() => {
    let off = false
    store.list().then((r) => { if (!off) setRows(r.filter((x) => x.stage !== 'draft')) }).catch((e) => { toast(e.message); setRows([]) })
    return () => { off = true }
  }, [store, toast])

  async function trySample(id: 'simple' | 'complex') {
    const s = SCENARIOS.find((x) => x.id === id)!
    const rec = await createSample(store, s)
    nav(`/shipments/${rec.id}/reading?sample=${id}`)
  }

  const q = query.trim().toLowerCase()
  const shown = (rows ?? []).filter((r) =>
    (filter === 'all' || r.status === 'needs_checking') &&
    (!q || [r.reference, r.goods, r.importer].some((v) => (v ?? '').toLowerCase().includes(q))))
  const needs = (rows ?? []).filter((r) => r.status === 'needs_checking').length

  return (
    <div className="rise">
      {toDelete && (
        <ConfirmDialog
          title={`Delete ${toDelete.reference || 'this shipment'}?`}
          body="The shipment, its values and the original files will be removed for good. This cannot be undone."
          confirmLabel="Delete it"
          danger
          busy={deleting}
          onConfirm={() => void doDelete()}
          onCancel={() => !deleting && setToDelete(null)}
        />
      )}
      <div className="mb-6 flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Shipments</h1>
          <p className="mt-1 text-sm text-ink-mute">Start a new one, or pick up where you left off.</p>
        </div>
        <Button size="lg" asChild>
          <Link to="/new"><FilePlus2 className="h-4 w-4" /> New shipment</Link>
        </Button>
      </div>

      {rows === null ? (
        <div className="flex justify-center py-24"><Spinner className="h-5 w-5" /></div>
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={<FolderOpen className="h-6 w-6" />}
            title="No shipments yet"
            body="Upload a shipment's documents and we'll read them, check them, and get them ready to key into ASYCUDA."
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button asChild><Link to="/new"><FilePlus2 className="h-4 w-4" /> New shipment</Link></Button>
                {!live && SCENARIOS.map((s) => (
                  <Button key={s.id} variant="outline" onClick={() => void trySample(s.id)}>
                    <Sparkles className="h-4 w-4 text-accent" /> Try the {s.id === 'simple' ? 'simple' : 'multi-part'} sample
                  </Button>
                ))}
              </div>
            }
          />
        </Card>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-lg bg-ink/5 p-0.5 text-sm">
              {([['all', 'All'], ['needs', `Needs checking${needs ? ` · ${needs}` : ''}`]] as const).map(([k, label]) => (
                <button
                  key={k}
                  onClick={() => setFilter(k)}
                  className={cn('rounded-md px-3 py-1 font-medium transition-colors', filter === k ? 'bg-white text-ink shadow-card' : 'text-ink-mute hover:text-ink')}
                >
                  {label}
                </button>
              ))}
            </div>
            <label className="relative block w-full sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search reference, goods or importer"
                aria-label="Search shipments"
                className="h-9 w-full rounded-lg border border-line-strong bg-white pl-9 pr-3 text-sm placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent-ring"
              />
            </label>
          </div>
          <Card className="overflow-hidden">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-line bg-canvas/70 text-xs uppercase tracking-wide text-ink-mute">
                  <th className="px-5 py-3 font-medium">Reference</th>
                  <th className="px-3 py-3 font-medium">Goods</th>
                  <th className="hidden px-3 py-3 font-medium md:table-cell">Importer</th>
                  <th className="px-3 py-3 font-medium">Status</th>
                  <th className="hidden px-3 py-3 font-medium sm:table-cell">Date</th>
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id} onClick={() => nav(r.stage === 'review' ? `/shipments/${r.id}` : `/shipments/${r.id}/reading`)} className="group cursor-pointer border-b border-line last:border-0 hover:bg-accent-soft/40">
                    <td className="px-5 py-3.5 font-medium text-ink tabular">{r.reference || 'Untitled'}</td>
                    <td className="max-w-[280px] truncate px-3 py-3.5 text-ink-2">{r.goods || '—'}</td>
                    <td className="hidden max-w-[220px] truncate px-3 py-3.5 text-ink-2 md:table-cell">{r.importer}</td>
                    <td className="px-3 py-3.5"><Badge tone={tone[r.status]}>{STATUS_LABEL[r.status]}</Badge></td>
                    <td className="hidden px-3 py-3.5 text-ink-mute sm:table-cell">{formatDate(r.created_at)}</td>
                    <td className="whitespace-nowrap pr-3 text-right">
                      <button
                        onClick={(e) => { e.stopPropagation(); setToDelete(r) }}
                        className="mr-1 rounded-md p-1.5 text-ink-faint opacity-0 transition hover:bg-bad-soft hover:text-bad focus:opacity-100 group-hover:opacity-100"
                        aria-label={`Delete ${r.reference || 'shipment'}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                      <ChevronRight className="inline h-4 w-4 text-ink-faint transition-transform group-hover:translate-x-0.5" />
                    </td>
                  </tr>
                ))}
                {shown.length === 0 && (
                  <tr><td colSpan={6} className="px-5 py-12 text-center text-sm text-ink-mute">{q ? `No shipment matches "${query.trim()}".` : 'Nothing needs checking. Nice.'}</td></tr>
                )}
              </tbody>
            </table>
          </Card>
        </>
      )}
    </div>
  )
}
