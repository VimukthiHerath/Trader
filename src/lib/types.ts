import type { AgentSettings, DocRecord, ExtractedDocument, HsHistoryRow, Issue, ReferenceData, ReviewState, ShipmentStatus, DocType } from '@core/types.ts'

export type Stage = 'draft' | 'reading' | 'review'

export interface AuditEntry {
  at: string
  who?: string
  action: string
  detail: string
}

export interface ShipmentRecord {
  id: string
  reference: string
  importer: string
  goods: string
  created_at: string
  stage: Stage
  status: ShipmentStatus
  /** True when values came from Demo Mode sample readings, not from the AI reading the uploaded files. */
  demo_reading: boolean
  docs: DocRecord[]
  extracted: ExtractedDocument[]
  review: ReviewState | null
  audit: AuditEntry[]
}

export interface UploadItem {
  id: string
  name: string
  type: DocType
  suggested_type: DocType
  file?: File
}

export interface Store {
  readonly kind: 'demo' | 'live'
  list(): Promise<ShipmentRecord[]>
  get(id: string): Promise<ShipmentRecord | null>
  save(rec: ShipmentRecord, issues?: Issue[]): Promise<void>
  remove(id: string): Promise<void>
  addAudit(rec: ShipmentRecord, action: string, detail: string): Promise<ShipmentRecord>
  /** Importers this company has done shipments for, newest first, with the TIN last used for each (if any). */
  importers(): Promise<{ name: string; tin: string }[]>
  getSettings(): Promise<AgentSettings>
  saveSettings(s: AgentSettings): Promise<void>
  reference(): Promise<ReferenceData>
  /** The full text of one chapter's notes (loaded on demand because it is long). */
  chapterNotes(chapter: string): Promise<string | null>
  history(): Promise<HsHistoryRow[]>
  recordHs(supplier: string, goods: string, code: string): Promise<void>
  /** Suggest a document type for each file (live mode: files must already be attached). */
  classify(rec: ShipmentRecord, items: UploadItem[]): Promise<DocType[]>
  /** Store the original files. Live mode puts them in Supabase Storage. */
  attachFiles(rec: ShipmentRecord, items: UploadItem[]): Promise<void>
  /** The reading layer. Returns typed JSON per document. */
  readDocuments(rec: ShipmentRecord, scenario?: 'simple' | 'complex', only?: string[]): Promise<{ extracted: ExtractedDocument[]; demo: boolean; warnings?: string[] }>
  fileUrl(rec: ShipmentRecord, docId: string): Promise<string | null>
  /** Platform admin (runs TradeFlow itself, not a company user). Demo Mode is always admin. */
  isAdmin(): Promise<boolean>
  /** Live mode only: re-run every check on the server from the saved record. */
  verifyOnServer?(id: string, action?: 'sync' | 'done' | 'reopen'): Promise<{ status: string }>
}
