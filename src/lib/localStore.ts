// Demo Mode store. Everything stays in this browser (localStorage). Original files are held in memory only.
import type { AgentSettings, DocType, ExtractedDocument, HsHistoryRow, ReferenceData } from '@core/types.ts'
import { productKey, supplierKey } from '@core/hs.ts'
import { SAMPLE_REFERENCE } from '@/data/referenceSample.ts'
import { SCENARIOS, suggestTypeFromName } from '@/data/demo.ts'
import type { ShipmentRecord, Store, UploadItem } from './types.ts'

const K = { ships: 'tradeflow.demo.shipments', settings: 'tradeflow.demo.settings', history: 'tradeflow.demo.hs_history' }

const DEFAULT_SETTINGS: AgentSettings = { agent_name: '', agent_tin: '', office_of_entry: 'Colombo', export_format: 'xlsx' }

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* storage full or blocked: demo data simply won't persist */
  }
}

/** Files uploaded in this session. Not persisted: Demo Mode never uploads anything anywhere. */
const sessionFiles = new Map<string, File>()

export const localStore: Store = {
  kind: 'demo',

  async list() {
    return read<ShipmentRecord[]>(K.ships, []).sort((a, b) => b.created_at.localeCompare(a.created_at))
  },
  async get(id) {
    return read<ShipmentRecord[]>(K.ships, []).find((s) => s.id === id) ?? null
  },
  async save(rec) {
    const all = read<ShipmentRecord[]>(K.ships, [])
    const i = all.findIndex((s) => s.id === rec.id)
    if (i >= 0) all[i] = rec
    else all.push(rec)
    write(K.ships, all)
  },
  async remove(id) {
    write(K.ships, read<ShipmentRecord[]>(K.ships, []).filter((s) => s.id !== id))
  },
  async addAudit(rec, action, detail) {
    // Read the stored copy so a pending edit elsewhere is never overwritten by a stale record.
    const fresh = (await this.get(rec.id)) ?? rec
    const next = { ...fresh, audit: [...fresh.audit, { at: new Date().toISOString(), who: 'You', action, detail }] }
    await this.save(next)
    return next
  },
  async isAdmin() {
    return true
  },
  async importers() {
    const seen = new Map<string, { name: string; tin: string }>()
    for (const s of await this.list()) {
      const key = s.importer.trim().toLowerCase()
      if (!key) continue
      const tin = s.review?.fields.importer_tin?.value ?? ''
      const have = seen.get(key)
      if (!have) seen.set(key, { name: s.importer.trim(), tin })
      else if (!have.tin && tin) have.tin = tin
    }
    return [...seen.values()]
  },
  async getSettings() {
    return { ...DEFAULT_SETTINGS, ...read<Partial<AgentSettings>>(K.settings, {}) }
  },
  async saveSettings(s) {
    write(K.settings, s)
  },
  async reference(): Promise<ReferenceData> {
    return SAMPLE_REFERENCE
  },
  async chapterNotes() {
    return null // the demo sample has chapter titles only
  },
  async history() {
    return read<HsHistoryRow[]>(K.history, [])
  },
  async recordHs(supplier, goods, code) {
    const s = supplierKey(supplier)
    const p = productKey(goods)
    if (!s || !p) return
    const all = read<HsHistoryRow[]>(K.history, [])
    const hit = all.find((h) => h.supplier === s && h.product_key === p && h.hs_code === code)
    if (hit) hit.times_used += 1
    else all.push({ supplier: s, product_key: p, hs_code: code, times_used: 1 })
    write(K.history, all)
  },
  async classify(_rec, items) {
    return items.map((i) => suggestTypeFromName(i.name))
  },
  async attachFiles(_rec, items: UploadItem[]) {
    for (const it of items) if (it.file) sessionFiles.set(it.id, it.file)
  },
  async readDocuments(rec, scenario, only) {
    // Demo Mode: no file is read. Each uploaded document type gets its pre-generated sample reading, and only if
    // a document of that type was actually uploaded. Nothing is filled from a document that wasn't uploaded.
    const sc = SCENARIOS.find((s) => s.id === scenario) ?? SCENARIOS[0]
    const docs = only ? rec.docs.filter((d) => only.includes(d.id)) : rec.docs
    const byType: Record<string, string> = {}
    for (const d of docs) if (!byType[d.type]) byType[d.type] = d.id
    const all = sc.extracted(byType)
    const extracted: ExtractedDocument[] = []
    for (const e of all) {
      const doc = docs.find((d) => d.type === e.type)
      if (doc) extracted.push({ ...e, doc_id: doc.id })
    }
    await new Promise((r) => setTimeout(r, 150))
    return { extracted, demo: true }
  },
  async fileUrl(_rec, docId) {
    const f = sessionFiles.get(docId)
    return f ? URL.createObjectURL(f) : null
  },
}

export function demoSuggest(name: string): DocType {
  return suggestTypeFromName(name)
}
