export const MODES = {
  WALK: 'Jalan kaki',
  CAR: 'Mobil',
  MOTOR: 'Motor',
  BIKE: 'Sepeda',
  TJ: 'TransJakarta',
  KRL: 'KRL Commuter Line',
  MRT: 'MRT Jakarta',
  LRT: 'LRT',
  LRTJ: 'LRT Jakarta',
  LRTJB: 'LRT Jabodebek',
  ANGKOT: 'Mikrotrans / JakLingko / Angkot',
  UNKNOWN_FEEDER: 'Moda pendukung tidak dirinci',
  TRANSIT_OTHER: 'Transit lain (operator berbeda)',
  AUTO_TRANSIT: 'Angkutan umum (dipilih dari rute yang tersedia)',
}

export const TRANSIT = {
  TJ: 'BUS',
  KRL: 'RAIL',
  MRT: 'SUBWAY',
  LRT: 'LIGHT_RAIL',
  LRTJ: 'LIGHT_RAIL',
  LRTJB: 'LIGHT_RAIL',
  ANGKOT: 'BUS',
}

export const RAIL_MODES = new Set(['KRL', 'MRT', 'LRT', 'LRTJ', 'LRTJB'])
export const ROAD = {CAR: 'auto', MOTOR: 'motor_scooter', BIKE: 'bicycle'}

export const normalize = value => String(value ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')

function readModeItem(rawValue) {
  const raw = String(rawValue ?? '').trim()
  const mode = normalize(raw)
  if (!mode) return null

  if (/^(mobil\b|taksi\b|taksol\b)|\b(go\s*car|grab\s*car|maxim\s*car)\b/.test(mode)) {
    return {code: 'CAR', raw, isComposite: false, category: 'ROAD', label: 'Mobil'}
  }
  if (/\b(?:ride[\s-]*hailing|ride[\s-]*sharing|gojek|grab|maxim|indrive|transportasi online|kendaraan online|ojol|ojek\s*online|go\s*ride|grab\s*bike)\b/.test(mode)) {
    return {code: 'MOTOR', raw, isComposite: false, category: 'ROAD', label: 'Motor', rideHailing: true}
  }
  if (/^(angkutan umum|transportasi umum|transit umum)(?:\s|\(|$)/.test(mode)) {
    return {code:'AUTO_TRANSIT',raw,isComposite:false,category:'AUTO_TRANSIT',label:MODES.AUTO_TRANSIT}
  }

  if (/tidak dirinci|\bbajaj\b/.test(mode)) {
    return {code: null, raw, isComposite: /\//.test(raw), category: 'UNKNOWN', label: raw}
  }

  // Composite or single angkot/mikrotrans/jaklingko label must stay ONE segment token
  if (/(mikrotrans|jaklingko|angkot|angkutan\s*kota)/.test(mode)) {
    const isComposite = /\//.test(raw)
    return {
      code: 'ANGKOT',
      raw,
      isComposite,
      category: 'LOCAL_TRANSIT',
      label: isComposite ? raw : 'Mikrotrans / JakLingko / Angkot',
    }
  }

  if (/\b(krl|kci)\b|commuter\s*line|kai\s*commuter|kereta\s*commuter/.test(mode)) {
    return {code: 'KRL', raw, isComposite: false, category: 'RAIL', label: 'KRL Commuter Line'}
  }
  if (/^mrt(?:\s*jakarta)?$|\bratangga\b/.test(mode)) {
    return {code: 'MRT', raw, isComposite: false, category: 'RAIL', label: 'MRT Jakarta'}
  }
  if (/^lrt\s*jabodebek$/.test(mode)) {
    return {code: 'LRTJB', raw, isComposite: false, category: 'RAIL', label: 'LRT Jabodebek'}
  }
  if (/^lrt\s*jakarta$/.test(mode)) {
    return {code: 'LRTJ', raw, isComposite: false, category: 'RAIL', label: 'LRT Jakarta'}
  }
  if (/^lrt(?:\s+jakarta\s*\/\s*(?:lrt\s+)?jabodebek)?$/.test(mode)) {
    return {code: 'LRT', raw, isComposite: false, category: 'RAIL', label: 'LRT'}
  }
  if (/^(trans\s?jakarta(?:\s*\([^)]*\))?|busway|\btj\b)$/.test(mode) || /trans\s?jakarta/.test(mode)) {
    return {code: 'TJ', raw, isComposite: false, category: 'BRT', label: 'TransJakarta'}
  }
  if (/^(jalan kaki|walking|walk)$/.test(mode)) {
    return {code: 'WALK', raw, isComposite: false, category: 'ROAD', label: 'Jalan kaki'}
  }
  if (/^(sepeda|bike|bicycle)$/.test(mode)) {
    return {code: 'BIKE', raw, isComposite: false, category: 'ROAD', label: 'Sepeda'}
  }
  if (/^(sepeda motor(?:\s*\([^)]*\))?|motor(?:\s*\([^)]*\))?|ojek\s*online|ojol|gojek|goride|grabbike)\b/.test(mode)) {
    return {code: 'MOTOR', raw, isComposite: false, category: 'ROAD', label: 'Motor'}
  }
  if (/^(mobil(?:\s*\([^)]*\))?|taksi(?:\s*online)?|taksol|gocar|grabcar|mobil\s*online)\b/.test(mode)) {
    return {code: 'CAR', raw, isComposite: false, category: 'ROAD', label: 'Mobil'}
  }
  return {code: null, raw, isComposite: /\//.test(raw), category: 'UNKNOWN', label: raw}
}

export function parseModesDetailed(value) {
  return String(value ?? '')
    .split(/\s*(?:→|⇒|->)\s*/)
    .map(readModeItem)
    .filter(Boolean)
}

export function readModes(value) {
  return parseModesDetailed(value).map(item => item.code)
}

function dedupePreserve(list) {
  const out = []
  for (const item of list) {
    if (!item || out.includes(item)) continue
    out.push(item)
  }
  return out
}

export function analyzeModePlan(modeText = '', fallbackModes = null) {
  const parsed = modeText
    ? parseModesDetailed(modeText)
    : (Array.isArray(fallbackModes) ? fallbackModes.map(code => ({
      code,
      raw: MODES[code] || String(code || ''),
      isComposite: false,
      category: RAIL_MODES.has(code)
        ? 'RAIL'
        : code === 'TJ'
          ? 'BRT'
          : code === 'ANGKOT'
            ? 'LOCAL_TRANSIT'
            : code
              ? 'ROAD'
              : 'UNKNOWN',
      label: MODES[code] || String(code || 'Tidak dirinci'),
    })) : [])

  const reportedText = String(modeText || '').trim() || parsed.map(item => item.raw).join(' → ')
  const nonWalk = parsed.filter(item => item.code !== 'WALK')
  const railModes = dedupePreserve(nonWalk.filter(item => RAIL_MODES.has(item.code)).map(item => item.code))
  const hasTj = nonWalk.some(item => item.code === 'TJ')
  const hasAngkot = nonWalk.some(item => item.code === 'ANGKOT')
  const roadOnly = nonWalk.find(item => item.code && ROAD[item.code]) || parsed.find(item => item.code === 'WALK')

  let primaryMode = null
  let primaryCategory = 'UNKNOWN'
  let transitSequence = []

  if (railModes.length) {
    primaryMode = railModes[0]
    primaryCategory = 'RAIL'
    // Keep rail and TransJakarta in exact reported order; ignore angkot in core transitSequence if it's feeder
    transitSequence = dedupePreserve(
      nonWalk
        .filter(item => RAIL_MODES.has(item.code) || item.code === 'TJ')
        .map(item => item.code),
    )
  } else if (hasTj) {
    primaryMode = 'TJ'
    primaryCategory = 'BRT'
    transitSequence = ['TJ']
  } else if (hasAngkot) {
    primaryMode = 'ANGKOT'
    primaryCategory = 'LOCAL_TRANSIT'
    transitSequence = ['ANGKOT']
  } else if (roadOnly?.code) {
    primaryMode = roadOnly.code
    primaryCategory = 'ROAD'
    transitSequence = []
  } else if (nonWalk.some(item => item.code === 'AUTO_TRANSIT')) {
    primaryMode = 'AUTO_TRANSIT'
    primaryCategory = 'AUTO_TRANSIT'
  }

  const firstPrimaryIndex = primaryMode
    ? parsed.findIndex(item => item.code === primaryMode || (transitSequence.length && transitSequence.includes(item.code)))
    : -1
  const initialSteps = firstPrimaryIndex > 0 ? parsed.slice(0, firstPrimaryIndex) : []
  const trailingSteps = firstPrimaryIndex >= 0
    ? parsed.slice(parsed.findLastIndex(item => item.code === primaryMode || transitSequence.includes(item.code)) + 1)
    : []

  const hasCompositeFeeder = parsed.some(item => item.isComposite)
  const hasUnknownFeeder = Boolean(primaryMode && parsed.some(item => item.code === null))

  return {
    reportedText,
    parsed,
    primaryMode,
    primaryLabel: primaryMode ? (MODES[primaryMode] || primaryMode) : 'Belum dikenali',
    primaryCategory,
    railModes,
    transitSequence,
    initialSteps,
    trailingSteps,
    hasCompositeFeeder,
    hasUnknownFeeder,
    assumesRideHailingMotor: parsed.some(item => item.rideHailing),
  }
}

export function recoverOrigin(row, headers = [], lookup = {}) {
  if (row.point || lookup[normalize(row.query)]) return row
  const normHeaders = Array.isArray(headers) ? headers.map(h => normalize(h).replace(/[\s-]+/g, '_')) : []
  const pickCell = (...names) => {
    for (const name of names) {
      const idx = normHeaders.indexOf(name)
      if (idx >= 0 && String(row.cells?.[idx] ?? '').trim() !== '') return String(row.cells[idx]).trim()
    }
    return ''
  }

  // Check if source already has structured Kecamatan + Kota/Kabupaten when query is missing or flagged for clarification
  const structuredKec = pickCell('asal_kecamatan_teridentifikasi')
  const structuredCity = row.city || pickCell('asal_kota_kabupaten_teridentifikasi')
  const needsClarify = !row.query || /NEEDS_(LOCATION_CLARIFICATION|GEOGRAPHIC_REVIEW)|NO_ROUTABLE_PROXY/.test(row.originStatus)
  if (!needsClarify) return row

  const raw = String(pickCell('asal_asli_responden', 'lokasi_asal_mentah', 'alamat_asal') || row.query || '').trim()
  const districtFromRaw = raw.match(/\b[Kk]ecamatan\s+([\p{L} -]+?)(?=\s+(?:dan\s+)?(?:[Kk]abupaten|[Kk]ota)\s|,|$)/u)?.[1]?.trim()
  const municipalityFromRaw = raw.match(/\b([Kk]abupaten|[Kk]ota)\s+([\p{L} -]+?)(?=,|$)/u)
  const exactMunicipality = municipalityFromRaw && raw.toLowerCase().startsWith(municipalityFromRaw[0].toLowerCase())
  const dkiFromRaw = /^(?:dki\s+)?jakarta(?:\s+(?:barat|pusat|selatan|utara|timur))?$/.test(normalize(raw))
  const explicitStructuredCity = structuredCity && (
    /^(?:kota|kabupaten)\s+/i.test(structuredCity) ||
    /^(?:dki\s+)?jakarta(?:\s+(?:barat|pusat|selatan|utara|timur))?$/i.test(structuredCity)
  )

  if (structuredKec && explicitStructuredCity) {
    const kecLabel = /^kecamatan\s+/i.test(structuredKec) ? structuredKec : 'Kecamatan ' + structuredKec
    const query = `${kecLabel}, ${structuredCity}, Indonesia`
    return {
      ...row,
      query,
      city: structuredCity,
      point: lookup[normalize(query)] || null,
      precision: 'DISTRICT_AREA',
      originStatus: 'ROUTING_QUERY_ADMIN_PROXY',
      originAssumption: 'Estimasi berbasis proxy dari kecamatan dan kota/kabupaten pada data sumber.',
    }
  }
  if (!raw && explicitStructuredCity) {
    const query = `${structuredCity}, Indonesia`
    return {
      ...row,
      query,
      city: structuredCity,
      point: lookup[normalize(query)] || null,
      precision: 'ADMINISTRATIVE_CENTER_PROXY',
      originStatus: 'ROUTING_QUERY_ADMIN_PROXY',
      originAssumption: 'Estimasi berbasis proxy dari wilayah administratif kota/kabupaten pada data sumber.',
    }
  }
  if (!dkiFromRaw && !(municipalityFromRaw && (districtFromRaw || exactMunicipality))) return row
  const area = dkiFromRaw ? raw : municipalityFromRaw[0]
  const query = [districtFromRaw && !dkiFromRaw ? 'Kecamatan ' + districtFromRaw : '', area, 'Indonesia'].filter(Boolean).join(', ')
  return {
    ...row,
    query,
    city: area,
    point: lookup[normalize(query)] || null,
    precision: districtFromRaw ? 'DISTRICT_AREA' : 'ADMINISTRATIVE_CENTER_PROXY',
    originStatus: 'ROUTING_QUERY_ADMIN_PROXY',
    originAssumption: 'Asal perkiraan berdasarkan wilayah administratif yang tertulis pada jawaban survei.',
  }
}

export function jakartaOrigin(city = '') {
  const label = normalize(city)
  if (/^(?:(?:kota\s+administrasi|kota|provinsi)\s+)?(?:dki\s+)?jakarta(?:\s+(?:barat|pusat|selatan|utara|timur))?$/.test(label) ||
    /^(?:kabupaten\s+administrasi\s+)?kepulauan seribu$/.test(label)) return 'INSIDE'
  return label ? 'OUTSIDE' : 'UNKNOWN'
}

export function coordinate(value, latLimit) {
  if (value === '' || value == null || (typeof value !== 'number' && typeof value !== 'string')) return null
  if (typeof value === 'string' && !value.trim()) return null
  const n = Number(value)
  return Number.isFinite(n) && Math.abs(n) <= latLimit ? n : null
}

export function readPoint(lat, lon) {
  const y = coordinate(lat, 90)
  const x = coordinate(lon, 180)
  return y === null || x === null ? null : {lat: y, lon: x}
}

export function preflight(row, lookup = {}, _demo = false, _engines = {}) {
  if (row.audit === 'DUMMY_TEST_EXCLUDE_FROM_ROUTING') {
    return {status: 'EXCLUDED', auditStatus: 'EXCLUDED', reason: 'Baris dummy'}
  }
  if (row.target && !/universitas trisakti.*kampus a\b/i.test(row.target)) {
    return {status: 'REVIEW', auditStatus: 'UNVERIFIED_SERVICE', reason: 'Tujuan sumber berbeda dari Trisakti Kampus A'}
  }

  const hasOriginPoint = Boolean(row.point || lookup?.[normalize(row.query)])
  if (!hasOriginPoint && (!row.query || /NEEDS_(LOCATION_CLARIFICATION|GEOGRAPHIC_REVIEW)|NO_ROUTABLE_PROXY/.test(row.originStatus))) {
    const specificReason = !row.query
      ? 'Titik asal belum tersedia: kolom asal routing kosong dan belum ada koordinat di kamus lokasi.'
      : /NO_ROUTABLE_PROXY/.test(row.originStatus)
        ? `Titik asal belum tersedia: responden belum memiliki titik proxy yang dapat dirutekan (${row.originStatus}).`
        : `Titik asal belum tersedia: lokasi asal masih memerlukan klarifikasi (${row.originStatus || 'perlu review'}) dan belum ada koordinat di kamus lokasi.`
    return {status: 'REVIEW', auditStatus: 'MISSING_ORIGIN', reason: specificReason}
  }

  const plan = analyzeModePlan(row.modeText, row.modes)
  if (!plan.primaryMode) {
    return {
      status: 'REVIEW',
      auditStatus: 'UNVERIFIED_SERVICE',
      reason: `Moda utama belum dapat dikenali dari jawaban responden (${row.modeText || 'kosong'}).`,
    }
  }

  return {
    status: 'READY',
    reason: '',
    primaryMode: plan.primaryMode,
    primaryLabel: plan.primaryLabel,
  }
}

export function coordinateLookup(rows) {
  const result = Object.create(null)
  for (const row of rows) {
    const key = normalize(row[0])
    const point = readPoint(row[1], row[2])
    if (!key || !point) throw new Error('Kamus lokasi berisi query kosong atau koordinat tidak valid.')
    if (result[key] && (result[key].lat !== point.lat || result[key].lon !== point.lon)) {
      throw new Error('Kamus lokasi berisi koordinat berbeda untuk query yang sama.')
    }
    result[key] = point
  }
  return result
}

export function routeKey(row, point) {
  return JSON.stringify([
    point?.lat ?? normalize(row.query),
    point?.lon ?? null,
    normalize(row.modeText || ''),
    row.modes,
    row.networkProxy,
    row.serviceHint,
    normalize(row.boardingStation || ''),
    row.boardingPoint?.lat ?? null,
    row.boardingPoint?.lon ?? null,
    normalize(row.alightingStation || ''),
    row.alightingPoint?.lat ?? null,
    row.alightingPoint?.lon ?? null,
  ])
}

export const statusLabels = {
  READY: 'Siap',
  REVIEW: 'Perlu review',
  EXCLUDED: 'Dikecualikan',
  OK: 'Berhasil',
  ESTIMATED: 'Estimasi · perlu verifikasi',
  SIMULATED: 'Simulasi',
  ERROR: 'Gangguan mesin',
}

export const auditStatusLabels = {
  COMPLETE_ESTIMATE: 'Estimasi lengkap',
  PARTIAL_ESTIMATE: 'Estimasi parsial',
  UNVERIFIED_SERVICE: 'Layanan tidak terverifikasi',
  MISSING_ORIGIN: 'Titik asal belum tersedia',
}
