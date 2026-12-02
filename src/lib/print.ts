import type { CusdecSection, SheetRow } from '@core/output.ts'

const esc = (s: string | number | null | undefined) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export interface SummaryInput {
  reference: string
  importer: string
  date: string
  asycudaRef: string
  agentName: string
  sections: CusdecSection[]
  /** Present on the spreadsheet path: one row per part. */
  rows?: SheetRow[]
  currency: string
  customs: { label: string; value: string }[]
  stillToDo: string[]
}

/** A clean, one-or-two-page summary an agent can print, save as PDF, or hand to a colleague. Opens the browser's print dialog. */
export function printSummary(s: SummaryInput) {
  const sections = s.sections
    .map(
      (sec) => `<h2>${esc(sec.title)}</h2><table>${sec.boxes
        .map((b) => `<tr class="${b.status === 'agent' ? 'todo' : ''}"><td class="box">${b.box ? `Box ${esc(b.box)}` : ''}</td><td class="lbl">${esc(b.label)}</td><td class="val">${b.value ? esc(b.value) : '<i>To fill in ASYCUDA</i>'}${b.note ? `<div class="note">${esc(b.note)}</div>` : ''}</td></tr>`)
        .join('')}</table>`,
    )
    .join('')
  const lines = s.rows?.length
    ? `<h2>Lines</h2><table class="lines"><tr><th>#</th><th>Description</th><th>HS code</th><th>Qty</th><th>Unit</th><th>Value (${esc(s.currency)})</th></tr>${s.rows
        .map((r) => `<tr><td>${r.line}</td><td>${esc(r.description)}</td><td>${esc(r.hs_code)}${r.hs_confirmed ? '' : ' ?'}</td><td>${esc(r.quantity)}</td><td>${esc(r.unit)}</td><td class="num">${r.amount === null ? '' : r.amount.toFixed(2)}</td></tr>`)
        .join('')}</table>`
    : ''
  const customs = `<h2>Customs value</h2><table>${s.customs.map((c) => `<tr><td class="lbl">${esc(c.label)}</td><td class="val">${esc(c.value)}</td></tr>`).join('')}</table>`
  const todo = s.stillToDo.length ? `<div class="warn"><b>Still to do before this is final:</b><ul>${s.stillToDo.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>` : ''

  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(s.reference || 'Shipment')} summary</title>
<style>
  body{font:12px/1.45 system-ui,Segoe UI,Arial,sans-serif;color:#12262b;margin:24px}
  h1{font-size:18px;margin:0 0 2px} .sub{color:#576c71;margin-bottom:14px}
  h2{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#576c71;margin:16px 0 4px;border-bottom:1px solid #dce4e3;padding-bottom:3px}
  table{width:100%;border-collapse:collapse} td,th{padding:3px 6px;vertical-align:top;border-bottom:1px solid #eef2f1;text-align:left}
  td.box{width:62px;color:#84969a;font-size:11px} td.lbl{width:210px;color:#576c71} td.val{font-weight:600}
  tr.todo td.val{color:#9a5806} .note{font-weight:400;font-size:11px;color:#84969a}
  .lines th{font-size:11px;color:#576c71} .num{text-align:right}
  .warn{margin-top:12px;border:1px solid #fde68a;background:#fffbeb;padding:8px 12px;border-radius:6px}
  .foot{margin-top:18px;color:#84969a;font-size:11px;border-top:1px solid #dce4e3;padding-top:8px}
  @media print{body{margin:12mm}}
</style></head><body>
<h1>${esc(s.reference || 'Shipment')}</h1>
<div class="sub">${esc(s.importer)} · ${esc(s.date)}${s.asycudaRef ? ` · ASYCUDA ${esc(s.asycudaRef)}` : ''}${s.agentName ? ` · Prepared for ${esc(s.agentName)}` : ''}</div>
${todo}${sections}${customs}${lines}
<div class="foot">Prepared by TradeFlow AI. This is prepared data only: the CusDec is created and submitted in ASYCUDA, and Customs returns the assessment and duty. Items marked "To fill in ASYCUDA" are for you to complete there.</div>
</body></html>`

  // A hidden frame, not a pop-up window: pop-ups are often blocked, and this leaves the screen the agent is on untouched.
  const frame = document.createElement('iframe')
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
  document.body.appendChild(frame)
  const doc = frame.contentDocument
  if (!doc || !frame.contentWindow) { frame.remove(); throw new Error('Could not open the print preview.') }
  doc.open(); doc.write(html); doc.close()
  frame.contentWindow.onafterprint = () => frame.remove()
  setTimeout(() => { frame.contentWindow?.focus(); frame.contentWindow?.print(); setTimeout(() => frame.remove(), 60_000) }, 200)
}
