// Generates three small, FICTIONAL test PDFs (invoice, packing list, bill of lading) with no dependencies.
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const out = dirname(fileURLToPath(import.meta.url))
const esc = (s) => s.replace(/[\\()]/g, '\\$&')

function pdf(lines) {
  const content = ['BT', '/F1 11 Tf', '14 TL', '50 780 Td', ...lines.map((l) => `(${esc(l)}) Tj T*`), 'ET'].join('\n')
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>',
  ]
  let body = '%PDF-1.4\n'
  const offsets = []
  objs.forEach((o, i) => {
    offsets.push(body.length)
    body += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const xref = body.length
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')
  body += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return body
}

writeFileSync(join(out, 'commercial-invoice.pdf'), pdf([
  'COMMERCIAL INVOICE',
  'Invoice No: TEST-INV-9001        Date: 2024-11-04',
  'Exporter: Sunrise Test Fittings Co., Ltd, Shenzhen, China',
  'Consignee: Ceylon Test Traders (Pvt) Ltd, Colombo, Sri Lanka',
  'Country of origin: China      Currency: USD',
  'Incoterm: CIF Colombo         Payment: T/T',
  '',
  'No  Description                 Qty    Unit   Unit price   Amount',
  '1   LED bulb 9W E27             2000   PCS    1.20         2400.00',
  '2   LED tube 18W 1200mm         500    PCS    3.40         1700.00',
  '3   LED floodlight 50W          100    PCS    14.50        1450.00',
  '',
  'TOTAL USD 5550.00',
]))

writeFileSync(join(out, 'packing-list.pdf'), pdf([
  'PACKING LIST',
  'Invoice No: TEST-INV-9001',
  'Exporter: Sunrise Test Fittings Co., Ltd',
  'Consignee: Ceylon Test Traders (Pvt) Ltd',
  'Container: TSTU1234567       Marks: CTT / COLOMBO / 1-40',
  '',
  'No  Description                 Qty    Unit',
  '1   LED bulb 9W E27             2000   PCS',
  '2   LED tube 18W 1200mm         500    PCS',
  '3   LED floodlight 50W          100    PCS',
  '',
  'Total packages: 40 cartons',
  'Gross weight: 820 KGS    Net weight: 740 KGS    Volume: 6.5 CBM',
]))

writeFileSync(join(out, 'bill-of-lading.pdf'), pdf([
  'BILL OF LADING',
  'B/L No: TESTBL000123         Vessel: MV TEST HORIZON   Voyage: 031E',
  'Shipper: Sunrise Test Fittings Co., Ltd, Shenzhen, China',
  'Consignee: CEYLON TEST TRADERS (PVT) LTD',
  'Port of loading: Shenzhen    Port of discharge: Colombo',
  'Container: TSTU1234567       Marks: CTT / COLOMBO / 1-40',
  'Description: LED lighting products, 40 cartons',
  'Gross weight: 820 KGS        Measurement: 6.5 CBM',
  'Freight prepaid. Release: Telex release',
]))
// A bill of lading that DISAGREES with the invoice and packing list on purpose, to test the Compare view.
writeFileSync(join(out, 'bill-of-lading-mismatch.pdf'), pdf([
  'BILL OF LADING',
  'B/L No: TESTBL000999         Vessel: MV TEST HORIZON   Voyage: 031E',
  'Shipper: Sunrise Trading Group Ltd, Shenzhen, China',
  'Consignee: CEYLON TEST TRADERS (PVT) LTD',
  'Port of loading: Shenzhen    Port of discharge: Colombo',
  'Container: TSTU1234568       Marks: CTT / COLOMBO / 1-38',
  'Description: LED lighting products, 38 cartons',
  'Total packages: 38 cartons',
  'Gross weight: 0.9 MT         Measurement: 9.5 CBM',
  'Freight collect. Release: Telex release',
]))

writeFileSync(join(out, 'payment-advice.pdf'), pdf([
  'TELEGRAPHIC TRANSFER ADVICE (SWIFT MT103)',
  'Date: 2024-10-28           Reference: TESTSWIFT9001',
  'Ordering customer: Ceylon Test Traders (Pvt) Ltd, Colombo',
  'Beneficiary: Sunrise Test Fittings Co., Ltd, Shenzhen',
  'Currency: USD             Amount: 5550.00',
  'Details of payment: Invoice TEST-INV-9001',
]))
console.log('Wrote 4 PDFs to', out)
