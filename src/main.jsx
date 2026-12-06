import React, {lazy, Suspense, useEffect, useMemo, useRef, useState} from 'react'
import {createRoot} from 'react-dom/client'
import {get, set} from 'idb-keyval'
import {Activity, ArrowDownToLine, ArrowLeft, ArrowRight, Check, ChevronLeft, ChevronRight, CircleHelp, Clock3,
  FileSpreadsheet, ListFilter, MapPin, Navigation, Pause, Play, Route, Search, Settings2, UploadCloud} from 'lucide-react'
import {auditStatusLabels, MODES, normalize, preflight, readPoint, recoverOrigin, routeKey, statusLabels} from './domain.mjs'
import {demoDataset, m002Dataset, simulate} from './demo.mjs'
import {importWorkbook, importCoordinates} from './workbook.mjs'
import {auditCategory, exportAuditWorkbook} from './audit-workbook.mjs'
import {preferRetry, readSessionBackup, retryNeeded} from './session.mjs'
import {requestBackendJson} from './api.mjs'
import './style.css'

const RouteMap = lazy(() => import('./Map.jsx'))
const steps = [
  {id: 1, label: 'Impor data', details: 'Workbook responden', icon: FileSpreadsheet},
  {id: 2, label: 'Hitung rute', details: 'Skenario & antrean', icon: Route},
  {id: 3, label: 'Hasil & audit', details: 'Audit perjalanan', icon: Activity},
]
const titles = {
  1: ['Impor data survei', 'Unggah workbook untuk menyiapkan rute perjalanan menuju Universitas Trisakti Kampus A.'],
  2: ['Hitung rute perjalanan', 'Atur skenario keberangkatan, titik tujuan, dan jalankan antrean perhitungan.'],
  3: ['Hasil & audit rute', 'Periksa jarak dan rincian segmen per responden.'],
}
const PAGE_SIZE = 8
const dateId = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Jakarta', dateStyle: 'short'})
const clock = new Intl.DateTimeFormat('id-ID', {timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit'})
const number = new Intl.NumberFormat('id-ID')
const formatKm = meters => Number.isFinite(meters)
  ? (meters / 1000).toLocaleString('id-ID', {maximumFractionDigits: 2}) + ' km'
  : 'Jarak belum tersedia'
const shownStatus = (result, check) => ['OK','ESTIMATED','SIMULATED'].includes(result?.status) &&
  !Number.isFinite(result.meters) ? 'REVIEW' : (result?.status || check.status)
const measuredPartial = result => {
  const distances = (result?.legs || []).filter(leg => leg.verifiedOperator !== false && Number.isFinite(leg.meters))
  return distances.length ? distances.reduce((sum,leg) => sum+leg.meters,0) : null
}
const precisionText = value => ({DISTRICT_AREA: 'Proxy kecamatan', ADMINISTRATIVE_CENTER_PROXY: 'Proxy administratif',
  RESPONDENT_ADDRESS_TEXT: 'Alamat dilaporkan', LOCALITY_TEXT: 'Nama kawasan', SIMULASI: 'Simulasi'})[value] || 'Perlu verifikasi'
const roadDistanceLabel = mode => ({MOTOR: 'Jarak motor', CAR: 'Jarak mobil', BIKE: 'Jarak sepeda'})[mode] || 'Jarak kendaraan'
const transitDistanceLabel = mode => ({KRL: 'Jarak KRL', TJ: 'Jarak Transjakarta', MRT: 'Jarak MRT', LRTJ: 'Jarak LRT Jakarta', LRTJB: 'Jarak LRT Jabodebek'})[mode] || 'Jarak transit'
const outcomeLabel = item => item.outcome === 'SELECTED'
  ? 'dipilih'
  : item.outcome === 'OPERATOR_MISMATCH'
    ? 'diganti moda lain'
    : 'tidak ada rute valid'
const formatRouteError = result => {
  if (!result) return 'Koneksi gagal.'
  const prefix = {
    preview_access: '[Akses Preview] ',
    api_config: '[Konfigurasi API] ',
    quota: '[Kuota API] ',
    route_not_found: '[Rute tidak ditemukan] ',
  }[result.errorType] || ''
  return [prefix + (result.reason || 'Koneksi gagal.'), result.cloudConsoleHint].filter(Boolean).join(' ')
}

function collapseDisplayLegs(legs) {
  if (!Array.isArray(legs) || !legs.length) return []
  const collapsed = []
  for (const leg of legs) {
    const isTransitLeg = Boolean(leg.line) || ['KRL', 'TJ', 'MRT', 'LRTJ', 'LRTJB', 'TRANSIT_OTHER'].includes(leg.mode)
    const prev = collapsed.at(-1)
    if (!isTransitLeg && prev && !prev._isTransit && prev.mode === leg.mode) {
      const prevCount = prev.stepsCollapsed || 1
      const addCount = leg.stepsCollapsed || 1
      prev.meters = Number.isFinite(prev.meters) && Number.isFinite(leg.meters) ? prev.meters + leg.meters : null
      prev.seconds = Number.isFinite(prev.seconds) && Number.isFinite(leg.seconds)
        ? prev.seconds + leg.seconds
        : (Number.isFinite(prev.seconds) ? prev.seconds : leg.seconds)
      prev.end = leg.end ?? prev.end
      prev.to = leg.to || prev.to
      prev.stepsCollapsed = prevCount + addCount
    } else {
      collapsed.push({...leg, _isTransit: isTransitLeg})
    }
  }
  return collapsed.map(({_isTransit, ...leg}) => leg)
}

function download(bytes, filename) {
  const url = URL.createObjectURL(new Blob([bytes], {type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

async function downloadCoordinates(dataset) {
  const {Workbook} = (await import('exceljs')).default
  const book = new Workbook()
  const sheet = book.addWorksheet('KAMUS_LOKASI')
  sheet.addRow(['Asal_Query_Routing', 'Latitude', 'Longitude', 'Catatan'])
  const used = new Set()
  for (const row of dataset.rows) {
    const key = normalize(row.query)
    if (!key || used.has(key) || row.audit === 'DUMMY_TEST_EXCLUDE_FROM_ROUTING') continue
    used.add(key)
    sheet.addRow([row.query, row.point?.lat ?? null, row.point?.lon ?? null, precisionText(row.precision)])
  }
  sheet.columns = [{width: 65}, {width: 16}, {width: 16}, {width: 28}]
  download(await book.xlsx.writeBuffer(), 'Kamus_Lokasi_Trisakti.xlsx')
}

function Badge({status}) {
  return <span className={'badge badge-' + status.toLowerCase()}><i/>{statusLabels[status] || status}</span>
}

function Metric({icon: Icon, label, value, caption}) {
  return <div className="metric"><div className="metric-top"><Icon size={17}/><span>{label}</span></div>
    <strong>{number.format(value)}</strong><small>{caption}</small></div>
}

function FileButton({onFile, children, icon: Icon = UploadCloud, kind = 'button secondary', disabled, accept = '.xlsx'}) {
  const ref = useRef(null)
  return <>
    <input ref={ref} className="visually-hidden" type="file" accept={accept} tabIndex={-1} aria-hidden="true"
      onChange={event => {const file = event.target.files[0]; if (file) onFile(file); event.target.value = ''}}/>
    <button type="button" className={kind} disabled={disabled} onClick={() => ref.current.click()}><Icon size={17}/>{children}</button>
  </>
}

function Table({rows, results, checks, onSelect, selected}) {
  const [filter, setFilter] = useState('ALL')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const filtered = useMemo(() => rows.filter(row => {
    const status = shownStatus(results[row.key],checks[row.key])
    return (filter === 'ALL' || status === filter)
      && normalize(row.id + ' ' + row.modeText + ' ' + row.query).includes(normalize(search))
  }), [rows, results, checks, filter, search])
  const lastPage = Math.max(0, Math.ceil(filtered.length / PAGE_SIZE) - 1)
  const activePage = Math.min(page, lastPage)
  const visible = filtered.slice(activePage * PAGE_SIZE, activePage * PAGE_SIZE + PAGE_SIZE)
  return <section className="panel table-panel">
    <div className="panel-head table-head"><div><h2>Daftar responden</h2><p>{number.format(filtered.length)} baris ditemukan</p></div>
      <div className="table-controls">
        <label className="search"><Search size={16}/><input placeholder="Cari ID, asal, atau moda" aria-label="Cari responden" value={search} onChange={event => {setSearch(event.target.value); setPage(0)}}/></label>
        <label className="filter"><ListFilter size={15}/><select aria-label="Filter status" value={filter} onChange={event => {setFilter(event.target.value); setPage(0)}}>
          <option value="ALL">Semua status</option>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
      </div>
    </div>
    <div className="table-scroll"><table>
      <thead><tr><th>ID</th><th>Asal routing</th><th>Moda pergi</th><th>Status</th><th>Jarak</th><th><span className="visually-hidden">Detail</span></th></tr></thead>
      <tbody>{visible.map(row => {
        const result = results[row.key]
        const rowCheck = checks[row.key]
        const auditKey = result?.auditStatus || rowCheck.auditStatus || ''
        const auditLabel = result ? auditCategory(result,rowCheck) : auditStatusLabels[auditKey] || ''
        const showDistance = auditLabel === 'Estimasi parsial'
          ? (Number.isFinite(measuredPartial(result)) ? formatKm(measuredPartial(result))+' (parsial)' : 'Parsial · total belum lengkap')
          : result?.auditStatus === 'UNVERIFIED_SERVICE'
            ? 'Tidak terverifikasi'
            : (result?.auditStatus === 'MISSING_ORIGIN' || rowCheck.auditStatus === 'MISSING_ORIGIN')
              ? 'Titik belum ada'
              : Number.isFinite(result?.meters)
                ? (result.status === 'ESTIMATED' ? '≈ ' : '') + formatKm(result.meters)
                : (result && ['OK', 'ESTIMATED', 'SIMULATED'].includes(result.status) ? 'Jarak belum tersedia' : '—')
        return <tr key={row.key} className={selected === row.key ? 'selected' : ''}>
          <td className="id-cell">{row.id || 'Baris ' + row.key}</td>
          <td><div className="truncate" title={row.query}>{row.query || 'Titik belum tersedia'}</div><small>{precisionText(row.precision)}</small></td>
          <td><span className="truncate" title={row.modeText}>{row.modeText || 'Belum tersedia'}</span>{auditLabel && <small>{auditLabel}</small>}</td>
          <td><Badge status={shownStatus(result,rowCheck)}/></td>
          <td className="distance">{showDistance}</td>
          <td><button type="button" className="icon-button" aria-label={'Detail ' + (row.id || row.key)} onClick={() => onSelect(row.key)}><ChevronRight size={17}/></button></td>
        </tr>
      })}</tbody>
    </table>{!visible.length && <p className="empty">Tidak ada baris yang cocok dengan filter.</p>}</div>
    <div className="pagination"><span>Halaman {activePage + 1} dari {lastPage + 1}</span>
      <button type="button" className="icon-button" aria-label="Halaman sebelumnya" disabled={activePage === 0} onClick={() => setPage(activePage - 1)}><ChevronLeft size={18}/></button>
      <button type="button" className="icon-button" aria-label="Halaman berikutnya" disabled={activePage === lastPage} onClick={() => setPage(activePage + 1)}><ChevronRight size={18}/></button></div>
  </section>
}

function Detail({row, result, check, browserKey, mapKeySameAsBackend, mapKeyInvalidFormat, destination, canRunSingle, busy, onRunSingle}) {
  if (!row) return null
  const transfer = result?.transfer
  const breakdown = result?.breakdown
  const proxyOrigin = result?.proxyOrigin
  const displayLegs = collapseDisplayLegs(result?.legs)
  const missingSegmentRows = (result?.segmentStates || []).filter(item => item.status === 'UNVERIFIED' || item.status === 'MISSING')
  const hasMapView = Boolean(displayLegs.length || (result?.source === 'Google Maps' && (['OK', 'ESTIMATED'].includes(result?.status) || result?.proxyOrigin || result?.destination)))
  const auditKey = result?.auditStatus || check?.auditStatus || ''
  const auditLabel = result ? auditCategory(result,check) : auditStatusLabels[auditKey] || ''
  const reportedModes = result?.reportedModes || row.modeText || 'Moda belum diketahui'
  const selectedPrimaryMode = result?.selectedPrimaryMode || check?.primaryLabel || 'Belum dikenali'
  const foundModesText = result?.foundModes?.length
    ? result.foundModes.join(' → ')
    : (result ? 'Tidak ditemukan layanan yang cocok' : 'Belum dihitung')
  const distanceSourceText = result?.distanceSource || (result?.source ? `Sumber ${result.source}` : 'Belum tersedia')
  const totalDistanceText = auditKey === 'PARTIAL_ESTIMATE'
    ? 'Belum tersedia (estimasi parsial)'
    : auditKey === 'UNVERIFIED_SERVICE'
      ? 'Tidak dihitung (layanan tidak terverifikasi)'
      : auditKey === 'MISSING_ORIGIN'
        ? 'Titik asal belum tersedia'
        : Number.isFinite(result?.meters)
          ? formatKm(result.meters)
          : 'Belum tersedia'
  const selectionText = transfer?.selectionMode === 'AUTO'
    ? 'Dipilih otomatis'
    : transfer?.selectionMode === 'RECORDED'
      ? 'Tercatat responden'
      : ''
  return <section className="panel route-detail" aria-label="Rincian rute">
    <div className="panel-head"><div><h2>Rincian {row.id || 'baris ' + row.key}</h2><p>{reportedModes}</p></div>
      <div className="detail-badges">
        {auditLabel && <span className={'audit-pill audit-' + auditKey.toLowerCase().replace(/_/g, '-')}>{auditLabel}</span>}
        <Badge status={shownStatus(result,check)}/>
      </div>
    </div>
    <div className="transfer-summary">
      <div className="meta-tags">
        {result?.proxyEstimated && <span className="meta-tag meta-tag-proxy">Estimasi berbasis proxy</span>}
        {transfer?.selectionMode === 'AUTO' && <span className="meta-tag meta-tag-auto">Dipilih otomatis</span>}
        {transfer?.selectionMode === 'RECORDED' && <span className="meta-tag">Tercatat responden</span>}
      </div>
      <div className="transfer-grid">
        <div className="transfer-card">
          <span>Moda dilaporkan</span>
          <strong>{reportedModes}</strong>
        </div>
        <div className="transfer-card">
          <span>Moda utama dipilih</span>
          <strong>{selectedPrimaryMode}</strong>
          {result?.modeAssumption && <small>{result.modeAssumption}</small>}
        </div>
        <div className="transfer-card">
          <span>Moda ditemukan</span>
          <strong>{foundModesText}</strong>
          {Number.isFinite(result?.observedCandidateMeters) && <small>Kandidat Google (operator berbeda): {formatKm(result.observedCandidateMeters)}</small>}
        </div>
        <div className="transfer-card">
          <span>Total perjalanan</span>
          <strong>{totalDistanceText}</strong>
          <small>{distanceSourceText}</small>
          {auditLabel === 'Estimasi parsial' && Number.isFinite(measuredPartial(result)) &&
            <small>Segmen yang tersedia: {formatKm(measuredPartial(result))}</small>}
        </div>
      </div>
      {(transfer || breakdown || proxyOrigin) && <div className="transfer-grid">
        {(proxyOrigin || result?.proxyEstimated) && <div className="transfer-card">
          <span>{proxyOrigin?.isProxy || result?.proxyEstimated ? 'Titik proxy' : 'Titik asal'}</span>
          <strong>{proxyOrigin?.label || row.query || 'Titik asal'}</strong>
          <small>
            {Number.isFinite(proxyOrigin?.lat) && Number.isFinite(proxyOrigin?.lon)
              ? `${proxyOrigin.lat.toFixed(5)}, ${proxyOrigin.lon.toFixed(5)}`
              : precisionText(row.precision)}
          </small>
        </div>}
        {transfer && <>
          <div className="transfer-card">
            <span>Stasiun naik</span>
            <strong>{transfer.boardingStation || 'Belum tersedia'}</strong>
            {selectionText && <small>{selectionText}</small>}
          </div>
          <div className="transfer-card">
            <span>Stasiun turun</span>
            <strong>{transfer.alightingStation || 'Belum tersedia'}</strong>
          </div>
        </>}
        {breakdown && <>
          <div className="transfer-card">
            <span>{roadDistanceLabel(breakdown.roadMode)}</span>
            <strong>{formatKm(breakdown.roadMeters)}</strong>
          </div>
          <div className="transfer-card">
            <span>{transitDistanceLabel(breakdown.transitMode)}</span>
            <strong>{formatKm(breakdown.transitMeters)}</strong>
          </div>
          <div className="transfer-card">
            <span>Jarak jalan kaki</span>
            <strong>{formatKm(breakdown.walkMeters)}</strong>
          </div>
          {breakdown.transferWalkMeters > 0 && <div className="transfer-card">
            <span>Jalan transfer antar-stasiun</span>
            <strong>{formatKm(breakdown.transferWalkMeters)}</strong>
          </div>}
          <div className="transfer-card">
            <span>Total jarak</span>
            <strong>{formatKm(breakdown.totalMeters)}</strong>
          </div>
        </>}
      </div>}
      {transfer?.checkedStations?.length > 0 && <p className="transfer-audit">
        Kandidat stasiun diperiksa: {transfer.checkedStations.map(item =>
          `${item.name} (${formatKm(item.roadMeters)} · ${outcomeLabel(item)})`
        ).join(' · ')}
      </p>}
    </div>
    {hasMapView ? <div className="detail-grid">
      {result.source === 'Google Maps' && <Suspense fallback={<div className="map-placeholder">Memuat peta…</div>}>
        <RouteMap
          result={result}
          row={row}
          browserKey={browserKey}
          mapKeySameAsBackend={mapKeySameAsBackend}
          mapKeyInvalidFormat={mapKeyInvalidFormat}
          destination={destination}
        />
      </Suspense>}
      <div className="segments">
        <div className="segment-summary"><strong>{Number.isFinite(result.seconds) ? Math.round(result.seconds / 60) + ' menit' : 'Durasi belum tersedia'}</strong><span>{Number.isFinite(result.wait) ? 'Perkiraan tunggu ' + Math.round(result.wait / 60) + ' menit' : 'Waktu tunggu tidak tersedia'}</span></div>
        {displayLegs.length ? displayLegs.map((leg, index) => <div className="segment" key={index}>
          <span className={'segment-dot dot-' + String(leg.mode || 'other').toLowerCase()}/><div><strong>{MODES[leg.mode] || leg.mode} {leg.line || ''}{leg.operator ? ` · ${leg.operator}` : ''}</strong>
            <p>{leg.from && leg.to ? leg.from + ' → ' + leg.to : ''}</p>
            <small>{Number.isFinite(leg.start) && Number.isFinite(leg.end) ? clock.format(leg.start) + '–' + clock.format(leg.end) + ' WIB · ' : ''}
              {formatKm(leg.meters)}{leg.distanceSource ? ` · ${leg.distanceSource}` : ''}{leg.stepsCollapsed > 1 ? ` · ringkasan ${leg.stepsCollapsed} langkah` : ''}</small></div>
        </div>) : <p className="empty">Belum ada daftar segmen pada payload routing.</p>}
        {missingSegmentRows.map((item, idx) => <div className="segment segment-unverified" key={'missing-' + idx}>
          <span className="segment-dot dot-unverified"/><div><strong>{item.label}</strong>
            <p>{item.status === 'UNVERIFIED' ? 'Segmen pendukung / layanan belum terverifikasi' : 'Segmen belum tersedia'}</p>
            <small>{item.distanceSource}</small></div>
        </div>)}
        {result.reason && <p className="source-tag"><strong>Alasan status:</strong> {result.reason}</p>}
        {result.retryReason && <p className="source-tag"><strong>Percobaan ulang:</strong> {result.retryReason}</p>}
        <small className="source-tag">Sumber {result.source} · {result.version}</small>
        {result.source === 'Google Maps' && displayLegs.some(leg => ['WALK', 'BIKE', 'MOTOR'].includes(leg.mode)) &&
          <small className="source-tag">Rute jalan kaki, sepeda, atau motor mungkin tidak mencerminkan jalur yang tersedia di lapangan.</small>}
      </div>
    </div> : <>
      <p className="detail-message">{result ? formatRouteError(result) : (check.reason || 'Rute belum dihitung.')}</p>
      {!result && check.status === 'READY' && onRunSingle && <div className="detail-empty-actions">
        <button type="button" className="button secondary" disabled={!canRunSingle || busy} onClick={() => onRunSingle(row)}>
          <Play size={15}/> Hitung {row.id || 'baris ini'} saja
        </button>
      </div>}
    </>}
  </section>
}

const initialDate = dateId.format(Date.now())

function App() {
  const [step, setStep] = useState(1)
  const [dataset, setDataset] = useState(null)
  const [filename, setFilename] = useState('')
  const [lookup, setLookup] = useState(Object.create(null))
  const [health, setHealth] = useState({google: true, configured: false, mapKey: ''})
  const [apiKey, setApiKey] = useState('')
  const [draftKey, setDraftKey] = useState('')
  const [batchLimit, setBatchLimit] = useState('10')
  const [demo, setDemo] = useState(false)
  const [date, setDate] = useState(initialDate)
  const [time, setTime] = useState('07:30')
  const [lat, setLat] = useState('')
  const [lon, setLon] = useState('')
  const [results, setResults] = useState({})
  const [selected, setSelected] = useState(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [importing, setImporting] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [includeNetworkDetails, setIncludeNetworkDetails] = useState(false)
  const [progress, setProgress] = useState(null)
  const [hydrated, setHydrated] = useState('')
  const stop = useRef(false)
  const running = useRef(false)
  const latest = useRef({})
  const activeSessions = useRef(new Map())
  const pendingBackup = useRef(null)
  const baseline = useRef({})
  const retried = useRef(new Set())
  const restoreRead = useRef(0)
  const lookupRevision = useRef(0)
  const [lookupId, setLookupId] = useState('none')

  async function checkBackendHealth(showNotice = false) {
    try {
      const parsed = await requestBackendJson('/api/health')
      if (!parsed.isJson || !parsed.ok || !parsed.data) {
        const errText = parsed.error || `Gagal menghubungi /api/health (HTTP ${parsed.meta?.status || 0}).`
        setHealth(current => ({...current, backendOk: false, backendStatus: errText, backendError: errText}))
        setLat(current => current || '-6.1675')
        setLon(current => current || '106.79')
        if (showNotice) setMessage(errText)
        return
      }
      const value = parsed.data
      const statusText = `Backend terhubung (HTTP ${parsed.meta.status} · JSON · handler ${parsed.meta.handler || value.handler || 'express'})`
      setHealth({...value, google: true, backendOk: true, backendStatus: statusText, backendError: ''})
      if (value.destination) {
        setLat(current => current || String(value.destination.lat))
        setLon(current => current || String(value.destination.lon))
      }
      if (showNotice) setMessage(statusText)
    } catch (error) {
      const errText = `Kegagalan akses Preview: tidak dapat menjangkau /api/health (${error?.message || 'koneksi terputus'}).`
      setHealth(current => ({...current, backendOk: false, backendStatus: errText, backendError: errText}))
      setLat(current => current || '-6.1675')
      setLon(current => current || '106.79')
      if (showNotice) setMessage(errText)
    }
  }

  useEffect(() => {
    void checkBackendHealth(false)
  }, [])
  const destination = useMemo(() => readPoint(lat, lon), [lat, lon])
  const departure = date && time ? date + 'T' + time + ':00+07:00' : ''
  const checkpoint = dataset ? JSON.stringify(['google-maps-v1', dataset.fingerprint, demo, departure, demo ? null : destination, demo ? null : lookupId]) : ''
  const routingRows = useMemo(() => (dataset?.rows || []).map(row => recoverOrigin(row,dataset.headers || [],lookup)), [dataset,lookup])
  const checks = useMemo(() => Object.fromEntries(routingRows.map(row => [row.key, preflight(row, lookup, demo, health)])), [routingRows, lookup, demo, health])
  const ready = useMemo(() => routingRows.filter(row => checks[row.key].status === 'READY'), [routingRows, checks])

  useEffect(() => {
    const id = ++restoreRead.current
    const candidate = pendingBackup.current
    if (candidate && candidate.dataset.fingerprint === dataset?.fingerprint) {
      activeSessions.current.set(checkpoint,{results:candidate.results,baseline:candidate.results,
        progress:candidate.progress || null,retried:new Set(), exportedAt:candidate.exportedAt})
      pendingBackup.current = null
    }
    const restored = activeSessions.current.get(checkpoint)
    latest.current = restored?.results || {}
    baseline.current = restored?.baseline || {}
    retried.current = restored?.retried || new Set()
    setResults(latest.current)
    setProgress(restored?.progress || null)
    setSelected(null)
    setHydrated('')
    if (!checkpoint) return
    if (!demo || restored) {setHydrated(checkpoint); return}
    get('route-lab:' + checkpoint).then(value => {
      if (id !== restoreRead.current) return
      latest.current = value || {}
      setResults(latest.current)
    }).catch(() => {}).finally(() => {
      if (id === restoreRead.current) setHydrated(checkpoint)
    })
  }, [checkpoint, demo])

  useEffect(() => {
    function warnBeforeLeaving(event) {
      if (!activeSessions.current.size || ![...activeSessions.current.values()].some(session => Object.keys(session.results).length)) return
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload',warnBeforeLeaving)
    return () => window.removeEventListener('beforeunload',warnBeforeLeaving)
  }, [])

  function updateResults(value, progress) {
    latest.current = value
    const session = activeSessions.current.get(checkpoint)
    activeSessions.current.set(checkpoint,{...session,results:value,baseline:baseline.current,
      progress:progress ?? session?.progress ?? null,retried:retried.current})
    setResults(value)
    if (progress) setProgress(progress)
  }

  const counts = useMemo(() => {
    const totals = Object.fromEntries(Object.keys(statusLabels).map(status => [status, 0]))
    for (const row of dataset?.rows || []) totals[results[row.key]?.status || checks[row.key].status]++
    return totals
  }, [dataset, results, checks])

  async function fingerprint(buffer) {
    if (!globalThis.crypto?.subtle) return null
    const hash = await crypto.subtle.digest('SHA-256', buffer)
    return Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, '0')).join('')
  }

  async function loadFile(file) {
    if (!/\.xlsx$/i.test(file.name)) return setMessage('Pilih workbook dengan ekstensi .xlsx.')
    setImporting(true)
    setMessage('')
    try {
      if (file.size > 12 * 1024 * 1024) throw new Error('Ukuran maksimum file Excel 12 MB.')
      const bytes = await file.arrayBuffer()
      const data = await importWorkbook(bytes)
      const hash = await fingerprint(bytes)
      setDataset({...data, fingerprint: hash || 'session-' + Date.now()})
      setFilename(file.name)
      setDemo(false)
      setLookup(Object.create(null))
      setLookupId('none')
    } catch (error) {setMessage(error.message)}
    finally {setImporting(false)}
  }

  async function loadBackup(file) {
    setImporting(true)
    try {
      if (file.size > 75 * 1024 * 1024) throw new Error('Ukuran maksimum backup 75 MB.')
      const restored = readSessionBackup(JSON.parse(await file.text()))
      const backupDataset = {...restored.dataset,fingerprint:'backup-'+crypto.randomUUID()}
      pendingBackup.current = {...restored,dataset:backupDataset}
      setDataset(backupDataset)
      setFilename(restored.filename || file.name)
      setDemo(restored.scenario.demo)
      setDate(restored.scenario.date)
      setTime(restored.scenario.time)
      setLat(String(restored.scenario.lat))
      setLon(String(restored.scenario.lon))
      setLookup(Object.create(null))
      setLookupId('none')
      setStep(3)
      setMessage(`Backup dibuka. ${restored.dataset.rows.length} baris sumber dan ${Object.keys(restored.results).length} entri hasil dimuat.`)
    } catch (error) {
      setMessage('Backup gagal dibuka. '+error.message)
    } finally {setImporting(false)}
  }

  function loadDemo() {
    setMessage('')
    setDataset(demoDataset)
    setFilename('Contoh sintetis')
    setDemo(true)
    setLookup(Object.create(null))
    setLookupId('none')
    setStep(2)
  }

  function loadM002Test() {
    setMessage('')
    setDataset(m002Dataset)
    setFilename('Kasus uji M-002')
    setDemo(false)
    setLookup(Object.create(null))
    setLookupId('none')
    setStep(2)
  }

  async function loadLookup(file) {
    setImporting(true)
    setMessage('')
    try {
      if (file.size > 12 * 1024 * 1024) throw new Error('Ukuran maksimum file Excel 12 MB.')
      const bytes = await file.arrayBuffer()
      const entries = await importCoordinates(bytes)
      if (!Object.keys(entries).length) throw new Error('Isi koordinat dan simpan kamus sebelum mengunggahnya.')
      setLookup(entries)
      setLookupId(await fingerprint(bytes) || 'lookup-' + ++lookupRevision.current)
    } catch (error) {setMessage(error.message)}
    finally {setImporting(false)}
  }

  async function computeRouteForRow(row, point) {
    try {
      if (demo) return simulate(row, departure, destination)
      const parsed = await requestBackendJson('/api/route', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...(apiKey ? {'X-Route-Lab-Key': apiKey} : {})},
        body: JSON.stringify({
          origin: point,
          destination,
          query: [row.query, !point && row.city && !normalize(row.query).includes(normalize(row.city)) ? row.city : ''].filter(Boolean).join(', ').slice(0, 220) || undefined,
          modes: row.modes,
          modeText: row.modeText || undefined,
          serviceHint: row.serviceHint,
          requiresBrt: row.requiresBrt || false,
          boardingStation: row.boardingStation || undefined,
          boardingPoint: row.boardingPoint || undefined,
          alightingStation: row.alightingStation || undefined,
          alightingPoint: row.alightingPoint || undefined,
          originPrecision: row.precision || undefined,
          originCity: row.city || undefined,
          departure,
        }),
        signal: AbortSignal.timeout(180000),
      })
      if (!parsed.isJson) {
        return {
          status: 'ERROR',
          errorType: parsed.errorType || 'preview_access',
          source: 'preview_proxy',
          reason: parsed.error,
        }
      }
      const result = parsed.data
      if (!result?.status) {
        return {
          status: 'ERROR',
          errorType: 'preview_access',
          source: 'backend',
          reason: result?.reason || `Respons routing dari /api/route tidak dapat dibaca (HTTP ${parsed.meta.status}).`,
        }
      }
      return row.originAssumption ? {...result,originAssumption:row.originAssumption,
        reason:[result.reason,row.originAssumption].filter(Boolean).join(' ')} : result
    } catch (error) {
      return {
        status: 'ERROR',
        errorType: 'preview_access',
        source: 'preview_proxy',
        reason: error.message || 'Koneksi ke backend gagal.',
      }
    }
  }

  async function runSingle(targetRow) {
    if (!targetRow || running.current || hydrated !== checkpoint || !departure || (!demo && (!destination || (!apiKey && !health.configured)))) return
    running.current = true
    stop.current = false
    setMessage('')
    setBusy(true)
    setSelected(targetRow.key)
    try {
      const point = targetRow.point || lookup[normalize(targetRow.query)]
      let result = await computeRouteForRow(targetRow, point)
      if (result.status === 'OK' && targetRow.networkProxy) {
        result = {...result, status: 'ESTIMATED', reason: 'Perkiraan jaringan jalan untuk moda ride-hailing yang dilaporkan.'}
      }
      updateResults({...latest.current, [targetRow.key]: preferRetry(latest.current[targetRow.key],result)})
      if (demo) {
        await set('route-lab:' + checkpoint, latest.current).catch(() => {})
      }
      if (result.status === 'ERROR') {
        setMessage('Uji ' + (targetRow.id || 'baris ' + targetRow.key) + ' berhenti. ' + formatRouteError(result))
      }
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  async function run(retry = false) {
    if (running.current || hydrated !== checkpoint || !ready.length || !departure || (!demo && (!destination || (!apiKey && !health.configured)))) return
    running.current = true
    stop.current = false
    setMessage('')
    setBusy(true)
    const groups = new Map()
    for (const row of ready) {
      const prior = latest.current[row.key]
      if (retry && (!retryNeeded(prior) || retried.current.has(row.key))) continue
      const point = row.point || lookup[normalize(row.query)] ||
        (retry ? readPoint(prior?.proxyOrigin?.lat,prior?.proxyOrigin?.lon) : null)
      const key = JSON.stringify([routeKey(row, point), point ? '' : normalize(row.city)])
      if (!groups.has(key)) groups.set(key, {point, rows: []})
      groups.get(key).rows.push(row)
    }
    const isReusable = result => result && result.status !== 'ERROR'
    const jobs = [...groups.values()].filter(group => retry || group.rows.some(row => !isReusable(latest.current[row.key])))
    if (!jobs.length && retry) {
      setMessage('Tidak ada baris yang siap dicoba ulang. Periksa baris yang masih membutuhkan koreksi asal atau moda.')
      running.current = false
      setBusy(false)
      return
    }
    const batch = demo ? jobs : jobs.slice(0, Math.min(1000, Math.max(1, Number.parseInt(batchLimit, 10) || 10)))
    const capped = batch.length < jobs.length
    const queue = batch.entries()
    let complete = groups.size - jobs.length
    let write = Promise.resolve()
    let persistFailed = false
    let halted = false
    setProgress({complete, total: groups.size})
    async function worker() {
      for (const [, group] of queue) {
        if (stop.current) break
        const {rows, point} = group
        const row = rows[0]
        let result = retry ? null : rows.map(item => latest.current[item.key]).find(isReusable)
        if (!result) {
          result = await computeRouteForRow(row, point)
        }
        if (result.status === 'OK' && row.networkProxy) result = {...result, status: 'ESTIMATED', reason: 'Perkiraan jaringan jalan untuk moda ride-hailing yang dilaporkan.'}
        if (retry && result.status !== 'ERROR') for (const item of rows) retried.current.add(item.key)
        const updated = Object.fromEntries(rows.map(item =>
          [item.key, retry ? preferRetry(latest.current[item.key], result) : result]))
        complete++
        updateResults({...latest.current,...updated}, {complete,total:groups.size})
        if (demo && (complete % 5 === 0 || result.status === 'ERROR')) {
          const state = latest.current
          write = write.then(() => set('route-lab:' + checkpoint, state)).catch(() => {persistFailed = true})
        }
        if (result.status === 'ERROR') {
          complete -= 1
          setProgress({complete, total: groups.size})
          halted = true
          stop.current = true
          setMessage('Antrean dijeda. ' + formatRouteError(result))
        }
        if (demo) await new Promise(resolve => setTimeout(resolve, 22))
      }
    }
    try {
      await worker()
      await write
      if (demo) await set('route-lab:' + checkpoint, latest.current).catch(() => {persistFailed = true})
      if (persistFailed) setMessage(current => (current ? current + ' ' : '') + 'Penyimpanan progres browser gagal. Ekspor hasil sebelum menutup tab.')
      if (!stop.current && complete === groups.size) setStep(3)
      if (capped && !stop.current) setMessage(retry ? 'Batch kecil selesai. Klik Hitung ulang perlu review untuk grup berikutnya.'
        : 'Segmen ini selesai. Klik Lanjutkan batch untuk menghitung sisa grup.')
      if (stop.current && !halted) setMessage('Batch dijeda. Hasil yang sudah tampil tersedia selama tab ini terbuka.')
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  async function saveResults() {
    setExporting(true)
    try {
      const bytes = await exportAuditWorkbook({...dataset,rows:routingRows},latest.current,checks,{departure,filename,includeNetworkDetails,
        baseline:baseline.current,exportedAt:activeSessions.current.get(checkpoint)?.exportedAt})
      download(bytes, 'Audit_Routing_Trisakti.xlsx')
    } catch (error) {setMessage(error.message)}
    finally {setExporting(false)}
  }

  const resultRow = routingRows.find(row => row.key === selected)
  const singleTestRow = ready.find(row => row.key === selected) || ready.find(row => normalize(row.id) === 'm-002') || ready[0]
  const canRun = !importing && hydrated === checkpoint && Boolean(ready.length) && Boolean(departure)
    && (demo || (Boolean(destination) && Boolean(apiKey || health.configured)))
  const processed = (dataset?.rows || []).filter(row => auditCategory(results[row.key],checks[row.key]) === 'Estimasi lengkap').length
  const incompleteSuccess = counts.OK + counts.SIMULATED + counts.ESTIMATED - processed
  const canRetry = canRun && !demo && ready.some(row => retryNeeded(results[row.key]) && !retried.current.has(row.key))
  const [title, subtitle] = titles[step]

  return <div className="layout">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark"><Navigation size={21}/></div><div><strong>Trisakti Route Lab</strong><span>Riset transportasi</span></div></div>
      <nav aria-label="Tahapan penelitian">
        {steps.map(({id, label, details, icon: Icon}) => <button key={id} className={'nav-step ' + (step === id ? 'active' : '')}
          disabled={busy || (id > 1 && !dataset)} onClick={() => setStep(id)} aria-current={step === id ? 'step' : undefined}>
          <Icon size={19}/><span><strong>{label}</strong><small>{details}</small></span>{id < step && <Check size={15} className="nav-check"/>}
        </button>)}
      </nav>
      <div className="side-foot"><MapPin size={18}/><div><strong>Trisakti Kampus A</strong><span>Grogol, Jakarta Barat</span></div></div>
    </aside>
    <main>
      <header className="topbar"><span><span className="topbar-path">Ruang kerja</span><ChevronRight size={14}/>{steps[step - 1].label}</span>
        <span className="engine-pill"><i className={apiKey || health.configured ? 'configured' : ''}/>{apiKey || health.configured ? 'Key Google Maps terpasang' : 'Google Maps · belum ada key'}</span></header>
      <div className="content">
        <div className="page-heading"><div><h1>{title}</h1><p>{subtitle}</p></div>
          {dataset && <span className="file-tag"><FileSpreadsheet size={16}/>{filename}</span>}
        </div>
        {message && <div className="notice" role="status"><CircleHelp size={18}/><span>{message}</span><button type="button" className="icon-button dismiss" aria-label="Tutup pesan" onClick={() => setMessage('')}>×</button></div>}
        {!message && health.backendError && <div className="notice" role="status"><CircleHelp size={18}/><span>{health.backendError}</span><button type="button" className="button secondary" onClick={() => void checkBackendHealth(true)}>Coba lagi</button></div>}
        {step === 1 && <>
          <section className="panel import-panel">
            <div className="panel-head"><div><h2>Workbook sumber</h2><p>Format .xlsx · maksimum 12 MB</p></div><FileSpreadsheet size={21}/></div>
            <div className="dropzone" onDragOver={event => event.preventDefault()} onDrop={event => {
              event.preventDefault()
              if (!importing && event.dataTransfer.files[0]) void loadFile(event.dataTransfer.files[0])
            }}>
              <span className="upload-symbol"><UploadCloud size={29}/></span>
              <h3>{dataset ? dataset.sheet : 'Tarik file Excel ke sini'}</h3>
              <p>{dataset ? number.format(dataset.rows.length) + ' baris siap diaudit' : 'Sheet INPUT_ENGINE akan dikenali secara otomatis.'}</p>
              <FileButton onFile={loadFile} disabled={importing} kind="button primary">{importing ? 'Membaca file…' : dataset ? 'Ganti workbook' : 'Pilih workbook'}</FileButton>
            </div>
            <div className="import-foot">
              <div><CircleHelp size={17}/><span>Workbook dibaca di browser ini.</span></div>
              <div className="import-actions">
                <FileButton onFile={loadBackup} accept=".json" disabled={importing}>Impor backup sesi</FileButton>
                <button type="button" className="button secondary" onClick={loadM002Test} disabled={importing}>Muat kasus uji M-002</button>
                <button type="button" className="button secondary" onClick={loadDemo} disabled={importing}>Coba data demo <ArrowRight size={16}/></button>
              </div>
            </div>
          </section>
          {dataset ? <div className="action-row"><button type="button" className="button primary" onClick={() => setStep(2)}>Lanjut ke pengaturan <ArrowRight size={17}/></button></div> : null}
        </>}
        {step >= 2 && <>
          <div className="metrics">
            <Metric icon={FileSpreadsheet} label="Baris sumber" value={dataset.rows.length} caption={dataset.sheet}/>
            <Metric icon={Route} label="Siap dihitung" value={counts.READY} caption="Lolos pemeriksaan awal"/>
            <Metric icon={CircleHelp} label="Perlu review" value={counts.REVIEW + counts.ERROR + incompleteSuccess} caption={counts.EXCLUDED + ' baris dikecualikan'}/>
            <Metric icon={Check} label={demo ? 'Simulasi selesai' : 'Rute berhasil'} value={processed} caption={demo ? 'Data sintetis' : counts.ESTIMATED + ' rute dengan estimasi'}/>
          </div>
          {step === 2 && <section className="panel scenario">
            <div className="panel-head"><div><h2>Skenario routing</h2><p>Waktu keberangkatan memakai zona WIB.</p></div><Settings2 size={21}/></div>
            <div className="settings-grid">
              <fieldset disabled={busy}><legend>Mode perhitungan</legend>
                <label className="radio"><input type="radio" checked={!demo} onChange={() => setDemo(false)}/> Jaringan aktual</label>
                <label className="radio"><input type="radio" checked={demo} onChange={() => setDemo(true)}/> Simulasi</label>
              </fieldset>
              <label>Tanggal<input type="date" value={date} onChange={event => setDate(event.target.value)} disabled={busy}/></label>
              <label>Jam WIB<input type="time" value={time} onChange={event => setTime(event.target.value)} disabled={busy}/></label>
            </div>
            {demo ? <p className="mode-note">Simulasi memakai jarak, durasi, dan garis sintetis. Hasilnya dilabeli di layar dan disimpan di kolom simulasi.</p> :
              <div className="live-settings">
                <div className="coordinates">
                  <label>{'Latitude tujuan'}<input inputMode="decimal" placeholder="-6.…" value={lat} onChange={event => setLat(event.target.value)} disabled={busy}/></label>
                  <label>{'Longitude tujuan'}<input inputMode="decimal" placeholder="106.…" value={lon} onChange={event => setLon(event.target.value)} disabled={busy}/></label>
                </div>
                <div className="lookup-actions">
                  <button type="button" className="button secondary" disabled={busy} onClick={() => downloadCoordinates(dataset).catch(error => setMessage(error.message))}><ArrowDownToLine size={16}/> Template koordinat</button>
                  <FileButton onFile={loadLookup} disabled={busy || importing}>{importing ? 'Membaca…' : 'Impor kamus lokasi'}</FileButton>
                  <small>{number.format(Object.keys(lookup).length)} koordinat dimuat</small>
                </div>
                <p className="mode-note">Jika koordinat asal kosong, Google Geocoding atau Places API (New) mencari titik lokasi. Untuk rute multimoda tanpa stasiun tercatat, Google Places (New) mencari kandidat stasiun terdekat. Gunakan hanya data yang boleh dikirim ke Google.</p>
                <div className="coordinates">
                  <label>API key Google Maps sesi ini<input type="password" autoComplete="off" value={draftKey} disabled={busy} onChange={event => setDraftKey(event.target.value)} placeholder={apiKey ? 'Key sesi aktif' : 'Masukkan key milik lo'}/></label>
                  <label>Maksimum grup per klik<input type="number" min="1" max="1000" value={batchLimit} disabled={busy} onChange={event => setBatchLimit(event.target.value)}/></label>
                </div>
                <div className="lookup-actions">
                  <button type="button" className="button secondary" disabled={busy || !draftKey.trim()} onClick={() => {
                    if (!/^[A-Za-z0-9_-]{20,120}$/.test(draftKey.trim())) return setMessage('Format API key belum valid.')
                    setApiKey(draftKey.trim()); setDraftKey(''); setMessage('Key sesi disimpan di memori tab. Klik Uji 1 baris atau Jalankan batch.')
                  }}>{apiKey ? 'Ganti key sesi' : 'Pakai key sesi'}</button>
                  {apiKey && <button type="button" className="button secondary" disabled={busy} onClick={() => {setApiKey(''); setDraftKey('')}}>Lepas key sesi</button>}
                  <button type="button" className="button secondary" disabled={busy} onClick={() => void checkBackendHealth(true)}>Uji koneksi backend</button>
                  <small>{apiKey ? 'Key sesi aktif' : health.configured ? 'Menggunakan Google Maps key dari Secrets' : 'Belum ada key'}{health.backendStatus ? ' · ' + health.backendStatus : ''}</small>
                </div>
              </div>}
            <div className="run-actions">
              {progress && <div className="progress" aria-live="polite"><progress value={progress.complete} max={progress.total || 1}/><span>{progress.complete} / {progress.total} grup diperiksa</span></div>}
              {!busy && singleTestRow && <button type="button" className="button secondary" disabled={!canRun} onClick={() => runSingle(singleTestRow)}>
                <Route size={16}/> Uji {singleTestRow.id || '1 baris'}
              </button>}
              {busy ? <button type="button" className="button secondary" onClick={() => {stop.current = true; setMessage('Antrean akan dijeda setelah permintaan aktif selesai.')}}><Pause size={16}/> Jeda</button> :
                <button type="button" className="button primary" disabled={!canRun} onClick={() => void run()}>
                  <Play size={16}/>{Object.keys(results).length ? 'Lanjutkan batch' : 'Jalankan batch'}
                </button>}
            </div>
          </section>}
          {step === 3 && <div className="results-actions">
            <button type="button" className="button secondary" disabled={busy} onClick={() => setStep(2)}><ArrowLeft size={16}/> Pengaturan rute</button>
            <div>
              {!demo && (busy
                ? <button type="button" className="button secondary" onClick={() => { stop.current = true }}><Pause size={16}/> Jeda</button>
                : <button type="button" className="button secondary" disabled={!canRetry} onClick={() => void run(true)}><Route size={16}/> Hitung ulang perlu review</button>)}
              {!demo && <label className="radio"><input type="checkbox" checked={includeNetworkDetails}
                onChange={event => setIncludeNetworkDetails(event.target.checked)}/> Sertakan detail rute yang berizin ekspor</label>}
              <button type="button" className="button primary" disabled={exporting || hydrated !== checkpoint} onClick={saveResults}>
                <ArrowDownToLine size={16}/>{exporting ? 'Menyiapkan…' : 'Ekspor hasil Excel'}
              </button>
            </div>
          </div>}
          <Table rows={routingRows} results={results} checks={checks} onSelect={setSelected} selected={selected}/>
          <Detail
            row={resultRow}
            result={results[selected]}
            check={checks[selected]}
            browserKey={health.mapKey}
            mapKeySameAsBackend={health.mapKeySameAsBackend}
            mapKeyInvalidFormat={health.mapKeyInvalidFormat}
            destination={destination}
            canRunSingle={canRun}
            busy={busy}
            onRunSingle={runSingle}
          />
        </>}
      </div>
      <footer><span>Trisakti Route Lab</span><span><Clock3 size={14}/> Asia/Jakarta</span><a href="/kebijakan.html" target="_blank" rel="noreferrer">Ketentuan & privasi</a></footer>
    </main>
  </div>
}

createRoot(document.getElementById('root')).render(<App/>)
