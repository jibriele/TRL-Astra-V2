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

export function retryNeeded(result) {
  return !result || ['REVIEW','ERROR'].includes(result.status) || !Number.isFinite(result.meters)
}

export function preferRetry(previous, next) {
  if (!previous || previous.status === 'ERROR') return next
  const score = value => {
    if (Number.isFinite(value.meters) && ['OK','ESTIMATED','SIMULATED'].includes(value.status)) return 3
    if ((value.auditStatus === 'PARTIAL_ESTIMATE' || value.auditStatus === 'COMPLETE_ESTIMATE') &&
      value.legs?.some(leg => Number.isFinite(leg.meters) && leg.verifiedOperator !== false)) return 2
    if (Number.isFinite(value.observedCandidateMeters)) return 1
    return 0
  }
  return score(next) >= score(previous) && next.status !== 'ERROR'
    ? next
    : {...previous, retryReason:next.reason || 'Percobaan ulang belum memperbaiki hasil.'}
}
