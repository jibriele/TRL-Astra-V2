import {readPoint, statusLabels} from './domain.mjs'

export function readSessionBackup(value) {
  const {dataset, results, scenario} = value || {}
  if (!Array.isArray(dataset?.headers) || !Array.isArray(dataset?.rows) ||
    !dataset.rows.length || dataset.rows.length > 20000 || !results || typeof results !== 'object' || Array.isArray(results)) {
    throw new Error('JSON tidak memuat dataset dan hasil sesi TRL-Astra.')
  }
  const point = readPoint(scenario?.lat, scenario?.lon)
  const departure = `${scenario?.date}T${scenario?.time}:00+07:00`
  if (!point || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\+07:00$/.test(departure) || !Number.isFinite(Date.parse(departure))) {
    throw new Error('Tanggal, jam, atau tujuan pada backup tidak valid.')
  }
  const keys = new Set()
  for (const row of dataset.rows) {
    if (!Number.isInteger(row?.key) || keys.has(String(row.key)) || !Array.isArray(row.cells) ||
      !Array.isArray(row.modes) || typeof row.modeText !== 'string') {
      throw new Error('Baris sumber pada backup tidak valid atau duplikat.')
    }
    keys.add(String(row.key))
  }
  for (const [key,result] of Object.entries(results)) {
    if (!keys.has(key) || !Object.hasOwn(statusLabels,result?.status) ||
      (result.legs != null && (!Array.isArray(result.legs) || result.legs.some(leg => !leg || typeof leg !== 'object')))) {
      throw new Error('Hasil pada backup tidak cocok dengan baris sumber.')
    }
  }
  return {...value, scenario:{...scenario, ...point, demo:scenario.demo === true}}
}

export function failedFromLrtMappingBug(row, result) {
  if (!result) return false
  const hasLrt = Array.isArray(row?.modes) && row.modes.some(mode => ['LRT', 'LRTJ', 'LRTJB'].includes(mode))
  const text = [result.reason, result.googleMessage].filter(Boolean).join(' ')
  if (result.code === 'GOOGLE_REQUEST_MAPPING') return true
  if (result.status === 'ERROR' && (result.upstreamStatus === 400 || /HTTP 400|INVALID_ARGUMENT|\bTRAM\b|allowed_travel_modes/i.test(text))) {
    return true
  }
  if (hasLrt && result.status === 'REVIEW' && /HTTP 400|INVALID_ARGUMENT|\bTRAM\b|allowed_travel_modes/i.test(text)) {
    return true
  }
  return false
}

export function isReusableBatchResult(row, result) {
  if (!result || result.status === 'ERROR') return false
  if (failedFromLrtMappingBug(row, result)) return false
  return true
}

export function retryNeeded(result) {
  return !result || ['REVIEW','ERROR'].includes(result.status) || !Number.isFinite(result.meters)
}

export function createSessionBackup({dataset, results, scenario, filename, progress, originOverrides = {}, exportedAt = new Date().toISOString()}) {
  return {
    version: 'trl-astra-session-v2',
    exportedAt,
    filename: filename || dataset?.sheet || 'session-backup.xlsx',
    scenario: {
      date: scenario.date,
      time: scenario.time,
      lat: String(scenario.lat),
      lon: String(scenario.lon),
      demo: Boolean(scenario.demo),
    },
    dataset: {
      sheet: dataset.sheet,
      headers: dataset.headers,
      rows: dataset.rows,
    },
    results,
    ...(progress ? {progress} : {}),
    ...(originOverrides && Object.keys(originOverrides).length ? {originOverrides} : {}),
  }
}

export function preferRetry(previous, next, row = null) {
  if (!previous || previous.status === 'ERROR' || failedFromLrtMappingBug(row, previous)) return next
  const score = value => {
    if (Number.isFinite(value.meters) && ['OK','ESTIMATED','SIMULATED'].includes(value.status) &&
      value.auditStatus !== 'PARTIAL_ESTIMATE' && value.auditStatus !== 'UNVERIFIED_SERVICE') return 4
    if ((value.auditStatus === 'PARTIAL_ESTIMATE' || value.auditStatus === 'COMPLETE_ESTIMATE') &&
      value.legs?.some(leg => Number.isFinite(leg.meters) && leg.verifiedOperator !== false)) return 2
    if (Number.isFinite(value.observedCandidateMeters)) return 1
    return 0
  }
  const prevScore = score(previous)
  const nextScore = score(next)
  // Always preserve an existing valid total distance!
  if (prevScore === 4) {
    return nextScore === 4 ? previous : {...previous, retryReason: 'Jarak total lama dipertahankan.'}
  }
  return nextScore >= prevScore && next.status !== 'ERROR'
    ? next
    : {...previous, retryReason: next.reason || 'Percobaan ulang belum memperbaiki hasil.'}
}
