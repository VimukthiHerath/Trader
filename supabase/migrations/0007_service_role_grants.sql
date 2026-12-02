-- The server-side role (used only by our own Edge Functions and the Customs importer, never by the browser)
-- needs table access too: new Supabase projects grant nothing by default.
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant execute on all functions in schema public to service_role;
