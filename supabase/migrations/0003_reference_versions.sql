-- Versioned reference data, built for the twice-yearly Customs updates (Tariff Guide, Import Control List, SCL chart).
--
-- Every import creates a NEW version in status 'staged'. Nothing the app reads changes until a version is
-- activated, and activation is one atomic swap. The previous version is kept ('superseded'), so a bad
-- import is undone by re-activating the old version. Nothing is ever overwritten in place.

create table public.reference_versions (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('tariff', 'control_list', 'scl', 'chapter_notes')),
  label text not null,
  source_files text,
  -- The date printed on the Customs document ("Updated 03.11.2026"), not the day we imported it.
  effective_date date,
  -- Hard expiry when the source states one (the SCL chart lists a "Valid Until" per line).
  valid_until date,
  status text not null default 'staged' check (status in ('staged', 'active', 'superseded')),
  is_sample boolean not null default false,
  row_count int not null default 0,
  -- Counts, anomalies and the diff against the previous version, as produced by the importer.
  report jsonb,
  imported_at timestamptz not null default now(),
  activated_at timestamptz
);
-- At most one active version per kind.
create unique index reference_one_active_per_kind on public.reference_versions (kind) where status = 'active';

-- The placeholder rows already in the database become the first (sample) version, so the app keeps working
-- until the first real import is activated.
insert into public.reference_versions (kind, label, status, is_sample, source_files, activated_at)
select k, 'Sample placeholder data (not official)', 'active', true, 'supabase/seed.sql', now()
from unnest(array['tariff', 'control_list', 'scl', 'chapter_notes']) as k;

-- ---------------------------------------------------------------- tariff
alter table public.tariff add column version_id uuid references public.reference_versions (id) on delete cascade;
update public.tariff set version_id = (select id from public.reference_versions where kind = 'tariff' and is_sample);
alter table public.tariff alter column version_id set not null;
alter table public.tariff drop constraint tariff_pkey;
alter table public.tariff add primary key (version_id, hs_code);
alter table public.tariff add column unit text, add column icl_slsi text, add column chapter text, add column source_page int,
  -- Every rate cell exactly as printed (preferential rates, cess, surcharge, SCL, ...), so nothing is lost.
  add column raw jsonb;

-- ---------------------------------------------------------------- import control list
alter table public.control_list add column version_id uuid references public.reference_versions (id) on delete cascade;
update public.control_list set version_id = (select id from public.reference_versions where kind = 'control_list' and is_sample);
alter table public.control_list alter column version_id set not null;
alter table public.control_list drop constraint control_list_pkey;
alter table public.control_list add primary key (version_id, hs_code);
alter table public.control_list
  add column description text,
  add column licence boolean not null default false,
  add column suspended boolean not null default false,
  add column banned boolean not null default false,
  add column animal_quarantine boolean not null default false,
  add column plant_quarantine boolean not null default false;
update public.control_list set licence = (status = 'licence'), banned = (status = 'banned'), plant_quarantine = (status = 'quarantine');

-- ---------------------------------------------------------------- SCL
alter table public.scl add column version_id uuid references public.reference_versions (id) on delete cascade;
update public.scl set version_id = (select id from public.reference_versions where kind = 'scl' and is_sample);
alter table public.scl alter column version_id set not null;
alter table public.scl drop constraint scl_pkey;
alter table public.scl add primary key (version_id, hs_code);
alter table public.scl alter column rate_per_kg drop not null;
alter table public.scl add column description text, add column rate_text text, add column rate_pct numeric,
  add column rule text check (rule in ('per_kg', 'pct', 'higher_of', 'other')), add column valid_until date;
update public.scl set rule = 'per_kg', rate_text = 'sample';

-- ---------------------------------------------------------------- chapter notes
alter table public.chapter_notes add column version_id uuid references public.reference_versions (id) on delete cascade;
update public.chapter_notes set version_id = (select id from public.reference_versions where kind = 'chapter_notes' and is_sample);
alter table public.chapter_notes alter column version_id set not null;
alter table public.chapter_notes drop constraint chapter_notes_pkey;
alter table public.chapter_notes add primary key (version_id, chapter);
alter table public.chapter_notes add column notes text;

-- ---------------------------------------------------------------- what the app reads: the ACTIVE version only
create view public.tariff_current with (security_invoker = true) as
  select t.* from public.tariff t join public.reference_versions v on v.id = t.version_id and v.status = 'active';
create view public.control_list_current with (security_invoker = true) as
  select t.* from public.control_list t join public.reference_versions v on v.id = t.version_id and v.status = 'active';
create view public.scl_current with (security_invoker = true) as
  select t.* from public.scl t join public.reference_versions v on v.id = t.version_id and v.status = 'active';
create view public.chapter_notes_current with (security_invoker = true) as
  select t.* from public.chapter_notes t join public.reference_versions v on v.id = t.version_id and v.status = 'active';

-- ---------------------------------------------------------------- activation (atomic) and rollback
-- Makes one version live and retires the one it replaces, in a single transaction.
-- Works on a 'staged' version (new import) or a 'superseded' one (rollback).
create or replace function public.activate_reference_version(p_version uuid) returns void
language plpgsql security definer set search_path = public as $$
declare k text;
begin
  select kind into k from public.reference_versions where id = p_version and status in ('staged', 'superseded');
  if k is null then
    raise exception 'Version % not found, or it is already active', p_version;
  end if;
  update public.reference_versions set status = 'superseded' where kind = k and status = 'active';
  update public.reference_versions set status = 'active', activated_at = now() where id = p_version;
end $$;
revoke all on function public.activate_reference_version(uuid) from public, anon, authenticated;
grant execute on function public.activate_reference_version(uuid) to service_role;

-- ---------------------------------------------------------------- access
alter table public.reference_versions enable row level security;
create policy reference_versions_read on public.reference_versions for select to authenticated using (true);
grant select on public.reference_versions to authenticated;
grant select on public.tariff_current, public.control_list_current, public.scl_current, public.chapter_notes_current to authenticated;
-- The importer runs with the service role.
grant all on public.reference_versions, public.tariff, public.control_list, public.scl, public.chapter_notes to service_role;
