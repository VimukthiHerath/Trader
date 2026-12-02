import * as React from 'react'
import { FileText, FileWarning } from 'lucide-react'
import { DOC_LABELS, type DocRecord, type ExtractedDocument } from '@core/types.ts'
import { Spinner } from '@/components/ui/primitives.tsx'
import type { ShipmentRecord, Store } from '@/lib/types.ts'
import { cn } from '@/lib/utils.ts'

const pretty = (k: string) => k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())

/** A plain page rebuilt from the sample reading. Only used for fictional Demo Mode documents. */
function SamplePaper({ doc, ex }: { doc: DocRecord; ex: ExtractedDocument | undefined }) {
  return (
    <div className="relative mx-auto max-w-[560px] overflow-hidden rounded-md border border-line bg-white p-7 shadow-card">
      <div className="pointer-events-none absolute right-3 top-3 rotate-6 rounded border-2 border-warn/40 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-warn/60">Sample · fictional</div>
      <h3 className="text-lg font-semibold">{DOC_LABELS[doc.type]}</h3>
      <p className="mb-4 text-xs text-ink-mute">{doc.name}</p>
      {!ex ? (
        <p className="text-sm text-ink-mute">No sample reading exists for this document type.</p>
      ) : (
        <>
          <dl className="grid grid-cols-[130px_1fr] gap-x-3 gap-y-1.5 text-[13px]">
            {Object.entries(ex.fields).map(([k, v]) => (
              <React.Fragment key={k}>
                <dt className="text-ink-mute">{pretty(k)}</dt>
                <dd className="font-medium">{v.value === null ? '—' : String(v.value)}</dd>
              </React.Fragment>
            ))}
          </dl>
          {ex.invoice_lines && (
            <table className="mt-5 w-full text-[12px]">
              <thead><tr className="border-b border-line text-left text-ink-mute"><th className="py-1">Description</th><th>Qty</th><th>Unit</th><th className="text-right">Price</th><th className="text-right">Amount</th></tr></thead>
              <tbody>
                {ex.invoice_lines.map((l, i) => (
                  <tr key={i} className="border-b border-line/60 tabular"><td className="py-1 pr-2">{l.description}</td><td>{l.quantity}</td><td>{l.unit}</td><td className="text-right">{l.unit_price?.toFixed(2)}</td><td className="text-right">{l.amount?.toFixed(2)}</td></tr>
                ))}
              </tbody>
            </table>
          )}
          {ex.packing_lines && (
            <table className="mt-5 w-full text-[12px]">
              <thead><tr className="border-b border-line text-left text-ink-mute"><th className="py-1">Description</th><th>Qty</th><th>Unit</th></tr></thead>
              <tbody>
                {ex.packing_lines.map((l, i) => (
                  <tr key={i} className="border-b border-line/60 tabular"><td className="py-1 pr-2">{l.description}</td><td>{l.quantity}</td><td>{l.unit}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </div>
  )
}

export function DocViewer({ rec, store, activeId, onActive }: { rec: ShipmentRecord; store: Store; activeId: string | null; onActive: (id: string) => void }) {
  const doc = rec.docs.find((d) => d.id === activeId) ?? rec.docs[0]
  const [url, setUrl] = React.useState<string | null>(null)
  const [loading, setLoading] = React.useState(false)
  const [isImage, setIsImage] = React.useState(false)

  React.useEffect(() => {
    let off = false
    setUrl(null)
    if (!doc) return
    setLoading(true)
    store.fileUrl(rec, doc.id).then((u) => {
      if (off) return
      setUrl(u)
      setIsImage(/\.(jpe?g|png)$/i.test(doc.name))
    }).finally(() => { if (!off) setLoading(false) })
    return () => { off = true }
  }, [doc?.id, rec.id, store]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!doc) return null
  return (
    <div className="flex h-full flex-col overflow-hidden rounded-xl border border-line bg-white shadow-card">
      <div className="scroll-thin flex gap-1 overflow-x-auto border-b border-line bg-canvas/70 p-1.5">
        {rec.docs.map((d) => (
          <button
            key={d.id}
            onClick={() => onActive(d.id)}
            className={cn('flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[13px] transition-colors', d.id === doc.id ? 'bg-white font-medium text-ink shadow-card' : 'text-ink-mute hover:text-ink')}
          >
            <FileText className="h-3.5 w-3.5" /> {DOC_LABELS[d.type]}
          </button>
        ))}
      </div>
      <div className="scroll-thin min-h-[420px] flex-1 overflow-auto bg-canvas/50 p-3">
        {loading ? (
          <div className="flex h-60 items-center justify-center"><Spinner /></div>
        ) : url ? (
          isImage ? <img src={url} alt={doc.name} className="mx-auto max-w-full rounded-md" /> : <iframe src={url} title={doc.name} className="h-[70vh] w-full rounded-md border border-line bg-white" />
        ) : rec.demo_reading ? (
          <SamplePaper doc={doc} ex={rec.extracted.find((e) => e.doc_id === doc.id)} />
        ) : (
          <div className="flex h-60 flex-col items-center justify-center gap-2 text-center text-sm text-ink-mute">
            <FileWarning className="h-6 w-6 text-ink-faint" />
            The original file isn't available to preview.
          </div>
        )}
      </div>
    </div>
  )
}
