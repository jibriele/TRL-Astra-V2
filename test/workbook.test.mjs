import {test} from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import {importWorkbook, exportWorkbook, importCoordinates} from '../src/workbook.mjs'
import {simulate} from '../src/demo.mjs'
import {preflight} from '../src/domain.mjs'

const departure = '2026-12-04T07:30:00+07:00'

test('XLSX mapping uses routing query and preserves audit rows and original cells', async () => {
  const book = new ExcelJS.Workbook()
  book.addWorksheet('RINGKASAN').addRow(['Summary'])
  const source = book.addWorksheet('INPUT_ENGINE')
  source.addRows([
    ['ID_Master', 'Nama_Responden', 'Asal_Asli_Responden', 'Asal_Query_Routing', 'Moda_Pergi_Terstandar_Urutan', 'Status_Audit_Data_Sumber'],
    ['A1', 'Contoh Nama', 'Alamat asli', 'Kecamatan Uji', 'KRL Commuter Line → TransJakarta (Busway)', 'SOURCE_REVIEW_REQUIRED'],
    ['A2', '', 'Alamat dummy', '', 'Mobil (BBM)', 'DUMMY_TEST_EXCLUDE_FROM_ROUTING'],
  ])
  const dataset = await importWorkbook(await book.xlsx.writeBuffer())
  assert.equal(dataset.rows.length, 2)
  assert.equal(dataset.rows[0].query, 'Kecamatan Uji')
  assert.deepEqual(dataset.rows[0].modes, ['KRL', 'TJ'])
  const checks = Object.fromEntries(dataset.rows.map(row => [row.key, preflight(row, {}, true)]))
  const results = {2: simulate(dataset.rows[0], departure)}
  const output = new ExcelJS.Workbook()
  await output.xlsx.load(await exportWorkbook(dataset, results, checks, {demo: true, departure}, true))
  const sheet = output.getWorksheet('HASIL_ROUTING')
  const headers = sheet.getRow(1).values
  assert.equal(headers.includes('Nama_Responden'), false)
  assert.equal(headers.includes('Asal_Asli_Responden'), false)
  assert.equal(sheet.getRow(2).getCell(headers.indexOf('Jarak_Jaringan_km')).value, null)
  assert.ok(sheet.getRow(2).getCell(headers.indexOf('Jarak_Simulasi_km')).value > 0)
  assert.equal(sheet.getRow(3).getCell(headers.indexOf('Status_Hasil')).value, 'EXCLUDED')
  assert.equal(output.worksheets.length, 3)
})

test('coordinate import normalizes queries', async () => {
  const book = new ExcelJS.Workbook()
  book.addWorksheet('KAMUS').addRows([['Asal_Query_Routing', 'Latitude', 'Longitude'], ['Kota   Uji', -6.2, 106.8]])
  const result = await importCoordinates(await book.xlsx.writeBuffer())
  assert.deepEqual(result['kota uji'], {lat: -6.2, lon: 106.8})
})

test('XLSX import preserves optional recorded boarding station for multimodal rows', async () => {
  const book = new ExcelJS.Workbook()
  book.addWorksheet('INPUT_ENGINE').addRows([
    ['ID_Master', 'Asal_Query_Routing', 'Moda_Pergi_Terstandar_Urutan', 'Presisi_Asal', 'Stasiun_Keberangkatan'],
    ['M-002', 'Kantor Bupati Tangerang', 'Sepeda Motor (BBM) → KRL Commuter Line', 'ADMINISTRATIVE_CENTER_PROXY', 'Stasiun Tigaraksa'],
  ])
  const dataset = await importWorkbook(await book.xlsx.writeBuffer())
  assert.equal(dataset.rows[0].id, 'M-002')
  assert.deepEqual(dataset.rows[0].modes, ['MOTOR', 'KRL'])
  assert.equal(dataset.rows[0].boardingStation, 'Stasiun Tigaraksa')
})

