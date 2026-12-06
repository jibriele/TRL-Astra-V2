import {analyzeModePlan, MODES, normalize, RAIL_MODES, readPoint, ROAD, TRANSIT} from './domain.mjs'

export const PRIORITY_TEST_IDS = ['M-019', 'M-114', 'M-037', 'M-035', 'M-031', 'M-039']

const AMBIGUOUS_REGENCY_CANDIDATES = {
  bogor: [
    {label: 'Kota Bogor (proxy pusat kota)', query: 'Kota Bogor, Jawa Barat, Indonesia', city: 'Kota Bogor', precision: 'ADMINISTRATIVE_CENTER_PROXY'},
    {label: 'Kabupaten Bogor / Cibinong (proxy kabupaten)', query: 'Cibinong, Kabupaten Bogor, Jawa Barat, Indonesia', city: 'Kabupaten Bogor', precision: 'ADMINISTRATIVE_CENTER_PROXY'},
  ],
  tangerang: [
    {label: 'Kota Tangerang (proxy pusat kota)', query: 'Kota Tangerang, Banten, Indonesia', city: 'Kota Tangerang', precision: 'ADMINISTRATIVE_CENTER_PROXY'},
    {label: 'Kabupaten Tangerang / Tigaraksa (proxy kabupaten)', query: 'Tigaraksa, Kabupaten Tangerang, Banten, Indonesia', city: 'Kabupaten Tangerang', precision: 'ADMINISTRATIVE_CENTER_PROXY'},
    {label: 'Kota Tangerang Selatan (proxy pusat kota)', query: 'Kota Tangerang Selatan, Banten, Indonesia', city: 'Kota Tangerang Selatan', precision: 'ADMINISTRATIVE_CENTER_PROXY'},
  ],
  bekasi: [
    {label: 'Kota Bekasi (proxy pusat kota)', query: 'Kota Bekasi, Jawa Barat, Indonesia', city: 'Kota Bekasi', precision: 'ADMINISTRATIVE_CENTER_PROXY'},
    {label: 'Kabupaten Bekasi / Cikarang (proxy kabupaten)', query: 'Cikarang Pusat, Kabupaten Bekasi, Jawa Barat, Indonesia', city: 'Kabupaten Bekasi', precision: 'ADMINISTRATIVE_CENTER_PROXY'},
  ],
  bandung: [
    {label: 'Kota Bandung (proxy pusat kota)', query: 'Kota Bandung, Jawa Barat, Indonesia', city: 'Kota Bandung', precision: 'ADMINISTRATIVE_CENTER_PROXY'},
    {label: 'Kabupaten Bandung / Soreang (proxy kabupaten)', query: 'Soreang, Kabupaten Bandung, Jawa Barat, Indonesia', city: 'Kabupaten Bandung', precision: 'ADMINISTRATIVE_CENTER_PROXY'},
    {label: 'Kabupaten Bandung Barat (proxy kabupaten)', query: 'Ngamprah, Kabupaten Bandung Barat, Jawa Barat, Indonesia', city: 'Kabupaten Bandung Barat', precision: 'ADMINISTRATIVE_CENTER_PROXY'},
  ],
  serang: [
    {label: 'Kota Serang (proxy pusat kota)', query: 'Kota Serang, Banten, Indonesia', city: 'Kota Serang', precision: 'ADMINISTRATIVE_CENTER_PROXY'},
    {label: 'Kabupaten Serang (proxy kabupaten)', query: 'Ciruas, Kabupaten Serang, Banten, Indonesia', city: 'Kabupaten Serang', precision: 'ADMINISTRATIVE_CENTER_PROXY'},
  ],
  sukabumi: [
    {label: 'Kota Sukabumi (proxy pusat kota)', query: 'Kota Sukabumi, Jawa Barat, Indonesia', city: 'Kota Sukabumi', precision: 'ADMINISTRATIVE_CENTER_PROXY'},
    {label: 'Kabupaten Sukabumi (proxy kabupaten)', query: 'Palabuhanratu, Kabupaten Sukabumi, Jawa Barat, Indonesia', city: 'Kabupaten Sukabumi', precision: 'ADMINISTRATIVE_CENTER_PROXY'},
  ],
  cirebon: [
    {label: 'Kota Cirebon (proxy pusat kota)', query: 'Kota Cirebon, Jawa Barat, Indonesia', city: 'Kota Cirebon', precision: 'ADMINISTRATIVE_CENTER_PROXY'},
    {label: 'Kabupaten Cirebon (proxy kabupaten)', query: 'Sumber, Kabupaten Cirebon, Jawa Barat, Indonesia', city: 'Kabupaten Cirebon', precision: 'ADMINISTRATIVE_CENTER_PROXY'},
  ],
}

const GENERIC_HOME_CANDIDATES = [
  {label: 'Jakarta Barat (proxy wilayah)', query: 'Jakarta Barat, DKI Jakarta, Indonesia', city: 'Jakarta Barat', precision: 'ADMINISTRATIVE_CENTER_PROXY'},
  {label: 'Jakarta Pusat (proxy wilayah)', query: 'Jakarta Pusat, DKI Jakarta, Indonesia', city: 'Jakarta Pusat', precision: 'ADMINISTRATIVE_CENTER_PROXY'},
  {label: 'Jakarta Selatan (proxy wilayah)', query: 'Jakarta Selatan, DKI Jakarta, Indonesia', city: 'Jakarta Selatan', precision: 'ADMINISTRATIVE_CENTER_PROXY'},
  {label: 'Jakarta Timur (proxy wilayah)', query: 'Jakarta Timur, DKI Jakarta, Indonesia', city: 'Jakarta Timur', precision: 'ADMINISTRATIVE_CENTER_PROXY'},
  {label: 'Jakarta Utara (proxy wilayah)', query: 'Jakarta Utara, DKI Jakarta, Indonesia', city: 'Jakarta Utara', precision: 'ADMINISTRATIVE_CENTER_PROXY'},
  {label: 'Kota Tangerang (proxy wilayah)', query: 'Kota Tangerang, Banten, Indonesia', city: 'Kota Tangerang', precision: 'ADMINISTRATIVE_CENTER_PROXY'},
  {label: 'Kota Tangerang Selatan (proxy wilayah)', query: 'Kota Tangerang Selatan, Banten, Indonesia', city: 'Kota Tangerang Selatan', precision: 'ADMINISTRATIVE_CENTER_PROXY'},
  {label: 'Kota Bekasi (proxy wilayah)', query: 'Kota Bekasi, Jawa Barat, Indonesia', city: 'Kota Bekasi', precision: 'ADMINISTRATIVE_CENTER_PROXY'},
  {label: 'Kota Depok (proxy wilayah)', query: 'Kota Depok, Jawa Barat, Indonesia', city: 'Kota Depok', precision: 'ADMINISTRATIVE_CENTER_PROXY'},
  {label: 'Kota Bogor (proxy wilayah)', query: 'Kota Bogor, Jawa Barat, Indonesia', city: 'Kota Bogor', precision: 'ADMINISTRATIVE_CENTER_PROXY'},
]

const GENERIC_ORIGIN_PATTERN = /^(?:rumah|kos|kost|kontrakan|apartemen|domisili|asal|tempat tinggal|di rumah|-|n\/a|tidak tahu|tidak diisi|kosong)?$/

export function hasCompleteTotalDistance(result) {
  if (!result || !['OK', 'ESTIMATED', 'SIMULATED'].includes(result.status)) return false
  if (result.auditStatus === 'PARTIAL_ESTIMATE' || result.auditStatus === 'UNVERIFIED_SERVICE' || result.auditStatus === 'MISSING_ORIGIN') return false
  return Number.isFinite(result.meters) && result.meters >= 0
}

export function isSimulatedResult(result) {
  return Boolean(result && (result.status === 'SIMULATED' || result.source === 'SIMULASI'))
}

export function isLiveResult(result) {
  return Boolean(result && !isSimulatedResult(result) && result.source && result.source !== 'preview_proxy' && result.status !== 'ERROR')
}

export function originGroupKey(row) {
  const query = normalize(row?.query || '')
  const city = normalize(row?.city || '')
  if (!query && !city) return ''
  return `${query}|${city}`
}

export function measuredPartialMeters(result) {
  if (Number.isFinite(result?.partialMeters)) return result.partialMeters
  const legs = (result?.legs || []).filter(leg => leg && leg.verifiedOperator !== false && Number.isFinite(leg.meters))
  return legs.length ? legs.reduce((sum, leg) => sum + leg.meters, 0) : null
}

export function hasEmptyTransferWalk(result) {
  const legs = result?.legs || []
  if (!legs.length) return false
  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i]
    if (leg?.mode !== 'WALK') continue
    const prevTransit = legs.slice(0, i).some(item => TRANSIT[item?.mode])
    const nextTransit = legs.slice(i + 1).some(item => TRANSIT[item?.mode])
    if (prevTransit && nextTransit && (!Number.isFinite(leg.meters) || leg.transferTimingConflict)) {
      return true
    }
  }
  return Boolean(result?.missingSegments?.some(note => /transfer|jalan kaki transfer/i.test(note)))
}

export function allDisplayedLegsMeasured(result) {
  const legs = result?.legs || []
  return legs.length > 0 && legs.every(leg => Number.isFinite(leg?.meters))
}

function cellValue(row, headers, ...names) {
  if (!Array.isArray(headers) || !Array.isArray(row?.cells)) return ''
  const normHeaders = headers.map(h => normalize(h).replace(/[\s-]+/g, '_'))
  for (const name of names) {
    const idx = normHeaders.indexOf(name)
    if (idx >= 0 && String(row.cells[idx] ?? '').trim() !== '') {
      return String(row.cells[idx]).trim()
    }
  }
  return ''
}

export function getOriginCandidates(row, headers = []) {
  const rawAsal = cellValue(row, headers, 'asal_asli_responden', 'lokasi_asal_mentah', 'alamat_asal')
  const rawCity = row?.city || cellValue(row, headers, 'asal_kota_kabupaten_teridentifikasi')
  const rawText = normalize(row?.query || rawAsal || rawCity)

  if (AMBIGUOUS_REGENCY_CANDIDATES[rawText]) {
    return {
      reason: `Nama wilayah "${row?.query || rawAsal || rawCity}" dapat merujuk ke Kota maupun Kabupaten. Pilih kandidat wilayah yang sesuai.`,
      candidates: AMBIGUOUS_REGENCY_CANDIDATES[rawText],
    }
  }
  // Check bare city/regency token inside short text (e.g. "Rumah di Bogor", "Bekasi, Jawa Barat")
  for (const [token, list] of Object.entries(AMBIGUOUS_REGENCY_CANDIDATES)) {
    const barePattern = new RegExp(`^(?:rumah\\s+(?:di\\s+)?)?${token}(?:,?\\s*(?:jawa barat|banten|indonesia))?$`)
    if (barePattern.test(rawText) && !/\b(?:kota|kabupaten|kecamatan|kelurahan)\b/.test(rawText)) {
      return {
        reason: `Informasi asal "${row?.query || rawAsal || rawCity}" belum membedakan Kota atau Kabupaten. Pilih kandidat wilayah yang sesuai.`,
        candidates: list,
      }
    }
  }
  if (GENERIC_ORIGIN_PATTERN.test(rawText) || !rawText) {
    return {
      reason: `Informasi asal hanya "${rawAsal || row?.query || 'kosong'}" sehingga perlu konfirmasi wilayah atau koordinat asal sebelum dihitung.`,
      candidates: GENERIC_HOME_CANDIDATES,
    }
  }
  return {
    reason: 'Titik asal perlu konfirmasi wilayah atau koordinat sebelum dihitung ulang.',
    candidates: GENERIC_HOME_CANDIDATES,
  }
}

export function isAmbiguousUnconfirmedOrigin(row, headers = [], lookup = {}, resolvedOrigins = {}, originOverrides = {}) {
  if (!row) return false
  if (originOverrides?.[row.key]) return false
  const point = row.point || lookup?.[normalize(row.query)] || resolvedOrigins?.[originGroupKey(row)]?.point
  if (point) return false

  const rawAsal = cellValue(row, headers, 'asal_asli_responden', 'lokasi_asal_mentah', 'alamat_asal')
  const candidateText = normalize(row.query || rawAsal)
  if (!candidateText || GENERIC_ORIGIN_PATTERN.test(candidateText)) return true
  if (AMBIGUOUS_REGENCY_CANDIDATES[candidateText]) return true
  for (const token of Object.keys(AMBIGUOUS_REGENCY_CANDIDATES)) {
    const barePattern = new RegExp(`^(?:rumah\\s+(?:di\\s+)?)?${token}(?:,?\\s*(?:jawa barat|banten|indonesia))?$`)
    if (barePattern.test(candidateText) && !/\b(?:kota|kabupaten|kecamatan|kelurahan)\b/.test(candidateText)) {
      return true
    }
  }
  return false
}

export function applyOriginOverride(row, override) {
  if (!override) return row
  const point = readPoint(override.lat ?? override.point?.lat, override.lon ?? override.point?.lon)
  return {
    ...row,
    query: override.query || row.query,
    city: override.city || row.city,
    point: point || row.point || null,
    precision: override.precision || (point ? 'ADMINISTRATIVE_CENTER_PROXY' : 'ADMINISTRATIVE_CENTER_PROXY'),
    originStatus: 'USER_CONFIRMED_PROXY',
    originAssumption: override.note || `Titik asal dikonfirmasi pengguna (${override.label || override.query || 'koordinat manual'}) — Estimasi berbasis proxy.`,
    originConfirmed: true,
  }
}

function operatorMatchesSurvey(observed, expected) {
  if (observed === expected) return true
  if (expected === 'LRT' && (observed === 'LRTJ' || observed === 'LRTJB' || observed === 'LRT')) return true
  if ((expected === 'LRTJ' || expected === 'LRTJB') && observed === 'LRT') return true
  return false
}

function sequenceContainsOrdered(observed, expected) {
  let cursor = 0
  for (const mode of observed) {
    if (cursor < expected.length && operatorMatchesSurvey(mode, expected[cursor])) {
      cursor += 1
    }
  }
  return cursor === expected.length
}

export function reconcilePartialRoute(row, result) {
  if (!row || !result) return {complete: false, partialMeters: null, missingSegments: ['Belum ada hasil rute.']}
  const legs = Array.isArray(result.legs) ? result.legs : []
  const partialMeters = measuredPartialMeters(result)
  const missing = []

  if (!legs.length) {
    return {
      complete: false,
      partialMeters: null,
      missingSegments: ['Belum ada segmen rute yang terukur.'],
    }
  }

  // 1. Check all legs have finite meters and verified operators
  const unmeasured = legs.filter(leg => !Number.isFinite(leg.meters))
  if (unmeasured.length) {
    for (const leg of unmeasured) {
      missing.push(`Segmen ${MODES[leg.mode] || leg.mode}${leg.from && leg.to ? ` (${leg.from} → ${leg.to})` : ''} belum memiliki jarak jaringan.`)
    }
  }
  const unverifiedLegs = legs.filter(leg => leg.verifiedOperator === false)
  if (unverifiedLegs.length) {
    missing.push(`Operator segmen belum sesuai survei (${unverifiedLegs.map(l => MODES[l.mode] || l.mode).join(', ')}).`)
  }
  if (legs.some(leg => leg.transferTimingConflict)) {
    missing.push('Durasi jalan kaki transfer melewati jadwal keberangkatan sambungan.')
  }

  // 2. Compare survey mode plan & sequence against observed legs
  const plan = analyzeModePlan(row.modeText, row.modes)
  const observedTransit = []
  for (const leg of legs) {
    if (TRANSIT[leg.mode] && observedTransit.at(-1) !== leg.mode) {
      observedTransit.push(leg.mode)
    }
  }
  if (plan.transitSequence.length && !sequenceContainsOrdered(observedTransit, plan.transitSequence)) {
    const absent = plan.transitSequence.filter(exp => !observedTransit.some(obs => operatorMatchesSurvey(obs, exp)))
    if (absent.length) {
      missing.push(`Segmen transit survei yang belum ditemukan: ${absent.map(m => MODES[m] || m).join(' → ')}.`)
    } else {
      missing.push(`Urutan transit ditemukan (${observedTransit.map(m => MODES[m] || m).join(' → ')}) berbeda dari urutan survei (${plan.transitSequence.map(m => MODES[m] || m).join(' → ')}).`)
    }
  }

  // Check initial feeder (road or composite angkot)
  const firstStep = plan.parsed.find(step => step.code !== 'WALK')
  if (firstStep && ROAD[firstStep.code] && plan.transitSequence.length) {
    const hasInitialRoad = legs.some((leg, idx) => leg.mode === firstStep.code && idx < legs.findIndex(l => TRANSIT[l.mode]))
    if (!hasInitialRoad) {
      missing.push(`Segmen akses awal ${MODES[firstStep.code] || firstStep.code} ke stasiun/halte naik belum tersambung.`)
    }
  }
  if (plan.hasCompositeFeeder || plan.hasUnknownFeeder || plan.initialSteps.some(s => s.code === 'ANGKOT')) {
    if (!observedTransit.includes('ANGKOT')) {
      const feederLabel = plan.parsed.find(s => s.isComposite || s.code === 'ANGKOT' || s.code === null)?.raw || 'Feeder pendukung'
      missing.push(`Segmen feeder (${feederLabel}) tidak terverifikasi di feed transit Google.`)
    }
  }

  // Check trailing road mode if reported
  const trailingRoad = plan.trailingSteps.filter(step => ROAD[step.code])
  if (trailingRoad.length) {
    const lastTransitIdx = legs.findLastIndex(l => TRANSIT[l.mode])
    for (const step of trailingRoad) {
      const hasTrailing = legs.slice(lastTransitIdx + 1).some(l => l.mode === step.code && Number.isFinite(l.meters))
      if (!hasTrailing) {
        missing.push(`Segmen akses akhir ${MODES[step.code] || step.code} setelah turun transit belum terverifikasi.`)
      }
    }
  }

  // Check explicit UNVERIFIED/MISSING segment states from provider
  for (const state of result.segmentStates || []) {
    if ((state.status === 'UNVERIFIED' || state.status === 'MISSING') && !missing.some(m => m.includes(state.label))) {
      missing.push(`${state.label}: ${state.distanceSource || 'belum terverifikasi'}.`)
    }
  }

  // Keep unique missing notes
  const uniqueMissing = [...new Set(missing)]
  if (uniqueMissing.length) {
    return {
      complete: false,
      partialMeters,
      missingSegments: uniqueMissing,
    }
  }

  // Complete & connected! Sum verified distances
  const totalMeters = legs.reduce((sum, leg) => sum + leg.meters, 0)
  return {
    complete: true,
    totalMeters,
    partialMeters: totalMeters,
    missingSegments: [],
    reconciledResult: {
      ...result,
      status: result.proxyEstimated ? 'ESTIMATED' : 'OK',
      auditStatus: 'COMPLETE_ESTIMATE',
      auditStatusLabel: 'Estimasi lengkap',
      meters: totalMeters,
      partialMeters: undefined,
      missingSegments: undefined,
      distanceSource: result.distanceSource?.includes('parsial')
        ? 'Google Routes API (terverifikasi lengkap setelah audit sambungan)'
        : (result.distanceSource || 'Google Routes API'),
      reason: [
        result.proxyEstimated ? 'Estimasi berbasis proxy.' : '',
        'Seluruh segmen survei (akses, transit, transfer, dan akses akhir) terverifikasi tersambung sehingga jarak total dijumlahkan.',
      ].filter(Boolean).join(' '),
      recoveryNote: 'Segmen lengkap dan tersambung; jarak total dijumlahkan dari seluruh segmen terukur.',
    },
  }
}

export const PATHWAY_LABELS = {
  PRESERVED_TOTAL: 'Sudah punya jarak total',
  EXCLUDED: 'Dikecualikan',
  TRANSFER_WALK_GAP: 'Jalan kaki transfer kosong',
  ORIGIN_LOOKUP: 'Koordinat asal dari nama/alamat',
  PARTIAL_ALL_MEASURED: 'Parsial · semua segmen berangka',
  UNVERIFIED_SERVICE: 'Layanan belum terverifikasi',
  UNRECORDED_RECOVERABLE: 'Belum tercatat · siap dihitung',
  NEEDS_ORIGIN_CONFIRMATION: 'Butuh konfirmasi titik asal',
}

export function classifyRecoveryPathway(row, result, check, context = {}) {
  const {headers = [], lookup = {}, resolvedOrigins = {}, originOverrides = {}} = context
  if (check?.status === 'EXCLUDED') {
    return {pathway: 'EXCLUDED', recoverable: false, reason: 'Baris dummy dikecualikan.'}
  }
  if (hasCompleteTotalDistance(result)) {
    return {pathway: 'PRESERVED_TOTAL', recoverable: false, reason: 'Jarak total sudah tersedia dan dipertahankan.'}
  }

  // 1. Transfer walk missing or timing conflict
  if (result && result.status !== 'ERROR' && hasEmptyTransferWalk(result)) {
    return {
      pathway: 'TRANSFER_WALK_GAP',
      recoverable: true,
      reason: 'Segmen jalan kaki transfer belum memiliki jarak atau melewati jadwal sambungan.',
    }
  }

  // 2. Partial route where every displayed leg already has finite meters
  if (result && result.status !== 'ERROR' && result.auditStatus === 'PARTIAL_ESTIMATE' && allDisplayedLegsMeasured(result)) {
    return {
      pathway: 'PARTIAL_ALL_MEASURED',
      recoverable: true,
      reason: 'Semua segmen tampilan sudah berangka; perlu verifikasi kecocokan moda, urutan, dan sambungan.',
    }
  }

  // 3. Unverified service (alternative search & operator/corridor matching)
  if (result && result.status !== 'ERROR' && result.auditStatus === 'UNVERIFIED_SERVICE') {
    return {
      pathway: 'UNVERIFIED_SERVICE',
      recoverable: true,
      reason: 'Layanan/operator utama belum terverifikasi; perlu uji alternatif dan pencatatan kandidat alternatif.',
    }
  }

  // 4. Origin confirmation vs origin lookup vs unrecorded recoverable
  const needsConfirm = isAmbiguousUnconfirmedOrigin(row, headers, lookup, resolvedOrigins, originOverrides)
  if (needsConfirm) {
    const {reason, candidates} = getOriginCandidates(row, headers)
    return {
      pathway: 'NEEDS_ORIGIN_CONFIRMATION',
      recoverable: false,
      reason,
      originCandidates: candidates,
    }
  }

  const hasSavedCoord = Boolean(row.point || lookup?.[normalize(row.query)] || resolvedOrigins?.[originGroupKey(row)]?.point)
  const isMissingOriginResult = result?.auditStatus === 'MISSING_ORIGIN' || check?.auditStatus === 'MISSING_ORIGIN'
  if (!hasSavedCoord && row.query && (isMissingOriginResult || !result || result.status === 'ERROR')) {
    if (isMissingOriginResult) {
      return {
        pathway: 'ORIGIN_LOOKUP',
        recoverable: true,
        queryGroup: originGroupKey(row),
        reason: 'Nama asal/alamat tersedia tetapi koordinat belum terselesaikan; akan dicari lewat kamus, Geocoding, Places Text Search, atau proxy wilayah.',
      }
    }
  }

  // 5. Unrecorded or failed rows that now have a valid or recoverable origin/mode
  if (check?.status === 'READY' || originOverrides?.[row.key] || hasSavedCoord || (row.query && !needsConfirm)) {
    const plan = analyzeModePlan(row.modeText, row.modes)
    if (!plan.primaryMode) {
      return {
        pathway: 'UNVERIFIED_SERVICE',
        recoverable: false,
        reason: `Moda utama tidak dapat dikenali (${row.modeText || 'kosong'}).`,
      }
    }
    return {
      pathway: 'UNRECORDED_RECOVERABLE',
      recoverable: true,
      queryGroup: originGroupKey(row),
      reason: 'Belum memiliki hasil total tercatat dan siap dihitung ulang.',
    }
  }

  return {
    pathway: 'NEEDS_ORIGIN_CONFIRMATION',
    recoverable: false,
    ...getOriginCandidates(row, headers),
  }
}

export function buildRecoveryPlan(rows, results, checks, context = {}) {
  const byRow = {}
  const counts = {
    totalRows: rows.length,
    withTotal: 0,
    withoutTotal: 0,
    excluded: 0,
    recoverable: 0,
    TRANSFER_WALK_GAP: 0,
    ORIGIN_LOOKUP: 0,
    PARTIAL_ALL_MEASURED: 0,
    UNVERIFIED_SERVICE: 0,
    UNRECORDED_RECOVERABLE: 0,
    NEEDS_ORIGIN_CONFIRMATION: 0,
  }
  const uniqueOriginGroups = new Set()
  const queue = []

  for (const row of rows) {
    const info = classifyRecoveryPathway(row, results[row.key], checks[row.key], context)
    byRow[row.key] = info
    if (info.pathway === 'EXCLUDED') {
      counts.excluded += 1
    } else if (info.pathway === 'PRESERVED_TOTAL') {
      counts.withTotal += 1
    } else {
      counts.withoutTotal += 1
      counts[info.pathway] = (counts[info.pathway] || 0) + 1
      if (info.pathway === 'ORIGIN_LOOKUP' && info.queryGroup) {
        uniqueOriginGroups.add(info.queryGroup)
      }
      if (info.recoverable) {
        counts.recoverable += 1
        queue.push({row, info})
      }
    }
  }

  return {
    byRow,
    counts,
    uniqueOriginQueryCount: uniqueOriginGroups.size,
    queue,
  }
}

export function summarizeRecoveryRecap(rows, results, baseline = {}, checks = {}, context = {}) {
  const recap = {
    preservedOld: 0,
    newTotalDistances: 0,
    stillPartial: 0,
    alternativeCandidates: 0,
    needsOriginConfirmation: 0,
    excluded: 0,
    liveTotal: 0,
    simulatedTotal: 0,
    liveNew: 0,
    simulatedNew: 0,
  }

  for (const row of rows) {
    const check = checks[row.key]
    if (check?.status === 'EXCLUDED') {
      recap.excluded += 1
      continue
    }
    const prev = baseline?.[row.key]
    const curr = results?.[row.key]
    const hadTotal = hasCompleteTotalDistance(prev)
    const hasTotal = hasCompleteTotalDistance(curr)

    if (hadTotal && hasTotal) {
      recap.preservedOld += 1
    } else if (!hadTotal && hasTotal) {
      recap.newTotalDistances += 1
      if (isSimulatedResult(curr)) recap.simulatedNew += 1
      else recap.liveNew += 1
    }

    if (hasTotal) {
      if (isSimulatedResult(curr)) recap.simulatedTotal += 1
      else recap.liveTotal += 1
      continue
    }

    const info = classifyRecoveryPathway(row, curr, check, context)
    if (info.pathway === 'NEEDS_ORIGIN_CONFIRMATION') {
      recap.needsOriginConfirmation += 1
    } else if (curr?.auditStatus === 'PARTIAL_ESTIMATE' || info.pathway === 'PARTIAL_ALL_MEASURED' || info.pathway === 'TRANSFER_WALK_GAP') {
      recap.stillPartial += 1
    }
    if (Number.isFinite(curr?.observedCandidateMeters)) {
      recap.alternativeCandidates += 1
    }
  }
  return recap
}

export function pickPriorityTestRows(rows) {
  const index = new Map(rows.map(row => [normalize(row.id), row]))
  return PRIORITY_TEST_IDS.map(id => index.get(normalize(id))).filter(Boolean)
}
