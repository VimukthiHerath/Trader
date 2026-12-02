-- TradeFlow AI: schema, row-level security, storage.
-- Every company-owned table carries company_id and is locked to the signed-in user's company.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- tenancy
create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  agent_name text,
  agent_tin text,
  office_of_entry text default 'Colombo',
  export_format text not null default 'xlsx' check (export_format in ('xlsx', 'csv')),
  created_at timestamptz not null default now()
);

create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  role text not null default 'agent' check (role in ('agent', 'owner')),
  created_at timestamptz not null default now()
);

-- The company of the current user. SECURITY DEFINER so policies can call it without recursion.
create or replace function public.auth_company() returns uuid
language sql stable security definer set search_path = public as $$
  select company_id from public.profiles where user_id = auth.uid()
$$;

-- New sign-up => new company + profile (company name comes from sign-up metadata).
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  insert into public.companies (name)
  values (coalesce(nullif(new.raw_user_meta_data ->> 'company_name', ''), 'My company'))
  returning id into cid;
  insert into public.profiles (user_id, company_id, role) values (new.id, cid, 'owner');
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------- shipments and documents
create table public.shipments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.auth_company() references public.companies (id) on delete cascade,
  reference text not null default '',
  importer text not null default '',
  goods text,
  stage text not null default 'draft' check (stage in ('draft', 'reading', 'review')),
  status text not null default 'needs_checking' check (status in ('needs_checking', 'ready', 'done')),
  demo_reading boolean not null default false,
  -- Customs inputs, HS choices, waivers etc. Field values live in extracted_fields.
  review jsonb,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index shipments_company_idx on public.shipments (company_id, created_at desc);

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  shipment_id uuid not null references public.shipments (id) on delete cascade,
  company_id uuid not null default public.auth_company() references public.companies (id) on delete cascade,
  file_path text,
  name text not null,
  type text not null default 'other',
  suggested_type text,
  status text not null default 'uploaded' check (status in ('uploaded', 'read', 'failed')),
  -- Typed JSON from the reading layer (see _shared/core/types.ts ExtractedDocument).
  extraction jsonb,
  created_at timestamptz not null default now()
);
create index documents_shipment_idx on public.documents (shipment_id);

create table public.extracted_fields (
  id uuid primary key default gen_random_uuid(),
  shipment_id uuid not null references public.shipments (id) on delete cascade,
  document_id uuid references public.documents (id) on delete set null,
  company_id uuid not null default public.auth_company() references public.companies (id) on delete cascade,
  field_name text not null,
  value text,
  confidence numeric,
  source_page int,
  source text,
  review_status text not null default 'missing' check (review_status in ('ok', 'verify', 'missing')),
  verified boolean not null default false,
  edited boolean not null default false,
  unique (shipment_id, field_name)
);

create table public.validation_issues (
  id uuid primary key default gen_random_uuid(),
  shipment_id uuid not null references public.shipments (id) on delete cascade,
  company_id uuid not null default public.auth_company() references public.companies (id) on delete cascade,
  issue_key text not null,
  kind text not null,
  severity text not null check (severity in ('red', 'amber', 'green')),
  doc_a text,
  doc_b text,
  value_a text,
  value_b text,
  status text not null default 'open' check (status in ('open', 'resolved')),
  title text,
  explanation text
);
create index validation_issues_shipment_idx on public.validation_issues (shipment_id);

-- Audit trail of edits and approvals. Insert-only for users.
create table public.reviews (
  id uuid primary key default gen_random_uuid(),
  shipment_id uuid not null references public.shipments (id) on delete cascade,
  company_id uuid not null default public.auth_company() references public.companies (id) on delete cascade,
  user_id uuid default auth.uid(),
  action text not null,
  detail text,
  created_at timestamptz not null default now()
);
create index reviews_shipment_idx on public.reviews (shipment_id, created_at);

-- The agent's own confirmed HS codes, so repeat goods become a one-tap confirm.
create table public.hs_history (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.auth_company() references public.companies (id) on delete cascade,
  supplier text not null,
  product_key text not null,
  hs_code text not null,
  times_used int not null default 1,
  last_used timestamptz not null default now(),
  unique (company_id, supplier, product_key, hs_code)
);

-- ---------------------------------------------------------------- reference data (shared, read-only to users)
create table public.tariff (
  hs_code text primary key,
  description text not null,
  cid_pct numeric,
  pal_pct numeric,
  sscl_pct numeric,
  vat_pct numeric,
  placeholder boolean not null default false,
  imported_at timestamptz not null default now()
);
create table public.control_list (
  hs_code text primary key,
  status text not null check (status in ('licence', 'restricted', 'banned', 'quarantine')),
  authority text,
  note text
);
create table public.scl (
  hs_code text primary key,
  rate_per_kg numeric not null
);
create table public.chapter_notes (
  chapter text primary key,
  title text not null
);
-- key 'is_sample' = 'true' while the tables hold placeholder data. Set it to 'false' after the official import.
create table public.reference_meta (
  key text primary key,
  value text not null
);

-- ---------------------------------------------------------------- row-level security
alter table public.companies enable row level security;
alter table public.profiles enable row level security;
alter table public.shipments enable row level security;
alter table public.documents enable row level security;
alter table public.extracted_fields enable row level security;
alter table public.validation_issues enable row level security;
alter table public.reviews enable row level security;
alter table public.hs_history enable row level security;
alter table public.tariff enable row level security;
alter table public.control_list enable row level security;
alter table public.scl enable row level security;
alter table public.chapter_notes enable row level security;
alter table public.reference_meta enable row level security;

create policy companies_select on public.companies for select using (id = public.auth_company());
create policy companies_update on public.companies for update using (id = public.auth_company()) with check (id = public.auth_company());
create policy profiles_select on public.profiles for select using (user_id = auth.uid());

do $$
declare t text;
begin
  foreach t in array array['shipments', 'documents', 'extracted_fields', 'validation_issues', 'hs_history'] loop
    execute format('create policy %I_all on public.%I for all using (company_id = public.auth_company()) with check (company_id = public.auth_company())', t, t);
  end loop;
end $$;

-- reviews: read and insert only (the audit trail is never edited or deleted by users)
create policy reviews_select on public.reviews for select using (company_id = public.auth_company());
create policy reviews_insert on public.reviews for insert with check (company_id = public.auth_company());

-- reference tables: any signed-in user can read; only the service role writes (re-import)
create policy tariff_read on public.tariff for select to authenticated using (true);
create policy control_read on public.control_list for select to authenticated using (true);
create policy scl_read on public.scl for select to authenticated using (true);
create policy chapter_read on public.chapter_notes for select to authenticated using (true);
create policy meta_read on public.reference_meta for select to authenticated using (true);

-- ---------------------------------------------------------------- storage: private bucket, one folder per company
insert into storage.buckets (id, name, public) values ('documents', 'documents', false) on conflict (id) do nothing;

create policy documents_read on storage.objects for select to authenticated
  using (bucket_id = 'documents' and (storage.foldername(name))[1] = public.auth_company()::text);
create policy documents_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and (storage.foldername(name))[1] = public.auth_company()::text);
create policy documents_update on storage.objects for update to authenticated
  using (bucket_id = 'documents' and (storage.foldername(name))[1] = public.auth_company()::text);
create policy documents_delete on storage.objects for delete to authenticated
  using (bucket_id = 'documents' and (storage.foldername(name))[1] = public.auth_company()::text);
