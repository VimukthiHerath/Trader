// The shipment lifecycle: create -> read (AI) -> build review (code) -> check (code) -> save.
import { analyse } from '@core/analyse.ts'
import { buildReview, mergeReview } from '@core/build.ts'
import { READABLE_DOC_TYPES } from '@core/rules.ts'
import type { AgentSettings, DocRecord, HsHistoryRow, ReferenceData, ReviewState } from '@core/types.ts'
import { demoDocs, SCENARIOS, type DemoScenario } from '@/data/demo.ts'
import { statusFor } from './shipment.ts'
import type { ShipmentRecord, Store, UploadItem } from './types.ts'

export function newRecord(importer: string, reference = ''): ShipmentRecord {
  return {
    id: crypto.randomUUID(),
    reference,
    importer,
    goods: '',
    created_at: new Date().toISOString(),
    stage: 'draft',
    status: 'needs_checking',
    demo_reading: false,
    docs: [],
    extracted: [],
    review: null,
    audit: [],
  }
}

/** Run the checks, derive the list columns, and save. Called after every edit on the review screen. */
export async function persist(
  store: Store,
  rec: ShipmentRecord,
  review: ReviewState,
  ref: ReferenceData,
  history: HsHistoryRow[],
): Promise<ShipmentRecord> {
  const a = analyse({ review, extracted: rec.extracted, docs: rec.docs, ref, history, read: true })
  const goods = review.fields.goods_description?.value || rec.goods
  const reference = rec.reference || review.fields.invoice_no?.value || ''
  const wasDone = rec.status === 'done'
  const next: ShipmentRecord = { ...rec, review, goods, reference, status: statusFor(rec, a, wasDone && a.readiness.ready) }
  await store.save(next, a.issues)
  return next
}

export async function readAndBuild(
  store: Store,
  rec: ShipmentRecord,
  settings: AgentSettings,
  ref: ReferenceData,
  history: HsHistoryRow[],
  scenario?: 'simple' | 'complex',
): Promise<ShipmentRecord> {
  const { extracted, demo, warnings } = await store.readDocuments(rec, scenario)
  // The same importer again: bring their TIN across (only used when no document names one).
  const known = (await store.importers().catch(() => [])).find((i) => i.name.toLowerCase() === rec.importer.trim().toLowerCase())
  const review = buildReview(extracted, { importer_name: rec.importer, settings, importer_tin: known?.tin })
  const withData: ShipmentRecord = { ...rec, extracted, stage: 'review', demo_reading: demo }
  const saved = await persist(store, withData, review, ref, history)
  return store.addAudit(saved, 'Read documents', demo ? 'Demo Mode: sample readings, no document was read.' : `${extracted.length} documents read.${warnings?.length ? ' NOT READ: ' + warnings.join(' ') : ''}`)
}

/**
 * Add more documents to a shipment that has already been read: read ONLY the new ones, then merge them in without
 * touching anything the agent has edited, verified or confirmed. If reading fails, the shipment is put back as it was.
 */
export function scenarioFor(rec: ShipmentRecord): 'simple' | 'complex' {
  return SCENARIOS.find((s) => s.importer === rec.importer)?.id ?? 'simple'
}

/** Documents of a readable type that have no reading: a read failed, or it was never attempted. */
export function unreadDocs(rec: ShipmentRecord): DocRecord[] {
  return rec.docs.filter((d) => READABLE_DOC_TYPES.includes(d.type) && !rec.extracted.some((e) => e.doc_id === d.id))
}

/**
 * Read some documents (new ones, and/or ones that failed before) and merge them into the shipment WITHOUT touching
 * anything the agent has edited, verified or confirmed. If reading fails, the shipment is put back as it was.
 */
export async function readMore(
  store: Store,
  rec: ShipmentRecord,
  items: UploadItem[],
  retryIds: string[],
  settings: AgentSettings,
  ref: ReferenceData,
  history: HsHistoryRow[],
): Promise<{ rec: ShipmentRecord; warnings: string[] }> {
  if (!rec.review) throw new Error('This shipment has not been read yet.')
  const newDocs: DocRecord[] = items.map((i) => ({ id: i.id, type: i.type, name: i.name, suggested_type: i.suggested_type }))
  const withDocs: ShipmentRecord = { ...rec, docs: [...rec.docs, ...newDocs] }
  const ids = [...items.map((i) => i.id), ...retryIds]
  const types = ids.map((id) => withDocs.docs.find((d) => d.id === id)?.type)
  try {
    if (items.length) {
      await store.save(withDocs)
      await store.attachFiles(withDocs, items)
    }
    const { extracted, demo, warnings = [] } = await store.readDocuments(withDocs, scenarioFor(rec), ids)
    const allExtracted = [...rec.extracted.filter((e) => !ids.includes(e.doc_id)), ...extracted]
    const fresh = buildReview(allExtracted, { importer_name: rec.importer, settings })
    const merged = mergeReview(rec.review, fresh, { invoiceChanged: types.includes('commercial_invoice'), packingChanged: types.includes('packing_list') })
    const saved = await persist(store, { ...withDocs, extracted: allExtracted, demo_reading: rec.demo_reading || demo }, merged, ref, history)
    const names = ids.map((id) => withDocs.docs.find((d) => d.id === id)?.name).filter(Boolean).join(', ')
    const detail = names + (warnings.length ? `. NOT READ: ${warnings.join(' ')}` : '')
    const action = items.length ? 'Added documents' : 'Read documents again'
    await store.addAudit(saved, action, detail)
    return { rec: { ...saved, audit: [...saved.audit, { at: new Date().toISOString(), who: 'You', action, detail }] }, warnings }
  } catch (e) {
    await store.save(rec).catch(() => undefined) // back to how it was: no half-added documents
    throw e
  }
}

export const addDocuments = (store: Store, rec: ShipmentRecord, items: UploadItem[], settings: AgentSettings, ref: ReferenceData, history: HsHistoryRow[]) =>
  readMore(store, rec, items, [], settings, ref, history)

/** Start over from the readings already saved: no AI call, so it costs nothing. The agent's edits are discarded. */
export async function rebuildFromSaved(store: Store, rec: ShipmentRecord, settings: AgentSettings, ref: ReferenceData, history: HsHistoryRow[]): Promise<ShipmentRecord> {
  const review = buildReview(rec.extracted, { importer_name: rec.importer, settings })
  const saved = await persist(store, { ...rec, stage: 'review', status: 'needs_checking' }, review, ref, history)
  return store.addAudit(saved, 'Rebuilt from the saved readings', 'Earlier edits were discarded.')
}

/** Ask the reader to read every document again. Costs one AI call per document. The agent's edits are discarded. */
export async function readAgain(store: Store, rec: ShipmentRecord, settings: AgentSettings, ref: ReferenceData, history: HsHistoryRow[]): Promise<ShipmentRecord> {
  const done = await readAndBuild(store, { ...rec, extracted: [], review: null, stage: 'reading', status: 'needs_checking' }, settings, ref, history, scenarioFor(rec))
  return store.addAudit(done, 'Read the documents again', 'Earlier edits were discarded.')
}

/** Create a ready-to-read sample shipment (Demo Mode). Files are placeholders, not uploads. */
export async function createSample(store: Store, s: DemoScenario): Promise<ShipmentRecord> {
  const { docs } = demoDocs(s)
  const rec = { ...newRecord(s.importer), docs, stage: 'reading' as const }
  await store.save(rec)
  return rec
}

export function scenarioById(id: string | null | undefined): DemoScenario {
  return SCENARIOS.find((s) => s.id === id) ?? SCENARIOS[0]
}

export type { DocRecord }
