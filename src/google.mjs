import {analyzeModePlan, auditStatusLabels, jakartaOrigin, MODES, normalize, RAIL_MODES, readPoint, ROAD, TRANSIT} from './domain.mjs'

const roadModes = {CAR: 'DRIVE', MOTOR: 'TWO_WHEELER', BIKE: 'BICYCLE', WALK: 'WALK'}
const transitModes = {TJ: 'BUS', KRL: 'RAIL', MRT: 'SUBWAY', LRT: 'LIGHT_RAIL', LRTJ: 'LIGHT_RAIL', LRTJB: 'LIGHT_RAIL', ANGKOT: 'BUS'}
const VALID_TRANSIT_TRAVEL_MODES = new Set(['BUS', 'SUBWAY', 'TRAIN', 'LIGHT_RAIL', 'RAIL'])

export function buildAllowedTravelModes(modes, {includeBus = false} = {}) {
  const out = []
  for (const item of modes || []) {
    const mapped = transitModes[item] || 'BUS'
    const safe = VALID_TRANSIT_TRAVEL_MODES.has(mapped) ? mapped : 'BUS'
    if (!out.includes(safe)) out.push(safe)
  }
  if (includeBus && !out.includes('BUS')) out.push('BUS')
  return out.length ? out : ['BUS']
}
const stationTypes = {
  KRL: ['train_station'],
  MRT: ['subway_station'],
  LRT: ['light_rail_station', 'train_station'],
  LRTJ: ['light_rail_station', 'train_station'],
  LRTJB: ['light_rail_station', 'train_station'],
  TJ: ['bus_station', 'transit_station'],
  ANGKOT: ['bus_station', 'transit_station'],
}
const stationQueryLabels = {
  KRL: 'Stasiun KRL Commuter Line',
  MRT: 'Stasiun MRT Jakarta',
  LRT: 'Stasiun LRT',
  LRTJ: 'Stasiun LRT Jakarta',
  LRTJB: 'Stasiun LRT Jabodebek',
  TJ: 'Halte TransJakarta',
  ANGKOT: 'Terminal atau Pemberhentian Angkot Mikrotrans',
}
const SOLUTION_ID = 'gmp_mcp_codeassist_v1_aistudio'
const fields = 'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline,routes.legs.distanceMeters,routes.legs.steps.distanceMeters,routes.legs.steps.staticDuration,routes.legs.steps.travelMode,routes.legs.steps.polyline.encodedPolyline,routes.legs.steps.transitDetails'
const placeFields = 'places.id,places.displayName,places.location,places.types'
const day = 86400000
const MAX_STATION_CANDIDATES = 5

export function validKey(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{20,120}$/.test(value)
}

export function parseInput(raw) {
  if (!raw || !Array.isArray(raw.modes) || !raw.modes.length || raw.modes.length > 12) return null
  if (raw.modes.some(mode => mode !== null && mode !== 'AUTO_TRANSIT' && !Object.hasOwn(roadModes, mode) && !Object.hasOwn(transitModes, mode))) return null
  const modeText = typeof raw.modeText === 'string' ? raw.modeText.trim().slice(0, 300) : ''
  const plan = analyzeModePlan(modeText, raw.modes)
  if (!plan.primaryMode) return null
  const origin = readPoint(raw.origin?.lat, raw.origin?.lon)
  const destination = readPoint(raw.destination?.lat, raw.destination?.lon)
  const boardingPoint = readPoint(raw.boardingPoint?.lat, raw.boardingPoint?.lon)
  const alightingPoint = readPoint(raw.alightingPoint?.lat, raw.alightingPoint?.lon)
  const query = typeof raw.query === 'string' ? raw.query.trim() : ''
  const boardingStation = typeof raw.boardingStation === 'string' ? raw.boardingStation.trim().slice(0, 140) : ''
  const alightingStation = typeof raw.alightingStation === 'string' ? raw.alightingStation.trim().slice(0, 140) : ''
  const originPrecision = typeof raw.originPrecision === 'string' ? raw.originPrecision.trim().slice(0, 60) : ''
  const rowId = typeof raw.rowId === 'string' ? raw.rowId.trim().replace(/[^A-Za-z0-9._-]/g, '').slice(0, 40) : ''
  if ((!origin && (!query || query.length > 220)) || !destination || typeof raw.departure !== 'string'
    || !Number.isFinite(Date.parse(raw.departure))) return null
  return {
    rowId,
    origin,
    destination,
    query,
    modes: raw.modes,
    modeText,
    modePlan: plan,
    departure: raw.departure,
    serviceHint: typeof raw.serviceHint === 'string' ? raw.serviceHint.slice(0, 60) : '',
    requiresBrt: raw.requiresBrt === true,
    boardingStation,
    boardingPoint,
    alightingStation,
    alightingPoint,
    originPrecision,
    originCity: typeof raw.originCity === 'string' ? raw.originCity.trim().slice(0,100) : '',
  }
}

export function googleError(status, reason, code = 'GOOGLE_UNAVAILABLE', extra = {}) {
  return Object.assign(new Error(reason), {
    httpStatus: status,
    upstreamStatus: extra.upstreamStatus ?? status,
    source: 'google_maps',
    api: extra.api || '',
    errorType: extra.errorType || 'api_config',
    cloudConsoleHint: extra.cloudConsoleHint || '',
    googleMessage: extra.googleMessage || '',
    rowAuditStatus: extra.rowAuditStatus || '',
    sentModes: Array.isArray(extra.sentModes) ? extra.sentModes : [],
    testedId: extra.testedId || '',
    code,
  })
}

export function sanitizeGoogleMessage(rawMessage, sensitiveValues = []) {
  let text = String(rawMessage || '').replace(/\s+/g, ' ').trim()
  if (!text) return ''
  text = text.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[KEY_DISAMARKAN]')
  text = text.replace(/([?&]key=)[^&\s"']+/gi, '$1[KEY_DISAMARKAN]')
  text = text.replace(/(X-Goog-Api-Key\s*[:=]\s*)\S+/gi, '$1[KEY_DISAMARKAN]')
  for (const secret of sensitiveValues || []) {
    if (typeof secret !== 'string') continue
    const clean = secret.trim()
    if (clean.length < 4) continue
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const replacement = validKey(clean) ? '[KEY_DISAMARKAN]' : '[alamat disamarkan]'
    text = text.replace(new RegExp(escaped, 'gi'), replacement)
  }
  text = text.replace(/(\b(?:address|text_?query)\b\s*[:=]\s*["'])([^"']{6,})(["'])/gi, '$1[alamat disamarkan]$3')
  return text.length > 280 ? text.slice(0, 277) + '…' : text
}

export function classifyGoogle400(data, rawMessage = '', context = {}) {
  const details = Array.isArray(data?.error?.details) ? data.error.details : []
  const fieldViolations = details.flatMap(item => Array.isArray(item?.fieldViolations) ? item.fieldViolations : [])
  const fieldNames = fieldViolations.map(item => String(item?.field || '').toLowerCase()).filter(Boolean)
  const violationText = fieldViolations
    .map(item => [item?.field, item?.description].filter(Boolean).join(': '))
    .join(' ')
  const combined = [rawMessage, violationText].filter(Boolean).join(' ')
  const lower = combined.toLowerCase()

  const batchMappingFieldPattern = /(?:^|\.)(?:transit_?preferences|allowed_?travel_?modes|routing_?preference|travel_?mode|field_?mask|included_?types|rank_?preference|language_?code|region_?code|compute_?alternative_?routes)\b/i
  const batchMappingTextPattern = /\b(?:transit_?preferences|allowed_?travel_?modes|routing_?preference|travel_?mode|field_?mask|x-goog-fieldmask|included_?types|rank_?preference|transittravelmode|routetravelmode)\b|unknown name|cannot find field|invalid json payload|type\.googleapis\.com\/google\.maps\.routing/i

  if (fieldNames.some(name => batchMappingFieldPattern.test(name)) || batchMappingTextPattern.test(combined)) {
    return {
      scope: 'batch_mapping',
      code: 'GOOGLE_REQUEST_MAPPING',
      errorType: 'request_mapping',
      rowAuditStatus: '',
    }
  }

  const rowFieldPattern = /(?:^|\.)(?:origin|place_?id|lat_?lng|latitude|longitude|text_?query|address|location_?restriction|location_?bias|circle|departure_?time|arrival_?time)\b/i
  const rowTextPattern = /\b(?:origin|place_?id|lat_?lng|latitude|longitude|text_?query|address|waypoint|departure_?time|arrival_?time|location_?restriction|location_?bias)\b|not a valid place|cannot be routed|invalid waypoint|too far|outside.*range|7 days|100 days/i
  const isStationDestError = context.step === 'station_access'
    && (fieldNames.some(name => /(?:^|\.)destination\b/i.test(name)) || /\bdestination\b/i.test(lower))

  if (isStationDestError || fieldNames.some(name => rowFieldPattern.test(name)) || rowTextPattern.test(combined)) {
    const isOriginIssue = context.step === 'origin_lookup'
      || fieldNames.some(name => /(?:origin|text_?query|address|lat_?lng|latitude|longitude)/i.test(name))
      || /\b(?:origin|text_?query|address|lat_?lng|latitude|longitude)\b/i.test(lower)
    return {
      scope: 'row_data',
      code: 'GOOGLE_ROW_BAD_REQUEST',
      errorType: 'row_data',
      rowAuditStatus: isOriginIssue ? 'MISSING_ORIGIN' : 'UNVERIFIED_SERVICE',
    }
  }

  return {
    scope: 'batch_config',
    code: 'GOOGLE_BAD_REQUEST',
    errorType: 'api_config',
    rowAuditStatus: '',
  }
}

function detectGoogleApi(url) {
  const href = String(url)
  if (href.includes('places.googleapis.com')) return 'Places API (New)'
  if (href.includes('routes.googleapis.com')) return 'Routes API'
  if (href.includes('maps.googleapis.com/maps/api/geocode')) return 'Geocoding API'
  return 'Google Maps API'
}

function buildCloudConsoleHint(api, errorReasons, rawMessage = '') {
  const details = []
  const msg = String(rawMessage || '').toLowerCase()
  if (errorReasons.includes('API_KEY_HTTP_REFERRER_BLOCKED') || msg.includes('referer')) {
    details.push('Key dibatasi HTTP referrer sehingga ditolak dari server backend. Di Google Cloud Console → APIs & Services → Credentials, pisahkan key server (Application restrictions: None atau IP addresses) dari key browser.')
  } else if (errorReasons.includes('API_KEY_SERVICE_BLOCKED') || msg.includes('has not been used') || msg.includes('disabled')) {
    details.push(`Buka Google Cloud Console → APIs & Services → Enabled APIs & services, lalu aktifkan ${api}. Jika key memakai API restrictions, tambahkan ${api} di APIs & Services → Credentials.`)
  } else if (errorReasons.includes('API_KEY_INVALID') || msg.includes('api key not valid')) {
    details.push('Buka Google Cloud Console → APIs & Services → Credentials untuk memastikan API key valid dan belum dihapus/diregenerasi.')
  } else {
    details.push(`Buka Google Cloud Console → APIs & Services → Enabled APIs & services (pastikan ${api} aktif) dan APIs & Services → Credentials (cek API restrictions & Application restrictions).`)
  }
  if (msg.includes('billing') || errorReasons.includes('BILLING_DISABLED')) {
    details.push('Buka Google Cloud Console → Billing dan pastikan proyek terhubung ke akun billing aktif.')
  } else {
    details.push('Pastikan juga akun Billing proyek berstatus aktif di menu Google Cloud Console → Billing.')
  }
  return details.join(' ')
}

async function requestGoogle(fetcher, url, options, context = {}) {
  const api = detectGoogleApi(url)
  const sentModes = Array.isArray(context.sentModes) ? [...context.sentModes] : []
  const testedId = context.rowId || ''
  const response = await fetcher(url, {...options, signal: AbortSignal.timeout(25000), cache: 'no-store'})
  const contentType = response.headers?.get?.('content-type') || ''
  const rawText = await response.text()
  let data
  try {
    data = JSON.parse(rawText)
  } catch {
    const typeLabel = contentType ? contentType.split(';')[0].trim() : 'tanpa Content-Type'
    throw googleError(502, `${api} mengembalikan respons bukan JSON (HTTP ${response.status}, ${typeLabel}). Coba lagi beberapa saat lagi.`, 'GOOGLE_NON_JSON', {
      api,
      upstreamStatus: response.status,
      errorType: 'api_config',
      sentModes,
      testedId,
    })
  }
  if (!data || typeof data !== 'object') {
    throw googleError(502, `${api} mengembalikan respons tidak valid.`, 'GOOGLE_NON_JSON', {
      api,
      upstreamStatus: response.status,
      errorType: 'api_config',
      sentModes,
      testedId,
    })
  }
  const code = data.status || data.error?.status
  const rawMessage = data.error?.message || data.error_message || ''
  const sanitizedMessage = sanitizeGoogleMessage(rawMessage, context.sensitiveValues)
  const errorReasons = Array.isArray(data.error?.details)
    ? data.error.details.map(item => item?.reason).filter(Boolean)
    : []
  if (response.status === 429 || ['RESOURCE_EXHAUSTED', 'OVER_QUERY_LIMIT', 'OVER_DAILY_LIMIT'].includes(code)) {
    throw googleError(429, `Batas kuota Google Maps (${api}) tercapai. Batch dijeda. Cek kuota dan billing di Google Cloud, lalu lanjutkan setelah akses pulih.`, 'GOOGLE_QUOTA', {
      api,
      upstreamStatus: response.status,
      errorType: 'quota',
      googleMessage: sanitizedMessage,
      sentModes,
      testedId,
      cloudConsoleHint: `Buka Google Cloud Console → APIs & Services → Enabled APIs & services → ${api} → Quotas & System Limits, serta Google Cloud Console → Billing.`,
    })
  }
  if ([401, 403].includes(response.status)
    || ['REQUEST_DENIED', 'PERMISSION_DENIED', 'UNAUTHENTICATED'].includes(code)
    || errorReasons.includes('API_KEY_INVALID')
    || errorReasons.includes('API_KEY_SERVICE_BLOCKED')
    || errorReasons.includes('API_KEY_HTTP_REFERRER_BLOCKED')
    || /api key not valid/i.test(rawMessage)) {
    const cloudConsoleHint = buildCloudConsoleHint(api, errorReasons, rawMessage)
    const apiHint = api === 'Places API (New)'
      ? 'Google Maps menolak akses Places API (New). Pastikan Places API (New) aktif di proyek Google Cloud, serta periksa pembatasan key dan billing.'
      : `Google Maps (${api}) menolak akses. Periksa validitas API key, aktivasi ${api}, pembatasan key, dan billing proyek Google Cloud.`
    throw googleError(403, apiHint, 'GOOGLE_ACCESS', {
      api,
      upstreamStatus: response.status === 200 ? 403 : response.status,
      errorType: 'api_config',
      googleMessage: sanitizedMessage,
      sentModes,
      testedId,
      cloudConsoleHint,
    })
  }
  if (response.status === 400 || code === 'INVALID_ARGUMENT' || code === 'INVALID_REQUEST') {
    const classified = classifyGoogle400(data, rawMessage, context)
    if (classified.scope === 'row_data') {
      const reason = sanitizedMessage
        ? `Data baris tidak dapat diproses oleh ${api} (HTTP 400): ${sanitizedMessage}`
        : `Data baris tidak dapat diproses oleh ${api} (HTTP 400). Periksa koordinat, alamat, atau stasiun baris ini.`
      throw googleError(400, reason, classified.code, {
        api,
        upstreamStatus: response.status === 200 ? 400 : response.status,
        errorType: classified.errorType,
        rowAuditStatus: classified.rowAuditStatus,
        googleMessage: sanitizedMessage,
        sentModes,
        testedId,
      })
    }
    if (classified.scope === 'batch_mapping') {
      const reason = sanitizedMessage
        ? `Pemetaan permintaan ${api} ditolak (HTTP 400). Batch dijeda sampai pemetaan diperbaiki. Pesan Google: ${sanitizedMessage}`
        : `Pemetaan permintaan ${api} ditolak (HTTP 400). Batch dijeda sampai pemetaan diperbaiki.`
      throw googleError(422, reason, classified.code, {
        api,
        upstreamStatus: response.status === 200 ? 400 : response.status,
        errorType: classified.errorType,
        googleMessage: sanitizedMessage,
        sentModes,
        testedId,
      })
    }
    const reason = sanitizedMessage
      ? `Permintaan ke Google Maps (${api}) ditolak (HTTP 400). Batch dijeda. Pesan Google: ${sanitizedMessage}`
      : `Permintaan ke Google Maps (${api}) ditolak (HTTP 400). Batch dijeda. Periksa pengaturan skenario dan API.`
    throw googleError(422, reason, classified.code, {
      api,
      upstreamStatus: response.status === 200 ? 400 : response.status,
      errorType: classified.errorType,
      googleMessage: sanitizedMessage,
      sentModes,
      testedId,
    })
  }
  if (!response.ok || (code && !['OK', 'ZERO_RESULTS'].includes(code))) {
    const reason = sanitizedMessage
      ? `Google Maps (${api}) gagal memproses permintaan (HTTP ${response.status}): ${sanitizedMessage}`
      : `Google Maps (${api}) gagal memproses permintaan (HTTP ${response.status}). Periksa pengaturan API dan coba lagi.`
    throw googleError(502, reason, 'GOOGLE_UNAVAILABLE', {
      api,
      upstreamStatus: response.status,
      errorType: 'api_config',
      googleMessage: sanitizedMessage,
      sentModes,
      testedId,
    })
  }
  return data
}

const waypoint = ({lat, lon}) => ({location: {latLng: {latitude: lat, longitude: lon}}})
const seconds = value => typeof value === 'string' && /^\d+(\.\d+)?s$/.test(value) ? Number(value.slice(0, -1)) : null
const time = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null
const review = (reason, extra = {}) => ({status: 'REVIEW', errorType: 'route_not_found', meters: null, seconds: null, reason, ...extra})
const finiteDistance = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null

export function haversineMeters(a, b) {
  if (!a || !b) return Number.POSITIVE_INFINITY
  const toRad = deg => deg * Math.PI / 180
  const dLat = toRad(b.lat - a.lat)
  const dLon = toRad(b.lon - a.lon)
  const s1 = Math.sin(dLat / 2)
  const s2 = Math.sin(dLon / 2)
  const h = s1 * s1 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * s2 * s2
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)))
}

export function classifyOperator(line) {
  const lineName = line?.name || ''
  const lineShort = line?.nameShort || ''
  const agencyNames = (line?.agencies || []).map(item => item?.name || '').join(' ')
  const vehicleType = String(line?.vehicle?.type || '').toUpperCase()
  const full = [lineName, lineShort, agencyNames].join(' ').toLowerCase()

  if (/bandara|railink|whoosh|kcic|kereta\s*cepat|intercity/.test(full)) return 'TRANSIT_OTHER'
  if (/lrt[\s-]*jabodebek/.test(full)) return 'LRTJB'
  if (/lrt[\s-]*jakarta/.test(full)) return 'LRTJ'
  if (/\blrt\b|light[\s_-]*rail/.test(full) || vehicleType === 'LIGHT_RAIL' || vehicleType === 'TRAM') return 'LRT'
  if (/mrt\s*jakarta|ratangga|\bmrt\b/.test(full) || vehicleType === 'SUBWAY' || vehicleType === 'METRO_RAIL') return 'MRT'
  if (/\b(krl|kci)\b|commuter\s*(line|indonesia)|kereta\s*commuter|kai\s*commuter/.test(full)
    || (/\b(rangkasbitung|cikarang|bogor|nambo|tangerang|tanjung\s*priok)\s*line\b/.test(lineName.toLowerCase())
      && ['HEAVY_RAIL', 'COMMUTER_TRAIN', ''].includes(vehicleType))) {
    return 'KRL'
  }
  // Mikrotrans/JakLingko/Angkot checked BEFORE TransJakarta so JAK-xx routes are classified accurately
  if (/\bjak[\s-]?\d+|\bmikrotrans\b|\bjaklingko\b|\bangkot\b|angkutan\s*kota|\bkoperasi\b/.test(full)
    || vehicleType === 'SHARE_TAXI') {
    return 'ANGKOT'
  }
  if (/trans\s?jakarta|transportasi\s*jakarta/.test(full)) return 'TJ'
  return 'TRANSIT_OTHER'
}

export function operatorMatchesExpected(observed, expected) {
  if (!observed || !expected) return false
  if (expected === 'LRT') return ['LRT', 'LRTJ', 'LRTJB'].includes(observed)
  return observed === expected
}

function sequenceMatches(seen, expected) {
  return seen.length > 0
    && seen.length === expected.length
    && expected.every((exp, index) => operatorMatchesExpected(seen[index], exp))
}

function sequenceContainsInOrder(seen, expected) {
  if (!expected.length) return true
  let cursor = 0
  for (const op of seen) {
    if (operatorMatchesExpected(op, expected[cursor])) {
      cursor += 1
      if (cursor === expected.length) return true
    }
  }
  return false
}

export function decodePolyline(encoded) {
  if (!encoded) return []
  const points = []
  let index = 0
  let lat = 0
  let lon = 0
  function read() {
    let value = 0
    let shift = 0
    while (index < encoded.length && shift <= 30) {
      const next = encoded.charCodeAt(index++) - 63
      if (next < 0 || next > 63) break
      value |= (next & 31) << shift
      if (next < 32) return value & 1 ? ~(value >>> 1) : value >>> 1
      shift += 5
    }
    throw new Error('Polyline Google tidak valid.')
  }
  while (index < encoded.length) {
    lat += read()
    lon += read()
    points.push([lat / 1e5, lon / 1e5])
  }
  return points
}

function recordSentMode(trace, body) {
  if (!trace || !Array.isArray(trace.sentModes) || !body?.travelMode) return
  const label = body.travelMode === 'TRANSIT'
    ? (Array.isArray(body.transitPreferences?.allowedTravelModes) && body.transitPreferences.allowedTravelModes.length
      ? `TRANSIT [${body.transitPreferences.allowedTravelModes.join(', ')}]`
      : 'TRANSIT [ALL]')
    : body.travelMode
  if (!trace.sentModes.includes(label)) trace.sentModes.push(label)
}

function computeRoutes(fetcher, key, body, trace = null, step = '') {
  recordSentMode(trace, body)
  return requestGoogle(fetcher, 'https://routes.googleapis.com/directions/v2:computeRoutes', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': key,
      'X-Goog-FieldMask': fields,
      'X-Goog-Maps-Solution-ID': SOLUTION_ID,
    },
    body: JSON.stringify(body),
  }, {...(trace || {}), step})
}

async function geocodeAddress(fetcher, key, address, trace = null, step = 'origin_lookup') {
  const url = new URL('https://maps.googleapis.com/maps/api/geocode/json')
  url.search = new URLSearchParams({address, components: 'country:ID', language: 'id', key})
  const {results = []} = await requestGoogle(fetcher, url, {}, {...(trace || {}), step})
  return results
}

const originPlaceFields = 'places.id,places.displayName,places.formattedAddress,places.location,places.types'

function inferAdministrativeProxyQuery(query = '', originCity = '') {
  const raw = String(query || '').trim()
  const city = String(originCity || '').trim()
  const kecMatch = raw.match(/\b[Kk]ecamatan\s+([\p{L} -]+?)(?=\s+(?:dan\s+)?(?:[Kk]abupaten|[Kk]ota)\s|,|$)/u)
  const kec = kecMatch?.[1]?.trim() || ''
  const muniMatch = raw.match(/\b([Kk]abupaten|[Kk]ota)\s+([\p{L} -]+?)(?=,|$)/u)
  const dkiMatch = raw.match(/\b((?:dki\s+)?jakarta(?:\s+(?:barat|pusat|selatan|utara|timur))?)\b/i)
  const explicitCity = muniMatch?.[0]
    || dkiMatch?.[1]
    || (/^(?:kota|kabupaten)\s+/i.test(city) || /^(?:dki\s+)?jakarta(?:\s+(?:barat|pusat|selatan|utara|timur))?$/i.test(city) ? city : '')

  if (!explicitCity) return ''
  const proxy = [kec ? 'Kecamatan ' + kec : '', explicitCity, 'Indonesia'].filter(Boolean).join(', ')
  if (normalize(proxy) === normalize(raw) || normalize(proxy.replace(/, indonesia$/i, '')) === normalize(raw)) {
    return ''
  }
  return proxy
}

function cityTokens(originCity = '', query = '') {
  const source = originCity || query.split(',').slice(1).join(' ')
  return normalize(source)
    .replace(/\b(?:kota|kabupaten|kecamatan|kelurahan|provinsi|indonesia|dki)\b/g, ' ')
    .split(/[\s,/-]+/)
    .filter(token => token.length >= 3)
}

function inferCityFromText(originCity = '', query = '') {
  if (originCity) return originCity
  const raw = String(query || '')
  const dki = raw.match(/\b((?:dki\s+)?jakarta(?:\s+(?:barat|pusat|selatan|utara|timur))?)\b/i)
  if (dki) return dki[1]
  const muni = raw.match(/\b((?:kota|kabupaten)\s+[\p{L} -]+?)(?=,|$)/iu)
  if (muni) return muni[1].trim()
  if (/\b(?:depok|bekasi|bogor|tangerang|serang|karawang|bandung)\b/i.test(raw)) {
    return raw.match(/\b(depok|bekasi|bogor|tangerang|serang|karawang|bandung)\b/i)[1]
  }
  return ''
}

async function resolveOriginViaPlacesText(fetcher, key, query, originCity = '', trace = null) {
  const searchQuery = originCity && !normalize(query).includes(normalize(originCity))
    ? `${query}, ${originCity}`
    : query
  const textData = await requestGoogle(fetcher, 'https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': key,
      'X-Goog-FieldMask': originPlaceFields,
      'X-Goog-Maps-Solution-ID': SOLUTION_ID,
    },
    body: JSON.stringify({
      textQuery: searchQuery,
      pageSize: 5,
      languageCode: 'id',
      regionCode: 'ID',
    }),
  }, {...(trace || {}), step: 'origin_lookup'})
  const rawPlaces = Array.isArray(textData.places) ? textData.places : []
  const places = rawPlaces.map(place => {
    const normalized = normalizePlace(place)
    return normalized ? {...normalized, formattedAddress: place?.formattedAddress || ''} : null
  }).filter(place => place && place.point)
  if (!places.length) return {reviewReason: 'Titik asal belum tersedia: lokasi asal tidak ditemukan di Google Maps.'}

  const coreQuery = normalize(query.split(',')[0])
  const regionTokens = cityTokens(originCity, query)
  const matchesName = place => {
    const name = normalize(place.name)
    return Boolean(coreQuery && (name.includes(coreQuery) || coreQuery.includes(name)))
  }
  const matchesRegion = place => {
    if (!regionTokens.length) return true
    const haystack = normalize(`${place.name} ${place.formattedAddress}`)
    return regionTokens.some(token => haystack.includes(token))
  }

  const exactNameAndRegion = places.filter(place => matchesName(place) && matchesRegion(place))
  const regionOnly = regionTokens.length ? places.filter(matchesRegion) : []
  const exactNameOnly = places.filter(matchesName)
  const chosen = places.length === 1 && matchesRegion(places[0])
    ? places[0]
    : exactNameAndRegion.length === 1
      ? exactNameAndRegion[0]
      : exactNameOnly.length === 1 && !regionTokens.length
        ? exactNameOnly[0]
        : regionOnly.length === 1 && exactNameAndRegion.length === 0 && places.length <= 3
          ? regionOnly[0]
          : null

  if (!chosen) {
    return {reviewReason: 'Titik asal belum tersedia: pencarian nama lokasi menghasilkan beberapa kandidat ambigu. Konfirmasi wilayah atau impor koordinat proxy.'}
  }
  return {
    point: chosen.point,
    waypoint: chosen.id ? {placeId: chosen.id} : waypoint(chosen.point),
    label: query || chosen.name,
    resolvedBy: 'PLACES_TEXT',
    proxyEstimated: true,
    originAssumption: 'Koordinat asal diselesaikan melalui Places Text Search berdasarkan kecocokan nama dan wilayah.',
  }
}

async function resolveOriginFromText(fetcher, key, query, originCity = '', trace = null) {
  let geocodeAccessBlocked = false
  let geocodeError = null
  const regionTokens = cityTokens(originCity, query)

  try {
    const geocoded = await geocodeAddress(fetcher, key, query, trace, 'origin_lookup')
    let matched = null
    if (geocoded.length === 1 && !geocoded[0].partial_match && geocoded[0].place_id) {
      matched = geocoded[0]
    } else if (geocoded.length > 1 && regionTokens.length) {
      const regionMatched = geocoded.filter(item => {
        if (!item?.place_id || item.partial_match) return false
        const addr = normalize(item.formatted_address || '')
        return Boolean(addr && regionTokens.some(token => addr.includes(token)))
      })
      if (regionMatched.length === 1) matched = regionMatched[0]
    }
    if (matched) {
      const point = readPoint(matched.geometry?.location?.lat, matched.geometry?.location?.lng)
      if (point) {
        return {
          point,
          waypoint: {placeId: matched.place_id},
          label: query || matched.formatted_address || 'Titik asal proxy',
          resolvedBy: 'GEOCODING',
        }
      }
    }
  } catch (error) {
    if (error?.code !== 'GOOGLE_ACCESS') throw error
    geocodeAccessBlocked = true
    geocodeError = error
  }

  // Step 2: Fallback to Places Text Search when Geocoding is empty, ambiguous, partial_match, or 403
  let placesAccessBlocked = false
  try {
    const placesResult = await resolveOriginViaPlacesText(fetcher, key, query, originCity, trace)
    if (placesResult.point) return placesResult
  } catch (placesError) {
    if (placesError?.code === 'GOOGLE_ACCESS') {
      placesAccessBlocked = true
      if (geocodeAccessBlocked) {
        throw googleError(
          403,
          'Geocoding API dan Places API (New) menolak akses saat mencari titik asal teks. Aktifkan salah satu API tersebut atau impor koordinat asal.',
          'GOOGLE_ACCESS',
          {
            api: 'Geocoding API & Places API (New)',
            upstreamStatus: 403,
            errorType: 'api_config',
            googleMessage: placesError.googleMessage || geocodeError?.googleMessage || '',
            sentModes: trace?.sentModes || [],
            testedId: trace?.rowId || '',
            cloudConsoleHint: 'Buka Google Cloud Console → APIs & Services → Enabled APIs & services dan aktifkan Geocoding API (atau Places API (New)), lalu cek pembatasan key di Credentials dan Billing.',
          },
        )
      }
    } else {
      throw placesError
    }
  }

  // Step 3: Verifiable administrative proxy fallback when exact address failed but Kecamatan/Kota/Kabupaten is explicit
  const adminProxyQuery = inferAdministrativeProxyQuery(query, originCity)
  if (adminProxyQuery) {
    if (!geocodeAccessBlocked) {
      try {
        const proxyGeo = await geocodeAddress(fetcher, key, adminProxyQuery, trace, 'origin_admin_proxy')
        if (proxyGeo.length === 1) {
          const point = readPoint(proxyGeo[0].geometry?.location?.lat, proxyGeo[0].geometry?.location?.lng)
          if (point) {
            return {
              point,
              waypoint: proxyGeo[0].place_id ? {placeId: proxyGeo[0].place_id} : waypoint(point),
              label: adminProxyQuery,
              resolvedBy: 'ADMIN_PROXY',
              proxyEstimated: true,
              originPrecision: 'ADMINISTRATIVE_CENTER_PROXY',
              originAssumption: 'Estimasi berbasis proxy: alamat persis tidak ditemukan, menggunakan titik wakil wilayah administratif yang terverifikasi.',
            }
          }
        }
      } catch (error) {
        if (error?.code !== 'GOOGLE_ACCESS') throw error
      }
    }
    if (!placesAccessBlocked) {
      try {
        const proxyPlace = await resolveOriginViaPlacesText(fetcher, key, adminProxyQuery, originCity, trace)
        if (proxyPlace.point) {
          return {
            ...proxyPlace,
            label: adminProxyQuery,
            resolvedBy: 'ADMIN_PROXY',
            proxyEstimated: true,
            originPrecision: 'ADMINISTRATIVE_CENTER_PROXY',
            originAssumption: 'Estimasi berbasis proxy: alamat persis tidak ditemukan, menggunakan titik wakil wilayah administratif yang terverifikasi.',
          }
        }
      } catch (error) {
        if (error?.code !== 'GOOGLE_ACCESS') throw error
      }
    }
  }

  return {reviewReason: 'Titik asal belum tersedia: lokasi asal tidak ditemukan dengan yakin dari Geocoding maupun Places Text Search. Konfirmasi wilayah atau impor koordinat proxy.'}
}

function normalizePlace(place) {
  const point = readPoint(place?.location?.latitude, place?.location?.longitude)
  const name = place?.displayName?.text?.trim() || ''
  if (!point && !place?.id) return null
  return {
    id: place?.id || '',
    name: name || 'Stasiun',
    point,
    types: Array.isArray(place?.types) ? place.types : [],
  }
}

function dedupeStations(list, originPoint = null) {
  const seen = new Set()
  const unique = []
  for (const item of list) {
    if (!item) continue
    const token = item.id || `${item.name.toLowerCase()}:${item.point?.lat?.toFixed(4)}:${item.point?.lon?.toFixed(4)}`
    if (seen.has(token)) continue
    seen.add(token)
    const straightLineMeters = originPoint && item.point ? Math.round(haversineMeters(originPoint, item.point)) : Number.POSITIVE_INFINITY
    unique.push({...item, straightLineMeters})
  }
  if (originPoint) {
    unique.sort((a, b) => a.straightLineMeters - b.straightLineMeters)
  }
  return unique
}

async function discoverStationsViaTransitRoutes(fetcher, key, originWaypoint, destination, primaryTransit, departure, trace = null) {
  const {routes = []} = await computeRoutes(fetcher, key, {
    origin: originWaypoint,
    destination: waypoint(destination),
    travelMode: 'TRANSIT',
    departureTime: new Date(departure).toISOString(),
    computeAlternativeRoutes: true,
    languageCode: 'id',
    regionCode: 'ID',
    transitPreferences: {
      allowedTravelModes: buildAllowedTravelModes([primaryTransit]),
    },
  }, trace, 'station_discovery')
  const discovered = []
  for (const route of routes) {
    const steps = (route.legs || []).flatMap(leg => leg.steps || [])
    const firstMatch = steps.find(step => step.transitDetails && operatorMatchesExpected(classifyOperator(step.transitDetails.transitLine), primaryTransit))
    if (!firstMatch) continue
    const stop = firstMatch.transitDetails?.stopDetails?.departureStop
    const points = decodePolyline(firstMatch.polyline?.encodedPolyline)
    const point = readPoint(stop?.location?.latLng?.latitude, stop?.location?.latLng?.longitude)
      || (points.length ? {lat: points[0][0], lon: points[0][1]} : null)
    if (!point) continue
    discovered.push({
      id: '',
      name: stop?.name?.trim() || 'Stasiun',
      point,
      types: stationTypes[primaryTransit] || [],
    })
  }
  return dedupeStations(discovered).slice(0, MAX_STATION_CANDIDATES)
}

async function searchNearbyStations(fetcher, key, originPoint, originWaypoint, destination, primaryTransit, departure, trace = null) {
  const types = stationTypes[primaryTransit] || ['train_station']
  const runNearby = async radius => {
    const data = await requestGoogle(fetcher, 'https://places.googleapis.com/v1/places:searchNearby', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': key,
        'X-Goog-FieldMask': placeFields,
        'X-Goog-Maps-Solution-ID': SOLUTION_ID,
      },
      body: JSON.stringify({
        includedTypes: types,
        maxResultCount: 6,
        rankPreference: 'DISTANCE',
        languageCode: 'id',
        regionCode: 'ID',
        locationRestriction: {
          circle: {
            center: {latitude: originPoint.lat, longitude: originPoint.lon},
            radius,
          },
        },
      }),
    }, {...(trace || {}), step: 'station_nearby'})
    return (data.places || []).map(normalizePlace).filter(Boolean)
  }

  try {
    let candidates = []
    if (primaryTransit === 'TJ') {
      // Search explicitly for Halte TransJakarta first so generic bus stops do not crowd out TJ feeders
      const tjText = await requestGoogle(fetcher, 'https://places.googleapis.com/v1/places:searchText', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': key,
          'X-Goog-FieldMask': placeFields,
          'X-Goog-Maps-Solution-ID': SOLUTION_ID,
        },
        body: JSON.stringify({
          textQuery: 'Halte TransJakarta',
          pageSize: 6,
          rankPreference: 'DISTANCE',
          languageCode: 'id',
          regionCode: 'ID',
          locationBias: {
            circle: {
              center: {latitude: originPoint.lat, longitude: originPoint.lon},
              radius: 25000,
            },
          },
        }),
      }, {...(trace || {}), step: 'station_nearby'})
      candidates = dedupeStations((tjText.places || []).map(normalizePlace).filter(Boolean), originPoint)
    }
    if (candidates.length < 3) {
      const nearby15 = await runNearby(15000)
      candidates = dedupeStations([...candidates, ...nearby15], originPoint)
    }
    if (candidates.length < 3) {
      const wider = await runNearby(25000)
      candidates = dedupeStations([...candidates, ...wider], originPoint)
    }
    if (!candidates.length) {
      const textData = await requestGoogle(fetcher, 'https://places.googleapis.com/v1/places:searchText', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': key,
          'X-Goog-FieldMask': placeFields,
          'X-Goog-Maps-Solution-ID': SOLUTION_ID,
        },
        body: JSON.stringify({
          textQuery: stationQueryLabels[primaryTransit] || 'Stasiun KRL Commuter Line',
          pageSize: 6,
          rankPreference: 'DISTANCE',
          languageCode: 'id',
          regionCode: 'ID',
          locationBias: {
            circle: {
              center: {latitude: originPoint.lat, longitude: originPoint.lon},
              radius: 25000,
            },
          },
        }),
      }, {...(trace || {}), step: 'station_nearby'})
      candidates = dedupeStations((textData.places || []).map(normalizePlace).filter(Boolean), originPoint)
    }
    if (candidates.length) return candidates.slice(0, MAX_STATION_CANDIDATES)
  } catch (error) {
    if (error?.code !== 'GOOGLE_ACCESS') throw error
  }

  return dedupeStations(
    await discoverStationsViaTransitRoutes(fetcher, key, originWaypoint, destination, primaryTransit, departure, trace),
    originPoint,
  ).slice(0, MAX_STATION_CANDIDATES)
}

async function resolveRecordedStation(fetcher, key, stationName, originPoint, primaryTransit, trace = null) {
  const query = RAIL_MODES.has(primaryTransit) && !/\bstasiun\b/i.test(stationName)
    ? `Stasiun ${stationName}`
    : (primaryTransit === 'TJ' && !/\bhalte\b/i.test(stationName) ? `Halte TransJakarta ${stationName}` : stationName)
  try {
    const textData = await requestGoogle(fetcher, 'https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': key,
        'X-Goog-FieldMask': placeFields,
        'X-Goog-Maps-Solution-ID': SOLUTION_ID,
      },
      body: JSON.stringify({
        textQuery: query,
        pageSize: 3,
        languageCode: 'id',
        regionCode: 'ID',
        locationBias: {
          circle: {
            center: {latitude: originPoint.lat, longitude: originPoint.lon},
            radius: 30000,
          },
        },
      }),
    }, {...(trace || {}), step: 'station_lookup'})
    const places = (textData.places || []).map(normalizePlace).filter(Boolean)
    if (places.length) return places[0]
  } catch (error) {
    if (error?.code !== 'GOOGLE_ACCESS') throw error
  }
  const geocoded = await geocodeAddress(fetcher, key, query, trace, 'station_lookup')
  if (geocoded.length) {
    const point = readPoint(geocoded[0].geometry?.location?.lat, geocoded[0].geometry?.location?.lng)
    if (point || geocoded[0].place_id) {
      return {id: geocoded[0].place_id || '', name: stationName, point, types: []}
    }
  }
  return null
}

function mergePoints(target, addition) {
  if (!Array.isArray(addition) || !addition.length) return target
  if (target.length && target.at(-1)[0] === addition[0][0] && target.at(-1)[1] === addition[0][1]) {
    target.push(...addition.slice(1))
  } else {
    target.push(...addition)
  }
  return target
}

function destinationLabel(destination) {
  const defaultCampus = {lat: -6.1675, lon: 106.79}
  return destination && haversineMeters(destination, defaultCampus) <= 250
    ? 'Trisakti Kampus A'
    : 'Tujuan skenario'
}

function extractPointsFromRoute(route) {
  const steps = (route?.legs || []).flatMap(leg => leg.steps || [])
  const points = []
  for (const step of steps) {
    mergePoints(points, decodePolyline(step.polyline?.encodedPolyline))
  }
  if (points.length < 2 && route?.polyline?.encodedPolyline) {
    return decodePolyline(route.polyline.encodedPolyline)
  }
  return points
}

function collapseConsecutiveNonTransit(rawLegs) {
  const out = []
  for (const leg of rawLegs) {
    const prev = out.at(-1)
    if (!leg.isTransit && prev && !prev._isTransit && prev.mode === leg.mode) {
      prev.meters = prev.meters !== null && leg.meters !== null ? prev.meters + leg.meters : null
      prev.seconds = prev.seconds !== null && leg.seconds !== null ? prev.seconds + leg.seconds : (prev.seconds ?? leg.seconds)
      prev.end = leg.end ?? prev.end
      prev.to = leg.to || prev.to
      mergePoints(prev.points, leg.points)
      prev.stepsCollapsed = (prev.stepsCollapsed || 1) + 1
    } else {
      out.push({
        _isTransit: Boolean(leg.isTransit),
        mode: leg.mode,
        line: leg.line || '',
        operator: leg.operator || '',
        serviceCategory: leg.serviceCategory || '',
        from: leg.from || '',
        to: leg.to || '',
        start: leg.start ?? null,
        end: leg.end ?? null,
        seconds: leg.seconds ?? null,
        meters: leg.meters ?? null,
        points: Array.isArray(leg.points) ? [...leg.points] : [],
        basis: leg.isTransit ? 'OBSERVED' : 'ROAD_NETWORK',
        distanceSource: leg.distanceSource || 'Google Routes API',
        verifiedOperator: leg.verifiedOperator ?? true,
        ...(leg.transferTimingConflict ? {transferTimingConflict: true} : {}),
        ...(leg.rescheduledTransfer ? {rescheduledTransfer: true} : {}),
        stepsCollapsed: 1,
      })
    }
  }
  return out.map(({_isTransit, stepsCollapsed, ...leg}) => (stepsCollapsed > 1 ? {...leg, stepsCollapsed} : leg))
}

function describeFoundModes(legs) {
  const labels = []
  for (const leg of legs || []) {
    const base = MODES[leg.mode] || leg.mode
    let label = base
    if (leg.line || leg.operator) {
      const detail = [leg.line, leg.operator].filter(Boolean).join(' · ')
      label = `${base} (${detail})`
    }
    if (labels.at(-1) !== label) labels.push(label)
  }
  return labels
}

function buildAuditFields({
  auditStatus,
  modePlan,
  legs,
  distanceSource,
  observedCandidateMeters = null,
  observedCandidateOperators = [],
  partialMeters = null,
  missingSegments = [],
  segmentStates = [],
}) {
  return {
    auditStatus,
    auditStatusLabel: auditStatusLabels[auditStatus] || auditStatus,
    reportedModes: modePlan.reportedText,
    selectedPrimaryMode: modePlan.primaryLabel,
    ...(modePlan.assumesRideHailingMotor ? {modeAssumption: 'Ride-hailing tanpa mobil yang disebutkan dipetakan ke sepeda motor.'} : {}),
    foundModes: describeFoundModes(legs),
    distanceSource,
    ...(Number.isFinite(partialMeters) ? {partialMeters} : {}),
    ...(Number.isFinite(observedCandidateMeters) ? {observedCandidateMeters} : {}),
    ...(observedCandidateOperators.length ? {observedCandidateOperators} : {}),
    ...(missingSegments.length ? {missingSegments} : {}),
    ...(segmentStates.length ? {segmentStates} : {}),
  }
}

function inspectTransitRoute(route, expectedTransit, expectedBus, requiresBrt, startMs, primaryMode = expectedTransit[0]) {
  let cursor = startMs
  let wait = 0
  let missingTimes = false
  const rawSteps = (route.legs || []).flatMap(leg => leg.steps || [])
  const parsedSteps = []
  const seen = []
  const busLines = new Set()

  for (const step of rawSteps) {
    const transit = step.transitDetails
    const line = transit?.transitLine || {}
    const segmentMode = transit ? classifyOperator(line) : (step.travelMode === 'WALK' ? 'WALK' : 'TRANSIT_OTHER')
    const stop = transit?.stopDetails
    const duration = seconds(step.staticDuration)
    const points = decodePolyline(step.polyline?.encodedPolyline)
    const agencyNames = (line?.agencies || []).map(item => item?.name).filter(Boolean).join(', ')
    if (transit) {
      const board = time(stop?.departureTime)
      const exit = time(stop?.arrivalTime)
      if (board === null || exit === null || exit < board || cursor === null || board < cursor) missingTimes = true
      if (cursor !== null && board !== null && board >= cursor) wait += (board - cursor) / 1000
      cursor = exit
      if (seen.at(-1) !== segmentMode) seen.push(segmentMode)
      if (segmentMode === 'TJ' && line.nameShort) busLines.add(line.nameShort.toUpperCase())
      parsedSteps.push({
        isTransit: true,
        mode: segmentMode,
        line: line.nameShort || line.name || '',
        operator: agencyNames,
        serviceCategory: line?.vehicle?.type || '',
        from: stop?.departureStop?.name || '',
        to: stop?.arrivalStop?.name || '',
        departurePoint: readPoint(stop?.departureStop?.location?.latLng?.latitude, stop?.departureStop?.location?.latLng?.longitude)
          || (points.length ? {lat: points[0][0], lon: points[0][1]} : null),
        arrivalPoint: readPoint(stop?.arrivalStop?.location?.latLng?.latitude, stop?.arrivalStop?.location?.latLng?.longitude)
          || (points.length ? {lat: points.at(-1)[0], lon: points.at(-1)[1]} : null),
        start: board,
        end: exit,
        seconds: board !== null && exit !== null ? (exit - board) / 1000 : duration,
        meters: finiteDistance(step.distanceMeters),
        points,
        distanceSource: 'Google Routes API',
        verifiedOperator: expectedTransit.some(exp => operatorMatchesExpected(segmentMode, exp)),
      })
    } else {
      if (duration === null) missingTimes = true
      const start = cursor
      cursor = cursor === null || duration === null ? null : cursor + duration * 1000
      parsedSteps.push({
        isTransit: false,
        mode: segmentMode,
        line: '',
        operator: '',
        serviceCategory: '',
        from: '',
        to: '',
        departurePoint: null,
        arrivalPoint: null,
        start,
        end: cursor,
        seconds: duration,
        meters: finiteDistance(step.distanceMeters),
        points,
        distanceSource: 'Google Routes API',
        verifiedOperator: true,
      })
    }
  }

  // A survey label such as "TransJakarta (Busway)" need not supply a corridor number.
  const busMatches = expectedBus.every(name => busLines.has(name))
  const matches = sequenceMatches(seen, expectedTransit) && busMatches
  const matchesInOrder = sequenceContainsInOrder(seen, expectedTransit) && busMatches
  const hasPrimary = seen.some(op => operatorMatchesExpected(op, primaryMode))

  return {
    matches,
    matchesInOrder,
    hasPrimary,
    busMatches,
    seen,
    parsedSteps,
    wait: !missingTimes ? Math.round(wait) : null,
    totalSeconds: seconds(route.duration),
    totalMeters: routeDistance(route),
    routePoints: route?.polyline?.encodedPolyline ? decodePolyline(route.polyline.encodedPolyline) : [],
  }
}

function summarize(route, input, mode, approximate) {
  let cursor = Date.parse(input.departure)
  let wait = 0
  let missingTimes = false
  const rawLegs = []
  const seen = []
  const busLines = new Set()
  const transitMarkers = []
  const modePlan = input.modePlan || analyzeModePlan(input.modeText, input.modes)
  const expected = modePlan.transitSequence

  for (const step of (route.legs || []).flatMap(leg => leg.steps || [])) {
    const transit = step.transitDetails
    const line = transit?.transitLine || {}
    const segmentMode = transit ? classifyOperator(line) : (step.travelMode === 'WALK' ? 'WALK' : mode)
    const stop = transit?.stopDetails
    const duration = seconds(step.staticDuration)
    const points = decodePolyline(step.polyline?.encodedPolyline)
    const agencyNames = (line?.agencies || []).map(item => item?.name).filter(Boolean).join(', ')
    let legStart = null
    let legEnd = null
    let legSeconds = duration
    if (transit) {
      const board = time(stop?.departureTime)
      const exit = time(stop?.arrivalTime)
      if (board === null || exit === null || exit < board || cursor === null || board < cursor) missingTimes = true
      if (cursor !== null && board !== null && board >= cursor) wait += (board - cursor) / 1000
      cursor = exit
      if (seen.at(-1) !== segmentMode) seen.push(segmentMode)
      if (segmentMode === 'TJ' && line.nameShort) busLines.add(line.nameShort.toUpperCase())
      legStart = board
      legEnd = exit
      if (board !== null && exit !== null) legSeconds = (exit - board) / 1000
      transitMarkers.push({
        boardingStation: stop?.departureStop?.name || '',
        boardingPoint: readPoint(stop?.departureStop?.location?.latLng?.latitude, stop?.departureStop?.location?.latLng?.longitude)
          || (points.length ? {lat: points[0][0], lon: points[0][1]} : null),
        alightingStation: stop?.arrivalStop?.name || '',
        alightingPoint: readPoint(stop?.arrivalStop?.location?.latLng?.latitude, stop?.arrivalStop?.location?.latLng?.longitude)
          || (points.length ? {lat: points.at(-1)[0], lon: points.at(-1)[1]} : null),
      })
    } else {
      if (duration === null) missingTimes = true
      cursor = cursor === null || duration === null ? null : cursor + duration * 1000
    }
    rawLegs.push({
      isTransit: Boolean(transit),
      mode: segmentMode,
      line: line.nameShort || line.name || '',
      operator: agencyNames,
      serviceCategory: line?.vehicle?.type || '',
      from: stop?.departureStop?.name || '',
      to: stop?.arrivalStop?.name || '',
      start: legStart,
      end: legEnd,
      seconds: legSeconds,
      meters: finiteDistance(step.distanceMeters),
      points,
      distanceSource: 'Google Routes API',
      verifiedOperator: transit ? expected.some(exp => operatorMatchesExpected(segmentMode, exp)) : true,
    })
  }
  const legs = collapseConsecutiveNonTransit(rawLegs)
  const totalMeters = routeDistance(route) ?? sumDistances(legs.map(leg => leg.meters))
  const totalSeconds = seconds(route.duration)
  if (!legs.length && mode !== 'TRANSIT' && (totalMeters !== null || totalSeconds !== null)) {
    legs.push({mode, meters: totalMeters, seconds: totalSeconds, points: [], basis: 'ROAD_NETWORK', distanceSource: 'Google Routes API'})
  }
  if (mode !== 'TRANSIT' && legs.length === 1 && !legs[0].from && !legs[0].to) {
    legs[0].from = input.query || 'Titik asal'
    legs[0].to = destinationLabel(input.destination)
    legs[0].meters ??= totalMeters
  }
  const routePoints = route?.polyline?.encodedPolyline ? decodePolyline(route.polyline.encodedPolyline) : []
  if (legs.every(leg => leg.points.length < 2) && routePoints.length >= 2 && legs.length === 1) {
    legs[0].points = routePoints
  }
  const expectedBus = input.serviceHint.split(',').filter(Boolean)
  const matches = mode !== 'TRANSIT' || (sequenceMatches(seen, expected)
    && expectedBus.every(name => busLines.has(name)))
  const firstTransit = transitMarkers[0]
  const lastTransit = transitMarkers.at(-1)
  const auditStatus = !matches ? 'UNVERIFIED_SERVICE' : totalMeters === null ? 'PARTIAL_ESTIMATE' : 'COMPLETE_ESTIMATE'
  const observedCandidateMeters = !matches ? totalMeters : null

  return {
    status: auditStatus === 'COMPLETE_ESTIMATE' ? (approximate ? 'ESTIMATED' : 'OK') : 'REVIEW',
    source: 'Google Maps',
    version: 'Routes API',
    meters: matches ? totalMeters : null,
    seconds: matches ? totalSeconds : null,
    wait: mode === 'TRANSIT' && !missingTimes ? Math.round(wait) : null,
    destination: input.destination,
    ...(firstTransit ? {
      transfer: {
        selectionMode: input.boardingStation ? 'RECORDED' : 'AUTO',
        boardingStation: firstTransit.boardingStation,
        boardingPoint: firstTransit.boardingPoint,
        alightingStation: lastTransit?.alightingStation || '',
        alightingPoint: lastTransit?.alightingPoint || null,
        checkedStations: [],
      },
    } : {}),
    ...(routePoints.length >= 2 ? {routePoints} : {}),
    legs,
    ...buildAuditFields({
      auditStatus,
      modePlan,
      legs,
      distanceSource: matches
        ? 'Google Routes API (jaringan jalan)'
        : 'Google Routes API (kandidat operator berbeda — jarak tidak dipakai sebagai total)',
      observedCandidateMeters,
    }),
    reason: !matches
      ? `Operator rute usulan Google (${describeFoundModes(legs).join(' → ')}) tidak cocok dengan moda yang diharapkan (${expected.map(m => MODES[m] || m).join(' → ')}).`
      : approximate ? 'Titik asal berasal dari hasil pencarian nama atau alamat. Verifikasi bahwa titiknya sesuai.' : '',
  }
}

function sumDistances(values) {
  if (!values.length || values.some(value => !Number.isFinite(value))) return null
  return values.reduce((total, value) => total + value, 0)
}

function routeDistance(route) {
  return finiteDistance(route?.distanceMeters)
    ?? sumDistances((route?.legs || []).map(leg => finiteDistance(leg.distanceMeters)))
}

// A Google transit route may omit a transfer walk's measurement. Reconstruct the
// whole transfer from the preceding alighting point to the next boarding point.
// If the walking duration causes the connecting transit departure to be missed,
// search for the next connecting departure starting after walk arrival.
async function repairTransferWalks(steps, fetcher, key, trace = null, options = {}) {
  const {originPoint = null, destination = null, expectedTransit = [], expectedBus = [], requiresBrt = false, depth = 0} = options
  const output = []

  // Repair leading walk if its network distance is missing
  let startIndex = 0
  const firstTransitIdx = steps.findIndex(step => step.isTransit)
  if (firstTransitIdx > 0) {
    const leadingWalks = steps.slice(0, firstTransitIdx)
    const firstTransit = steps[firstTransitIdx]
    if (leadingWalks.every(step => step.mode === 'WALK') && leadingWalks.some(step => !Number.isFinite(step.meters)) && originPoint && firstTransit?.departurePoint) {
      const leadWalk = await computeLastMileWalk(fetcher, key, originPoint, firstTransit.departurePoint, [], leadingWalks[0]?.start ?? null, 'WALK', trace)
      output.push({
        isTransit: false,
        mode: 'WALK',
        from: 'Titik asal',
        to: firstTransit.from || 'Halte / stasiun naik',
        meters: leadWalk.walkMeters,
        seconds: leadWalk.walkSeconds,
        points: leadWalk.walkPoints,
        start: leadWalk.walkStartMs,
        end: leadWalk.walkEndMs,
        distanceSource: 'Google Routes API (jalan kaki akses awal)',
      })
      startIndex = firstTransitIdx
    }
  }

  for (let i = startIndex; i < steps.length; i++) {
    const previous = steps[i]
    output.push(previous)
    if (!previous.isTransit) continue
    let nextIndex = i + 1
    while (steps[nextIndex]?.mode === 'WALK') nextIndex++
    const next = steps[nextIndex]
    const walks = steps.slice(i + 1, nextIndex)

    // Repair trailing walk after final transit leg if its distance is missing
    if (!next && walks.length && walks.some(step => !Number.isFinite(step.meters)) && previous.arrivalPoint && destination) {
      const tailWalk = await computeLastMileWalk(fetcher, key, previous.arrivalPoint, destination, [], previous.end, 'WALK', trace)
      output.push({
        isTransit: false,
        mode: 'WALK',
        from: previous.to || 'Halte / stasiun turun',
        to: destinationLabel(destination),
        meters: tailWalk.walkMeters,
        seconds: tailWalk.walkSeconds,
        points: tailWalk.walkPoints,
        start: tailWalk.walkStartMs,
        end: tailWalk.walkEndMs,
        distanceSource: 'Google Routes API (jalan kaki akses akhir)',
      })
      i = nextIndex - 1
      continue
    }

    if (!next?.isTransit || (walks.length && walks.every(step => Number.isFinite(step.meters)))) continue
    const from = previous.arrivalPoint
    const to = next.departurePoint
    if (!walks.length && (!from || !to || haversineMeters(from, to) === 0)) continue
    const walk = await computeLastMileWalk(fetcher, key, from && to ? from : null, to, [], previous.end, 'WALK', trace)
    const missedConnection = Number.isFinite(walk.walkEndMs) && Number.isFinite(next.start) && walk.walkEndMs > next.start

    if (missedConnection && to && destination && depth < 2) {
      const remainingExpected = (() => {
        const idx = expectedTransit.findIndex(exp => operatorMatchesExpected(next.mode, exp))
        if (idx >= 0) return expectedTransit.slice(idx)
        const tailModes = steps.slice(nextIndex).filter(s => s.isTransit).map(s => s.mode)
        return tailModes.length ? tailModes.filter((m, idx2, arr) => idx2 === 0 || m !== arr[idx2 - 1]) : [next.mode]
      })()
      const nextDepartureIso = new Date(walk.walkEndMs).toISOString()
      const {routes: nextRoutes = []} = await computeRoutes(fetcher, key, {
        origin: waypoint(to),
        destination: waypoint(destination),
        travelMode: 'TRANSIT',
        departureTime: nextDepartureIso,
        computeAlternativeRoutes: true,
        languageCode: 'id',
        regionCode: 'ID',
        transitPreferences: {
          allowedTravelModes: buildAllowedTravelModes(remainingExpected),
        },
      }, trace, 'transfer_reschedule')
      const rescheduledMatch = nextRoutes
        .map(route => inspectTransitRoute(route, remainingExpected, expectedBus, requiresBrt, walk.walkEndMs, remainingExpected[0]))
        .find(inspected => {
          const firstBoard = inspected.parsedSteps.find(s => s.isTransit)?.start
          const departsAfterWalk = !Number.isFinite(firstBoard) || firstBoard >= walk.walkEndMs
          return departsAfterWalk && (inspected.matches || inspected.matchesInOrder || inspected.hasPrimary)
        })
      if (rescheduledMatch) {
        output.push({
          isTransit: false,
          mode: 'WALK',
          from: previous.to,
          to: next.from,
          meters: walk.walkMeters,
          seconds: walk.walkSeconds,
          points: walk.walkPoints,
          start: walk.walkStartMs,
          end: walk.walkEndMs,
          transferTimingConflict: false,
          rescheduledTransfer: true,
          distanceSource: 'Google Routes API (jalan kaki transfer · sambungan dijadwalkan ulang)',
        })
        const repairedTail = await repairTransferWalks(rescheduledMatch.parsedSteps, fetcher, key, trace, {
          originPoint: to,
          destination,
          expectedTransit: remainingExpected,
          expectedBus,
          requiresBrt,
          depth: depth + 1,
        })
        output.push(...repairedTail)
        break
      }
    }

    output.push({
      isTransit: false, mode: 'WALK', from: previous.to, to: next.from,
      meters: walk.walkMeters, seconds: walk.walkSeconds, points: walk.walkPoints,
      start: walk.walkStartMs, end: walk.walkEndMs,
      transferTimingConflict: missedConnection,
      distanceSource: 'Google Routes API (jalan kaki transfer)',
    })
    i = nextIndex - 1
  }
  return output
}

async function computeLastMileWalk(fetcher, key, alightingPoint, destination, trailingSteps, lastTransitEndMs, mode = 'WALK', trace = null) {
  let walkMeters = null
  let walkSeconds = null
  let walkPoints = []
  if (alightingPoint) {
    const {routes = []} = await computeRoutes(fetcher, key, {
      origin: waypoint(alightingPoint),
      destination: waypoint(destination),
      travelMode: roadModes[mode],
      languageCode: 'id',
      regionCode: 'ID',
    }, trace, 'last_mile')
    const walkRoute = routes[0]
    if (walkRoute) {
      walkMeters = routeDistance(walkRoute)
      walkSeconds = seconds(walkRoute.duration)
      walkPoints = extractPointsFromRoute(walkRoute)
    }
  }
  if (mode === 'WALK' && walkMeters === null && trailingSteps.length) {
    const trailingWalks = trailingSteps.filter(step => step.mode === 'WALK')
    if (trailingWalks.length) {
      walkMeters = sumDistances(trailingWalks.map(step => step.meters))
      const walkDurations = trailingWalks.map(step => step.seconds)
      walkSeconds = walkDurations.every(v => Number.isFinite(v)) ? walkDurations.reduce((a, b) => a + b, 0) : null
      walkPoints = trailingWalks.flatMap(step => step.points)
    }
  }
  const walkStartMs = Number.isFinite(lastTransitEndMs) ? lastTransitEndMs : null
  const walkEndMs = walkStartMs !== null && Number.isFinite(walkSeconds) ? walkStartMs + walkSeconds * 1000 : null
  return {walkMeters, walkSeconds, walkPoints, walkStartMs, walkEndMs}
}

async function tryConnectingTransitLeg(fetcher, key, fromPoint, destination, targetMode, startMs, expectedBus = [], requiresBrt = false, trace = null) {
  if (!fromPoint || !targetMode) return null
  const {routes = []} = await computeRoutes(fetcher, key, {
    origin: waypoint(fromPoint),
    destination: waypoint(destination),
    travelMode: 'TRANSIT',
    departureTime: new Date(startMs).toISOString(),
    computeAlternativeRoutes: true,
    languageCode: 'id',
    regionCode: 'ID',
    transitPreferences: {
      allowedTravelModes: buildAllowedTravelModes([targetMode]),
    },
  }, trace, 'connecting_transit')
  return routes.map(route => inspectTransitRoute(route, [targetMode], expectedBus, requiresBrt, startMs, targetMode))
    .find(inspected => inspected.matches) ?? null
}

async function planMultimodalRoadToTransit(input, key, fetcher, now, roadMode, transitList, modePlan, trace = null) {
  const departureMs = Date.parse(input.departure)
  if (departureMs < now - 7 * day || departureMs > now + 100 * day) {
    return review('Tanggal transit di luar cakupan Google, yaitu 7 hari ke belakang sampai 100 hari ke depan.', {
      ...buildAuditFields({auditStatus: 'UNVERIFIED_SERVICE', modePlan, legs: [], distanceSource: 'Belum tersedia'}),
    })
  }

  let originPoint = input.origin
  let originWaypoint = originPoint ? waypoint(originPoint) : null
  let originLabel = input.query || 'Titik asal proxy'
  let resolvedOriginAssumption = ''
  let resolvedPrecision = input.originPrecision || ''
  let proxyEstimated = !input.origin
    || Boolean(input.query && !input.originPrecision)
    || /PROXY|DISTRICT_AREA|LOCALITY_TEXT|RESPONDENT_ADDRESS_TEXT|TIDAK_DIISI/i.test(input.originPrecision)

  if (!originPoint) {
    const resolvedOrigin = await resolveOriginFromText(fetcher, key, input.query, input.originCity, trace)
    if (resolvedOrigin.reviewReason) {
      return review(resolvedOrigin.reviewReason, {
        ...buildAuditFields({auditStatus: 'MISSING_ORIGIN', modePlan, legs: [], distanceSource: 'Belum tersedia'}),
      })
    }
    originPoint = resolvedOrigin.point
    originWaypoint = resolvedOrigin.waypoint
    originLabel = resolvedOrigin.label
    if (resolvedOrigin.proxyEstimated) proxyEstimated = true
    if (resolvedOrigin.originPrecision) resolvedPrecision = resolvedOrigin.originPrecision
    if (resolvedOrigin.originAssumption) resolvedOriginAssumption = resolvedOrigin.originAssumption
  }
  const proxyOrigin = {
    label: originLabel,
    lat: originPoint.lat,
    lon: originPoint.lon,
    precision: resolvedPrecision,
    isProxy: proxyEstimated,
  }

  const primaryTransit = RAIL_MODES.has(modePlan.primaryMode) ? modePlan.primaryMode : transitList[0]
  const expectedTransit = transitList.filter((item, index, all) => index === 0 || item !== all[index - 1])
  const expectedBus = input.serviceHint.split(',').filter(Boolean)
  const hasRecordedStation = Boolean(input.boardingPoint || input.boardingStation)
  const selectionMode = hasRecordedStation ? 'RECORDED' : 'AUTO'

  let candidates = []
  if (hasRecordedStation) {
    if (input.boardingPoint) {
      candidates = [{id: '', name: input.boardingStation || 'Stasiun tercatat', point: input.boardingPoint, types: []}]
    } else {
      const resolved = await resolveRecordedStation(fetcher, key, input.boardingStation, originPoint, primaryTransit, trace)
      if (!resolved) {
        return review(`Stasiun/halte keberangkatan tercatat (${input.boardingStation}) tidak ditemukan di Google Maps.`, {
          source: 'Google Maps',
          version: 'Places & Routes API',
          proxyEstimated,
          proxyOrigin,
          destination: input.destination,
          transfer: {selectionMode, boardingStation: input.boardingStation, alightingStation: '', checkedStations: []},
          ...buildAuditFields({auditStatus: 'UNVERIFIED_SERVICE', modePlan, legs: [], distanceSource: 'Belum tersedia'}),
        })
      }
      candidates = [resolved]
    }
  } else {
    candidates = await searchNearbyStations(fetcher, key, originPoint, originWaypoint, input.destination, primaryTransit, input.departure, trace)
    if (!candidates.length) {
      return review(`Tidak ditemukan kandidat stasiun/halte ${MODES[primaryTransit] || primaryTransit} di sekitar titik asal.`, {
        source: 'Google Maps',
        version: 'Places & Routes API',
        proxyEstimated,
        proxyOrigin,
        destination: input.destination,
        transfer: {selectionMode, boardingStation: '', alightingStation: '', checkedStations: []},
        ...buildAuditFields({auditStatus: 'UNVERIFIED_SERVICE', modePlan, legs: [], distanceSource: 'Belum tersedia'}),
      })
    }
  }

  // Step 1: Compute road route (e.g. motor) from proxy origin to each candidate station
  const evaluatedRoads = []
  for (const station of candidates) {
    const stationWaypoint = station.id ? {placeId: station.id} : waypoint(station.point)
    const {routes = []} = await computeRoutes(fetcher, key, {
      origin: originWaypoint,
      destination: stationWaypoint,
      travelMode: roadModes[roadMode],
      languageCode: 'id',
      regionCode: 'ID',
    }, trace, 'station_access')
    const route = routes[0]
    if (!route) continue
    const roadSeconds = seconds(route.duration)
    if (roadSeconds === null) continue
    evaluatedRoads.push({
      station,
      stationWaypoint,
      roadMeters: finiteDistance(route.distanceMeters),
      roadSeconds,
      roadPoints: extractPointsFromRoute(route),
    })
  }

  if (!evaluatedRoads.length) {
    return review(`Rute ${MODES[roadMode].toLowerCase()} menuju stasiun/halte kandidat tidak ditemukan.`, {
      source: 'Google Maps',
      version: 'Places & Routes API',
      proxyEstimated,
      proxyOrigin,
      destination: input.destination,
      transfer: {selectionMode, boardingStation: candidates[0]?.name || '', alightingStation: '', checkedStations: []},
      ...buildAuditFields({auditStatus: 'UNVERIFIED_SERVICE', modePlan, legs: [], distanceSource: 'Belum tersedia'}),
    })
  }

  evaluatedRoads.sort((a, b) => {
    const aVal = Number.isFinite(a.roadMeters) ? a.roadMeters : Number.POSITIVE_INFINITY
    const bVal = Number.isFinite(b.roadMeters) ? b.roadMeters : Number.POSITIVE_INFINITY
    return aVal - bVal
  })

  // Step 2: Check transit routes in ascending motor-distance order using motor arrival time
  const checkedStations = []
  const substitutedSet = new Set()
  let winner = null
  let bestPartial = null
  let bestObservedCandidate = null

  for (const candidate of evaluatedRoads) {
    const arrivalAtStationMs = departureMs + candidate.roadSeconds * 1000
    const {routes = []} = await computeRoutes(fetcher, key, {
      origin: candidate.stationWaypoint,
      destination: waypoint(input.destination),
      travelMode: 'TRANSIT',
      departureTime: new Date(arrivalAtStationMs).toISOString(),
      computeAlternativeRoutes: true,
      languageCode: 'id',
      regionCode: 'ID',
      transitPreferences: {
        allowedTravelModes: buildAllowedTravelModes(transitList),
      },
    }, trace, 'multimodal_transit')

    let matchedTransit = null
    let partialTransit = null
    const observedForStation = new Set()

    for (const route of routes) {
      const inspected = inspectTransitRoute(route, expectedTransit, expectedBus, input.requiresBrt, arrivalAtStationMs, primaryTransit)
      if (inspected.matches) {
        matchedTransit = inspected
        break
      }
      if (!partialTransit && inspected.hasPrimary) {
        partialTransit = inspected
      }
      if (!bestObservedCandidate && inspected.parsedSteps.some(s => s.isTransit)) {
        bestObservedCandidate = {candidate, inspected, arrivalAtStationMs}
      }
      for (const op of inspected.seen) {
        observedForStation.add(op)
        if (!expectedTransit.some(exp => operatorMatchesExpected(op, exp))) substitutedSet.add(op)
      }
    }

    if (matchedTransit) {
      checkedStations.push({
        name: candidate.station.name,
        roadMeters: candidate.roadMeters,
        outcome: 'SELECTED',
      })
      winner = {candidate, transit: matchedTransit, arrivalAtStationMs, isPartial: false, missingSegments: []}
      break
    }

    if (partialTransit && !bestPartial) {
      bestPartial = {candidate, transit: partialTransit, arrivalAtStationMs, observedForStation}
    }

    checkedStations.push({
      name: candidate.station.name,
      roadMeters: candidate.roadMeters,
      outcome: observedForStation.size ? 'OPERATOR_MISMATCH' : 'NO_ROUTE',
      observedOperators: [...observedForStation],
    })
  }

  // Step 2B: If no exact multi-transit match (e.g. MOTOR -> KRL -> TJ), stitch secondary TJ from KRL alighting station or return partial estimate
  if (!winner && bestPartial) {
    const {candidate, transit, arrivalAtStationMs} = bestPartial
    const missingModes = expectedTransit.filter(exp => !transit.seen.some(op => operatorMatchesExpected(op, exp)))
    let stitchedTransit = transit
    const missingSegments = []

    if (missingModes.length === 1 && missingModes[0] === 'TJ' && expectedTransit.at(-1) === 'TJ' && transit.seen.every(op => op !== 'TJ')) {
      const lastPrimaryStep = [...transit.parsedSteps].reverse().find(s => s.isTransit)
      const transferPoint = lastPrimaryStep?.arrivalPoint
      const transferStartMs = Number.isFinite(lastPrimaryStep?.end) ? lastPrimaryStep.end : arrivalAtStationMs
      const secondLeg = await tryConnectingTransitLeg(fetcher, key, transferPoint, input.destination, 'TJ', transferStartMs, expectedBus, input.requiresBrt, trace)
      if (secondLeg) {
        const secondaryTransitSteps = secondLeg.parsedSteps
        const primaryEndIdx = transit.parsedSteps.findLastIndex(s => s.isTransit)
        stitchedTransit = {
          ...transit,
          parsedSteps: [...transit.parsedSteps.slice(0, primaryEndIdx + 1), ...secondaryTransitSteps],
          wait: Number.isFinite(transit.wait) && Number.isFinite(secondLeg.wait) ? transit.wait + secondLeg.wait : transit.wait,
          totalSeconds: null,
          totalMeters: null,
        }
        winner = {candidate, transit: stitchedTransit, arrivalAtStationMs, isPartial: false, missingSegments: []}
      } else {
        missingSegments.push('Sambungan TransJakarta tidak tersedia dari stasiun turun; rute langsung berakhir dengan jalan kaki ke kampus.')
      }
    } else if (missingModes.length) {
      missingSegments.push(`Segmen pendukung (${missingModes.map(m => MODES[m] || m).join(', ')}) belum terverifikasi.`)
    }

    if (!winner) {
      const idx = checkedStations.findIndex(item => item.name === candidate.station.name)
      if (idx >= 0) checkedStations[idx].outcome = 'SELECTED'
      winner = {candidate, transit: stitchedTransit, arrivalAtStationMs, isPartial: true, missingSegments}
    }
  }

  if (!winner) {
    const stationListText = checkedStations.map(item => item.name).join(', ')
    const substitutedLabels = [...substitutedSet].map(op => MODES[op] || op).join(', ')
    const fallbackRoadOnly = evaluatedRoads[0]
    const observedLegs = bestObservedCandidate
      ? collapseConsecutiveNonTransit([
        {
          isTransit: false,
          mode: roadMode,
          from: originLabel,
          to: bestObservedCandidate.candidate.station.name,
          meters: bestObservedCandidate.candidate.roadMeters,
          seconds: bestObservedCandidate.candidate.roadSeconds,
          points: bestObservedCandidate.candidate.roadPoints,
          distanceSource: 'Google Routes API',
        },
        ...bestObservedCandidate.inspected.parsedSteps,
      ])
      : []
    const reason = substitutedLabels
      ? `Google Maps mengganti ${MODES[primaryTransit] || primaryTransit} dengan moda lain (${substitutedLabels}) pada stasiun yang diperiksa (${stationListText}) dan tidak ada rute yang sesuai.`
      : `Tidak ditemukan rute ${MODES[primaryTransit] || primaryTransit} yang valid pada waktu keberangkatan dari stasiun kandidat (${stationListText}).`
    return review(reason, {
      source: 'Google Maps',
      version: 'Places & Routes API',
      proxyEstimated,
      proxyOrigin,
      destination: input.destination,
      transfer: {
        selectionMode,
        boardingStation: checkedStations[0]?.name || '',
        alightingStation: '',
        checkedStations,
      },
      breakdown: {
        roadMode,
        roadMeters: fallbackRoadOnly?.roadMeters ?? null,
        transitMode: primaryTransit,
        transitMeters: null,
        walkMeters: null,
        transferWalkMeters: 0,
        totalMeters: null,
      },
      ...buildAuditFields({
        auditStatus: 'UNVERIFIED_SERVICE',
        modePlan,
        legs: observedLegs,
        distanceSource: 'Google Routes API (moda utama tidak terverifikasi — total tidak dihitung)',
        observedCandidateMeters: bestObservedCandidate?.inspected?.totalMeters ?? sumDistances(observedLegs.map(l => l.meters)) ?? null,
        observedCandidateOperators: describeFoundModes(observedLegs.filter(l => TRANSIT[l.mode] || l.mode === 'TRANSIT_OTHER')),
        segmentStates: [
          {
            label: `${MODES[roadMode] || roadMode} ke kandidat stasiun`,
            mode: roadMode,
            status: Number.isFinite(fallbackRoadOnly?.roadMeters) ? 'VERIFIED' : 'MISSING',
            meters: fallbackRoadOnly?.roadMeters ?? null,
            distanceSource: 'Google Routes API',
          },
          {
            label: MODES[primaryTransit] || primaryTransit,
            mode: primaryTransit,
            status: 'UNVERIFIED',
            meters: null,
            distanceSource: substitutedLabels ? `Google mengembalikan ${substitutedLabels}` : 'Tidak ditemukan',
          },
        ],
      }),
    })
  }

  // Step 3: Build verified legs and final walk
  const {candidate, transit, arrivalAtStationMs, isPartial, missingSegments} = winner
  const measuredSteps = await repairTransferWalks(transit.parsedSteps, fetcher, key, trace, {
    originPoint: candidate.station?.point || originPoint,
    destination: input.destination,
    expectedTransit,
    expectedBus,
    requiresBrt: input.requiresBrt,
  })
  const transitSteps = measuredSteps.filter(step => step.isTransit)
  const firstTransitIndex = measuredSteps.findIndex(step => step.isTransit)
  const lastTransitIndex = measuredSteps.findLastIndex(step => step.isTransit)
  const firstTransit = transitSteps[0]
  const lastTransit = transitSteps.at(-1)
  const boardingStationName = firstTransit?.from || candidate.station.name
  const boardingPoint = firstTransit?.departurePoint
    || candidate.station.point
    || (firstTransit?.points?.length ? {lat: firstTransit.points[0][0], lon: firstTransit.points[0][1]} : null)
    || (candidate.roadPoints?.length ? {lat: candidate.roadPoints.at(-1)[0], lon: candidate.roadPoints.at(-1)[1]} : null)
  const alightingStationName = lastTransit?.to || ''
  const alightingPoint = lastTransit?.arrivalPoint || null
  const lastMileModes = modePlan.trailingSteps.filter(step => ROAD[step.code])
  const lastMileMode = lastMileModes.length === 1 ? lastMileModes[0].code : 'WALK'

  const coreTransitSteps = collapseConsecutiveNonTransit(measuredSteps.slice(0, lastTransitIndex + 1))
  const transitMeters = sumDistances(transitSteps.map(step => step.meters))
  const internalTransferWalkSteps = coreTransitSteps.filter(step => step.mode === 'WALK')
  const internalTransferMeters = internalTransferWalkSteps.length
    ? sumDistances(internalTransferWalkSteps.map(step => step.meters))
    : 0

  const {walkMeters, walkSeconds, walkPoints, walkStartMs, walkEndMs} = await computeLastMileWalk(
    fetcher,
    key,
    alightingPoint,
    input.destination,
    measuredSteps.slice(lastTransitIndex + 1),
    lastTransit?.end,
    lastMileMode,
    trace,
  )

  const legs = [
    {
      mode: roadMode,
      line: '',
      operator: '',
      from: originLabel,
      to: boardingStationName,
      start: departureMs,
      end: arrivalAtStationMs,
      seconds: candidate.roadSeconds,
      meters: candidate.roadMeters,
      points: candidate.roadPoints,
      basis: 'ROAD_NETWORK',
      distanceSource: 'Google Routes API',
      verifiedOperator: true,
    },
    ...coreTransitSteps,
    {
      mode: lastMileMode,
      line: '',
      operator: '',
      from: alightingStationName || 'Stasiun turun',
      to: destinationLabel(input.destination),
      start: walkStartMs,
      end: walkEndMs,
      seconds: walkSeconds,
      meters: walkMeters,
      points: walkPoints,
      basis: 'ROAD_NETWORK',
      distanceSource: 'Google Routes API',
      verifiedOperator: true,
    },
  ]

  const hasCompositeOrUnknownFeeder = modePlan.hasCompositeFeeder || modePlan.hasUnknownFeeder
  const distanceParts = [candidate.roadMeters, transitMeters, walkMeters]
  if (internalTransferWalkSteps.length) distanceParts.push(internalTransferMeters)
  const allDistancesFinite = sumDistances(distanceParts)
  const providerTotal = lastMileMode === 'WALK' && transit.matches
    ? sumDistances([candidate.roadMeters,transit.totalMeters]) : null
  const measuredDistance = allDistancesFinite ?? providerTotal
  const lastReportedTransit = modePlan.parsed.findLastIndex(step => TRANSIT[step.code])
  const firstReportedTransit = modePlan.parsed.findIndex(step => TRANSIT[step.code])
  const missingRoadMode = modePlan.parsed.slice(firstReportedTransit + 1, lastReportedTransit + 1)
    .concat(lastMileModes.length > 1 ? lastMileModes : []).find(step => ROAD[step.code])
  if (missingRoadMode) missingSegments.push(`Segmen ${MODES[missingRoadMode.code]} setelah transit belum terverifikasi.`)
  if (measuredSteps.some(step => step.transferTimingConflict)) {
    missingSegments.push('Waktu jalan kaki transfer melewati jadwal keberangkatan sambungan.')
  }
  if (measuredDistance === null) missingSegments.push('Setidaknya satu segmen belum memiliki jarak jaringan.')
  const effectivePartial = isPartial || hasCompositeOrUnknownFeeder || missingSegments.length > 0
  const totalMeters = effectivePartial ? null : measuredDistance

  let totalSeconds = null
  if (walkEndMs !== null) {
    totalSeconds = Math.round((walkEndMs - departureMs) / 1000)
  } else if (Number.isFinite(candidate.roadSeconds) && Number.isFinite(transit.totalSeconds)) {
    totalSeconds = Math.round(candidate.roadSeconds + transit.totalSeconds)
  } else {
    const legSeconds = legs.map(leg => leg.seconds)
    if (legSeconds.every(v => Number.isFinite(v))) {
      totalSeconds = Math.round(legSeconds.reduce((a, b) => a + b, 0) + (transit.wait || 0))
    }
  }

  const selectionNote = selectionMode === 'AUTO'
    ? `Stasiun naik (${boardingStationName}) dipilih otomatis berdasarkan jarak ${MODES[roadMode].toLowerCase()} terpendek dengan sambungan ${MODES[primaryTransit] || primaryTransit} terverifikasi.`
    : `Menggunakan stasiun naik tercatat responden (${boardingStationName}).`

  const segmentStates = [
    {
      label: `${MODES[roadMode] || roadMode} ke ${boardingStationName}`,
      mode: roadMode,
      status: Number.isFinite(candidate.roadMeters) ? 'VERIFIED' : 'MISSING',
      meters: candidate.roadMeters,
      distanceSource: 'Google Routes API',
    },
    ...transitSteps.map(step => ({
      label: `${MODES[step.mode] || step.mode}${step.line ? ' · ' + step.line : ''}`,
      mode: step.mode,
      status: Number.isFinite(step.meters) ? 'VERIFIED' : 'MISSING',
      meters: step.meters,
      distanceSource: `Google Routes API (${step.operator || 'Transit'})`,
    })),
    ...missingSegments.map(note => ({
      label: 'Sambungan lanjutan',
      mode: 'TJ',
      status: 'UNVERIFIED',
      meters: null,
      distanceSource: note,
    })),
    {
      label: `${MODES[lastMileMode]} ke ${destinationLabel(input.destination)}`,
      mode: lastMileMode,
      status: Number.isFinite(walkMeters) ? 'VERIFIED' : 'MISSING',
      meters: walkMeters,
      distanceSource: 'Google Routes API',
    },
  ]

  const auditStatus = effectivePartial ? 'PARTIAL_ESTIMATE' : 'COMPLETE_ESTIMATE'
  const status = effectivePartial ? 'REVIEW' : (proxyEstimated ? 'ESTIMATED' : 'OK')
  const partialMeters = effectivePartial
    ? legs.filter(leg => leg.verifiedOperator !== false && Number.isFinite(leg.meters)).reduce((sum, leg) => sum + leg.meters, 0)
    : null
  const reasonParts = []
  if (proxyEstimated) reasonParts.push('Estimasi berbasis proxy.')
  if (resolvedOriginAssumption) reasonParts.push(resolvedOriginAssumption)
  reasonParts.push(selectionNote)
  if (measuredSteps.some(step => step.rescheduledTransfer)) {
    reasonParts.push('Jalan kaki transfer melewati jadwal awal sehingga sambungan dijadwalkan ulang ke keberangkatan berikutnya.')
  }
  if (!effectivePartial && allDistancesFinite === null) {
    reasonParts.push('Total memakai jarak agregat dari Google ditambah akses awal. Rincian segmen yang kosong tetap tidak diisi.')
  }
  if (missingSegments.length) reasonParts.push(...missingSegments)
  if (hasCompositeOrUnknownFeeder) {
    reasonParts.push('Terdapat label moda pendukung gabungan/belum spesifik; segmen utama tetap dihitung dan bagian yang belum terverifikasi ditandai untuk review.')
  }

  return {
    status,
    source: 'Google Maps',
    version: 'Places & Routes API',
    meters: totalMeters,
    seconds: totalSeconds,
    wait: transit.wait,
    proxyEstimated,
    proxyOrigin,
    ...(resolvedOriginAssumption ? {originAssumption: resolvedOriginAssumption} : {}),
    destination: input.destination,
    transfer: {
      selectionMode,
      boardingStation: boardingStationName,
      boardingPoint,
      alightingStation: alightingStationName,
      alightingPoint,
      checkedStations,
    },
    breakdown: {
      roadMode,
      roadMeters: candidate.roadMeters,
      transitMode: primaryTransit,
      transitMeters,
      walkMeters: lastMileMode === 'WALK' ? walkMeters : null,
      transferWalkMeters: internalTransferWalkSteps.length ? internalTransferMeters : 0,
      totalMeters,
    },
    legs,
    ...buildAuditFields({
      auditStatus,
      modePlan,
      legs,
      distanceSource: effectivePartial
        ? 'Google Routes API (estimasi parsial; total belum lengkap karena ada segmen belum terverifikasi)'
        : 'Google Places & Routes API',
      partialMeters: effectivePartial && partialMeters > 0 ? partialMeters : null,
      missingSegments,
      segmentStates,
    }),
    reason: reasonParts.join(' '),
  }
}

async function planTransitJourney(input, key, fetcher, now, modePlan, trace = null) {
  const departureMs = Date.parse(input.departure)
  if (departureMs < now - 7 * day || departureMs > now + 100 * day) {
    return review('Tanggal transit di luar cakupan Google, yaitu 7 hari ke belakang sampai 100 hari ke depan.', {
      ...buildAuditFields({auditStatus: 'UNVERIFIED_SERVICE', modePlan, legs: [], distanceSource: 'Belum tersedia'}),
    })
  }

  let originPoint = input.origin
  let originWaypoint = originPoint ? waypoint(originPoint) : null
  let originLabel = input.query || 'Titik asal proxy'
  let resolvedOriginAssumption = ''
  let resolvedPrecision = input.originPrecision || ''
  let proxyEstimated = !input.origin
    || Boolean(input.query && !input.originPrecision)
    || /PROXY|DISTRICT_AREA|LOCALITY_TEXT|RESPONDENT_ADDRESS_TEXT|TIDAK_DIISI/i.test(input.originPrecision)

  if (!originPoint) {
    const resolvedOrigin = await resolveOriginFromText(fetcher, key, input.query, input.originCity, trace)
    if (resolvedOrigin.reviewReason) {
      return review(resolvedOrigin.reviewReason, {
        ...buildAuditFields({auditStatus: 'MISSING_ORIGIN', modePlan, legs: [], distanceSource: 'Belum tersedia'}),
      })
    }
    originPoint = resolvedOrigin.point
    originWaypoint = resolvedOrigin.waypoint
    originLabel = resolvedOrigin.label
    if (resolvedOrigin.proxyEstimated) proxyEstimated = true
    if (resolvedOrigin.originPrecision) resolvedPrecision = resolvedOrigin.originPrecision
    if (resolvedOrigin.originAssumption) resolvedOriginAssumption = resolvedOrigin.originAssumption
  }
  const proxyOrigin = {
    label: originLabel,
    lat: originPoint.lat,
    lon: originPoint.lon,
    precision: resolvedPrecision,
    isProxy: proxyEstimated,
  }

  const primaryMode = modePlan.primaryMode
  const expectedTransit = modePlan.transitSequence.length ? modePlan.transitSequence : [primaryMode]
  const expectedBus = input.serviceHint.split(',').filter(Boolean)
  const initialFeeder = modePlan.initialSteps.find(step => step.code !== 'WALK') || null
  const unverifiedFeederStep = modePlan.parsed.find(step => step.isComposite || step.code === null) || initialFeeder
  const hasUnverifiedCompositeFeeder = Boolean(
    modePlan.hasCompositeFeeder || modePlan.hasUnknownFeeder || (initialFeeder && (initialFeeder.code === 'ANGKOT' || initialFeeder.code === null)),
  )

  // Step 1: Query Google Transit directly (including all transit modes in reported sequence)
  let startWaypoint = originWaypoint
  let startMs = departureMs
  let feederLeg = null
  let boardingStationRecord = null

  if (input.boardingPoint || input.boardingStation) {
    if (input.boardingPoint) {
      boardingStationRecord = {id: '', name: input.boardingStation || 'Titik naik tercatat', point: input.boardingPoint}
    } else {
      boardingStationRecord = await resolveRecordedStation(fetcher, key, input.boardingStation, originPoint, primaryMode, trace)
    }
    if (boardingStationRecord?.point) {
      startWaypoint = boardingStationRecord.id ? {placeId: boardingStationRecord.id} : waypoint(boardingStationRecord.point)
      const accessMode = initialFeeder?.code && ROAD[initialFeeder.code] ? initialFeeder.code : 'WALK'
      const {routes: accessRoutes = []} = await computeRoutes(fetcher, key, {
        origin: originWaypoint,
        destination: startWaypoint,
        travelMode: roadModes[accessMode],
        languageCode: 'id',
        regionCode: 'ID',
      }, trace, 'station_access')
      if (accessRoutes[0]) {
        const accessSec = seconds(accessRoutes[0].duration) || 0
        startMs = departureMs + accessSec * 1000
        feederLeg = {
          isTransit: false,
          mode: accessMode,
          from: originLabel,
          to: boardingStationRecord.name,
          start: departureMs,
          end: startMs,
          seconds: accessSec,
          meters: finiteDistance(accessRoutes[0].distanceMeters),
          points: extractPointsFromRoute(accessRoutes[0]),
          distanceSource: 'Google Routes API',
        }
      }
    }
  }

  const allowedTravelModes = buildAllowedTravelModes(expectedTransit, {includeBus: hasUnverifiedCompositeFeeder})

  const {routes = []} = await computeRoutes(fetcher, key, {
    origin: startWaypoint,
    destination: waypoint(input.destination),
    travelMode: 'TRANSIT',
    departureTime: new Date(startMs).toISOString(),
    computeAlternativeRoutes: true,
    languageCode: 'id',
    regionCode: 'ID',
    transitPreferences: {allowedTravelModes},
  }, trace, 'primary_transit')

  const inspectedList = routes.map(route => inspectTransitRoute(route, expectedTransit, expectedBus, input.requiresBrt, startMs, primaryMode))
  // Pick exact match first; for KRL+TJ also check exact sequence with/without leading angkot
  let chosen = inspectedList.find(item => item.matches)
    || inspectedList.find(item => item.matchesInOrder)
    || null
  let isPartial = false
  const missingSegments = []

  // If no exact match yet, look for a route that at least verifies the prioritized primaryMode (e.g. KRL or TJ)
  if (!chosen) {
    const primaryMatch = inspectedList.find(item => item.hasPrimary)
    if (primaryMatch) {
      chosen = primaryMatch
      // If respondent requested KRL -> TJ, explicitly test TJ from the KRL alighting stop
      const missingSecondary = expectedTransit.filter(exp => !primaryMatch.seen.some(op => operatorMatchesExpected(op, exp)))
      if (missingSecondary.length === 1 && missingSecondary[0] === 'TJ' && expectedTransit.at(-1) === 'TJ') {
        const lastPrimaryStep = [...primaryMatch.parsedSteps].reverse().find(s => s.isTransit && operatorMatchesExpected(s.mode, primaryMode))
        const transferPoint = lastPrimaryStep?.arrivalPoint
        const transferStartMs = Number.isFinite(lastPrimaryStep?.end) ? lastPrimaryStep.end : startMs
        const tjContinuation = await tryConnectingTransitLeg(fetcher, key, transferPoint, input.destination, 'TJ', transferStartMs, expectedBus, input.requiresBrt, trace)
        if (tjContinuation) {
          const primaryEndIdx = primaryMatch.parsedSteps.findLastIndex(s => s.isTransit)
          const combinedSteps = [
            ...primaryMatch.parsedSteps.slice(0, primaryEndIdx + 1),
            ...tjContinuation.parsedSteps,
          ]
          chosen = {
            ...primaryMatch,
            parsedSteps: combinedSteps,
            seen: [...primaryMatch.seen, ...tjContinuation.seen],
            matches: true,
            wait: Number.isFinite(primaryMatch.wait) && Number.isFinite(tjContinuation.wait)
              ? primaryMatch.wait + tjContinuation.wait
              : primaryMatch.wait,
            totalMeters: null,
          }
        } else {
          isPartial = true
          missingSegments.push('Sambungan TransJakarta tidak tersedia dari stasiun turun; Google mengarahkan jalan kaki langsung ke tujuan.')
        }
      } else if (missingSecondary.length) {
        isPartial = true
        missingSegments.push(`Segmen transit pendukung (${missingSecondary.map(m => MODES[m] || m).join(', ')}) tidak muncul pada rute Google.`)
      }
    }
  }

  // Step 2: If respondent selected TransJakarta (no rail), and direct transit didn't return TJ (e.g. outside DKI), check reachable TJ stops + feeder access!
  if (!chosen && primaryMode === 'TJ' && !boardingStationRecord) {
    const tjCandidates = await searchNearbyStations(fetcher, key, originPoint, originWaypoint, input.destination, 'TJ', input.departure, trace)
    for (const stop of tjCandidates.slice(0, 3)) {
      if (!stop.point || stop.straightLineMeters > 20000) continue
      const accessMode = stop.straightLineMeters <= 1200 ? 'WALK' : 'MOTOR'
      const stopWaypoint = stop.id ? {placeId: stop.id} : waypoint(stop.point)
      const {routes: accessRoutes = []} = await computeRoutes(fetcher, key, {
        origin: originWaypoint,
        destination: stopWaypoint,
        travelMode: roadModes[accessMode],
        languageCode: 'id',
        regionCode: 'ID',
      }, trace, 'station_access')
      const accessRoute = accessRoutes[0]
      if (!accessRoute) continue
      const accessSec = seconds(accessRoute.duration) || 0
      const stopStartMs = departureMs + accessSec * 1000
      const {routes: tjRoutes = []} = await computeRoutes(fetcher, key, {
        origin: stopWaypoint,
        destination: waypoint(input.destination),
        travelMode: 'TRANSIT',
        departureTime: new Date(stopStartMs).toISOString(),
        computeAlternativeRoutes: true,
        languageCode: 'id',
        regionCode: 'ID',
        transitPreferences: {allowedTravelModes: buildAllowedTravelModes(['TJ'])},
      }, trace, 'tj_fallback_transit')
      const tjInspected = tjRoutes
        .map(r => inspectTransitRoute(r, ['TJ'], expectedBus, input.requiresBrt, stopStartMs, 'TJ'))
        .find(item => item.hasPrimary)
      if (tjInspected) {
        feederLeg = {
          isTransit: false,
          mode: accessMode,
          from: originLabel,
          to: stop.name,
          start: departureMs,
          end: stopStartMs,
          seconds: accessSec,
          meters: finiteDistance(accessRoute.distanceMeters),
          points: extractPointsFromRoute(accessRoute),
          distanceSource: accessMode === 'WALK' ? 'Google Routes API (jalan kaki ke halte)' : 'Google Routes API (estimasi akses feeder ke halte TransJakarta)',
        }
        chosen = tjInspected
        if (accessMode !== 'WALK' || hasUnverifiedCompositeFeeder) {
          isPartial = true
          missingSegments.push(`Akses awal ke ${stop.name} di luar jangkauan jalan kaki langsung (${hasUnverifiedCompositeFeeder ? 'label feeder gabungan Mikrotrans/JakLingko/Angkot belum terverifikasi di Google Transit' : 'memerlukan kendaraan feeder'}).`)
        }
        break
      }
    }
  }

  // Step 3: If STILL no route with primaryMode found -> try unrestricted TRANSIT alternatives to check if operator/alternative exists, then return UNVERIFIED_SERVICE with full audit
  if (!chosen) {
    let alternativeList = inspectedList
    if (!alternativeList.length) {
      const {routes: altRoutes = []} = await computeRoutes(fetcher, key, {
        origin: startWaypoint,
        destination: waypoint(input.destination),
        travelMode: 'TRANSIT',
        departureTime: new Date(startMs).toISOString(),
        computeAlternativeRoutes: true,
        languageCode: 'id',
        regionCode: 'ID',
      }, trace, 'alternative_transit_audit')
      alternativeList = altRoutes.map(route => inspectTransitRoute(route, expectedTransit, expectedBus, input.requiresBrt, startMs, primaryMode))
      const recoveredAlt = alternativeList.find(item => item.matches)
        || alternativeList.find(item => item.matchesInOrder)
        || alternativeList.find(item => item.hasPrimary)
      if (recoveredAlt) {
        chosen = recoveredAlt
        if (!recoveredAlt.matches && !recoveredAlt.matchesInOrder) {
          const missingSecondary = expectedTransit.filter(exp => !recoveredAlt.seen.some(op => operatorMatchesExpected(op, exp)))
          if (missingSecondary.length) {
            isPartial = true
            missingSegments.push(`Segmen transit pendukung (${missingSecondary.map(m => MODES[m] || m).join(', ')}) tidak muncul pada alternatif Google.`)
          }
        }
      }
    }
    if (!chosen) {
      const firstObserved = alternativeList.find(item => item.parsedSteps.some(s => s.isTransit)) || alternativeList[0]
      const observedLegs = firstObserved ? collapseConsecutiveNonTransit(firstObserved.parsedSteps) : []
      const observedLabels = describeFoundModes(observedLegs)
      const observedOperators = describeFoundModes(observedLegs.filter(leg => TRANSIT[leg.mode] || leg.mode === 'TRANSIT_OTHER'))
      const candidateMeters = firstObserved?.totalMeters ?? sumDistances(observedLegs.map(leg => leg.meters)) ?? null
      const reason = observedLabels.length
        ? `Layanan ${MODES[primaryMode] || primaryMode} tidak terverifikasi: Google Maps mengembalikan ${observedLabels.join(' → ')}, bukan ${MODES[primaryMode] || primaryMode}.`
        : `Tidak ditemukan rute ${MODES[primaryMode] || primaryMode} yang dapat dijangkau pada waktu keberangkatan dari lokasi asal.`
      return review(reason, {
        source: 'Google Maps',
        version: 'Routes API',
        proxyEstimated,
        proxyOrigin,
        ...(resolvedOriginAssumption ? {originAssumption: resolvedOriginAssumption} : {}),
        destination: input.destination,
        legs: observedLegs,
        ...buildAuditFields({
          auditStatus: 'UNVERIFIED_SERVICE',
          modePlan,
          legs: observedLegs,
          distanceSource: observedLegs.length
            ? 'Google Routes API (operator tidak sesuai — angka jarak disimpan di kolom kandidat alternatif)'
            : 'Tidak tersedia',
          observedCandidateMeters: candidateMeters,
          observedCandidateOperators: observedOperators,
          segmentStates: [
            {
              label: MODES[primaryMode] || primaryMode,
              mode: primaryMode,
              status: 'UNVERIFIED',
              meters: null,
              distanceSource: observedLabels.length ? `Google mengembalikan ${observedLabels.join(' → ')}` : 'Tidak ada rute',
            },
          ],
        }),
      })
    }
  }

  // Step 4: Verify composite/unknown feeder if respondent reported one (e.g. M-016 Mikrotrans/JakLingko/Angkot -> TJ)
  if (hasUnverifiedCompositeFeeder) {
    const hasObservedAngkot = chosen.seen.includes('ANGKOT')
    if (!hasObservedAngkot) {
      isPartial = true
      const label = unverifiedFeederStep?.raw || 'Feeder pendukung'
      missingSegments.push(`Moda pendukung (${label}) tidak muncul sebagai layanan terverifikasi di Google Transit; segmen utama ${MODES[primaryMode] || primaryMode} tetap dihitung.`)
    }
  }
  if (!chosen.busMatches && expectedBus.length && !chosen.matches) {
    isPartial = true
    missingSegments.push(`Koridor yang dilaporkan (${expectedBus.join(', ')}) belum terverifikasi pada rute hasil.`)
  }

  const combinedRawSteps = await repairTransferWalks([
    ...(feederLeg ? [feederLeg] : []),
    ...chosen.parsedSteps,
  ], fetcher, key, trace, {
    originPoint,
    destination: input.destination,
    expectedTransit,
    expectedBus,
    requiresBrt: input.requiresBrt,
  })
  if (combinedRawSteps.some(step => step.rescheduledTransfer)) {
    chosen = {...chosen, totalMeters: null, totalSeconds: null, routePoints: []}
  }
  const trailingRoad = modePlan.trailingSteps.filter(step => ROAD[step.code])
  const lastTransitStep = combinedRawSteps.findLastIndex(step => step.isTransit)
  if (trailingRoad.length === 1 && lastTransitStep >= 0) {
    const last = combinedRawSteps[lastTransitStep]
    const mode = trailingRoad[0].code
    const access = await computeLastMileWalk(fetcher,key,last.arrivalPoint,input.destination,[],last.end,mode,trace)
    if (Number.isFinite(access.walkMeters)) {
      combinedRawSteps.splice(lastTransitStep+1,combinedRawSteps.length,{
        mode,from:last.to,to:destinationLabel(input.destination),meters:access.walkMeters,
        seconds:access.walkSeconds,points:access.walkPoints,start:access.walkStartMs,end:access.walkEndMs,
        distanceSource:'Google Routes API (akses akhir)',
      })
      chosen = {...chosen,totalMeters:null,totalSeconds:null,routePoints:[]}
    } else {
      isPartial = true
      missingSegments.push(`Akses akhir ${MODES[mode]} belum memiliki jarak jaringan.`)
    }
  }
  const legs = collapseConsecutiveNonTransit(combinedRawSteps)
  const transitLegs = legs.filter(leg => TRANSIT[leg.mode])
  const firstTransit = transitLegs[0]
  const lastTransit = transitLegs.at(-1)
  const boardingPoint = firstTransit
    ? (chosen.parsedSteps.find(s => s.isTransit)?.departurePoint
      || boardingStationRecord?.point
      || (firstTransit.points?.length ? {lat: firstTransit.points[0][0], lon: firstTransit.points[0][1]} : null))
    : null
  const alightingPoint = lastTransit
    ? ([...chosen.parsedSteps].reverse().find(s => s.isTransit)?.arrivalPoint
      || (lastTransit.points?.length ? {lat: lastTransit.points.at(-1)[0], lon: lastTransit.points.at(-1)[1]} : null))
    : null

  const legMeters = legs.map(leg => leg.meters)
  const allMetersFinite = sumDistances(legMeters)
  const legSeconds = legs.map(leg => leg.seconds)
  const computedSeconds = Number.isFinite(chosen.totalSeconds) && !feederLeg
    ? Math.round(chosen.totalSeconds)
    : (legSeconds.every(v => Number.isFinite(v)) ? Math.round(legSeconds.reduce((a, b) => a + b, 0) + (chosen.wait || 0)) : null)

  const totalFromProvider = !feederLeg ? chosen.totalMeters
    : sumDistances([feederLeg.meters, chosen.totalMeters])
  const measuredTotal = allMetersFinite ?? totalFromProvider ?? null
  if (combinedRawSteps.some(step => step.transferTimingConflict)) {
    isPartial = true
    missingSegments.push('Waktu jalan kaki transfer melewati jadwal keberangkatan sambungan.')
  }
  if (measuredTotal === null) {
    isPartial = true
    missingSegments.push('Setidaknya satu segmen belum memiliki jarak jaringan.')
  }
  const firstReportedTransit = modePlan.parsed.findIndex(step => TRANSIT[step.code])
  const lastReportedTransit = modePlan.parsed.findLastIndex(step => TRANSIT[step.code])
  const reportedRoadAfterTransit = modePlan.parsed.slice(firstReportedTransit+1,lastReportedTransit+1)
    .concat(trailingRoad.length > 1 ? trailingRoad : []).find(step => ROAD[step.code])
  if (reportedRoadAfterTransit) {
    isPartial = true
    missingSegments.push(`Segmen ${MODES[reportedRoadAfterTransit.code]} setelah transit belum terverifikasi.`)
  }
  if (startWaypoint !== originWaypoint && !feederLeg) {
    isPartial = true
    missingSegments.push('Akses dari asal ke titik naik tercatat belum memiliki rute.')
  }
  const totalMeters = isPartial ? null : measuredTotal
  const auditStatus = isPartial ? 'PARTIAL_ESTIMATE' : 'COMPLETE_ESTIMATE'
  const status = isPartial ? 'REVIEW' : (proxyEstimated ? 'ESTIMATED' : 'OK')

  const segmentStates = []
  if (hasUnverifiedCompositeFeeder && !chosen.seen.includes('ANGKOT')) {
    segmentStates.push({
      label: unverifiedFeederStep?.raw || 'Feeder pendukung',
      mode: unverifiedFeederStep?.code || 'UNKNOWN_FEEDER',
      status: 'UNVERIFIED',
      meters: null,
      distanceSource: 'Tidak terverifikasi di feed transit Google (akses memakai jalan kaki/estimasi)',
    })
  }
  for (const leg of legs) {
    segmentStates.push({
      label: `${MODES[leg.mode] || leg.mode}${leg.line ? ' · ' + leg.line : ''}`,
      mode: leg.mode,
      status: Number.isFinite(leg.meters) ? 'VERIFIED' : 'MISSING',
      meters: leg.meters,
      distanceSource: leg.distanceSource || 'Google Routes API',
    })
  }
  for (const note of missingSegments) {
    if (note.includes('Sambungan TransJakarta')) {
      segmentStates.push({
        label: 'TransJakarta (sambungan)',
        mode: 'TJ',
        status: 'UNVERIFIED',
        meters: null,
        distanceSource: note,
      })
    }
  }

  const partialMeters = isPartial
    ? legs.filter(leg => leg.verifiedOperator !== false && Number.isFinite(leg.meters)).reduce((sum, leg) => sum + leg.meters, 0)
    : null
  const reasonParts = []
  if (proxyEstimated) reasonParts.push('Estimasi berbasis proxy.')
  if (resolvedOriginAssumption) reasonParts.push(resolvedOriginAssumption)
  reasonParts.push(`Moda utama ${MODES[primaryMode] || primaryMode} terverifikasi (${describeFoundModes(transitLegs).join(' → ')}).`)
  if (combinedRawSteps.some(step => step.rescheduledTransfer)) {
    reasonParts.push('Jalan kaki transfer melewati jadwal awal sehingga sambungan dijadwalkan ulang ke keberangkatan berikutnya.')
  }
  if (missingSegments.length) reasonParts.push(...missingSegments)

  return {
    status,
    source: 'Google Maps',
    version: 'Routes API',
    meters: totalMeters,
    seconds: computedSeconds,
    wait: chosen.wait,
    proxyEstimated,
    proxyOrigin,
    ...(resolvedOriginAssumption ? {originAssumption: resolvedOriginAssumption} : {}),
    destination: input.destination,
    ...(firstTransit ? {
      transfer: {
        selectionMode: input.boardingStation ? 'RECORDED' : 'AUTO',
        boardingStation: firstTransit.from || boardingStationRecord?.name || '',
        boardingPoint,
        alightingStation: lastTransit?.to || '',
        alightingPoint,
        checkedStations: [],
      },
    } : {}),
    ...(chosen.routePoints?.length >= 2 ? {routePoints: chosen.routePoints} : {}),
    legs,
    ...buildAuditFields({
      auditStatus,
      modePlan,
      legs,
      distanceSource: isPartial
        ? 'Google Routes API (estimasi parsial; total belum lengkap karena ada segmen belum terverifikasi)'
        : 'Google Routes API (transit & akses)',
      partialMeters: isPartial && partialMeters > 0 ? partialMeters : null,
      missingSegments,
      segmentStates,
    }),
    reason: reasonParts.join(' '),
  }
}

async function inferTransitJourney(input, key, fetcher, now, modePlan, trace = null) {
  const start = Date.parse(input.departure)
  if (start < now - 7 * day || start > now + 100 * day) {
    return review('Tanggal transit di luar cakupan Google, yaitu 7 hari ke belakang sampai 100 hari ke depan.', {
      ...buildAuditFields({auditStatus:'UNVERIFIED_SERVICE',modePlan,legs:[],distanceSource:'Belum tersedia'}),
    })
  }
  const origin = input.origin ? {point:input.origin,waypoint:waypoint(input.origin),label:input.query}
    : await resolveOriginFromText(fetcher,key,input.query,input.originCity,trace)
  if (!origin.point) return review(origin.reviewReason, {
    ...buildAuditFields({auditStatus:'MISSING_ORIGIN',modePlan,legs:[],distanceSource:'Belum tersedia'}),
  })
  const region = jakartaOrigin(inferCityFromText(input.originCity, input.query))
  const {routes = []} = await computeRoutes(fetcher,key,{
    origin:origin.waypoint,destination:waypoint(input.destination),travelMode:'TRANSIT',
    computeAlternativeRoutes:true,departureTime:new Date(start).toISOString(),languageCode:'id',regionCode:'ID',
  },trace,'infer_transit')
  const rawChoices = routes.flatMap(route => {
    const candidate = inspectTransitRoute(route,[],[],false,start)
    const services = candidate.parsedSteps.filter(step => step.isTransit)
    const known = services.filter(step => RAIL_MODES.has(step.mode) || step.mode === 'TJ' || step.mode === 'ANGKOT')
    if (!known.length) return []
    const preferred = known.filter(step => region === 'INSIDE' ? step.mode === 'TJ' : region === 'OUTSIDE' && RAIL_MODES.has(step.mode))
    const main = [...(preferred.length ? preferred : known)].sort((a,b) => (b.meters ?? -1) - (a.meters ?? -1))[0]
    const meters = candidate.totalMeters ?? sumDistances(candidate.parsedSteps.map(step=>step.meters))
    return [{candidate,main,meters,hasPreferred: preferred.length > 0}]
  })
  const fastestSec = Math.min(...rawChoices.map(c => c.candidate.totalSeconds ?? Infinity))
  const choices = rawChoices.map(choice => {
    const sec = choice.candidate.totalSeconds ?? Infinity
    const reasonablePreferred = choice.hasPreferred && (!Number.isFinite(fastestSec) || !Number.isFinite(sec) || sec <= fastestSec * 2.5)
    const rank = (choice.meters === null ? 4 : 0) + (reasonablePreferred ? 0 : 1)
    return {...choice, rank}
  }).sort((a,b)=>a.rank-b.rank || (a.candidate.totalSeconds ?? Infinity)-(b.candidate.totalSeconds ?? Infinity))
  const chosen = choices[0]
  if (!chosen) return review('Angkutan umum tidak dirinci dan layanan yang cocok belum ditemukan dari titik asal.',{
    ...buildAuditFields({auditStatus:'UNVERIFIED_SERVICE',modePlan,legs:[],distanceSource:'Belum tersedia'}),
  })
  const {candidate,main} = chosen
  const repairedSteps = await repairTransferWalks(candidate.parsedSteps, fetcher, key, trace, {
    originPoint: origin.point,
    destination: input.destination,
    expectedTransit: candidate.seen,
  })
  const legs = collapseConsecutiveNonTransit(repairedSteps.map(step=>({...step,verifiedOperator:step.mode !== 'TRANSIT_OTHER'})))
  const meters = repairedSteps.some(s => s.rescheduledTransfer)
    ? sumDistances(legs.map(l => l.meters))
    : (sumDistances(legs.map(l => l.meters)) ?? candidate.totalMeters)
  const assumption = region === 'INSIDE' ? 'Asal di DKI. TransJakarta diprioritaskan jika tersedia.'
    : region === 'OUTSIDE' ? 'Asal di luar DKI. Layanan rel diprioritaskan jika tersedia.'
      : 'Wilayah asal belum terklasifikasi. Moda dipilih dari layanan yang ditemukan.'
  const complete = Number.isFinite(meters) && !repairedSteps.some(s => s.transferTimingConflict)
  const partialMeters = !complete
    ? legs.filter(l => l.verifiedOperator !== false && Number.isFinite(l.meters)).reduce((a, b) => a + b.meters, 0)
    : null
  return {
    status:complete ? 'ESTIMATED' : 'REVIEW', source:'Google Maps',version:'Routes API',
    meters: complete ? meters : null, seconds:candidate.totalSeconds,wait:candidate.wait,legs,routePoints:candidate.routePoints,
    proxyOrigin:{...origin.point,label:origin.label,precision:origin.originPrecision || input.originPrecision,isProxy:true},
    ...(origin.originAssumption ? {originAssumption: origin.originAssumption} : {}),
    destination:input.destination,
    ...buildAuditFields({auditStatus:complete ? 'COMPLETE_ESTIMATE' : 'PARTIAL_ESTIMATE',
      modePlan:{...modePlan,primaryLabel:MODES[main.mode]},legs,distanceSource:'Google Routes API (moda diasumsikan)',
      partialMeters: !complete && partialMeters > 0 ? partialMeters : null}),
    modeAssumption:assumption,
    reason:`${assumption} Rute yang dipakai menggunakan ${MODES[main.mode]} sebagai moda utama perkiraan.`,
  }
}

export async function planGoogle(input, key, fetcher = fetch, now = Date.now()) {
  const modePlan = input.modePlan || analyzeModePlan(input.modeText, input.modes)
  const primaryMode = modePlan.primaryMode
  const trace = {
    rowId: input.rowId || '',
    sentModes: [],
    sensitiveValues: [key, input.query].filter(Boolean),
  }
  const attachTrace = result => ({
    ...result,
    ...(trace.rowId ? {testedId: trace.rowId} : {}),
    ...(trace.sentModes.length ? {sentModes: [...trace.sentModes]} : {}),
  })

  try {
    if (primaryMode === 'AUTO_TRANSIT') {
      return attachTrace(await inferTransitJourney(input, key, fetcher, now, modePlan, trace))
    }

    // Case 1: Private road vehicle -> Transit (e.g. M-002 MOTOR -> KRL, or MOTOR -> KRL -> TJ)
    const firstStep = modePlan.parsed.find(step => step.code !== 'WALK')
    if (firstStep && ROAD[firstStep.code] && modePlan.transitSequence.length) {
      return attachTrace(await planMultimodalRoadToTransit(input, key, fetcher, now, firstStep.code, modePlan.transitSequence, modePlan, trace))
    }

    // Case 2: Transit primary (KRL, MRT, LRT, TJ, ANGKOT) — including composite feeders or KRL -> TJ
    if (primaryMode && TRANSIT[primaryMode]) {
      return attachTrace(await planTransitJourney(input, key, fetcher, now, modePlan, trace))
    }

    // Case 3: Pure Road (CAR, MOTOR, BIKE, WALK)
    const roadMode = primaryMode || 'WALK'
    let origin = input.origin && waypoint(input.origin)
    let resolvedPoint = input.origin
    let resolvedLabel = input.query || 'Titik asal'
    let resolvedOriginAssumption = ''
    let resolvedPrecision = input.originPrecision || ''
    if (!origin) {
      const resolvedOrigin = await resolveOriginFromText(fetcher, key, input.query, input.originCity, trace)
      if (resolvedOrigin.reviewReason) {
        return attachTrace(review(resolvedOrigin.reviewReason, {
          ...buildAuditFields({auditStatus: 'MISSING_ORIGIN', modePlan, legs: [], distanceSource: 'Belum tersedia'}),
        }))
      }
      origin = resolvedOrigin.waypoint
      resolvedPoint = resolvedOrigin.point
      resolvedLabel = resolvedOrigin.label || resolvedLabel
      if (resolvedOrigin.originPrecision) resolvedPrecision = resolvedOrigin.originPrecision
      if (resolvedOrigin.originAssumption) resolvedOriginAssumption = resolvedOrigin.originAssumption
    }
    const body = {
      origin,
      destination: waypoint(input.destination),
      travelMode: roadModes[roadMode] || 'WALK',
      languageCode: 'id',
      regionCode: 'ID',
    }
    const {routes = []} = await computeRoutes(fetcher, key, body, trace, 'pure_road')
    if (!routes.length) {
      return attachTrace(review('Google Maps tidak menemukan rute untuk skenario ini.', {
        destination: input.destination,
        ...buildAuditFields({auditStatus: 'UNVERIFIED_SERVICE', modePlan, legs: [], distanceSource: 'Tidak tersedia'}),
      }))
    }
    const isProxy = !input.origin || Boolean(resolvedOriginAssumption) || /PROXY|DISTRICT_AREA|LOCALITY_TEXT|RESPONDENT_ADDRESS_TEXT|TIDAK_DIISI/i.test(resolvedPrecision)
    const result = summarize(routes.find(route => routeDistance(route) !== null) ?? routes[0], input, roadMode, isProxy)
    if (result.meters === null) result.reason = 'Mesin routing mengembalikan rute, tetapi jarak jaringan tidak tersedia.'
    if (resolvedOriginAssumption) {
      result.originAssumption = resolvedOriginAssumption
      result.reason = [result.reason, resolvedOriginAssumption].filter(Boolean).join(' ')
    }
    if (modePlan.assumesRideHailingMotor) {
      result.reason = [result.reason, result.modeAssumption].filter(Boolean).join(' ')
      if (result.status === 'OK') result.status = 'ESTIMATED'
    }
    if (resolvedPoint) {
      result.proxyOrigin = {
        label: resolvedLabel,
        lat: resolvedPoint.lat,
        lon: resolvedPoint.lon,
        precision: resolvedPrecision,
        isProxy,
      }
    }
    result.proxyEstimated = isProxy
    return attachTrace(result)
  } catch (error) {
    if (error?.code === 'GOOGLE_ROW_BAD_REQUEST') {
      return attachTrace(review(error.message, {
        errorType: 'row_data',
        code: error.code,
        upstreamStatus: error.upstreamStatus || 400,
        api: error.api || 'Routes API',
        googleMessage: error.googleMessage || '',
        destination: input.destination,
        ...buildAuditFields({
          auditStatus: error.rowAuditStatus || 'UNVERIFIED_SERVICE',
          modePlan,
          legs: [],
          distanceSource: 'Belum tersedia',
        }),
      }))
    }
    if (error && typeof error === 'object') {
      if (!Array.isArray(error.sentModes) || !error.sentModes.length) error.sentModes = [...trace.sentModes]
      if (!error.testedId && trace.rowId) error.testedId = trace.rowId
    }
    throw error
  }
}
