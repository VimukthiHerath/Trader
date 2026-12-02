// Live store: Supabase Postgres (row-level security per company), Storage for originals, Edge Functions for the AI.
// The browser never sees an AI key: reading happens in the `read-documents` Edge Function.
import { FIELD_DEFS } from '@core/build.ts'
import type {
  AgentSettings, DocRecord, DocType, ExtractedDocument, HsHistoryRow, Issue, ReferenceData, ReferenceVersion, ReviewField, ReviewState,
} from '@core/types.ts'
import { productKey, supplierKey } from '@core/hs.ts'
import { cacheGet, cacheSet } from './idbCache.ts'
import { localStore } from './localStore.ts'
import { supabase } from './supabase.ts'
import { suggestTypeFromName } from '@/data/demo.ts'
import type { AuditEntry, ShipmentRecord, Store, UploadItem } from './types.ts'

function db() {
  if (!supabase) throw new Error('Supabase is not configured.')
  return supabase
}

let companyIdCache: string | null = null
async function companyId(): Promise<string> {
  if (companyIdCache) return companyIdCache
  const { data: u } = await db().auth.getUser()
  if (!u.user) throw new Error('Not signed in.')
  const { data, error } = await db().from('profiles').select('company_id').eq('user_id', u.user.id).single()
  if (error || !data) throw new Error('Your account has no company yet.')
  companyIdCache = data.company_id as string
  return companyIdCache
}
export function resetCompanyCache() {
  companyIdCache = null
  refCache = null
}

async function fetchAll<T>(table: string, order: string, columns = '*'): Promise<T[]> {
  const out: T[] = []
  const page = 1000
  for (let from = 0; ; from += page) {
    // A stable order is required, otherwise pages can overlap or skip rows.
    const { data, error } = await db().from(table).select(columns).order(order).range(from, from + page - 1)
    if (error) throw error
    out.push(...((data ?? []) as T[]))
    if (!data || data.length < page) break
  }
  return out
}

let refCache: ReferenceData | null = null

// One server re-check per shipment shortly after the last save (not one per keystroke).
const syncTimers = new Map<string, ReturnType<typeof setTimeout>>()
function scheduleServerSync(id: string) {
  clearTimeout(syncTimers.get(id))
  syncTimers.set(id, setTimeout(() => {
    syncTimers.delete(id)
    void db().functions.invoke('analyse-shipment', { body: { shipment_id: id, action: 'sync' } }).catch(() => undefined)
  }, 1200))
}

interface ShipmentRow {
  id: string
  reference: string
  importer: string
  goods: string | null
  created_at: string
  stage: ShipmentRecord['stage']
  status: ShipmentRecord['status']
  demo_reading: boolean
  review: Omit<ReviewState, 'fields'> | null
}

function rowToRecord(r: ShipmentRow): ShipmentRecord {
  return {
    id: r.id,
    reference: r.reference,
    importer: r.importer,
    goods: r.goods ?? '',
    created_at: r.created_at,
    stage: r.stage,
    status: r.status,
    demo_reading: r.demo_reading,
    docs: [],
    extracted: [],
    review: null,
    audit: [],
  }
}

export const supabaseStore: Store = {
  kind: 'live',

  async list() {
    const { data, error } = await db().from('shipments').select('id,reference,importer,goods,created_at,stage,status,demo_reading,review').order('created_at', { ascending: false })
    if (error) throw error
    return (data as ShipmentRow[]).map(rowToRecord)
  },

  async get(id) {
    const { data: row, error } = await db().from('shipments').select('*').eq('id', id).maybeSingle()
    if (error) throw error
    if (!row) return null
    const rec = rowToRecord(row as ShipmentRow)
    const [docs, fields, reviews] = await Promise.all([
      db().from('documents').select('*').eq('shipment_id', id).order('created_at'),
      db().from('extracted_fields').select('*').eq('shipment_id', id),
      db().from('reviews').select('*').eq('shipment_id', id).order('created_at'),
    ])
    // A failed query must NEVER look like "no data": the screen would show blanks and the next autosave would
    // write them over the real values.
    const failed = docs.error ?? fields.error ?? reviews.error
    if (failed) throw new Error(`Could not load this shipment (${failed.message}). Nothing was changed. Reload to try again.`)
    if ((row as ShipmentRow).review && !(fields.data ?? []).length) {
      throw new Error('This shipment has no saved values. Use "Read again" to rebuild it from its documents.')
    }
    rec.docs = ((docs.data ?? []) as Record<string, unknown>[]).map((d) => ({
      id: d.id as string, type: d.type as DocType, name: d.name as string,
      suggested_type: (d.suggested_type as DocType) ?? undefined, file_path: (d.file_path as string) ?? undefined,
    }))
    rec.extracted = ((docs.data ?? []) as Record<string, unknown>[]).map((d) => d.extraction as ExtractedDocument | null).filter((x): x is ExtractedDocument => !!x)
    rec.audit = ((reviews.data ?? []) as Record<string, unknown>[]).map((r): AuditEntry => ({
      at: r.created_at as string, action: r.action as string, detail: (r.detail as string) ?? '',
    }))
    const base = (row as ShipmentRow).review
    if (base) {
      const map: Record<string, ReviewField> = {}
      for (const def of FIELD_DEFS) {
        const x = ((fields.data ?? []) as Record<string, unknown>[]).find((f) => f.field_name === def.key)
        map[def.key] = {
          key: def.key, label: def.label, group: def.group,
          value: (x?.value as string) ?? '',
          source: (x?.source as ReviewField['source']) ?? null,
          page: (x?.source_page as number) ?? null,
          confidence: x?.confidence === null || x?.confidence === undefined ? null : Number(x.confidence),
          state: (x?.review_status as ReviewField['state']) ?? 'missing',
          verified: !!x?.verified,
          edited: !!x?.edited,
        }
      }
      rec.review = { ...base, fields: map }
    }
    return rec
  },

  async save(rec, issues?: Issue[]) {
    const cid = await companyId()
    const { fields, ...reviewRest } = rec.review ?? ({ fields: {} } as ReviewState)
    // No `status` here on purpose: the database refuses it from the browser. Only the server's checks decide it.
    // Update first, insert only if the shipment is new. (An upsert would also try to rewrite id and company_id,
    // which users are deliberately not allowed to change.)
    const values = {
      reference: rec.reference, importer: rec.importer, goods: rec.goods, stage: rec.stage, demo_reading: rec.demo_reading,
      review: rec.review ? reviewRest : null, updated_at: new Date().toISOString(),
    }
    const { data: updated, error: e0 } = await db().from('shipments').update(values).eq('id', rec.id).select('id')
    if (e0) throw e0
    if (!updated?.length) {
      const { error: e1 } = await db().from('shipments').insert({ id: rec.id, company_id: cid, ...values })
      if (e1) throw e1
    }

    if (rec.docs.length) {
      const { error } = await db().from('documents').upsert(
        rec.docs.map((d) => ({
          id: d.id, shipment_id: rec.id, company_id: cid, name: d.name, type: d.type, suggested_type: d.suggested_type ?? null,
          status: rec.extracted.some((e) => e.doc_id === d.id) ? 'read' : 'uploaded',
          extraction: rec.extracted.find((e) => e.doc_id === d.id) ?? null,
        })),
      )
      if (error) throw error
    }
    // Remove documents the agent took out of the set.
    const keep = rec.docs.map((d) => d.id)
    const del = db().from('documents').delete().eq('shipment_id', rec.id)
    const { error: e2 } = keep.length ? await del.not('id', 'in', `(${keep.join(',')})`) : await del
    if (e2) throw e2

    if (rec.review) {
      // Upsert, never delete-then-insert: a failure halfway can then never leave a shipment without its values.
      const rows = Object.values(fields).map((f) => ({
        shipment_id: rec.id, company_id: cid,
        document_id: rec.docs.find((d) => d.type === f.source)?.id ?? null,
        field_name: f.key, value: f.value, confidence: f.confidence, source_page: f.page,
        review_status: f.state, verified: f.verified, edited: f.edited, source: f.source,
      }))
      if (rows.length) {
        const { error } = await db().from('extracted_fields').upsert(rows, { onConflict: 'shipment_id,field_name' })
        if (error) throw error
      }
    }
    if (issues) {
      await db().from('validation_issues').delete().eq('shipment_id', rec.id)
      if (issues.length) {
        const { error } = await db().from('validation_issues').insert(
          issues.map((i) => ({
            shipment_id: rec.id, company_id: cid, issue_key: i.id, kind: i.kind, severity: i.severity, doc_a: i.doc_a, doc_b: i.doc_b,
            value_a: i.value_a, value_b: i.value_b, status: i.status, title: i.title, explanation: i.explanation,
          })),
        )
        if (error) throw error
      }
    }
    // Let the server re-run every check and store the status. Quiet and debounced: it must never slow typing down.
    if (rec.review && rec.stage === 'review') scheduleServerSync(rec.id)
  },

  async remove(id) {
    // Delete the original files too, otherwise they would sit in Storage forever with nothing pointing at them.
    const { data: docs } = await db().from('documents').select('file_path').eq('shipment_id', id)
    const paths = (docs ?? []).map((d) => d.file_path as string | null).filter((p): p is string => !!p)
    if (paths.length) await db().storage.from('documents').remove(paths)
    const { error } = await db().from('shipments').delete().eq('id', id)
    if (error) throw error
  },

  /** Ask the server to re-run every check from the saved record and decide the status. Same code as the browser. */
  async verifyOnServer(id: string, action: 'sync' | 'done' | 'reopen' = 'sync') {
    const { data, error } = await db().functions.invoke('analyse-shipment', { body: { shipment_id: id, action } })
    if (error) throw error
    return data as { status: string }
  },

  async addAudit(rec, action, detail) {
    const cid = await companyId()
    const { error } = await db().from('reviews').insert({ shipment_id: rec.id, company_id: cid, action, detail })
    if (error) throw error
    return { ...rec, audit: [...rec.audit, { at: new Date().toISOString(), action, detail }] }
  },

  async importers() {
    const { data: ships } = await db().from('shipments').select('id,importer,created_at').neq('stage', 'draft').order('created_at', { ascending: false }).limit(500)
    const { data: tins } = await db().from('extracted_fields').select('shipment_id,value').eq('field_name', 'importer_tin').neq('value', '')
    const tinOf = new Map((tins ?? []).map((t) => [t.shipment_id as string, t.value as string]))
    const seen = new Map<string, { name: string; tin: string }>()
    for (const s of ships ?? []) {
      const name = String(s.importer ?? '').trim()
      if (!name) continue
      const tin = tinOf.get(s.id as string) ?? ''
      const have = seen.get(name.toLowerCase())
      if (!have) seen.set(name.toLowerCase(), { name, tin })
      else if (!have.tin && tin) have.tin = tin
    }
    return [...seen.values()]
  },

  async isAdmin() {
    const { data: u } = await db().auth.getUser()
    if (!u.user) return false
    const { data } = await db().from('profiles').select('role').eq('user_id', u.user.id).maybeSingle()
    return data?.role === 'admin'
  },

  async getSettings(): Promise<AgentSettings> {
    const cid = await companyId()
    const { data, error } = await db().from('companies').select('agent_name,agent_tin,office_of_entry,export_format').eq('id', cid).single()
    if (error) throw error
    return {
      agent_name: data.agent_name ?? '', agent_tin: data.agent_tin ?? '',
      office_of_entry: data.office_of_entry ?? 'Colombo', export_format: (data.export_format as AgentSettings['export_format']) ?? 'xlsx',
    }
  },

  async saveSettings(s) {
    const cid = await companyId()
    const { error } = await db().from('companies').update({ ...s }).eq('id', cid)
    if (error) throw error
  },

  async reference(): Promise<ReferenceData> {
    if (refCache) return refCache
    // Which versions are live right now? (A few rows: cheap.)
    const { data: vdata, error: verr } = await db().from('reference_versions').select('id,kind,label,effective_date,valid_until,imported_at,is_sample').eq('status', 'active')
    if (verr) throw verr
    const rows = (vdata ?? []) as (ReferenceVersion & { id: string })[]
    const vs: ReferenceVersion[] = rows.map(({ id: _id, ...v }) => v)
    // The cache is keyed by those version ids, so activating a new Customs version refreshes it automatically.
    const cacheKey = 'reference:' + rows.map((r) => r.id).sort().join(',')
    if (rows.length) {
      const hit = await cacheGet<ReferenceData>(cacheKey)
      if (hit) return (refCache = hit)
    }
    // Only the ACTIVE version of each dataset is visible through the *_current views.
    // Chapter notes are long, so only titles are loaded here; the notes are fetched when someone opens them.
    const [tariff, control_list, scl, chapter_notes] = await Promise.all([
      fetchAll<ReferenceData['tariff'][number]>('tariff_current', 'hs_code'),
      fetchAll<ReferenceData['control_list'][number]>('control_list_current', 'hs_code'),
      fetchAll<ReferenceData['scl'][number]>('scl_current', 'hs_code'),
      fetchAll<ReferenceData['chapter_notes'][number]>('chapter_notes_current', 'chapter', 'chapter,title'),
    ])
    refCache = { tariff, control_list, scl, chapter_notes, versions: vs, is_sample: vs.length === 0 || vs.some((v) => v.is_sample) }
    if (rows.length) void cacheSet(cacheKey, refCache)
    return refCache
  },

  async chapterNotes(chapter: string) {
    const { data } = await db().from('chapter_notes_current').select('notes').eq('chapter', chapter).maybeSingle()
    return (data?.notes as string | null) ?? null
  },

  async history() {
    const { data, error } = await db().from('hs_history').select('supplier,product_key,hs_code,times_used')
    if (error) throw error
    return (data ?? []) as HsHistoryRow[]
  },

  async recordHs(supplier, goods, code) {
    const cid = await companyId()
    const s = supplierKey(supplier)
    const p = productKey(goods)
    if (!s || !p) return
    const { data } = await db().from('hs_history').select('id,times_used').eq('supplier', s).eq('product_key', p).eq('hs_code', code).maybeSingle()
    if (data) await db().from('hs_history').update({ times_used: data.times_used + 1, last_used: new Date().toISOString() }).eq('id', data.id)
    else await db().from('hs_history').insert({ company_id: cid, supplier: s, product_key: p, hs_code: code })
  },

  async attachFiles(rec, items: UploadItem[]) {
    const cid = await companyId()
    for (const it of items) {
      if (!it.file) continue
      const safe = it.name.replace(/[^\w.\- ]+/g, '_')
      const path = `${cid}/${rec.id}/${it.id}-${safe}`
      const { error } = await db().storage.from('documents').upload(path, it.file, { upsert: true, contentType: it.file.type || undefined })
      if (error) throw error
      const doc = rec.docs.find((d) => d.id === it.id)
      if (doc) doc.file_path = path
      const { error: e2 } = await db().from('documents').upsert({
        id: it.id, shipment_id: rec.id, company_id: cid, name: it.name, type: it.type, suggested_type: it.suggested_type, file_path: path,
      })
      if (e2) throw e2
    }
  },

  async classify(rec, items) {
    const fallback = items.map((i) => suggestTypeFromName(i.name))
    try {
      const { data, error } = await db().functions.invoke('read-documents', { body: { mode: 'classify', shipment_id: rec.id, doc_ids: items.map((i) => i.id) } })
      if (error || !data || data.demo || !Array.isArray(data.types)) return fallback
      // "other" from the reader means "couldn't tell": the file-name guess is better than nothing.
      return items.map((_, i) => (data.types[i] && data.types[i] !== 'other' ? (data.types[i] as DocType) : fallback[i]))
    } catch {
      return fallback
    }
  },

  async readDocuments(rec, scenario, only) {
    try {
      const { data, error } = await db().functions.invoke('read-documents', { body: { mode: 'extract', shipment_id: rec.id, doc_ids: only } })
      // A limit is a clear message to the agent, never a silent fall-back to demo data.
      if (!error && data?.limited) throw new Error(`The documents could not be read. ${data.message}`)
      if (!error && data && !data.demo && Array.isArray(data.extracted)) {
        const skipped = (data.skipped ?? []) as { name: string; reason: string }[]
        // Never show an empty review as if the documents had been read.
        if (data.extracted.length === 0 && skipped.length) {
          throw new Error(`The documents could not be read. ${skipped[0].name}: ${skipped[0].reason.slice(0, 220)}`)
        }
        return { extracted: data.extracted as ExtractedDocument[], demo: false, warnings: skipped.map((s) => `${s.name} was not read: ${s.reason.slice(0, 160)}`) }
      }
    } catch (e) {
      if (e instanceof Error && e.message.startsWith('The documents could not be read')) throw e
      /* otherwise fall through to Demo Mode below */
    }
    // No AI key configured (or the function is not deployed): clearly-labelled Demo Mode readings.
    return localStore.readDocuments(rec, scenario, only)
  },

  async fileUrl(rec, docId) {
    const d: DocRecord | undefined = rec.docs.find((x) => x.id === docId)
    if (!d?.file_path) return null
    const { data } = await db().storage.from('documents').createSignedUrl(d.file_path, 3600)
    return data?.signedUrl ?? null
  },
}
