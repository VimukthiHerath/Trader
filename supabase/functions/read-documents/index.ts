// READING LAYER. The only place an AI model is called. Returns typed JSON; it never does arithmetic or applies customs rules.
// Deploy:  supabase functions deploy read-documents
// Secret:  supabase secrets set ANTHROPIC_API_KEY=...   (optional: READER_MODEL)
// Without a key it answers { demo: true } and the app falls back to clearly-labelled Demo Mode.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { encodeBase64 } from 'jsr:@std/encoding@1/base64'
import { DOC_TYPES, READ_TYPES, schemaFor } from '../_shared/schemas.ts'
import type { DocType, ExtractedDocument, InvoiceLine, PackingLine, ReadValue } from '../_shared/core/types.ts'
import { DAILY_READ_LIMIT, MAX_DOCS_PER_REQUEST, MAX_UPLOAD_BYTES, MAX_UPLOAD_MB } from '../_shared/core/rules.ts'

import { corsFor } from '../_shared/cors.ts'

let cors: Record<string, string> = {}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const MODEL = Deno.env.get('READER_MODEL') ?? 'claude-sonnet-5-5'

type Block = Record<string, unknown>

function fileBlock(name: string, mime: string, bytes: Uint8Array): Block {
  const data = encodeBase64(bytes)
  const isPdf = mime === 'application/pdf' || /\.pdf$/i.test(name)
  return isPdf
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } }
    : { type: 'image', source: { type: 'base64', media_type: /\.png$/i.test(name) ? 'image/png' : 'image/jpeg', data } }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const READ_TIMEOUT_MS = 90_000
const MAX_TRIES = 3
/** Documents read at the same time. Keeps a 10-document shipment fast without hammering the API's rate limit. */
const PARALLEL = 3

/** Retries what is worth retrying (rate limit, overload, network, timeout) and fails fast on what is not (bad request). */
async function callModel(apiKey: string, content: Block[], tool: { name: string; description: string; input_schema: unknown }) {
  let lastError = 'unknown error'
  for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
    try {
      return await callModelOnce(apiKey, content, tool)
    } catch (e) {
      const err = e as Error & { retryable?: boolean }
      lastError = err.message
      if (!err.retryable || attempt === MAX_TRIES) break
      await sleep(800 * 2 ** (attempt - 1) + Math.random() * 400) // 0.8s, 1.6s (+ jitter)
    }
  }
  throw new Error(lastError)
}

async function callModelOnce(apiKey: string, content: Block[], tool: { name: string; description: string; input_schema: unknown }) {
  let res: Response
  try {
    res = await fetch('https://api.anthropic.com/v1/messages', {
    signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 8000,
      system:
        'You read trade documents for a Sri Lankan customs clearing agent. Respond only by calling the provided tool exactly once. ' +
        'Copy values exactly as printed. ' +
        'Use null when a value is not on the document: never guess or infer. Do not add up, convert or calculate anything. ' +
        'Report a confidence from 0 to 1 for every value, lower when text is blurry, handwritten, cropped or ambiguous.',
      tools: [tool],
      // Some models reject a forced tool_choice, so we ask for the tool in the prompt and verify it was called.
      tool_choice: { type: 'auto' },
      messages: [{ role: 'user', content }],
    }),
    })
  } catch (e) {
    const timedOut = (e as Error).name === 'TimeoutError' || (e as Error).name === 'AbortError'
    throw Object.assign(new Error(timedOut ? `The reader took longer than ${READ_TIMEOUT_MS / 1000} seconds.` : `Could not reach the reader: ${(e as Error).message}`), { retryable: true })
  }
  if (!res.ok) {
    const retryable = res.status === 429 || res.status === 529 || res.status >= 500
    throw Object.assign(new Error(`Reading service error ${res.status}: ${(await res.text()).slice(0, 300)}`), { retryable })
  }
  const body = await res.json()
  const use = (body.content as Block[]).find((b) => b.type === 'tool_use')
  // Occasionally the model answers in prose instead of calling the tool: one more try usually fixes it.
  if (!use) throw Object.assign(new Error('The reader returned no structured result.'), { retryable: true })
  return use.input as Record<string, unknown>
}

function cleanValue(v: unknown): ReadValue {
  const o = (v ?? {}) as Record<string, unknown>
  const val = o.value
  const c = typeof o.confidence === 'number' ? Math.min(1, Math.max(0, o.confidence)) : null
  return {
    value: typeof val === 'string' || typeof val === 'number' ? val : null,
    confidence: c,
    page: typeof o.page === 'number' ? o.page : null,
  }
}
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const strOrNull = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null)

Deno.serve(async (req) => {
  cors = corsFor(req)
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) return json({ error: 'Not signed in.' }, 401)
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, (Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('SUPABASE_PUBLISHABLE_KEY'))!, { global: { headers: { Authorization: authHeader } } })
    const { mode, shipment_id, doc_ids } = (await req.json()) as { mode: 'classify' | 'extract'; shipment_id: string; doc_ids?: string[] }

    const apiKey = Deno.env.get('ANTHROPIC_API_KEY')
    if (!apiKey) return json({ demo: true, reason: 'No AI key is configured.' })

    // RLS means these queries only ever see this user's company.
    const { data: docs, error } = await sb.from('documents').select('id,name,type,file_path').eq('shipment_id', shipment_id)
    if (error) throw error
    const wanted = (docs ?? []).filter((d) => (doc_ids ? doc_ids.includes(d.id) : true))

    const load = async (path: string, name: string) => {
      const { data, error: e } = await sb.storage.from('documents').download(path)
      if (e || !data) throw new Error(`Could not open ${name}.`)
      if (data.size > MAX_UPLOAD_BYTES) throw new Error(`${name} is larger than ${MAX_UPLOAD_MB} MB. Reduce or split it.`)
      if (!/\.(pdf|jpe?g|png)$/i.test(name)) throw new Error(`${name} is not a PDF, JPG or PNG file.`)
      return fileBlock(name, data.type, new Uint8Array(await data.arrayBuffer()))
    }

    if (mode === 'classify') {
      if ((doc_ids?.length ?? 0) > MAX_DOCS_PER_REQUEST) return json({ types: (doc_ids ?? []).map(() => 'other') })
      const types: DocType[] = await Promise.all(
        (doc_ids ?? []).map(async (id): Promise<DocType> => {
          const d = wanted.find((x) => x.id === id)
          if (!d?.file_path) return 'other'
          try {
            const out = await callModel(apiKey, [await load(d.file_path, d.name), { type: 'text', text: 'What kind of trade document is this?' }], {
              name: 'classify',
              description: 'Record the document type.',
              input_schema: { type: 'object', properties: { type: { type: 'string', enum: DOC_TYPES } }, required: ['type'] },
            })
            return DOC_TYPES.includes(out.type as DocType) ? (out.type as DocType) : 'other'
          } catch {
            return 'other' // the app falls back to guessing from the file name
          }
        }),
      )
      return json({ types })
    }

    // extract: read each document that has a schema. Documents the reader cannot handle are reported, never faked.
    const extracted: ExtractedDocument[] = []
    const skipped: { id: string; name: string; reason: string }[] = []

    // Spend limits, enforced here so they cannot be skipped from the browser.
    if (wanted.length > MAX_DOCS_PER_REQUEST) {
      return json({ limited: true, message: `That is more than ${MAX_DOCS_PER_REQUEST} documents at once. Add them in smaller groups.` })
    }
    const dayStart = new Date()
    dayStart.setUTCHours(0, 0, 0, 0)
    const { count: usedToday } = await sb.from('documents').select('id', { count: 'exact', head: true }).gte('read_at', dayStart.toISOString())
    const limit = Number(Deno.env.get('DAILY_READ_LIMIT') ?? DAILY_READ_LIMIT)
    if ((usedToday ?? 0) + wanted.length > limit) {
      return json({ limited: true, message: `Your company has reached today's limit of ${limit} documents read. It resets tomorrow (UTC). Contact support if you need more.` })
    }
    const results = new Map<string, ExtractedDocument>()
    const readOne = async (d: (typeof wanted)[number]) => {
      const type = d.type as DocType
      const schema = schemaFor(type)
      if (!READ_TYPES.includes(type) || !schema || !d.file_path) {
        skipped.push({ id: d.id, name: d.name, reason: 'Nothing to read from this document type.' })
        return
      }
      try {
        const out = await callModel(apiKey, [await load(d.file_path, d.name), { type: 'text', text: `Read this ${type.replace(/_/g, ' ')}.` }], {
          name: 'record_document',
          description: 'Record the values printed on the document.',
          input_schema: schema,
        })
        const fields: Record<string, ReadValue> = {}
        for (const [k, v] of Object.entries((out.fields ?? {}) as Record<string, unknown>)) fields[k] = cleanValue(v)
        const ex: ExtractedDocument = { doc_id: d.id, type, fields }
        if (Array.isArray(out.invoice_lines)) {
          ex.invoice_lines = (out.invoice_lines as Record<string, unknown>[]).map((l): InvoiceLine => ({
            description: String(l.description ?? ''), hs_code: strOrNull(l.hs_code), quantity: num(l.quantity), unit: strOrNull(l.unit),
            unit_price: num(l.unit_price), amount: num(l.amount), page: typeof l.page === 'number' ? l.page : null,
          }))
        }
        if (Array.isArray(out.packing_lines)) {
          ex.packing_lines = (out.packing_lines as Record<string, unknown>[]).map((l): PackingLine => ({
            description: String(l.description ?? ''), quantity: num(l.quantity), unit: strOrNull(l.unit),
            net_weight: num(l.net_weight), gross_weight: num(l.gross_weight), page: typeof l.page === 'number' ? l.page : null,
          }))
        }
        results.set(d.id, ex)
        await sb.from('documents').update({ extraction: ex, status: 'read', read_at: new Date().toISOString() }).eq('id', d.id)
      } catch (e) {
        await sb.from('documents').update({ status: 'failed' }).eq('id', d.id)
        skipped.push({ id: d.id, name: d.name, reason: e instanceof Error ? e.message : 'Could not be read.' })
      }
    }
    // A few documents at a time: a ten-document shipment takes about a third as long, without flooding the reader.
    let next = 0
    await Promise.all(
      Array.from({ length: Math.min(PARALLEL, wanted.length) }, async () => {
        while (next < wanted.length) await readOne(wanted[next++])
      }),
    )
    for (const d of wanted) {
      const ex = results.get(d.id)
      if (ex) extracted.push(ex) // keep the order the documents were added in
    }
    return json({ demo: false, extracted, skipped })
  } catch (e) {
    const msg = e instanceof Error ? e.message : (e as { message?: string } | null)?.message
    return json({ error: msg ?? 'Unexpected error.' }, 500)
  }
})
