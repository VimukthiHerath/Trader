-- SAMPLE reference data. Placeholders only: NOT the Customs Tariff Guide or the Import Control List.
-- Replace with the official files (see supabase/README.md), then set reference_meta.is_sample to 'false'.

insert into public.reference_meta (key, value) values ('is_sample', 'true') on conflict (key) do update set value = excluded.value;

insert into public.tariff (hs_code, description, cid_pct, pal_pct, sscl_pct, vat_pct, placeholder) values
  ('0713', 'Dried leguminous vegetables pulses chickpeas lentils', 0, 0, 2.5, 18, true),
  ('1006.30', 'Rice semi-milled or wholly milled', 0, 0, 2.5, 0, true),
  ('3004.90', 'Medicaments in measured doses for retail sale', 0, 0, 2.5, 0, true),
  ('3923.21', 'Plastic sacks and bags of polymers of ethylene', 15, 7.5, 2.5, 18, true),
  ('4011.10', 'New pneumatic tyres rubber for motor cars', 15, 7.5, 2.5, 18, true),
  ('5208.12', 'Woven cotton fabric plain weave', 15, 7.5, 2.5, 18, true),
  ('6109.10', 'Cotton t-shirts singlets knitted', 15, 7.5, 2.5, 18, true),
  ('7318.15', 'Screws and bolts threaded steel', 15, 7.5, 2.5, 18, true),
  ('8421.23', 'Oil or petrol filters for internal combustion engines', 15, 7.5, 2.5, 18, true),
  ('8471.30', 'Portable computers laptops automatic data processing machines', 0, 0, 2.5, 18, true),
  ('8483.40', 'Gears and gearing transmission shafts', 15, 7.5, 2.5, 18, true),
  ('8507.60', 'Lithium-ion electric accumulators batteries', 15, 7.5, 2.5, 18, true),
  ('8511.40', 'Starter motors for internal combustion engines', 15, 7.5, 2.5, 18, true),
  ('8536.50', 'Electrical switches for voltage not exceeding 1000 volts', 15, 7.5, 2.5, 18, true),
  ('8544.42', 'Insulated electric conductors cables fitted with connectors', 15, 7.5, 2.5, 18, true),
  ('8708.30', 'Brakes and servo-brakes and parts thereof for motor vehicles', 15, 7.5, 2.5, 18, true),
  ('8708.99', 'Other parts and accessories of motor vehicles', 15, 7.5, 2.5, 18, true),
  ('9405.42', 'Light emitting diode LED lamps luminaires panel lights downlights', 15, 7.5, 2.5, 18, true),
  ('9405.49', 'Other electric lamps and lighting fittings street lights', 15, 7.5, 2.5, 18, true)
on conflict (hs_code) do nothing;

insert into public.control_list (hs_code, status, authority, note) values
  ('3004', 'licence', 'Sample authority', 'SAMPLE ENTRY: medicines need registration and a licence.'),
  ('0603', 'quarantine', 'Sample authority', 'SAMPLE ENTRY: cut flowers need a plant quarantine permit.'),
  ('8525', 'licence', 'Sample authority', 'SAMPLE ENTRY: transmission equipment needs type approval.'),
  ('9303', 'banned', 'Sample authority', 'SAMPLE ENTRY: firearms are not importable by agents.')
on conflict (hs_code) do nothing;

insert into public.scl (hs_code, rate_per_kg) values ('0713', 25) on conflict (hs_code) do nothing;

insert into public.chapter_notes (chapter, title) values
  ('07', 'Chapter 7: Edible vegetables and certain roots and tubers'),
  ('10', 'Chapter 10: Cereals'),
  ('30', 'Chapter 30: Pharmaceutical products'),
  ('39', 'Chapter 39: Plastics and articles thereof'),
  ('40', 'Chapter 40: Rubber and articles thereof'),
  ('52', 'Chapter 52: Cotton (check yarn vs fabric, and weight per m²)'),
  ('61', 'Chapter 61: Articles of apparel, knitted or crocheted'),
  ('73', 'Chapter 73: Articles of iron or steel'),
  ('84', 'Chapter 84: Machinery and mechanical appliances'),
  ('85', 'Chapter 85: Electrical machinery and equipment'),
  ('87', 'Chapter 87: Vehicles other than railway (parts are classified here only if not in a more specific heading)'),
  ('94', 'Chapter 94: Furniture, bedding, lamps and lighting fittings')
on conflict (chapter) do nothing;
