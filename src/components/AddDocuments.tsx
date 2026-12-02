import * as React from 'react'
import { FileText, Sparkles, Trash2, UploadCloud, X } from 'lucide-react'
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_MB } from '@core/rules.ts'
import { DOC_LABELS, type DocType } from '@core/types.ts'
import { Button } from '@/components/ui/button.tsx'
import { Select, Spinner } from '@/components/ui/primitives.tsx'
import { SCENARIOS, suggestTypeFromName } from '@/data/demo.ts'
import type { UploadItem } from '@/lib/types.ts'

const TYPES = Object.keys(DOC_LABELS) as DocType[]

interface Props {
  /** The document the agent was asked for, so it is pre-selected. */
  wanted: DocType | null
  /** Demo Mode has no real files to hand: offer the sample document for that type instead. */
  demo: boolean
  importer: string
  busy: boolean
  onAdd: (items: UploadItem[]) => void
  onClose: () => void
}

export function AddDocuments({ wanted, demo, importer, busy, onAdd, onClose }: Props) {
  const [items, setItems] = React.useState<UploadItem[]>([])
  const [note, setNote] = React.useState<string | null>(null)
  const input = React.useRef<HTMLInputElement>(null)
  const sampleName = SCENARIOS.find((s) => s.importer === importer)?.files.find((f) => f.type === wanted)?.name ?? (wanted ? `sample ${DOC_LABELS[wanted].toLowerCase()}.pdf` : null)

  function pick(files: FileList | File[]) {
    const all = Array.from(files)
    const list = all.filter((f) => /\.(pdf|jpe?g|png)$/i.test(f.name) && f.size <= MAX_UPLOAD_BYTES)
    setNote(list.length < all.length ? `Only PDF, JPG or PNG files up to ${MAX_UPLOAD_MB} MB are accepted. Others were skipped.` : null)
    setItems((cur) => [
      ...cur,
      ...list.map((file, i) => {
        // The first file takes the type that was asked for; the rest are guessed from their names.
        const t = wanted && cur.length === 0 && i === 0 ? wanted : suggestTypeFromName(file.name)
        return { id: crypto.randomUUID(), name: file.name, type: t, suggested_type: t, file } as UploadItem
      }),
    ])
  }

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-auto bg-ink/40 p-4 pt-24 backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-label="Add a document">
      <div className="rise w-full max-w-lg rounded-xl border border-line bg-white shadow-pop">
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <div>
            <h2 className="text-[15px] font-semibold">{wanted ? `Add the ${DOC_LABELS[wanted].toLowerCase()}` : 'Add a document'}</h2>
            <p className="text-xs text-ink-mute">Only the new document is read. Everything you've already edited or confirmed stays as it is.</p>
          </div>
          <button onClick={onClose} className="rounded-md p-1.5 text-ink-faint hover:bg-ink/5 hover:text-ink" aria-label="Close"><X className="h-4 w-4" /></button>
        </div>

        <div className="space-y-3 p-5">
          <div
            onClick={() => input.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files) }}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') input.current?.click() }}
            className="flex cursor-pointer flex-col items-center rounded-xl border-2 border-dashed border-line-strong px-4 py-8 text-center transition-colors hover:border-accent/60 hover:bg-accent-soft/30"
          >
            <UploadCloud className="mb-2 h-6 w-6 text-accent" />
            <p className="text-sm font-medium">Drop the file here, or click to choose</p>
            <p className="text-xs text-ink-mute">PDF, JPG or PNG</p>
            <input ref={input} type="file" accept=".pdf,.jpg,.jpeg,.png" multiple hidden onChange={(e) => { if (e.target.files) pick(e.target.files); e.target.value = '' }} />
          </div>

          {note && <p className="rounded-lg bg-warn-soft px-3 py-2 text-[13px] text-warn">{note}</p>}

          {demo && wanted && (
            <Button variant="outline" className="w-full" disabled={busy} onClick={() => onAdd([{ id: crypto.randomUUID(), name: sampleName as string, type: wanted, suggested_type: wanted }])}>
              <Sparkles className="h-4 w-4 text-accent" /> Use the sample {DOC_LABELS[wanted].toLowerCase()} (demo)
            </Button>
          )}

          {items.length > 0 && (
            <ul className="divide-y divide-line rounded-lg border border-line">
              {items.map((it) => (
                <li key={it.id} className="flex items-center gap-2 px-3 py-2">
                  <FileText className="h-4 w-4 shrink-0 text-ink-faint" />
                  <span className="min-w-0 flex-1 truncate text-sm">{it.name}</span>
                  <Select aria-label={`Document type for ${it.name}`} value={it.type} className="w-44" onChange={(e) => setItems((c) => c.map((x) => (x.id === it.id ? { ...x, type: e.target.value as DocType } : x)))}>
                    {TYPES.map((t) => <option key={t} value={t}>{DOC_LABELS[t]}</option>)}
                  </Select>
                  <button onClick={() => setItems((c) => c.filter((x) => x.id !== it.id))} className="p-1 text-ink-faint hover:text-bad" aria-label={`Remove ${it.name}`}><Trash2 className="h-4 w-4" /></button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-line px-5 py-3.5">
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button disabled={!items.length || busy} onClick={() => onAdd(items)}>
            {busy ? <><Spinner className="text-white" /> Reading…</> : `Add and read ${items.length > 1 ? `${items.length} documents` : 'it'}`}
          </Button>
        </div>
      </div>
    </div>
  )
}
