import {auditStatusLabels, MODES, statusLabels} from './domain.mjs'
import {hasCompleteTotalDistance, isSimulatedResult, measuredPartialMeters} from './recovery.mjs'

const groups = [
  ['Estimasi lengkap', 'Estimasi tercatat', 'Jarak total tersedia untuk rute dengan hasil terukur.'],
  ['Estimasi parsial', 'Perlu review', 'Segmen yang terukur tersedia untuk ditinjau.'],
  ['Layanan tidak terverifikasi', 'Perlu review', 'Operator atau sambungan belum sesuai dengan data survei.'],
  ['Titik asal belum tersedia', 'Perlu review', 'Titik asal belum tersedia atau pencariannya ambigu.'],
  ['Hasil rute tidak tersimpan', 'Perlu review', 'Baris belum memiliki hasil tersimpan.'],
  ['Dikecualikan', 'Dikecualikan', 'Baris uji yang dikecualikan dari data sumber.'],
]
const precision = {DISTRICT_AREA:'Proxy kecamatan',ADMINISTRATIVE_CENTER_PROXY:'Proxy pusat administrasi',
  RESPONDENT_ADDRESS_TEXT:'Alamat dilaporkan',LOCALITY_TEXT:'Nama kawasan',TIDAK_DIISI:'Belum diisi'}
const number = (value, divisor) => Number.isFinite(value) ? value / divisor : null
const jakarta = new Intl.DateTimeFormat('id-ID', {timeZone:'Asia/Jakarta',dateStyle:'long',timeStyle:'short'})
const formatDate = value => Number.isFinite(Date.parse(value)) ? jakarta.format(new Date(value))+' WIB' : null
const fill = color => ({type:'pattern',pattern:'solid',fgColor:{argb:'FF'+color}})
const font = {name:'Helvetica Neue',size:10,color:{argb:'FF233B50'}}

export function auditCategory(result, check) {
  if (check?.status === 'EXCLUDED') return groups[5][0]
  if (!result || result.status === 'ERROR') {
    return auditStatusLabels[check?.auditStatus] || groups[4][0]
  }
  if (result.auditStatus === 'COMPLETE_ESTIMATE' || ['OK', 'ESTIMATED', 'SIMULATED'].includes(result.status)) {
    return Number.isFinite(result.meters) ? groups[0][0] : groups[1][0]
  }
  return auditStatusLabels[result.auditStatus] || groups[2][0]
}


export async function exportAuditWorkbook(dataset, results, checks, options = {}) {
  const {Workbook} = (await import('exceljs')).default
  const book = new Workbook()
  const summary = book.addWorksheet('Ringkasan', {views:[{showGridLines:false}]})
  const detail = book.addWorksheet('Per Responden', {views:[{state:'frozen',xSplit:3,ySplit:6,showGridLines:false}]})
  const segments = book.addWorksheet('Segmen Rute', {views:[{state:'frozen',xSplit:3,ySplit:6,showGridLines:false}]})
  const counts = new Map(groups.map(([label]) => [label,0]))
  const previousResults = options.baseline || {}
  let distances = 0
  let liveDistances = 0
  let simulatedDistances = 0

  const setup = (sheet, title, widths) => {
    sheet.columns = [{width:2.83}, ...widths.map(width => ({width,style:{font,alignment:{vertical:'middle'}}}))]
    sheet.getCell('B2').value = title
    sheet.getCell('B2').font = {...font,size:14,bold:true}
    sheet.getRow(2).height = 24
    for (let i=2;i<=widths.length+1;i++) sheet.getRow(2).getCell(i).border = {bottom:{style:'thin',color:{argb:'FFA9C0CC'}}}
    sheet.getCell('B3').value = sheet.name
    sheet.getCell('B3').font = {...font,italic:true}
  }
  const put = (sheet, row, values) => sheet.getRow(row).values = [null, ...values]
  const table = (sheet, name, headers, rows) => {
    if (!rows.length) {
      put(sheet,6,headers)
      return
    }
    sheet.addTable({name,ref:'B6',headerRow:true,style:{theme:'TableStyleLight9',showRowStripes:true},
      columns:headers.map(name => ({name,filterButton:true})),rows})
  }
  const allowed = result => result && (result.status === 'SIMULATED' || options.includeNetworkDetails)
  const cellByHeader = (row, header) => row.cells?.[dataset.headers.indexOf(header)] ?? null
  const detailRows = []
  const segmentRows = []
  for (const row of dataset.rows) {
    const result = results[row.key]
    const check = checks[row.key]
    const category = auditCategory(result, check)
    const original = previousResults[row.key]
    const external = allowed(result)
    const hasVerifiedTotal = hasCompleteTotalDistance(result)
    const partialMetersVal = category === groups[1][0] && external ? measuredPartialMeters(result) : null
    const altOperators = external && Number.isFinite(result?.observedCandidateMeters)
      ? (Array.isArray(result.observedCandidateOperators) && result.observedCandidateOperators.length
        ? result.observedCandidateOperators.join(' → ')
        : (Array.isArray(result.foundModes) ? result.foundModes.join(' → ') : null))
      : null
    const finalReason = [
      result?.reason || check?.reason || '',
      Array.isArray(result?.missingSegments) && result.missingSegments.length
        ? 'Bagian hilang: ' + result.missingSegments.join(' ')
        : '',
    ].filter(Boolean).join(' ') || null
    const runModeLabel = !result
      ? 'Belum dihitung'
      : isSimulatedResult(result)
        ? 'Simulasi'
        : 'Live Google Maps'

    counts.set(category, counts.get(category)+1)
    if (external && hasVerifiedTotal) {
      distances++
      if (isSimulatedResult(result)) simulatedDistances++
      else liveDistances++
    }
    detailRows.push([
      row.id || null,row.key,row.city || cellByHeader(row,'Asal_Kota_Kabupaten_Teridentifikasi'),
      cellByHeader(row,'Asal_Kecamatan_Teridentifikasi'),row.modeText || null,
      groups.find(group => group[0] === category)[1],category,result?.selectedPrimaryMode || check?.primaryLabel || null,
      external && Array.isArray(result.foundModes) ? result.foundModes.join(' → ') : null,
      external && hasVerifiedTotal ? number(result.meters,1000) : null,
      external ? number(result.seconds,60) : null,
      external ? number(result.wait,60) : null,precision[row.precision] || row.precision || null,
      result?.source || null,result?.status || null,row.audit || null,
      Number.isFinite(partialMetersVal) ? partialMetersVal/1000 : null,
      external ? number(result.observedCandidateMeters,1000) : null,
      original ? auditCategory(original, check) : null,
      [result?.modeAssumption,result?.originAssumption || row.originAssumption].filter(Boolean).join(' ') || null,
      altOperators,
      finalReason,
      runModeLabel,
    ])
    if (!external) continue
    for (const [index,leg] of (result.legs || []).entries()) {
      const transit = Boolean(leg.line || leg.operator)
      segmentRows.push([row.id || null,row.key,index+1,category,MODES[leg.mode] || leg.mode || null,
        leg.line || null,leg.operator || null,transit ? leg.from || null : null,transit ? leg.to || null : null,
        number(leg.meters,1000),number(leg.seconds,60),leg.distanceSource || result.source || null])
    }
  }

  setup(summary,'Audit hasil routing perjalanan ke Trisakti',[33,14,16,72])
  put(summary,5,['Tujuan', options.target || 'Universitas Trisakti Kampus A, Grogol'])
  put(summary,6,['Keberangkatan skenario',formatDate(options.departure)])
  put(summary,7,['Waktu pencadangan atau ekspor',formatDate(options.exportedAt || new Date().toISOString())])
  put(summary,9,['Kategori audit','Jumlah baris','% dari total','Keterangan'])
  groups.forEach(([label,,note],i) => {
    const row = i+10
    const count = counts.get(label)
    put(summary,row,[label,{formula:`COUNTIF('Per Responden'!H7:H${dataset.rows.length+6},B${row})`,result:count},
      {formula:`IFERROR(C${row}/$C$16,"n.a.")`,result:count/dataset.rows.length},note])
  })
  put(summary,16,['Total baris sumber',{formula:'SUM(C10:C15)',result:dataset.rows.length},1])
  const review = groups.slice(1,5).reduce((total,[label])=>total+counts.get(label),0)
  put(summary,18,['Perlu review (gabungan)',{formula:'SUM(C11:C14)',result:review},review/dataset.rows.length])
  put(summary,19,['Estimasi dengan jarak total',distances,null,`Live Google Maps: ${liveDistances} · Simulasi: ${simulatedDistances}`])
  put(summary,21,['Cara membaca hasil'])
  put(summary,22,['Asal proxy mewakili lokasi perkiraan. Hasil adalah estimasi jaringan pada waktu skenario.'])
  put(summary,23,['Jarak parsial adalah jumlah segmen yang dapat dipakai. Jarak kandidat alternatif memakai operator atau urutan berbeda.'])
  put(summary,24,[options.includeNetworkDetails ? 'Sel kosong menunjukkan nilai yang tidak tersedia atau tidak berlaku.' :
    'Ekspor audit belum menyertakan detail hasil jaringan. Status dan moda survei tetap tersedia.'])
  put(summary,25,['Per Responden memuat seluruh baris. Segmen Rute memuat langkah perjalanan yang disertakan.'])
  put(summary,26,['Nama, alamat rinci, koordinat individu, dan API key dikecualikan.'])
  for (const row of [9,16,18,21]) summary.getRow(row).eachCell(cell => {
    cell.fill = fill(row===18 ? 'FFF1DA' : 'EAF2F6')
    cell.font = {...font,bold:true}
  })
  for (let row=10;row<=18;row++) summary.getCell('D'+row).numFmt='0.0%'
  summary.pageSetup = {orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:1,printArea:'A1:E26'}

  setup(detail,'Hasil routing per responden',[16,12,23,22,52,19,29,25,66,16,16,16,27,18,17,37,20,24,29,48,36,56,18])
  put(detail,5,[`Sumber: ${options.filename || 'Workbook impor'} / ${dataset.sheet || 'Sheet sumber'} dan hasil sesi TRL-Astra.`])
  table(detail,'HasilResponden',['ID responden','Baris sumber','Kota / kabupaten','Kecamatan','Moda dilaporkan',
    'Status ringkas','Kategori audit','Moda utama dipilih','Moda yang ditemukan','Jarak total (km)','Durasi (menit)',
    'Tunggu (menit)','Presisi asal','Sumber rute','Kode hasil asli','Audit data sumber','Jarak parsial (km)',
    'Jarak kandidat alternatif (km)','Kategori hasil awal','Asumsi moda / asal',
    'Operator kandidat alternatif','Status akhir & alasan','Mode uji'],detailRows)
  setup(segments,'Rincian segmen perjalanan',[16,12,11,25,24,24,30,34,34,15,16,34])
  put(segments,5,['Sumber: hasil sesi TRL-Astra. Telusuri data berdasarkan ID responden dan baris sumber.'])
  table(segments,'SegmenPerjalanan',['ID responden','Baris sumber','Urutan','Kategori audit','Moda segmen','Layanan / jalur',
    'Operator','Halte / stasiun naik','Halte / stasiun turun','Jarak (km)','Durasi (menit)','Sumber jarak'],segmentRows)
  for (const [sheet,columns,lastRow] of [[detail,['K','L','M','R','S'],detailRows.length],[segments,['K','L'],segmentRows.length]]) {
    for (const column of columns) for (let row=7;row<=lastRow+6;row++) sheet.getCell(column+row).numFmt = '#,##0.00'
    sheet.getRow(6).height = 24
  }
  for (const [index,row] of detailRows.entries()) {
    const height = Math.max(1,Math.ceil((row[4]?.length || 0)/48),Math.ceil((row[8]?.length || 0)/60),Math.ceil((row[21]?.length || 0)/56))
    if (height > 1) detail.getRow(index+7).height = height*14+2
    for (const column of ['F','J','U','V','W']) detail.getCell(column+(index+7)).alignment = {vertical:'middle',wrapText:true}
  }
  return book.xlsx.writeBuffer()
}
