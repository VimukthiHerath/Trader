// REASONING LAYER (server copy). Plain, deterministic TypeScript: no model is called here.
// Re-runs every check from the saved record and writes the authoritative status and issues,
// using the same code the browser uses for instant previews (../_shared/core).
// Deploy: supabase functions deploy analyse-shipment
import { createClient } from 'npm:@supabase/supabase-js@2'
import { analyse } from '../_shared/core/analyse.ts'
import { FIELD_DEFS } from '../_shared/core/build.ts'
import type { DocType, ExtractedDocument, HsHistoryRow, ReferenceData, ReviewField, ReviewState } from '../_shared/core/types.ts'

import { corsFor } from '../_shared/cors.ts'

let cors: Record<string, string> = {}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

// deno-lint-ignore no-explicit-any
async function all(sb: any, table: string, order: string) {
  const rows: unknown[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from(table).select('*').order(order).range(from, from + 999)
    if (error) throw error
    rows.push(...(data ?? []))
    if (!data || data.length < 1000) break
  }
  return rows
}

Deno.serve(async (req) => {
  cors = corsFor(req)
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) return json({ error: 'Not signed in.' }, 401)
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, (Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('SUPABASE_PUBLISHABLE_KEY'))!, { global: { headers: { Authorization: authHeader } } })
    // 'sync' re-checks and stores the status; 'done' marks it done only if every check passes; 'reopen' undoes done.
    const { shipment_id, action = 'sync' } = (await req.json()) as { shipment_id: string; action?: 'sync' | 'done' | 'reopen' }

    const { data: ship, error } = await sb.from('shipments').select('*').eq('id', shipment_id).single()
    if (error || !ship?.review) return json({ error: 'Shipment not found or not read yet.' }, 404)
    const [{ data: docs }, { data: fields }, tariff, control_list, scl, chapter_notes, meta, { data: history }] = await Promise.all([
      sb.from('documents').select('*').eq('shipment_id', shipment_id),
      sb.from('extracted_fields').select('*').eq('shipment_id', shipment_id),
      all(sb, 'tariff_current', 'hs_code'), all(sb, 'control_list_current', 'hs_code'), all(sb, 'scl_current', 'hs_code'), all(sb, 'chapter_notes_current', 'chapter'),
      sb.from('reference_versions').select('is_sample').eq('status', 'active'),
      sb.from('hs_history').select('supplier,product_key,hs_code,times_used'),
    ])

    const map: Record<string, ReviewField> = {}
    for (const def of FIELD_DEFS) {
      const x = (fields ?? []).find((f: Record<string, unknown>) => f.field_name === def.key) as Record<string, unknown> | undefined
      map[def.key] = {
        key: def.key, label: def.label, group: def.group, value: (x?.value as string) ?? '', source: (x?.source as ReviewField['source']) ?? null,
        page: (x?.source_page as number) ?? null, confidence: x?.confidence == null ? null : Number(x.confidence),
        state: (x?.review_status as ReviewField['state']) ?? 'missing', verified: !!x?.verified, edited: !!x?.edited,
      }
    }
    const review = { ...(ship.review as Omit<ReviewState, 'fields'>), fields: map } as ReviewState
    const extracted = (docs ?? []).map((d: Record<string, unknown>) => d.extraction as ExtractedDocument | null).filter((e): e is ExtractedDocument => !!e)
    const ref: ReferenceData = { tariff, control_list, scl, chapter_notes, is_sample: !(meta.data ?? []).length || (meta.data ?? []).some((v: { is_sample: boolean }) => v.is_sample) } as ReferenceData

    const a = analyse({
      review, extracted, ref, read: true, history: (history ?? []) as HsHistoryRow[],
      docs: (docs ?? []).map((d: Record<string, unknown>) => ({ id: d.id as string, type: d.type as DocType, name: d.name as string })),
    })
    // The one place a status is decided. A shipment is 'done' only if the agent asked for it AND every check passes now.
    const ready = a.readiness.ready
    const status =
      action === 'done' ? (ready ? 'done' : 'needs_checking')
      : action === 'reopen' ? (ready ? 'ready' : 'needs_checking')
      : ship.status === 'done' && ready ? 'done' : ready ? 'ready' : 'needs_checking'

    await sb.from('validation_issues').delete().eq('shipment_id', shipment_id)
    if (a.issues.length) {
      const { error: e2 } = await sb.from('validation_issues').insert(
        a.issues.map((i) => ({
          shipment_id, company_id: ship.company_id, issue_key: i.id, kind: i.kind, severity: i.severity, doc_a: i.doc_a, doc_b: i.doc_b,
          value_a: i.value_a, value_b: i.value_b, status: i.status, title: i.title, explanation: i.explanation,
        })),
      )
      if (e2) throw e2
    }
    // Only the server may write the status column (see migration 0006), so it uses the service role. The user's own
    // client already proved this shipment is theirs by reading it above under row-level security.
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    if (!serviceKey) return json({ error: 'The server is missing its service key, so the status cannot be saved.' }, 500)
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey)
    const { error: e3 } = await admin.from('shipments').update({ status }).eq('id', shipment_id).eq('company_id', ship.company_id)
    if (e3) throw e3
    return json({ status, readiness: a.readiness, issues: a.issues.length })
  } catch (e) {
    // Database errors are plain objects, not Error instances: report their message instead of hiding it.
    const msg = e instanceof Error ? e.message : (e as { message?: string; details?: string } | null)?.message
    return json({ error: msg ?? 'Unexpected error.' }, 500)
  }
})
