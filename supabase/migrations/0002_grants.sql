-- Table privileges for signed-in users. Row-level security (0001) still decides which ROWS they can touch;
-- these grants only let the "authenticated" role reach the tables at all (new Supabase projects grant nothing by default).
-- Signed-out visitors (anon) get nothing.

grant usage on schema public to authenticated;

-- Company-owned data: full access, limited to the user's own company by the RLS policies.
grant select, insert, update, delete on public.shipments, public.documents, public.extracted_fields,
  public.validation_issues, public.hs_history to authenticated;

-- Company and profile: read; the company's own settings can be edited, nothing can be created or deleted from the app.
grant select on public.profiles to authenticated;
grant select, update on public.companies to authenticated;

-- Audit trail: read and add only.
grant select, insert on public.reviews to authenticated;

-- Reference data: read only. Re-imports use the service role.
grant select on public.tariff, public.control_list, public.scl, public.chapter_notes, public.reference_meta to authenticated;

grant execute on function public.auth_company() to authenticated;
