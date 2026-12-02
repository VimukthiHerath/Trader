import { CheckCircle2, CircleAlert, CircleDashed, Info, OctagonX } from 'lucide-react'
import type { GateItem } from '@core/gate.ts'
import { cn } from '@/lib/utils.ts'

const ICON: Record<GateItem['severity'], React.ReactNode> = {
  ok: <CheckCircle2 className="h-4 w-4 text-ok" />,
  stop: <OctagonX className="h-4 w-4 text-bad" />,
  needs: <CircleAlert className="h-4 w-4 text-warn" />,
  info: <Info className="h-4 w-4 text-ink-faint" />,
  pending: <CircleDashed className="h-4 w-4 text-ink-faint" />,
}

/**
 * `neutral`: nothing has been added yet, so nothing is "missing" yet. A plain checklist, no red.
 * `terse`: show only the label and its condition; the long explanation appears once there is something to explain.
 */
export function GatePanel({ items, compact, neutral, terse }: { items: GateItem[]; compact?: boolean; neutral?: boolean; terse?: boolean }) {
  return (
    <ul className="divide-y divide-line">
      {items.map((g) => {
        const sev = neutral ? 'pending' : g.severity
        return (
          <li key={g.doc} className="flex gap-3 py-2.5">
            <span className="mt-0.5 shrink-0">{ICON[sev]}</span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2">
                <span className={cn('text-sm font-medium', sev === 'stop' && 'text-bad')}>{g.label}</span>
                <span className="text-xs text-ink-mute">{g.condition}</span>
              </div>
              {!terse && !neutral && (!compact || g.severity !== 'ok') && <p className={cn('mt-0.5 text-[13px]', g.severity === 'stop' ? 'text-bad' : 'text-ink-mute')}>{g.reason}</p>}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
