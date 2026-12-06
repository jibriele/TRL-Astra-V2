import {test} from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import {exportAuditWorkbook} from '../src/audit-workbook.mjs'
import {readSessionBackup, preferRetry, retryNeeded} from '../src/session.mjs'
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
