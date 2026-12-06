import {test} from 'node:test'
import assert from 'node:assert/strict'
import {
  applyOriginOverride,
  buildRecoveryPlan,
  classifyRecoveryPathway,
  getOriginCandidates,
  hasCompleteTotalDistance,
  originGroupKey,
  pickPriorityTestRows,
  reconcilePartialRoute,
  summarizeRecoveryRecap,
} from '../src/recovery.mjs'
import {createSessionBackup, preferRetry, readSessionBackup} from '../src/session.mjs'

test('classifyRecoveryPathway routes all 6 missing-distance causes and preserves existing totals', () => {
  const headers = ['Asal_Asli_Responden', 'Asal_Kota_Kabupaten_Teridentifikasi', 'Asal_Kecamatan_Teridentifikasi']
  const rows = [
    {key: 1, id: 'M-001', query: 'Grogol, Jakarta Barat', city: 'Jakarta Barat', modeText: 'Mobil', modes: ['CAR'], cells: ['Grogol', 'Jakarta Barat', 'Grogol Petamburan']},
    {key: 19, id: 'M-019', query: 'Depok', city: 'Kota Depok', modeText: 'KRL Commuter Line → TransJakarta (Busway)', modes: ['KRL', 'TJ'], cells: ['Depok', 'Kota Depok', 'Beji']},
    {key: 37, id: 'M-037', query: 'Cikupa, Kabupaten Tangerang', city: 'Kabupaten Tangerang', modeText: 'Sepeda Motor', modes: ['MOTOR'], cells: ['Cikupa', 'Kabupaten Tangerang', 'Cikupa']},
    {key: 35, id: 'M-035', query: 'Cikupa, Kabupaten Tangerang', city: 'Kabupaten Tangerang', modeText: 'Sepeda Motor → KRL Commuter Line', modes: ['MOTOR', 'KRL'], cells: ['Cikupa', 'Kabupaten Tangerang', 'Cikupa']},
    {key: 31, id: 'M-031', query: 'Bekasi Timur', city: 'Kota Bekasi', modeText: 'KRL Commuter Line → TransJakarta (Busway)', modes: ['KRL', 'TJ'], cells: ['Bekasi Timur', 'Kota Bekasi', 'Bekasi Timur']},
    {key: 44, id: 'M-044', query: 'Cipinang', city: 'Jakarta Timur', modeText: 'TransJakarta (Busway)', modes: ['TJ'], cells: ['Cipinang', 'Jakarta Timur', 'Pulo Gadung']},
    {key: 39, id: 'M-039', query: 'Bogor', city: '', modeText: 'KRL Commuter Line', modes: ['KRL'], cells: ['Bogor', '', '']},
    {key: 99, id: 'M-099', query: 'DUMMY', city: '', modeText: 'Mobil', modes: ['CAR'], cells: ['', '', '']},
  ]
  const results = {
    1: {status: 'OK', source: 'Google Maps', auditStatus: 'COMPLETE_ESTIMATE', meters: 8400, legs: [{mode: 'CAR', meters: 8400}]},
    19: {
      status: 'REVIEW',
      source: 'Google Maps',
      auditStatus: 'PARTIAL_ESTIMATE',
      meters: null,
      legs: [
        {mode: 'KRL', meters: 20000, verifiedOperator: true},
        {mode: 'WALK', meters: null},
        {mode: 'TJ', meters: 3400, verifiedOperator: true},
      ],
    },
    37: {status: 'REVIEW', auditStatus: 'MISSING_ORIGIN', meters: null},
    35: {status: 'REVIEW', auditStatus: 'MISSING_ORIGIN', meters: null},
    31: {
      status: 'REVIEW',
      source: 'Google Maps',
      auditStatus: 'PARTIAL_ESTIMATE',
      meters: null,
      legs: [
        {mode: 'KRL', meters: 19000, verifiedOperator: true},
        {mode: 'WALK', meters: 250},
        {mode: 'TJ', meters: 4100, verifiedOperator: true},
        {mode: 'WALK', meters: 350},
      ],
    },
    44: {
      status: 'REVIEW',
      source: 'Google Maps',
      auditStatus: 'UNVERIFIED_SERVICE',
      meters: null,
      observedCandidateMeters: 10540,
      observedCandidateOperators: ['Mayasari Bakti'],
    },
  }
  const checks = {
    1: {status: 'READY'},
    19: {status: 'READY'},
    37: {status: 'REVIEW', auditStatus: 'MISSING_ORIGIN'},
    35: {status: 'REVIEW', auditStatus: 'MISSING_ORIGIN'},
    31: {status: 'READY'},
    44: {status: 'READY'},
    39: {status: 'REVIEW', auditStatus: 'MISSING_ORIGIN'},
    99: {status: 'EXCLUDED'},
  }

  const plan = buildRecoveryPlan(rows, results, checks, {headers})
  assert.equal(plan.counts.totalRows, 8)
  assert.equal(plan.counts.withTotal, 1)
  assert.equal(plan.counts.withoutTotal, 6)
  assert.equal(plan.counts.excluded, 1)
  assert.equal(plan.byRow[1].pathway, 'PRESERVED_TOTAL')
  assert.equal(plan.byRow[19].pathway, 'TRANSFER_WALK_GAP')
  assert.equal(plan.byRow[37].pathway, 'ORIGIN_LOOKUP')
  assert.equal(plan.byRow[35].pathway, 'ORIGIN_LOOKUP')
  assert.equal(plan.uniqueOriginQueryCount, 1) // M-037 & M-035 share identical query & region
  assert.equal(originGroupKey(rows[2]), originGroupKey(rows[3]))
  assert.equal(plan.byRow[31].pathway, 'PARTIAL_ALL_MEASURED')
  assert.equal(plan.byRow[44].pathway, 'UNVERIFIED_SERVICE')
  assert.equal(plan.byRow[39].pathway, 'NEEDS_ORIGIN_CONFIRMATION')
  assert.equal(plan.byRow[39].recoverable, false)
  assert.equal(plan.counts.recoverable, 5)
  assert.equal(plan.queue.some(item => item.row.id === 'M-001'), false)

  // Priority target test picker returns exact target order
  const picked = pickPriorityTestRows(rows)
  assert.deepEqual(picked.map(r => r.id), ['M-019', 'M-037', 'M-035', 'M-031', 'M-039'])
})

test('reconcilePartialRoute sums verified connected routes (M-031) and lists missing segments when incomplete', () => {
  const m031Complete = {id: 'M-031', modeText: 'KRL Commuter Line → TransJakarta (Busway)', modes: ['KRL', 'TJ']}
  const partialCompleteResult = {
    status: 'REVIEW',
    source: 'Google Maps',
    auditStatus: 'PARTIAL_ESTIMATE',
    meters: null,
    proxyEstimated: true,
    legs: [
      {mode: 'WALK', meters: 300},
      {mode: 'KRL', meters: 19200, verifiedOperator: true},
      {mode: 'WALK', meters: 220},
      {mode: 'TJ', meters: 4100, verifiedOperator: true},
      {mode: 'WALK', meters: 480},
    ],
  }
  const ok = reconcilePartialRoute(m031Complete, partialCompleteResult)
  assert.equal(ok.complete, true)
  assert.equal(ok.totalMeters, 24300)
  assert.equal(ok.reconciledResult.auditStatus, 'COMPLETE_ESTIMATE')
  assert.equal(ok.reconciledResult.status, 'ESTIMATED')
  assert.equal(hasCompleteTotalDistance(ok.reconciledResult), true)

  // Incomplete case: respondent reported Motor -> KRL -> TJ, but Motor access & TJ egress are missing
  const m031Missing = {id: 'M-031', modeText: 'Sepeda Motor → KRL Commuter Line → TransJakarta (Busway)', modes: ['MOTOR', 'KRL', 'TJ']}
  const partialMissingResult = {
    status: 'REVIEW',
    source: 'Google Maps',
    auditStatus: 'PARTIAL_ESTIMATE',
    meters: null,
    legs: [
      {mode: 'KRL', meters: 19200, verifiedOperator: true},
      {mode: 'WALK', meters: 480},
    ],
  }
  const incomplete = reconcilePartialRoute(m031Missing, partialMissingResult)
  assert.equal(incomplete.complete, false)
  assert.equal(incomplete.partialMeters, 19680)
  assert.ok(incomplete.missingSegments.some(note => /Transjakarta/i.test(note)))
  assert.ok(incomplete.missingSegments.some(note => /Motor/i.test(note)))
})

test('ambiguous origins (Rumah, Bogor, Tangerang, Bekasi) produce candidates and join queue once confirmed', () => {
  const headers = ['Asal_Asli_Responden']
  const m039 = {key: 39, id: 'M-039', query: 'Bogor', city: '', modeText: 'KRL Commuter Line', modes: ['KRL'], cells: ['Bogor']}
  const candInfo = getOriginCandidates(m039, headers)
  assert.equal(candInfo.candidates.length, 2)
  assert.match(candInfo.candidates[0].label, /Kota Bogor/)
  assert.match(candInfo.candidates[1].label, /Kabupaten Bogor/)

  const rumah = {key: 50, id: 'M-050', query: 'Rumah', city: '', modeText: 'Mobil', modes: ['CAR'], cells: ['Rumah']}
  const rumahInfo = getOriginCandidates(rumah, headers)
  assert.ok(rumahInfo.candidates.length >= 5)

  // Confirm M-039 as Kota Bogor -> immediately recoverable!
  const override = {
    label: 'Kota Bogor (proxy pusat kota)',
    query: 'Kota Bogor, Jawa Barat, Indonesia',
    city: 'Kota Bogor',
    precision: 'ADMINISTRATIVE_CENTER_PROXY',
  }
  const updated = applyOriginOverride(m039, override)
  assert.equal(updated.originConfirmed, true)
  assert.match(updated.originAssumption, /Estimasi berbasis proxy/)
  const afterInfo = classifyRecoveryPathway(updated, null, {status: 'READY'}, {headers, originOverrides: {39: override}})
  assert.equal(afterInfo.pathway, 'UNRECORDED_RECOVERABLE')
  assert.equal(afterInfo.recoverable, true)
})

test('summarizeRecoveryRecap preserves old totals and distinguishes live vs simulated results + session backup round-trip', () => {
  const rows = [
    {key: 1, id: 'M-001', query: 'Grogol', modeText: 'Mobil', modes: ['CAR'], cells: []},
    {key: 2, id: 'M-019', query: 'Depok', modeText: 'KRL → TJ', modes: ['KRL', 'TJ'], cells: []},
    {key: 3, id: 'M-031', query: 'Bekasi Timur', modeText: 'Angkot → TJ', modes: ['ANGKOT', 'TJ'], cells: []},
    {key: 4, id: 'M-044', query: 'Cipinang', modeText: 'TJ', modes: ['TJ'], cells: []},
    {key: 5, id: 'M-039', query: 'Bogor', modeText: 'KRL', modes: ['KRL'], cells: []},
    {key: 6, id: 'M-099', query: 'Simulasi', modeText: 'Motor', modes: ['MOTOR'], cells: []},
  ]
  const baseline = {
    1: {status: 'OK', source: 'Google Maps', auditStatus: 'COMPLETE_ESTIMATE', meters: 8000, legs: [{mode: 'CAR', meters: 8000}]},
  }
  const results = {
    1: preferRetry(baseline[1], {status: 'REVIEW', reason: 'Should not overwrite old total'}),
    2: {status: 'ESTIMATED', source: 'Google Maps', auditStatus: 'COMPLETE_ESTIMATE', meters: 24000, legs: [{mode: 'KRL', meters: 20000}, {mode: 'WALK', meters: 300}, {mode: 'TJ', meters: 3700}]},
    3: {status: 'REVIEW', source: 'Google Maps', auditStatus: 'PARTIAL_ESTIMATE', meters: null, partialMeters: 15000, legs: [{mode: 'TJ', meters: 15000}]},
    4: {status: 'REVIEW', source: 'Google Maps', auditStatus: 'UNVERIFIED_SERVICE', meters: null, observedCandidateMeters: 10540, observedCandidateOperators: ['Mayasari Bakti']},
    6: {status: 'SIMULATED', source: 'SIMULASI', auditStatus: 'COMPLETE_ESTIMATE', meters: 9100, legs: [{mode: 'MOTOR', meters: 9100}]},
  }
  const checks = {1: {status: 'READY'}, 2: {status: 'READY'}, 3: {status: 'READY'}, 4: {status: 'READY'}, 5: {status: 'REVIEW', auditStatus: 'MISSING_ORIGIN'}, 6: {status: 'READY'}}

  const recap = summarizeRecoveryRecap(rows, results, baseline, checks)
  assert.equal(recap.preservedOld, 1)
  assert.equal(recap.newTotalDistances, 2)
  assert.equal(recap.liveNew, 1)
  assert.equal(recap.simulatedNew, 1)
  assert.equal(recap.liveTotal, 2)
  assert.equal(recap.simulatedTotal, 1)
  assert.equal(recap.stillPartial, 1)
  assert.equal(recap.alternativeCandidates, 1)
  assert.equal(recap.needsOriginConfirmation, 1)

  // Session backup round-trip preserves originOverrides and results
  const backup = createSessionBackup({
    dataset: {sheet: 'INPUT_ENGINE', headers: ['Asal'], rows},
    results,
    scenario: {date: '2026-12-07', time: '07:30', lat: '-6.1675', lon: '106.79', demo: false},
    filename: 'backup.xlsx',
    originOverrides: {5: {query: 'Kota Bogor, Jawa Barat', city: 'Kota Bogor'}},
  })
  const restored = readSessionBackup(backup)
  assert.equal(restored.results[1].meters, 8000)
  assert.equal(restored.originOverrides[5].city, 'Kota Bogor')
})
