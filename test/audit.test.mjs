import {test} from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import {exportAuditWorkbook} from '../src/audit-workbook.mjs'
import {readSessionBackup, preferRetry, retryNeeded, failedFromLrtMappingBug, isReusableBatchResult} from '../src/session.mjs'
import {preflight,recoverOrigin} from '../src/domain.mjs'

const dataset = {sheet:'INPUT_ENGINE',headers:['Nama_Responden','Asal_Kecamatan_Teridentifikasi'],rows:[
  {key:2,id:'U-001',modeText:'Ride Hailing',modes:[null],cells:['NAMA PRIVAT','Grogol']},
  {key:3,id:'U-002',modeText:'KRL',modes:['KRL'],cells:[]},
  {key:4,id:'U-003',modeText:'Motor',modes:['MOTOR'],cells:[]},
]}
const results = {
  2:{status:'ESTIMATED',source:'Google Maps',auditStatus:'COMPLETE_ESTIMATE',meters:1500,seconds:60,
    legs:[{mode:'MOTOR',meters:1500,from:'ALAMAT PRIVAT',seconds:60}]},
  3:{status:'ESTIMATED',source:'Google Maps',auditStatus:'COMPLETE_ESTIMATE',meters:null,
    legs:[{mode:'KRL',meters:3000,operator:'KAI Commuter'}]},
}
const checks = {4:{status:'EXCLUDED'}}

test('live workbook matches audit sheet layout, retains partial segments and honors the export setting', async () => {
  for (const includeNetworkDetails of [false,true]) {
    const book = new ExcelJS.Workbook()
    const saved = await exportAuditWorkbook(dataset,results,checks,{includeNetworkDetails})
    await book.xlsx.load(saved)
    const sheet = book.getWorksheet('Per Responden')
    assert.deepEqual(book.worksheets.map(s=>s.name),['Ringkasan','Per Responden','Segmen Rute'])
    assert.equal(sheet.getCell('B6').value,'ID responden')
    assert.equal(sheet.getCell('K7').value,includeNetworkDetails ? 1.5 : null)
    assert.equal(sheet.getCell('K8').value,null)
    assert.equal(sheet.getCell('R8').value,includeNetworkDetails ? 3 : null)
    assert.equal(sheet.getCell('H8').value,'Estimasi parsial')
    assert.equal(sheet.getCell('H9').value,'Dikecualikan')
    assert.equal(book.getWorksheet('Segmen Rute').getCell('I7').value,null)
    assert.equal(book.getWorksheet('Segmen Rute').getCell('K8').value,includeNetworkDetails ? 3 : null)
    assert.equal(book.getWorksheet('Ringkasan').getCell('C16').result,3)
  }
  assert.equal(results[3].meters,null)
})

test('backup restores identified rows and retry does not replace a usable estimate with an error', () => {
  const snapshot = {dataset,results,scenario:{date:'2026-12-07',time:'07:30',lat:'-6.16',lon:'106.79'}}
  assert.equal(readSessionBackup(snapshot).results[2].meters,1500)
  assert.throws(()=>readSessionBackup({...snapshot,results:{99:results[2]}}),/tidak cocok/)
  assert.equal(retryNeeded(results[2]),false)
  assert.equal(retryNeeded(results[3]),true)
  assert.equal(preferRetry(results[2],{status:'ERROR',reason:'Kuota'}).meters,1500)
})

test('smart batch resume targets only uncomputed ready rows and LRT HTTP 400 failures while preserving old results and Excel export', async () => {
  const lrtRow = {key:32,id:'M-032',modeText:'LRT Jabodebek',modes:['LRTJB'],cells:[]}
  const okRow = {key:1,id:'M-001',modeText:'Mobil',modes:['CAR'],cells:[]}
  const reviewRow = {key:38,id:'M-038',modeText:'LRT Jakarta',modes:['LRTJ'],cells:[]}

  const oldOk = {status:'OK',source:'Google Maps',auditStatus:'COMPLETE_ESTIMATE',meters:12400,seconds:1500,legs:[{mode:'CAR',meters:12400}]}
  const oldLrt400Error = {status:'ERROR',upstreamStatus:400,code:'GOOGLE_REQUEST_MAPPING',reason:'HTTP 400 INVALID_ARGUMENT TRAM'}
  const oldLrt400Review = {status:'REVIEW',reason:'Google Routes API menolak HTTP 400 allowed_travel_modes TRAM'}
  const rowDataReview = {status:'REVIEW',auditStatus:'MISSING_ORIGIN',errorType:'row_data',upstreamStatus:400,reason:'Data titik asal pada baris ini ditolak Google Maps (HTTP 400).'}

  assert.equal(failedFromLrtMappingBug(lrtRow, oldLrt400Error), true)
  assert.equal(failedFromLrtMappingBug(lrtRow, oldLrt400Review), true)
  assert.equal(failedFromLrtMappingBug(okRow, oldOk), false)
  assert.equal(isReusableBatchResult(okRow, oldOk), true)
  assert.equal(isReusableBatchResult(lrtRow, oldLrt400Error), false)
  assert.equal(isReusableBatchResult(lrtRow, oldLrt400Review), false)
  assert.equal(isReusableBatchResult(reviewRow, undefined), false)

  const fixedLrt = {status:'OK',source:'Google Maps',auditStatus:'COMPLETE_ESTIMATE',meters:18500,seconds:2100,legs:[{mode:'LRTJB',meters:18500}]}
  assert.equal(preferRetry(oldLrt400Review, fixedLrt, lrtRow).meters, 18500)
  assert.equal(preferRetry(oldOk, {status:'ERROR',reason:'Gagal'}, okRow).meters, 12400)

  const resumeDataset = {sheet:'INPUT_ENGINE',headers:['Asal'],rows:[okRow, lrtRow, reviewRow]}
  const resumeResults = {1: oldOk, 32: fixedLrt, 38: rowDataReview}
  const resumeChecks = {1:{status:'READY'}, 32:{status:'READY'}, 38:{status:'READY'}}
  const saved = await exportAuditWorkbook(resumeDataset, resumeResults, resumeChecks, {includeNetworkDetails: true})
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(saved)
  const sheet = book.getWorksheet('Per Responden')
  assert.equal(sheet.getCell('H7').value, 'Estimasi lengkap')
  assert.equal(sheet.getCell('H8').value, 'Estimasi lengkap')
  assert.equal(sheet.getCell('H9').value, 'Titik asal belum tersedia')
})

test('origin recovery accepts explicit areas and preserves ambiguous observations', () => {
  const headers=['Asal_Asli_Responden']
  const row={modeText:'Mobil (BBM)',originStatus:'NEEDS_LOCATION_CLARIFICATION',query:''}
  for (const raw of ['Rumah','Bogor','Tangerang','Bekasi']) {
    assert.equal(preflight(recoverOrigin({...row,cells:[raw]},headers)).auditStatus,'MISSING_ORIGIN')
  }
  const jakarta=recoverOrigin({...row,cells:['Jakarta']},headers)
  assert.equal(jakarta.precision,'ADMINISTRATIVE_CENTER_PROXY')
  assert.equal(preflight(jakarta).status,'READY')
  const district=recoverOrigin({...row,cells:['Rumah di Desa X, Kecamatan Bobotsari dan Kabupaten Purbalingga, Jawa Tengah']},headers)
  assert.equal(district.query,'Kecamatan Bobotsari, Kabupaten Purbalingga, Indonesia')
  assert.equal(preflight(district).status,'READY')
})

test('Excel export keeps 3 sheets with separate total, partial, alternative candidate, actual operator, reason, and live vs simulation mode', async () => {
  const ds = {
    sheet: 'INPUT_ENGINE',
    headers: ['Asal_Kota_Kabupaten_Teridentifikasi', 'Asal_Kecamatan_Teridentifikasi'],
    rows: [
      {key: 1, id: 'M-019', city: 'Kota Depok', modeText: 'KRL → TJ', modes: ['KRL', 'TJ'], cells: ['Kota Depok', 'Beji']},
      {key: 2, id: 'M-031', city: 'Kota Bekasi', modeText: 'Angkot → TJ', modes: ['ANGKOT', 'TJ'], cells: ['Kota Bekasi', 'Bekasi Timur']},
      {key: 3, id: 'M-044', city: 'Jakarta Timur', modeText: 'TransJakarta', modes: ['TJ'], cells: ['Jakarta Timur', 'Pulo Gadung']},
      {key: 4, id: 'M-099', city: 'Jakarta Barat', modeText: 'Motor', modes: ['MOTOR'], cells: ['Jakarta Barat', 'Grogol']},
    ],
  }
  const res = {
    1: {status: 'ESTIMATED', source: 'Google Maps', auditStatus: 'COMPLETE_ESTIMATE', meters: 24500, seconds: 3200, legs: [{mode: 'KRL', meters: 20000}, {mode: 'WALK', meters: 500}, {mode: 'TJ', meters: 4000}], reason: 'Transfer dipulihkan.'},
    2: {status: 'REVIEW', source: 'Google Maps', auditStatus: 'PARTIAL_ESTIMATE', meters: null, partialMeters: 15000, missingSegments: ['Segmen feeder (Angkot) tidak terverifikasi.'], legs: [{mode: 'TJ', meters: 15000, verifiedOperator: true}], reason: 'Sebagian terukur.'},
    3: {status: 'REVIEW', source: 'Google Maps', auditStatus: 'UNVERIFIED_SERVICE', meters: null, observedCandidateMeters: 10540, observedCandidateOperators: ['PT Mayasari Bakti (P9B)'], foundModes: ['Mayasari Bakti'], reason: 'Operator berbeda.'},
    4: {status: 'SIMULATED', source: 'SIMULASI', auditStatus: 'COMPLETE_ESTIMATE', meters: 6200, seconds: 900, legs: [{mode: 'MOTOR', meters: 6200}]},
  }
  const chks = {1: {status: 'READY'}, 2: {status: 'READY'}, 3: {status: 'READY'}, 4: {status: 'READY'}}
  const saved = await exportAuditWorkbook(ds, res, chks, {includeNetworkDetails: true})
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(saved)
  assert.deepEqual(book.worksheets.map(s => s.name), ['Ringkasan', 'Per Responden', 'Segmen Rute'])

  const summary = book.getWorksheet('Ringkasan')
  assert.match(String(summary.getCell('E19').value), /Live Google Maps: 1 · Simulasi: 1/)

  const sheet = book.getWorksheet('Per Responden')
  // Row 7 (M-019): complete total, empty partial & alt, Live Google Maps
  assert.equal(sheet.getCell('K7').value, 24.5)
  assert.equal(sheet.getCell('R7').value, null)
  assert.equal(sheet.getCell('S7').value, null)
  assert.equal(sheet.getCell('X7').value, 'Live Google Maps')

  // Row 8 (M-031): blank total, partial populated, missing segment in final reason
  assert.equal(sheet.getCell('K8').value, null)
  assert.equal(sheet.getCell('R8').value, 15)
  assert.match(String(sheet.getCell('W8').value), /Angkot/)

  // Row 9 (M-044): blank total, alternative candidate + actual operator populated
  assert.equal(sheet.getCell('K9').value, null)
  assert.equal(sheet.getCell('S9').value, 10.54)
  assert.equal(sheet.getCell('V9').value, 'PT Mayasari Bakti (P9B)')

  // Row 10 (M-099): simulated total, explicitly marked Simulasi
  assert.equal(sheet.getCell('K10').value, 6.2)
  assert.equal(sheet.getCell('X10').value, 'Simulasi')
})

