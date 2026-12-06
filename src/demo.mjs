import {readModes, ROAD, TRANSIT} from './domain.mjs'

const samples = [
  ['M-002', 'Kantor Bupati Tangerang', 'Sepeda Motor (BBM) → KRL Commuter Line', 'ADMINISTRATIVE_CENTER_PROXY'],
  ['SIM-001', 'Titik A', 'Sepeda Motor (BBM)', 'SIMULASI'],
  ['SIM-002', 'Titik B', 'KRL Commuter Line → TransJakarta (Busway)', 'SIMULASI'],
  ['SIM-003', 'Titik C', 'MRT Jakarta → TransJakarta (Busway)', 'SIMULASI'],
  ['SIM-004', 'Titik D', 'LRT Jakarta → KRL Commuter Line', 'SIMULASI'],
  ['SIM-005', 'Titik E', 'LRT Jabodebek → TransJakarta (Busway)', 'SIMULASI'],
  ['SIM-006', 'Titik F', 'Jalan Kaki', 'SIMULASI'],
  ['SIM-007', 'Titik G', 'Mobil (BBM)', 'SIMULASI'],
  ['SIM-008', 'Titik A', 'Sepeda Motor (BBM)', 'SIMULASI'],
  ['SIM-009', 'Titik H', 'Ride-hailing (jenis tidak dirinci)', 'DISTRICT_AREA'],
  ['SIM-010', '', 'KRL Commuter Line', 'DISTRICT_AREA'],
  ['SIM-011', 'Titik uji', 'Jalan Kaki', 'DISTRICT_AREA'],
]

export const m002Dataset = {
  sheet: 'KASUS_UJI_M002',
  fingerprint: 'case-m002-v1',
  headers: ['ID_Master', 'Asal_Query_Routing', 'Moda_Pergi_Terstandar_Urutan', 'Presisi_Asal'],
  rows: [{
    id: 'M-002',
    query: 'Kantor Bupati Tangerang',
    city: 'Kabupaten Tangerang',
    modeText: 'Sepeda Motor (BBM) → KRL Commuter Line',
    modes: readModes('Sepeda Motor (BBM) → KRL Commuter Line'),
    key: 2,
    cells: ['M-002', 'Kantor Bupati Tangerang', 'Sepeda Motor (BBM) → KRL Commuter Line', 'ADMINISTRATIVE_CENTER_PROXY'],
    point: null,
    boardingStation: '',
    boardingPoint: null,
    precision: 'ADMINISTRATIVE_CENTER_PROXY',
    originStatus: '',
    modeStatus: '',
    audit: '',
    networkProxy: false,
    serviceHint: '',
    requiresBrt: false,
    target: 'Universitas Trisakti Kampus A',
  }],
}

export const demoDataset = {
  sheet: 'DATA_SIMULASI',
  fingerprint: 'synthetic-v2',
  headers: ['ID_Master', 'Asal_Query_Routing', 'Moda_Pergi_Terstandar_Urutan'],
  rows: samples.map(([id, query, modeText, precision], index) => ({
    id, query, modeText, modes: readModes(modeText), key: index + 2, cells: [id, query, modeText],
    point: null, boardingStation: '', boardingPoint: null,
    city: id === 'M-002' ? 'Kabupaten Tangerang' : '',
    precision, originStatus: '', modeStatus: '',
    audit: id === 'SIM-011' ? 'DUMMY_TEST_EXCLUDE_FROM_ROUTING' : '', networkProxy: false, serviceHint: '', requiresBrt: false, target: '',
  })),
}

export function simulate(row, departure, destination = null) {
  const number = [...(row.query || row.id || 'sim')].reduce((total, character) => total + character.charCodeAt(0), 0)
  const nonWalk = row.modes.filter(mode => mode !== 'WALK')
  const isMultimodalRoadTransit = nonWalk.length >= 2 && ROAD[nonWalk[0]] && nonWalk.slice(1).every(mode => TRANSIT[mode])
  let cursor = Date.parse(departure)
  const began = cursor
  const base = [-6.26 + (number % 6) * 0.009, 106.56 + (number % 7) * 0.008]
  const finish = destination ? [destination.lat, destination.lon] : [-6.1675, 106.79]

  if (isMultimodalRoadTransit) {
    const roadMode = nonWalk[0]
    const primaryTransit = nonWalk[1]
    const boardingStation = row.boardingStation || 'Stasiun Simulasi Awal'
    const alightingStation = 'Stasiun Simulasi Akhir'
    const selectionMode = row.boardingStation ? 'RECORDED' : 'AUTO'
    const mid1 = [base[0] + (finish[0] - base[0]) * 0.22, base[1] + (finish[1] - base[1]) * 0.2]
    const mid2 = [base[0] + (finish[0] - base[0]) * 0.92, base[1] + (finish[1] - base[1]) * 0.94]

    const roadSeconds = 720 + (number % 420)
    const roadMeters = 4200 + (number * 19) % 3600
    const roadStart = cursor
    const roadEnd = roadStart + roadSeconds * 1000
    cursor = roadEnd

    const wait = 300 + (number % 4) * 60
    const transitSeconds = 2700 + (number % 900)
    const transitMeters = 26500 + (number * 53) % 9500
    const transitStart = cursor + wait * 1000
    const transitEnd = transitStart + transitSeconds * 1000
    cursor = transitEnd

    const walkSeconds = 660 + (number % 240)
    const walkMeters = 850 + (number * 13) % 450
    const walkStart = cursor
    const walkEnd = walkStart + walkSeconds * 1000
    cursor = walkEnd

    const totalMeters = roadMeters + transitMeters + walkMeters
    const legs = [
      {
        mode: roadMode, line: '', from: row.query || 'Titik proxy simulasi', to: boardingStation,
        start: roadStart, end: roadEnd, seconds: roadSeconds, wait: 0, meters: roadMeters,
        points: [base, mid1], basis: 'SIMULASI', timeBasis: 'SIMULASI',
      },
      {
        mode: primaryTransit, line: 'Commuter Line (Simulasi)', from: boardingStation, to: alightingStation,
        start: transitStart, end: transitEnd, seconds: transitSeconds, wait, meters: transitMeters,
        points: [mid1, mid2], basis: 'SIMULASI', timeBasis: 'SIMULASI',
      },
      {
        mode: 'WALK', line: '', from: alightingStation, to: 'Trisakti Kampus A',
        start: walkStart, end: walkEnd, seconds: walkSeconds, wait: 0, meters: walkMeters,
        points: [mid2, finish], basis: 'SIMULASI', timeBasis: 'SIMULASI',
      },
    ]

    return {
      status: 'SIMULATED',
      source: 'SIMULASI',
      version: 'synthetic-v2',
      candidates: 1,
      proxyEstimated: true,
      transfer: {
        selectionMode,
        boardingStation,
        alightingStation,
        checkedStations: [{name: boardingStation, roadMeters, outcome: 'SELECTED'}],
      },
      breakdown: {
        roadMode,
        roadMeters,
        transitMode: primaryTransit,
        transitMeters,
        walkMeters,
        totalMeters,
      },
      legs,
      seconds: (cursor - began) / 1000,
      wait,
      meters: totalMeters,
      reason: 'Simulasi sintetis multimoda berbasis proxy dengan titik transfer simulasi.',
    }
  }

  const count = row.modes.length
  const legs = row.modes.map((mode, index) => {
    const startPoint = base.map((value, axis) => value + (finish[axis] - value) * index / count)
    const endPoint = base.map((value, axis) => value + (finish[axis] - value) * (index + 1) / count)
    const seconds = 240 + ((number * 11 * (index + 1)) % 920)
    const wait = TRANSIT[mode] ? 180 + (number % 4) * 60 : 0
    const start = cursor + wait * 1000
    const end = start + seconds * 1000
    cursor = end
    return {mode, start, end, seconds, wait, meters: 1050 + ((number * 37 * (index + 1)) % 8800),
      from: index ? 'Simpul simulasi ' + index : 'Asal simulasi',
      to: index + 1 === count ? 'Tujuan simulasi' : 'Simpul simulasi ' + (index + 1),
      points: [startPoint, [startPoint[0], endPoint[1]], endPoint], basis: 'SIMULASI', timeBasis: 'SIMULASI'}
  })
  return {status: 'SIMULATED', source: 'SIMULASI', version: 'synthetic-v2', candidates: 1, legs,
    seconds: (cursor - began) / 1000, wait: legs.reduce((sum, leg) => sum + leg.wait, 0),
    meters: legs.reduce((sum, leg) => sum + leg.meters, 0)}
}
