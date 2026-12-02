// SAMPLE reference data so the app is usable before the official Customs files are imported.
// Every rate and every control-list entry here is a placeholder, not the Tariff Guide or the Import Control List.
// In production these come from the `tariff`, `control_list`, `scl` and `chapter_notes` tables (see supabase/README).
import type { ReferenceData } from '@core/types.ts'

export const SAMPLE_REFERENCE: ReferenceData = {
  is_sample: true,
  tariff: [
    { hs_code: '0713', description: 'Dried leguminous vegetables pulses chickpeas lentils', cid_pct: 0, pal_pct: 0, sscl_pct: 2.5, vat_pct: 18, placeholder: true },
    { hs_code: '1006.30', description: 'Rice semi-milled or wholly milled', cid_pct: 0, pal_pct: 0, sscl_pct: 2.5, vat_pct: 0, placeholder: true },
    { hs_code: '3004.90', description: 'Medicaments in measured doses for retail sale', cid_pct: 0, pal_pct: 0, sscl_pct: 2.5, vat_pct: 0, placeholder: true },
    { hs_code: '3923.21', description: 'Plastic sacks and bags of polymers of ethylene', cid_pct: 15, pal_pct: 7.5, sscl_pct: 2.5, vat_pct: 18, placeholder: true },
    { hs_code: '4011.10', description: 'New pneumatic tyres rubber for motor cars', cid_pct: 15, pal_pct: 7.5, sscl_pct: 2.5, vat_pct: 18, placeholder: true },
    { hs_code: '5208.12', description: 'Woven cotton fabric plain weave', cid_pct: 15, pal_pct: 7.5, sscl_pct: 2.5, vat_pct: 18, placeholder: true },
    { hs_code: '6109.10', description: 'Cotton t-shirts singlets knitted', cid_pct: 15, pal_pct: 7.5, sscl_pct: 2.5, vat_pct: 18, placeholder: true },
    { hs_code: '7318.15', description: 'Screws and bolts threaded steel', cid_pct: 15, pal_pct: 7.5, sscl_pct: 2.5, vat_pct: 18, placeholder: true },
    { hs_code: '8421.23', description: 'Oil or petrol filters for internal combustion engines', cid_pct: 15, pal_pct: 7.5, sscl_pct: 2.5, vat_pct: 18, placeholder: true },
    { hs_code: '8471.30', description: 'Portable computers laptops automatic data processing machines', cid_pct: 0, pal_pct: 0, sscl_pct: 2.5, vat_pct: 18, placeholder: true },
    { hs_code: '8483.40', description: 'Gears and gearing transmission shafts', cid_pct: 15, pal_pct: 7.5, sscl_pct: 2.5, vat_pct: 18, placeholder: true },
    { hs_code: '8507.60', description: 'Lithium-ion electric accumulators batteries', cid_pct: 15, pal_pct: 7.5, sscl_pct: 2.5, vat_pct: 18, placeholder: true },
    { hs_code: '8511.40', description: 'Starter motors for internal combustion engines', cid_pct: 15, pal_pct: 7.5, sscl_pct: 2.5, vat_pct: 18, placeholder: true },
    { hs_code: '8536.50', description: 'Electrical switches for voltage not exceeding 1000 volts', cid_pct: 15, pal_pct: 7.5, sscl_pct: 2.5, vat_pct: 18, placeholder: true },
    { hs_code: '8544.42', description: 'Insulated electric conductors cables fitted with connectors', cid_pct: 15, pal_pct: 7.5, sscl_pct: 2.5, vat_pct: 18, placeholder: true },
    { hs_code: '8708.30', description: 'Brakes and servo-brakes and parts thereof for motor vehicles', cid_pct: 15, pal_pct: 7.5, sscl_pct: 2.5, vat_pct: 18, placeholder: true },
    { hs_code: '8708.99', description: 'Other parts and accessories of motor vehicles', cid_pct: 15, pal_pct: 7.5, sscl_pct: 2.5, vat_pct: 18, placeholder: true },
    { hs_code: '9405.42', description: 'Light emitting diode LED lamps luminaires panel lights downlights', cid_pct: 15, pal_pct: 7.5, sscl_pct: 2.5, vat_pct: 18, placeholder: true },
    { hs_code: '9405.49', description: 'Other electric lamps and lighting fittings street lights', cid_pct: 15, pal_pct: 7.5, sscl_pct: 2.5, vat_pct: 18, placeholder: true },
  ],
  control_list: [
    { hs_code: '3004', status: 'licence', authority: 'Sample authority', note: 'SAMPLE ENTRY: medicines need registration and a licence.' },
    { hs_code: '0603', status: 'quarantine', authority: 'Sample authority', note: 'SAMPLE ENTRY: cut flowers need a plant quarantine permit.' },
    { hs_code: '8525', status: 'licence', authority: 'Sample authority', note: 'SAMPLE ENTRY: transmission equipment needs type approval.' },
    { hs_code: '9303', status: 'banned', authority: 'Sample authority', note: 'SAMPLE ENTRY: firearms are not importable by agents.' },
  ],
  scl: [{ hs_code: '0713', rate_per_kg: 25 }],
  chapter_notes: [
    { chapter: '07', title: 'Chapter 7: Edible vegetables and certain roots and tubers' },
    { chapter: '10', title: 'Chapter 10: Cereals' },
    { chapter: '30', title: 'Chapter 30: Pharmaceutical products' },
    { chapter: '39', title: 'Chapter 39: Plastics and articles thereof' },
    { chapter: '40', title: 'Chapter 40: Rubber and articles thereof' },
    { chapter: '52', title: 'Chapter 52: Cotton (check yarn vs fabric, and weight per m²)' },
    { chapter: '61', title: 'Chapter 61: Articles of apparel, knitted or crocheted' },
    { chapter: '73', title: 'Chapter 73: Articles of iron or steel' },
    { chapter: '84', title: 'Chapter 84: Machinery and mechanical appliances' },
    { chapter: '85', title: 'Chapter 85: Electrical machinery and equipment' },
    { chapter: '87', title: 'Chapter 87: Vehicles other than railway (parts are classified here only if not in a more specific heading)' },
    { chapter: '94', title: 'Chapter 94: Furniture, bedding, lamps and lighting fittings' },
  ],
}
