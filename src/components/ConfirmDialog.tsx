import { Button } from '@/components/ui/button.tsx'
import { Spinner } from '@/components/ui/primitives.tsx'

interface Props {
  title: string
  body: string
  confirmLabel: string
  danger?: boolean
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/** Asks before anything that can't be undone. Plain words, one clear consequence. */
export function ConfirmDialog({ title, body, confirmLabel, danger, busy, onConfirm, onCancel }: Props) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-ink/40 p-4 pt-32 backdrop-blur-[2px]" role="alertdialog" aria-modal="true" aria-label={title}>
      <div className="rise w-full max-w-md rounded-xl border border-line bg-white p-5 shadow-pop">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        <p className="mt-1.5 text-sm text-ink-2">{body}</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button variant={danger ? 'dark' : 'default'} className={danger ? 'bg-bad hover:bg-bad/90' : ''} onClick={onConfirm} disabled={busy}>
            {busy ? <Spinner className="text-white" /> : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  )
}
