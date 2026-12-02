-- Tenant-isolation test. Creates two throwaway users (and, via the sign-up trigger, two companies), then tries to read and
-- change company A's data AS company B, and as a signed-out visitor. Everything is rolled back by the final RAISE, so
-- nothing is ever stored. The result comes back in the error message of the call.
-- Run:  paste into the Supabase SQL Editor (or send through the management API). Expect every line to say PASS.
do $$
declare
  ua uuid := gen_random_uuid(); ub uuid := gen_random_uuid();
  ca uuid; cb uuid; sa uuid := gen_random_uuid(); da uuid := gen_random_uuid();
  n int; res text := ''; ok boolean;
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data) values
    (ua, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'iso-a@example.invalid', '{"company_name":"ISO A"}'),
    (ub, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'iso-b@example.invalid', '{"company_name":"ISO B"}');
  select company_id into ca from public.profiles where user_id = ua;
  select company_id into cb from public.profiles where user_id = ub;
  res := res || format('setup: two companies created, different = %s' || E'\n', (ca is not null and cb is not null and ca <> cb));

  -- ================= as company A: create a full set of data =================
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  insert into public.shipments (id, reference, importer) values (sa, 'ISO-A-1', 'A importer');
  insert into public.documents (id, shipment_id, name, type, file_path) values (da, sa, 'a.pdf', 'commercial_invoice', ca || '/' || sa || '/a.pdf');
  insert into public.extracted_fields (shipment_id, field_name, value) values (sa, 'invoice_no', 'SECRET-A');
  insert into public.validation_issues (shipment_id, issue_key, kind, severity) values (sa, 'x', 'payment', 'red');
  insert into public.reviews (shipment_id, action) values (sa, 'created');
  insert into public.hs_history (supplier, product_key, hs_code) values ('sup', 'prod', '9405.42');
  select count(*) into n from public.shipments;
  res := res || format('A sees its own shipment: %s (%s)' || E'\n', case when n = 1 then 'PASS' else 'FAIL' end, n);

  -- ================= as company B: must see and change nothing of A =================
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);

  select count(*) into n from public.shipments;           res := res || format('B reads A shipments: %s (%s rows)' || E'\n', case when n = 0 then 'PASS' else 'FAIL' end, n);
  select count(*) into n from public.documents;           res := res || format('B reads A documents: %s (%s rows)' || E'\n', case when n = 0 then 'PASS' else 'FAIL' end, n);
  select count(*) into n from public.extracted_fields;    res := res || format('B reads A extracted values: %s (%s rows)' || E'\n', case when n = 0 then 'PASS' else 'FAIL' end, n);
  select count(*) into n from public.validation_issues;   res := res || format('B reads A issues: %s (%s rows)' || E'\n', case when n = 0 then 'PASS' else 'FAIL' end, n);
  select count(*) into n from public.reviews;             res := res || format('B reads A audit trail: %s (%s rows)' || E'\n', case when n = 0 then 'PASS' else 'FAIL' end, n);
  select count(*) into n from public.hs_history;          res := res || format('B reads A HS history: %s (%s rows)' || E'\n', case when n = 0 then 'PASS' else 'FAIL' end, n);
  select count(*) into n from public.companies;           res := res || format('B sees only its own company row: %s (%s rows)' || E'\n', case when n = 1 then 'PASS' else 'FAIL' end, n);
  select count(*) into n from public.profiles where user_id = ua; res := res || format('B reads A profile: %s (%s rows)' || E'\n', case when n = 0 then 'PASS' else 'FAIL' end, n);

  -- writes against A's rows must touch nothing
  update public.shipments set reference = 'HACKED' where id = sa;      get diagnostics n = row_count;
  res := res || format('B updates A shipment: %s (%s rows changed)' || E'\n', case when n = 0 then 'PASS' else 'FAIL' end, n);
  delete from public.shipments where id = sa;                          get diagnostics n = row_count;
  res := res || format('B deletes A shipment: %s (%s rows deleted)' || E'\n', case when n = 0 then 'PASS' else 'FAIL' end, n);
  update public.documents set name = 'hacked' where id = da;           get diagnostics n = row_count;
  res := res || format('B updates A document: %s (%s rows changed)' || E'\n', case when n = 0 then 'PASS' else 'FAIL' end, n);
  update public.extracted_fields set value = 'HACKED' where shipment_id = sa; get diagnostics n = row_count;
  res := res || format('B updates A values: %s (%s rows changed)' || E'\n', case when n = 0 then 'PASS' else 'FAIL' end, n);
  update public.companies set name = 'HACKED' where id = ca;           get diagnostics n = row_count;
  res := res || format('B renames company A: %s (%s rows changed)' || E'\n', case when n = 0 then 'PASS' else 'FAIL' end, n);

  -- B must not be able to plant data INTO company A, or into A's shipment
  ok := false;
  begin insert into public.shipments (company_id, reference, importer) values (ca, 'PLANTED', 'x'); exception when others then ok := true; end;
  res := res || format('B inserts a shipment into company A: %s' || E'\n', case when ok then 'PASS (refused)' else 'FAIL (allowed!)' end);
  ok := false;
  begin insert into public.documents (shipment_id, name, type, company_id) values (sa, 'planted.pdf', 'other', ca); exception when others then ok := true; end;
  res := res || format('B adds a document to A shipment: %s' || E'\n', case when ok then 'PASS (refused)' else 'FAIL (allowed!)' end);
  ok := false;
  begin insert into public.reviews (shipment_id, action, company_id) values (sa, 'forged', ca); exception when others then ok := true; end;
  res := res || format('B forges an audit entry in A: %s' || E'\n', case when ok then 'PASS (refused)' else 'FAIL (allowed!)' end);

  -- B's own shipment must work, and B must not be able to forge status or move it into A
  insert into public.shipments (reference, importer) values ('ISO-B-1', 'B importer');
  select count(*) into n from public.shipments;
  res := res || format('B can create and see its own shipment: %s (%s)' || E'\n', case when n = 1 then 'PASS' else 'FAIL' end, n);
  ok := false;
  begin update public.shipments set status = 'done'; exception when others then ok := true; end;
  res := res || format('B forges status = done on its own shipment: %s' || E'\n', case when ok then 'PASS (refused)' else 'FAIL (allowed!)' end);
  ok := false;
  begin update public.shipments set company_id = ca; exception when others then ok := true; end;
  res := res || format('B moves its shipment into company A: %s' || E'\n', case when ok then 'PASS (refused)' else 'FAIL (allowed!)' end);

  -- audit trail is append-only even for its own company
  insert into public.reviews (shipment_id, action) select id, 'own entry' from public.shipments limit 1;
  n := 0;
  begin update public.reviews set action = 'edited'; get diagnostics n = row_count; exception when others then n := 0; end;
  ok := (n = 0);
  n := 0;
  begin delete from public.reviews; get diagnostics n = row_count; exception when others then n := 0; end;
  res := res || format('B cannot edit or delete audit entries: %s' || E'\n', case when ok and n = 0 then 'PASS' else 'FAIL' end);

  -- storage: B must not read or write company A's folder of originals
  ok := false;
  begin insert into storage.objects (bucket_id, name, owner) values ('documents', ca || '/' || sa || '/planted.pdf', ub); exception when others then ok := true; end;
  res := res || format('B uploads a file into company A folder: %s' || E'\n', case when ok then 'PASS (refused)' else 'FAIL (allowed!)' end);

  -- ================= signed-out visitor =================
  execute 'reset role';
  perform set_config('request.jwt.claims', '{}', true);
  execute 'set local role anon';
  ok := false;
  begin perform 1 from public.shipments limit 1; exception when others then ok := true; end;
  res := res || format('Signed-out visitor reads shipments: %s' || E'\n', case when ok then 'PASS (refused)' else 'FAIL (allowed!)' end);
  ok := false;
  begin perform 1 from public.tariff_current limit 1; exception when others then ok := true; end;
  res := res || format('Signed-out visitor reads the tariff: %s' || E'\n', case when ok then 'PASS (refused)' else 'FAIL (allowed!)' end);

  execute 'reset role';
  -- Roll everything back: nothing from this test is stored.
  raise exception E'ISOLATION RESULT\n%', res;
end $$;

