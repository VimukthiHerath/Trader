-- The shipment's status (needs_checking / ready / done) is decided by the server's checks (Edge Function
-- analyse-shipment), never by the browser. Signed-in users can no longer write the status column at all, so a
-- tampered or buggy client cannot mark a shipment "ready" or "done". The function writes it with the service role.

revoke insert, update on public.shipments from authenticated;

grant insert (id, company_id, reference, importer, goods, stage, demo_reading, review, created_by, created_at, updated_at)
  on public.shipments to authenticated;
grant update (reference, importer, goods, stage, demo_reading, review, updated_at)
  on public.shipments to authenticated;
-- (select and delete are unchanged; row-level security still limits everything to the user's own company.)
