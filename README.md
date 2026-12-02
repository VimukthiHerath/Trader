# TradeFlow AI

Trade-document prep for Sri Lankan clearing and forwarding agents. The agent uploads a shipment's documents; the app reads them, checks them, and produces ASYCUDA-ready data (a spreadsheet for multi-part shipments).

**It prepares data only. It never submits to Customs.** The CusDec and the duty assessment come out of ASYCUDA.

## Run it

```powershell
npm install
npm run dev
```

With no environment variables it runs in **Demo Mode**: invented sample shipments, nothing read by AI, nothing leaves the browser. Open the app, choose "Open the demo", then use one of the two sample shipments (simple, or multi-part).

```powershell
npm test         # unit tests for the reasoning layer
npm run typecheck
npm run build
```

## The one rule that shapes the code

> The AI only reads documents into clean, typed JSON. Everything after that is deterministic code.

| Half | Where | Does |
| --- | --- | --- |
| Reading layer (AI) | `supabase/functions/read-documents` | Vision model, strict JSON per document type, a confidence and page per value. Never does arithmetic or applies a rule. |
| Reasoning layer (code) | `supabase/functions/_shared/core/*` | Re-adding the invoice, cross-checks, the completeness gate, customs value, HS / control-list / SCL lookups, duty estimate, CusDec layout. Unit-tested in `tests/core.test.ts`. |

The same `core` folder is used by the Edge Function `analyse-shipment` (authoritative, runs when a shipment is marked done) and by the browser (instant feedback as the agent edits). One implementation, so the two can't disagree.

Rules a person might want to change are all in one file: `supabase/functions/_shared/core/rules.ts` (insurance %, Incoterm additions, which document wins on a conflict, the Excel-path threshold, required fields, tolerances).

## Going live (Supabase)

1. Create a Supabase project. Apply `supabase/migrations/0001_init.sql`, then `supabase/seed.sql` (sample reference data).
2. Copy `.env.example` to `.env.local` and fill in the URL and anon key.
3. Deploy the functions and set the AI key as a **server** secret. The browser never sees it.
   ```powershell
   supabase functions deploy read-documents
   supabase functions deploy analyse-shipment
   supabase secrets set ANTHROPIC_API_KEY=your-key
   ```
4. Sign up in the app. A company is created for you, and row-level security keeps each company's shipments, documents and history private to it. Original uploads sit in a private Storage bucket, one folder per company.

If the key is missing, the app falls back to clearly-labelled demo readings for that shipment; it never pretends a document was read.

**Before real users:** lock the functions to your own web address (otherwise any website can call them from a browser):

```powershell
supabase secrets set ALLOWED_ORIGINS=https://app.yourdomain.lk,http://localhost:5173
```

Other server settings (all optional): `READER_MODEL`, `DAILY_READ_LIMIT` (documents per company per day, default 150).

**The server decides a shipment's status.** The browser can't write the `status` column at all (migration `0006`): after each save the `analyse-shipment` function re-runs every check and stores `needs_checking` / `ready`, and "Mark as done" only succeeds if the server agrees. Migrations `0001` to `0007` are applied in order; each file explains itself.

### Customs reference data (updated every ~6 months)

Customs republishes the **Tariff Guide**, the **Consolidated Import Control List** and the **SCL chart** about twice a year. The app is built for that: nothing is overwritten, every import is a new **version**, and a version only goes live when you activate it.

| Step | What it does | Changes the app? |
| --- | --- | --- |
| `parse` | Reads the three files, checks them (row counts, missing chapters, unreadable rates) and prints a report | No, offline |
| `load` | Stages the data as new versions and prints what changed versus the live data (rows added / removed / rates changed) | No |
| `activate` | One atomic swap to the new version. The old one is kept | Yes |
| `activate` (old id) | Roll back, in one call | Yes |

One-off setup (Python 3.9+):

```powershell
python -m venv .venv
.venv\Scripts\pip install pdfplumber
```

Each update:

```powershell
.venv\Scripts\python tools/import_reference.py parse --tariff "Tariff-Guide.zip" --icl "Consolidated-List.pdf" --scl "SCL-Chart.pdf" --out build/ref-YYYY-MM --tariff-date YYYY-MM-DD --icl-date YYYY-MM-DD --scl-date YYYY-MM-DD
```

Read the report. Spot-check a few lines against the PDFs. Then stage it, using the **secret key** from Supabase (Project Settings, API Keys). Keep it in your own terminal only; it is never put in the app, the browser or git:

```powershell
$env:SUPABASE_URL = "https://YOUR-PROJECT.supabase.co"
$env:SUPABASE_SECRET_KEY = "sb_secret_..."
.venv\Scripts\python tools/import_reference.py load --in build/ref-YYYY-MM
```

If the "versus live" numbers are what you expect, go live (use the ids that `load` printed), and reload the app:

```powershell
.venv\Scripts\python tools/import_reference.py activate --version <id>
```

What the app does with it:

- **Settings** shows which Customs publication each dataset came from, its date, and (for the SCL chart) its "valid until" date.
- **Admins only** see this. A banner appears for platform admins (`profiles.role = 'admin'`) when any dataset is more than a year old or the SCL chart has expired (`STALE_AFTER_MONTHS` in `src/lib/refStatus.ts`). Agents never see data-freshness warnings. Grant admin by hand: `update public.profiles set role = 'admin' where user_id = (select id from auth.users where email = 'you@example.com');`
- **Finished shipments record** which versions their figures came from, in their history, so a later update never rewrites the story.
- Rates are never hard-coded in the app. Until the first import the app shows the built-in sample data and says so.

## Open items (marked `TODO(confirm)` in the code)

- Insurance notional is 1.5% (`rules.ts`). Confirm it is insurance and not freight. The base used is invoice value plus freight added.
- FOB freight with no document: the agent can type the actual freight, or set the notional freight % for that company on the Customs value panel (freight rates differ by company; the app offers the last % used for the same importer). If no % is entered, the default in `rules.ts` (`FREIGHT_NOTIONAL_PCT`) is used and the screen says so.
- Duty-estimate rates are sample placeholders until the Tariff Guide is imported. The order in which SSCL and VAT stack, and treating SCL as replacing CID/PAL/SSCL, still need checking against the Tariff Guide (`duty.ts`).
- Incoterms beyond FOB / CFR / CNF / CIF follow the same logic as their closest term; check them (`rules.ts`).
- Which document wins on a value conflict: `SOURCE_PRIORITY` in `rules.ts`.
- Excel-path threshold: more than 10 lines or more than 1 HS code (`rules.ts`).

## Not built, on purpose

ASYCUDA/ASYHUB integration, automatic CusDec submission, authoritative HS classification, payments or billing, ERP integrations, chatbots, enterprise admin.
