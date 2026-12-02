import * as React from 'react'
import type { Analysis } from '@core/analyse.ts'
import { formatCents } from '@core/money.ts'
import { FREIGHT_NOTIONAL_PCT, INSURANCE_NOTIONAL_PCT } from '@core/rules.ts'
import type { CustomsInputs, ReviewState } from '@core/types.ts'
import { Badge, Card, Input } from '@/components/ui/primitives.tsx'
import { getLastFreightPct, getLastRate, RATE_WARN_PCT, saveLastFreightPct, rateDifferencePct, saveLastRate } from '@/lib/rates.ts'
import { cn } from '@/lib/utils.ts'

function Row({ label, hint, children, strong }: { label: React.ReactNode; hint?: React.ReactNode; children: React.ReactNode; strong?: boolean }) {
  return (
    <div className={cn('grid grid-cols-[1fr_auto] items-start gap-x-4 px-5 py-2.5', strong && 'bg-canvas/70')}>
      <div>
        <p className={cn('text-[13px]', strong ? 'font-semibold text-ink' : 'text-ink-2')}>{label}</p>
        {hint && <p className="mt-0.5 text-xs text-ink-mute">{hint}</p>}
      </div>
      <div className="w-[170px] text-right">{children}</div>
    </div>
  )
}

function Amount({ id, value, placeholder, onCommit, disabled }: { id: string; value: string; placeholder?: string; onCommit: (v: string) => void; disabled?: boolean }) {
  const [d, setD] = React.useState(value)
  React.useEffect(() => setD(value), [value])
  return (
    <Input
      id={id}
      inputMode="decimal"
      disabled={disabled}
      value={d}
      placeholder={placeholder}
      onChange={(e) => setD(e.target.value)}
      onBlur={() => { if (d.trim() !== value) onCommit(d.trim()) }}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
      className="text-right tabular"
    />
  )
}

export function CustomsPanel({ review, analysis, currency, onChange, claimsPreference, onPreference }: {
  review: ReviewState
  analysis: Analysis
  currency: string
  onChange: (patch: Partial<CustomsInputs>, what: string) => void
  claimsPreference: boolean
  onPreference: (v: boolean) => void
}) {
  const c = analysis.customs
  const incoterm = review.fields.incoterm?.value || '—'
  const ccy = currency || ''
  const estimated = c.freight_is_notional || c.insurance_is_notional
  // Offered, never filled in silently: the rate is the agent's own entry from Customs.
  const [, bump] = React.useState(0)
  const last = ccy ? getLastRate(ccy) : null
  const rateOff = rateDifferencePct(review.customs.exchange_rate, last)
  const commitRate = (v: string) => {
    onChange({ exchange_rate: v }, 'Exchange rate')
    if (!ccy) return
    // A rate far from the last one is probably a typo (3000 for 300), so it is NOT remembered as the new baseline until
    // the agent says it is right. Otherwise the next check would compare the typo with itself and never warn.
    const off = rateDifferencePct(v, getLastRate(ccy))
    if (off === null || off <= RATE_WARN_PCT) saveLastRate(ccy, v)
  }
  const importer = review.fields.importer_name?.value ?? ''
  const lastFreight = getLastFreightPct(importer)
  const commitFreightPct = (v: string) => {
    onChange({ freight_pct: v }, 'Freight rate')
    saveLastFreightPct(importer, v)
  }
  const confirmRate = () => {
    if (ccy) saveLastRate(ccy, review.customs.exchange_rate)
    bump((n) => n + 1)
  }

  return (
    <Card className="overflow-hidden" id="customs-panel">
      <div className="border-b border-line px-5 py-3.5">
        <h2 className="text-[15px] font-semibold">Customs value</h2>
        <p className="text-xs text-ink-mute">What duty is charged on. Worked out by code from the figures below, so it's repeatable.</p>
      </div>
      <div className="divide-y divide-line/60 py-1">
        <Row label="Invoice value" hint={`Incoterm ${incoterm}`}>
          <span className="text-sm font-medium tabular">{formatCents(c.invoice_cents, ccy)}</span>
        </Row>

        <Row
          label="+ Freight"
          hint={
            !c.adds_freight
              ? c.invoice_cents !== null && review.fields.incoterm?.value ? `Already in the ${incoterm} price` : undefined
              : c.freight_is_notional
                ? <span className="text-warn">Notional {c.freight_pct_used}% of FOB. Type the actual freight if you have it.</span>
                : review.customs.freight_from === 'agent' ? 'Entered by you' : `From ${review.customs.freight_from === 'freight_proof' ? 'the freight proof' : 'the invoice'}`
          }
        >
          {c.adds_freight ? (
            <Amount id="freight" value={review.customs.freight} placeholder={c.freight_is_notional ? (c.freight_cents / 100).toFixed(2) : 'Enter freight'} onCommit={(v) => onChange({ freight: v, freight_from: v ? 'agent' : null }, 'Freight')} />
          ) : <span className="text-sm text-ink-faint">Included</span>}
        </Row>

        {c.adds_freight && (
          <Row
            label="Freight rate if there's no actual freight"
            hint={
              <>
                <span>% of FOB. This differs by company: use the rate agreed for {importer || 'this importer'}.</span>
                {lastFreight && !review.customs.freight_pct && (
                  <button className="ml-1 font-medium text-accent hover:underline" onClick={() => commitFreightPct(lastFreight)}>
                    Last used for this importer: {lastFreight}%. Use it
                  </button>
                )}
                {!review.customs.freight_pct && <span className="mt-0.5 block text-warn">Not entered, so the {FREIGHT_NOTIONAL_PCT}% default is used.</span>}
              </>
            }
          >
            <Amount id="freight-pct" value={review.customs.freight_pct ?? ''} placeholder={String(FREIGHT_NOTIONAL_PCT)} onCommit={commitFreightPct} />
          </Row>
        )}

        <Row
          label="+ Insurance"
          hint={c.insurance_is_notional ? <span className="text-warn">Notional {INSURANCE_NOTIONAL_PCT}% of FOB. Type the real figure if you have it.</span> : !c.adds_insurance ? `Already in the ${incoterm} price` : review.customs.insurance_from === 'commercial_invoice' ? 'From the invoice' : review.customs.insurance_from === 'insurance' ? 'From the insurance certificate' : 'Entered by you'}
        >
          {c.adds_insurance ? (
            <Amount id="insurance" value={review.customs.insurance} placeholder={c.insurance_is_notional ? (c.insurance_cents / 100).toFixed(2) : 'Enter insurance'} onCommit={(v) => onChange({ insurance: v, insurance_from: v ? 'agent' : null }, 'Insurance')} />
          ) : <span className="text-sm text-ink-faint">Included</span>}
        </Row>

        <Row label="+ Other charges" hint={c.note ?? 'Anything else that goes into the customs value'}>
          <Amount id="other" value={review.customs.other} placeholder="0.00" onCommit={(v) => onChange({ other: v }, 'Other charges')} />
        </Row>

        <Row
          label={`= CIF value ${ccy ? `(${ccy})` : ''}`}
          strong
          hint={estimated ? (
            // An estimate is never tucked away: it is said right here, beside the total that depends on it.
            <span className="font-medium text-warn">
              Includes {[c.freight_is_notional && `estimated freight ${formatCents(c.freight_cents, ccy)}`, c.insurance_is_notional && `estimated insurance ${formatCents(c.insurance_cents, ccy)}`].filter(Boolean).join(' and ')}. Replace {c.freight_is_notional && c.insurance_is_notional ? 'them' : 'it'} with the actual figure if you have it.
            </span>
          ) : undefined}
        >
          <span className="text-[15px] font-semibold tabular">{c.cif_cents === null ? '—' : formatCents(c.cif_cents, ccy)}</span>
          {!c.complete && <div className="mt-1"><Badge tone="warn">Not final</Badge></div>}
          {c.complete && estimated && <div className="mt-1"><Badge tone="warn">Estimated</Badge></div>}
        </Row>

        <Row
          label={`Exchange rate (LKR per ${ccy || 'unit'})`}
          hint={
            <>
              <span>The daily Customs rate. You enter it.</span>
              {last && !review.customs.exchange_rate && (
                <button className="ml-1 font-medium text-accent hover:underline" onClick={() => commitRate(last.rate)}>
                  Last used: {last.rate} on {new Date(last.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}. Use it
                </button>
              )}
              {rateOff !== null && rateOff > RATE_WARN_PCT && (
                <span className="mt-0.5 block font-medium text-warn">
                  This is {rateOff >= 1000 ? 'a very different number from' : `${Math.round(rateOff)}% different from`} your last rate ({last?.rate}). Check you typed it right.
                  <button className="ml-1.5 underline underline-offset-2" onClick={confirmRate}>It's correct</button>
                </span>
              )}
            </>
          }
        >
          <Amount id="rate" value={review.customs.exchange_rate} placeholder="e.g. 300.25" onCommit={commitRate} />
        </Row>

        <Row label="CIF value in LKR" strong hint={c.cif_lkr_cents === null ? <span className="text-warn">Enter the exchange rate to see this.</span> : 'CIF × your rate. ASYCUDA works out the final figure.'}>
          <span className="text-[15px] font-semibold tabular">{c.cif_lkr_cents === null ? '—' : formatCents(c.cif_lkr_cents, 'LKR')}</span>
        </Row>

        <label className="flex cursor-pointer items-start gap-2.5 px-5 py-3 text-[13px] text-ink-2">
          <input type="checkbox" className="mt-0.5 h-4 w-4 rounded border-line-strong accent-accent" checked={claimsPreference} onChange={(e) => onPreference(e.target.checked)} />
          <span>
            I'm claiming a preferential rate (for example APTA, SAFTA, ISFTA)
            <span className="block text-xs text-ink-mute">That needs a certificate of origin, so we'll ask for one.</span>
          </span>
        </label>
      </div>
    </Card>
  )
}
