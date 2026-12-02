import * as React from 'react'
import { Check } from 'lucide-react'
import type { AgentSettings } from '@core/types.ts'
import { Button } from '@/components/ui/button.tsx'
import { Card, Input, Label, Select } from '@/components/ui/primitives.tsx'
import { useApp } from '@/lib/app.tsx'
import { kindName, refIssues } from '@/lib/refStatus.ts'

export function SettingsPage() {
  const { settings, saveSettings, toast, live, ref, isAdmin } = useApp()
  const [s, setS] = React.useState<AgentSettings>(settings)
  React.useEffect(() => setS(settings), [settings])
  const set = <K extends keyof AgentSettings>(k: K, v: AgentSettings[K]) => setS((c) => ({ ...c, [k]: v }))

  async function save(e: React.FormEvent) {
    e.preventDefault()
    try {
      await saveSettings(s)
      toast('Saved. These are used on every shipment.')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save.')
    }
  }

  return (
    <div className="rise mx-auto max-w-2xl">
      <h1 className="text-2xl font-semibold">Settings</h1>
      <p className="mt-1 text-sm text-ink-mute">Saved once, used on every shipment.</p>
      <form onSubmit={save}>
        <Card className="mt-6 space-y-5 p-6">
          <div>
            <Label htmlFor="an">Clearing agent name</Label>
            <Input id="an" value={s.agent_name} onChange={(e) => set('agent_name', e.target.value)} placeholder="As it appears on the CusDec" />
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <Label htmlFor="tin">Clearing agent TIN</Label>
              <Input id="tin" value={s.agent_tin} onChange={(e) => set('agent_tin', e.target.value)} />
            </div>
            <div>
              <Label htmlFor="office">Default office of entry</Label>
              <Input id="office" value={s.office_of_entry} onChange={(e) => set('office_of_entry', e.target.value)} />
            </div>
          </div>
          <div>
            <Label htmlFor="fmt">Default export format for multi-part shipments</Label>
            <Select id="fmt" value={s.export_format} onChange={(e) => set('export_format', e.target.value as AgentSettings['export_format'])}>
              <option value="xlsx">Excel (.xlsx)</option>
              <option value="csv">CSV (.csv)</option>
            </Select>
          </div>
          <div className="flex items-center justify-end gap-3 border-t border-line pt-4">
            <Button type="submit"><Check className="h-4 w-4" /> Save</Button>
          </div>
        </Card>
      </form>

      {isAdmin && (
      <Card className="mt-6 p-6 text-[13px] text-ink-mute">
        <h2 className="mb-1 text-sm font-semibold text-ink">Customs reference data <span className="ml-1 rounded-full bg-ink/5 px-2 py-0.5 text-[11px] font-medium text-ink-mute">Admin only</span></h2>
        {ref?.is_sample ? (
          <p>
            <span className="font-medium text-warn">Sample data.</span> The tariff rates and control list in this copy are placeholders, not the official Customs files.
            {live ? ' Import the official files (steps below).' : ' Demo Mode always uses the sample set.'}
          </p>
        ) : (
          <ul className="mt-2 divide-y divide-line/70">
            {(ref?.versions ?? []).filter((v) => v.kind !== 'chapter_notes').map((v) => (
              <li key={v.kind} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2">
                <span><span className="font-medium text-ink">{kindName(v.kind)}</span> · {v.label}</span>
                <span className="tabular">
                  {v.effective_date ? `dated ${new Date(v.effective_date).toLocaleDateString('en-GB')}` : 'no date'}
                  {v.valid_until ? ` · valid until ${new Date(v.valid_until).toLocaleDateString('en-GB')}` : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
        {live && refIssues(ref).map((i) => (
          <p key={i.message} className={`mt-3 rounded-lg px-3 py-2 ${i.level === 'bad' ? 'bg-bad-soft text-bad' : 'bg-warn-soft text-warn'}`}>{i.message}</p>
        ))}
        {live && (
          <details className="mt-4">
            <summary className="cursor-pointer font-medium text-accent">How to update this (when Customs publishes new files, at least once a year)</summary>
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              <li>Download the new Tariff Guide, Consolidated Import Control List and SCL chart from Customs.</li>
              <li>Run <code className="rounded bg-ink/5 px-1">tools/import_reference.py parse</code> on the three files. It checks them and prints a report.</li>
              <li>Run <code className="rounded bg-ink/5 px-1">load</code>. It stages the new data and shows what changed versus what's live. Nothing in the app changes yet.</li>
              <li>If the changes look right, run <code className="rounded bg-ink/5 px-1">activate</code>. To undo, activate the previous version again.</li>
            </ol>
            <p className="mt-2">Full commands are in the README. Shipments you've already finished keep a record of which versions they used.</p>
          </details>
        )}
      </Card>
      )}
    </div>
  )
}
