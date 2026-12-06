import {readModes, readPoint, coordinateLookup, normalize} from './domain.mjs'

const excel = async () => (await import('exceljs')).default

function value(cell) {
  const entry = cell?.value
  if (entry && typeof entry === 'object' && !(entry instanceof Date)) {
    if ('result' in entry) return entry.result ?? ''
    if ('richText' in entry) return entry.richText.map(part => part.text).join('')
    if ('text' in entry) return entry.text
    return ''
  }
  return entry instanceof Date ? entry.toISOString() : entry ?? ''
}

function rowsFrom(sheet) {
  const rows = []
  sheet.eachRow((row, index) => {
    if (index > 20001) throw new Error('Maksimum 20.000 baris per sheet.')
    const cells = []
    row.eachCell({includeEmpty: false}, (cell, column) => {
      if (column > 150) throw new Error('Maksimum 150 kolom per sheet.')
      cells[column - 1] = value(cell)
    })
    rows.push({index, cells})
  })
  return rows
}

async function load(buffer) {
  if (buffer.byteLength > 12 * 1024 * 1024) throw new Error('Ukuran maksimum file Excel 12 MB.')
  const {Workbook} = await excel()
  const workbook = new Workbook()
  await workbook.xlsx.load(buffer, {ignoreNodes: ['tableParts', 'drawing', 'picture', 'legacyDrawing']})
  return workbook
}

const headerKey = name => normalize(name).replace(/[\s-]+/g, '_')
const headerIndexes = cells => new Map(cells.map((name, index) => [headerKey(name), index]).filter(entry => entry))
function pick(cells, indexes, ...names) {
  for (const name of names) {
    const index = indexes.get(name)
    if (index !== undefined && String(cells[index] ?? '').trim() !== '') return String(cells[index]).trim()
  }
  return ''
}

export async function importWorkbook(buffer) {
  const workbook = await load(buffer)
  const preferred = workbook.worksheets.find(sheet => headerKey(sheet.name) === 'input_engine')
  const options = preferred ? [preferred] : workbook.worksheets
  for (const sheet of options) {
    const entries = rowsFrom(sheet)
    const header = entries.slice(0, 30).find(({cells}) => {
      const keys = headerIndexes(Array.from(cells))
      return ['id_master', 'id_responden'].some(key => keys.has(key))
        && ['asal_query_routing', 'lokasi_asal_mentah', 'alamat_asal'].some(key => keys.has(key))
        && ['moda_pergi_terstandar_urutan', 'moda_pergi_1', 'moda_detail_pergi_1'].some(key => keys.has(key))
    })
    if (!header) continue
    const headers = Array.from(header.cells, cell => String(cell ?? ''))
    const indexes = headerIndexes(headers)
    const isMaster = indexes.has('asal_query_routing')
    const data = entries.filter(entry => entry.index > header.index)
    const rows = data.map(({cells, index}) => {
      const get = (...names) => pick(cells, indexes, ...names)
      const primary = get('moda_pergi_terstandar_urutan', 'moda_detail_pergi_1', 'moda_pergi_1')
      const other = isMaster ? '' : get('moda_transit_pergi_2_sd_5', 'moda_transit_pergi', 'moda_transit')
      const modeText = [primary, other].filter(Boolean).join(' → ')
      const serviceHint = get('layanan_angkutan_umum_dilaporkan').split('→')
        .map(value => value.trim()).filter(value => /^(?:(?:koridor|rute) )?[0-9][a-z0-9]{0,5}$/i.test(value))
        .map(value => value.replace(/^(koridor|rute) /i, '').toUpperCase()).join(',')
      const boardingStation = get(
        'stasiun_keberangkatan',
        'stasiun_naik',
        'stasiun_asal',
        'stasiun_krl',
        'stasiun_krl_naik',
        'titik_transfer',
        'titik_transfer_awal',
        'transfer_asal',
        'halte_naik',
        'stasiun_dilaporkan',
      )
      const boardingPoint = readPoint(
        get('stasiun_lat', 'transfer_lat', 'latitude_stasiun', 'latitude_transfer'),
        get('stasiun_lon', 'transfer_lon', 'longitude_stasiun', 'longitude_transfer'),
      )
      const alightingStation = get(
        'stasiun_turun',
        'stasiun_tujuan',
        'halte_turun',
        'titik_transfer_akhir',
        'transfer_akhir',
      )
      const alightingPoint = readPoint(
        get('stasiun_turun_lat', 'transfer_akhir_lat', 'latitude_stasiun_turun'),
        get('stasiun_turun_lon', 'transfer_akhir_lon', 'longitude_stasiun_turun'),
      )
      return {
        key: index, id: get('id_master', 'id_responden'), cells, modeText, modes: readModes(modeText),
        query: isMaster ? get('asal_query_routing') : get('lokasi_asal_mentah', 'alamat_asal'),
        point: readPoint(get('asal_lat', 'latitude_asal'), get('asal_lon', 'longitude_asal')),
        boardingStation,
        boardingPoint,
        alightingStation,
        alightingPoint,
        precision: get('presisi_asal') || 'TIDAK_DIISI',
        city: get('asal_kota_kabupaten_teridentifikasi'),
        originStatus: get('status_asal_routing'), modeStatus: get('status_urutan_moda'),
        audit: get('status_audit_data_sumber'), serviceHint, requiresBrt: false,
        target: get('tujuan_routing'),
        networkProxy: /ojek online|\bojol\b|taksi|taksol|gojek|grab|gocar|goride|grabbike/i.test(modeText),
      }
    })
    if (!rows.length) throw new Error('Sheet data tidak berisi baris responden.')
    return {sheet: sheet.name, headers, rows}
  }
  throw new Error('Skema tidak dikenali. Gunakan INPUT_ENGINE atau format dengan ID, asal, dan moda pergi.')
}

export async function importCoordinates(buffer) {
  const workbook = await load(buffer)
  const sheet = workbook.worksheets[0]
  if (!sheet) throw new Error('Sheet kamus kosong.')
  const [header, ...data] = rowsFrom(sheet)
  const indexes = headerIndexes(header?.cells ?? [])
  if (!['asal_query_routing', 'latitude', 'longitude'].every(key => indexes.has(key))) {
    throw new Error('Kamus membutuhkan kolom Asal_Query_Routing, Latitude, Longitude.')
  }
  return coordinateLookup(data.map(({cells}) => ['asal_query_routing', 'latitude', 'longitude'].map(key => cells[indexes.get(key)])))
}

export async function exportWorkbook(dataset, results, checks, scenario, anonymous, lookup = {}) {
  const {Workbook} = await excel()
  const book = new Workbook()
  const output = book.addWorksheet('HASIL_ROUTING')
  const indexes = dataset.headers.flatMap((label, index) => {
    return !anonymous || /^(id_master|id_responden|presisi_asal|status_asal_routing|status_urutan_moda|status_audit_data_sumber|moda_pergi_terstandar_urutan)$/.test(headerKey(label)) ? [index] : []
  })
  output.addRow([...indexes.map(index => dataset.headers[index]), 'Status_Hasil', 'Status_Audit_Routing', 'Moda_Utama_Dipilih', 'Moda_Ditemukan', 'Catatan_Hasil', 'Sumber_Hasil',
    'Tanggal_Jam_WIB', 'Versi_Data', 'Kandidat_Lolos', 'Jarak_Jaringan_km', 'Jarak_Moda_Dilaporkan_km', 'Jarak_Akses_Inferred_km',
    'Durasi_Perjalanan_menit', 'Waktu_Tunggu_menit', 'Jarak_Estimasi_Geometri_km', 'Jarak_Simulasi_km', 'Durasi_Simulasi_menit',
    'Latitude_Asal', 'Longitude_Asal', 'Latitude_Tujuan', 'Longitude_Tujuan'])
  const segments = book.addWorksheet('SEGMEN')
  segments.addRow(['Baris_Master', 'ID', 'Urutan', 'Moda', 'Layanan', 'Asal', 'Tujuan', 'Mulai_WIB', 'Selesai_WIB',
    'Jarak_Jaringan_km', 'Jarak_Estimasi_Geometri_km', 'Waktu_menit', 'Tunggu_Sebelum_menit', 'Selang_Lain_menit',
    'Basis_Moda', 'Basis_Waktu', 'Operator', 'Kategori_Layanan', 'Sumber'])
  const rounded = (value, divisor) => Number.isFinite(value) ? Math.round(value / divisor * 1000) / 1000 : null
  const clock = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Jakarta', dateStyle: 'short', timeStyle: 'medium'})
  for (const row of dataset.rows) {
    const result = results[row.key]
    const check = checks[row.key]
    const live = result?.status === 'OK'
    const simulated = result?.status === 'SIMULATED'
    const estimated = result?.status === 'ESTIMATED'
    const observed = live && Array.isArray(result.legs) ? result.legs.filter(leg => leg.basis !== 'INFERRED').reduce((sum, leg) => sum + (leg.meters || 0), 0) : null
    const inferred = live && Number.isFinite(result.meters) ? result.meters - observed : null
    const point = row.point || lookup[normalize(row.query)]
    output.addRow([...indexes.map(index => row.cells[index] ?? null), result?.status || check.status,
      result?.auditStatusLabel || check?.auditStatus || null,
      result?.selectedPrimaryMode || check?.primaryLabel || null,
      Array.isArray(result?.foundModes) ? result.foundModes.join(' → ') : null,
      result?.reason || check.reason, result?.source || null, scenario.departure,
      result?.version || null, live ? result.candidates : null, live ? rounded(result.meters, 1000) : null, rounded(observed, 1000), rounded(inferred, 1000),
      live || estimated ? rounded(result.seconds, 60) : null, live || estimated ? rounded(result.wait, 60) : null,
      estimated ? rounded(result.meters, 1000) : null,
      simulated ? rounded(result.meters, 1000) : null, simulated ? rounded(result.seconds, 60) : null,
      (live || estimated) && !anonymous ? point?.lat : null, (live || estimated) && !anonymous ? point?.lon : null,
      (live || estimated) && !anonymous ? scenario.destination?.lat : null, (live || estimated) && !anonymous ? scenario.destination?.lon : null])
    result?.legs?.forEach((leg, index) => {
      segments.addRow([row.key, row.id, index + 1, leg.mode, leg.line || null,
        anonymous ? null : leg.from, anonymous ? null : leg.to,
        Number.isFinite(leg.start) ? clock.format(leg.start) : null,
        Number.isFinite(leg.end) ? clock.format(leg.end) : null,
        (live || estimated) && !leg.estimatedGeometry ? rounded(leg.meters, 1000) : null,
        estimated && leg.estimatedGeometry ? rounded(leg.meters, 1000) : null,
        rounded(leg.seconds, 60), rounded(leg.wait, 60), rounded(leg.otherGap, 60),
        leg.basis || null, leg.timeBasis || null, leg.operator || null, leg.serviceCategory || null, leg.distanceSource || result.source])
    })
  }
  const notes = book.addWorksheet('METADATA')
  notes.addRows([['Parameter', 'Nilai'], ['Sheet sumber', dataset.sheet], ['Mode', scenario.demo ? 'SIMULASI' : 'JARINGAN'],
    ['Waktu skenario', scenario.departure], ['Tujuan', 'Universitas Trisakti Kampus A'],
    ['Pemilihan', 'Jarak jaringan terendah dari kandidat yang memenuhi urutan moda'],
    ['Makna moda dilaporkan', 'Moda dari survei. Jalur dan jarak tetap hasil rekonstruksi mesin.'],
    ['Privasi', anonymous ? 'Tanpa nama, alamat dan koordinat. ID studi dipertahankan.' : 'Memuat kolom asli responden.']])
  for (const sheet of book.worksheets) {
    sheet.views = [{state: 'frozen', ySplit: 1}]
    sheet.autoFilter = {from: 'A1', to: {row: 1, column: sheet.columnCount}}
    sheet.getRow(1).height = 31
    sheet.getRow(1).eachCell(cell => {
      cell.fill = {type: 'pattern', pattern: 'solid', fgColor: {argb: 'FF123E37'}}
      cell.font = {bold: true, color: {argb: 'FFFFFFFF'}}
      cell.alignment = {vertical: 'middle', wrapText: true}
    })
    for (const column of sheet.columns) column.width = Math.min(38, Math.max(14, String(column.values[1] ?? '').length + 4))
  }
  return book.xlsx.writeBuffer()
}
