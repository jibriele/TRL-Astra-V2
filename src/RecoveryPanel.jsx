import React, {useState} from 'react'
import {ArrowDownToLine, Check, CircleHelp, MapPin, Pause, Play, Route, Wrench} from 'lucide-react'
import {PATHWAY_LABELS, PRIORITY_TEST_IDS} from './recovery.mjs'
import {readPoint} from './domain.mjs'

const number = new Intl.NumberFormat('id-ID')
const formatKm = meters => Number.isFinite(meters)
  ? (meters / 1000).toLocaleString('id-ID', {maximumFractionDigits: 2}) + ' km'
  : '—'

export function OriginConfirmBox({row, info, onConfirm, busy}) {
  const [customQuery, setCustomQuery] = useState('')
  const [customCity, setCustomCity] = useState(row?.city || '')
  const [customLat, setCustomLat] = useState('')
  const [customLon, setCustomLon] = useState('')
  const [error, setError] = useState('')

  if (!row || !info) return null
  const candidates = info.originCandidates || []

  function submitCustom(event) {
    event.preventDefault()
    const trimmedQuery = customQuery.trim()
    const hasCoords = customLat.trim() !== '' || customLon.trim() !== ''
    const point = hasCoords ? readPoint(customLat, customLon) : null
    if (hasCoords && !point) {
      setError('Koordinat belum valid. Pastikan latitude sekitar -6.x dan longitude 106.x.')
      return
    }
    if (!trimmedQuery && !point) {
      setError('Masukkan nama wilayah/kecamatan atau koordinat asal terlebih dahulu.')
      return
    }
    setError('')
    onConfirm(row, {
      label: trimmedQuery || `${point.lat.toFixed(5)}, ${point.lon.toFixed(5)}`,
      query: trimmedQuery || `${point.lat.toFixed(5)}, ${point.lon.toFixed(5)}`,
      city: customCity.trim() || row.city || '',
      point,
      precision: point ? 'ADMINISTRATIVE_CENTER_PROXY' : 'DISTRICT_AREA',
    })
    setCustomQuery('')
    setCustomLat('')
    setCustomLon('')
  }

  return <div className="origin-confirm-box">
    <div className="origin-confirm-head">
      <strong><MapPin size={15}/> Konfirmasi titik asal {row.id || 'Baris ' + row.key}</strong>
      <p>{info.reason}</p>
    </div>
    {candidates.length > 0 && <div className="candidate-list">
      {candidates.map((cand, idx) => <button key={idx} type="button" className="button secondary candidate-btn" disabled={busy}
        onClick={() => onConfirm(row, cand)}>
        {cand.label}
      </button>)}
    </div>}
    <form className="origin-custom-form" onSubmit={submitCustom}>
      <input type="text" placeholder="Atau tulis kecamatan / alamat spesifik (mis. Cibinong, Kabupaten Bogor)" value={customQuery}
        onChange={e => setCustomQuery(e.target.value)} disabled={busy}/>
      <input type="text" placeholder="Kota / Kabupaten" value={customCity}
        onChange={e => setCustomCity(e.target.value)} disabled={busy}/>
      <input inputMode="decimal" placeholder="Lat (opsional)" value={customLat}
        onChange={e => setCustomLat(e.target.value)} disabled={busy}/>
      <input inputMode="decimal" placeholder="Lon (opsional)" value={customLon}
        onChange={e => setCustomLon(e.target.value)} disabled={busy}/>
      <button type="submit" className="button primary" disabled={busy}>Simpan & masukkan antrean</button>
    </form>
    {error && <p className="origin-error">{error}</p>}
  </div>
}

export function RecoveryRecap({recap, demo, onDownloadBackup, busy}) {
  if (!recap) return null
  return <section className="panel recap-panel" aria-label="Rekap pemulihan jarak">
    <div className="panel-head">
      <div>
        <h2>Rekap pemulihan jarak</h2>
        <p>
          Mode aktif: <strong>{demo ? 'Simulasi (data sintetis)' : 'Live Google Maps'}</strong>
          {' · '}Total jarak terukur: {number.format(recap.liveTotal)} live · {number.format(recap.simulatedTotal)} simulasi
        </p>
      </div>
      {onDownloadBackup && <button type="button" className="button secondary" disabled={busy} onClick={onDownloadBackup}>
        <ArrowDownToLine size={16}/> Simpan backup sesi (.json)
      </button>}
    </div>
    <div className="recap-grid">
      <div className="recap-card recap-preserved">
        <span>Hasil lama dipertahankan</span>
        <strong>{number.format(recap.preservedOld)}</strong>
        <small>Jarak total lama tidak ditimpa</small>
      </div>
      <div className="recap-card recap-new">
        <span>Jarak total baru</span>
        <strong>{number.format(recap.newTotalDistances)}</strong>
        <small>{number.format(recap.liveNew)} live · {number.format(recap.simulatedNew)} simulasi</small>
      </div>
      <div className="recap-card recap-partial">
        <span>Masih parsial</span>
        <strong>{number.format(recap.stillPartial)}</strong>
        <small>Bagian hilang dicatat per ID</small>
      </div>
      <div className="recap-card recap-alt">
        <span>Kandidat alternatif</span>
        <strong>{number.format(recap.alternativeCandidates)}</strong>
        <small>Disimpan di kolom alternatif + operator asli</small>
      </div>
      <div className="recap-card recap-confirm">
        <span>Butuh konfirmasi asal</span>
        <strong>{number.format(recap.needsOriginConfirmation)}</strong>
        <small>Menunggu pilihan wilayah/koordinat</small>
      </div>
    </div>
  </section>
}

export function RecoveryPanel({
  recoveryPlan,
  recap,
  priorityRows,
  pilotReport,
  pilotMode,
  demo,
  canRun,
  busy,
  recoveryProgress,
  onRunPilot,
  onRunRecovery,
  onPause,
  onDownloadBackup,
  onSelectRow,
  onConfirmOrigin,
  rows,
}) {
  const [showConfirmList, setShowConfirmList] = useState(false)
  if (!recoveryPlan) return null
  const {counts, uniqueOriginQueryCount, byRow} = recoveryPlan

  const confirmRows = rows.filter(row => byRow[row.key]?.pathway === 'NEEDS_ORIGIN_CONFIRMATION')
  const hasStartedRecovery = Boolean(recoveryProgress && recoveryProgress.complete > 0 && recoveryProgress.complete < recoveryProgress.total)

  const pathwayItems = [
    {key: 'TRANSFER_WALK_GAP', label: PATHWAY_LABELS.TRANSFER_WALK_GAP, count: counts.TRANSFER_WALK_GAP, note: 'Hitung jalan kaki transfer & cek sambungan'},
    {key: 'ORIGIN_LOOKUP', label: PATHWAY_LABELS.ORIGIN_LOOKUP, count: counts.ORIGIN_LOOKUP, note: `${number.format(uniqueOriginQueryCount)} kueri lokasi unik`},
    {key: 'PARTIAL_ALL_MEASURED', label: PATHWAY_LABELS.PARTIAL_ALL_MEASURED, count: counts.PARTIAL_ALL_MEASURED, note: 'Audit urutan moda & sambungan'},
    {key: 'UNVERIFIED_SERVICE', label: PATHWAY_LABELS.UNVERIFIED_SERVICE, count: counts.UNVERIFIED_SERVICE, note: 'Uji alternatif, operator & koridor'},
    {key: 'UNRECORDED_RECOVERABLE', label: PATHWAY_LABELS.UNRECORDED_RECOVERABLE, count: counts.UNRECORDED_RECOVERABLE, note: 'Siap dihitung dari kamus/proxy'},
    {key: 'NEEDS_ORIGIN_CONFIRMATION', label: PATHWAY_LABELS.NEEDS_ORIGIN_CONFIRMATION, count: counts.NEEDS_ORIGIN_CONFIRMATION, note: 'Pilih kota/kabupaten atau isi asal'},
  ]

  return <>
    <section className="panel recovery-panel" aria-label="Pemulihan jarak kosong">
      <div className="panel-head">
        <div>
          <h2>Pemulihan jarak kosong</h2>
          <p>
            Status aktual sesi: <strong>{number.format(counts.totalRows)}</strong> baris ({number.format(counts.withTotal)} punya jarak total,{' '}
            <strong>{number.format(counts.withoutTotal)}</strong> belum punya jarak total, {number.format(counts.excluded)} dikecualikan).
          </p>
        </div>
        <span className={'mode-badge ' + (demo ? 'mode-sim' : 'mode-live')}>
          {demo ? 'Mode Simulasi' : 'Mode Live Google Maps'}
        </span>
      </div>

      <div className="pathway-grid">
        {pathwayItems.map(item => <div key={item.key} className={'pathway-card' + (item.count > 0 ? ' pathway-active' : '')}>
          <span>{item.label}</span>
          <strong>{number.format(item.count)}</strong>
          <small>{item.note}</small>
        </div>)}
      </div>

      <div className="recovery-actions">
        {recoveryProgress && <div className="progress" aria-live="polite">
          <progress value={recoveryProgress.complete} max={recoveryProgress.total || 1}/>
          <span>Pemulihan: {recoveryProgress.complete} / {recoveryProgress.total} baris diproses</span>
        </div>}

        <div className="recovery-btn-group">
          {priorityRows.length > 0 && <button type="button" className="button secondary" disabled={!canRun || busy} onClick={onRunPilot}>
            <Wrench size={16}/> Uji {priorityRows.length} ID target dulu ({priorityRows.map(r => r.id).join(', ')})
          </button>}

          {confirmRows.length > 0 && <button type="button" className="button secondary" disabled={busy}
            onClick={() => setShowConfirmList(v => !v)}>
            <MapPin size={16}/> {showConfirmList ? 'Tutup konfirmasi asal' : `Konfirmasi asal (${confirmRows.length})`}
          </button>}

          <button type="button" className="button secondary" disabled={busy} onClick={onDownloadBackup}>
            <ArrowDownToLine size={16}/> Simpan backup sesi
          </button>

          {busy
            ? <button type="button" className="button secondary" onClick={onPause}><Pause size={16}/> Jeda</button>
            : <button type="button" className="button primary" disabled={!canRun || counts.recoverable === 0} onClick={onRunRecovery}>
              <Play size={16}/> {hasStartedRecovery
                ? `Lanjutkan (${number.format(counts.recoverable)} tersisa)`
                : `Pulihkan jarak kosong (${number.format(counts.recoverable)})`}
            </button>}
        </div>
      </div>

      {priorityRows.length === 0 && <p className="recovery-hint">
        <CircleHelp size={15}/> Target uji cepat ({PRIORITY_TEST_IDS.join(', ')}) akan muncul otomatis ketika sesi/backup memuat ID tersebut.
      </p>}

      {pilotReport && pilotReport.length > 0 && <div className="pilot-report" role="region" aria-label="Laporan uji ID target">
        <div className="pilot-report-head">
          <div>
            <h3>Laporan uji target ({pilotReport.length} ID)</h3>
            <p>Mode eksekusi: <strong>{pilotMode === 'SIMULATION' ? 'Simulasi (data sintetis)' : 'Live Google Maps'}</strong></p>
          </div>
          <span className={'mode-badge ' + (pilotMode === 'SIMULATION' ? 'mode-sim' : 'mode-live')}>
            {pilotMode === 'SIMULATION' ? 'Hasil Simulasi' : 'Hasil Uji Live'}
          </span>
        </div>
        <div className="table-scroll">
          <table className="pilot-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Jalur pemulihan</th>
                <th>Yang berhasil diperbaiki</th>
                <th>Jarak tersedia</th>
                <th>Kendala tersisa</th>
              </tr>
            </thead>
            <tbody>
              {pilotReport.map(item => <tr key={item.key}>
                <td className="id-cell">
                  <button type="button" className="link-button" onClick={() => onSelectRow(item.key)}>{item.id}</button>
                  <small>{item.modeLabel}</small>
                </td>
                <td>{PATHWAY_LABELS[item.pathway] || item.pathway}</td>
                <td>{item.fixed}</td>
                <td className="distance">
                  {Number.isFinite(item.totalMeters)
                    ? <strong>{formatKm(item.totalMeters)} (total)</strong>
                    : Number.isFinite(item.partialMeters)
                      ? <span>{formatKm(item.partialMeters)} (parsial)</span>
                      : Number.isFinite(item.altMeters)
                        ? <span>{formatKm(item.altMeters)} (alternatif{item.altOperator ? ` · ${item.altOperator}` : ''})</span>
                        : 'Belum tersedia'}
                </td>
                <td>{item.remainingIssue || <span className="ok-inline"><Check size={14}/> Tidak ada</span>}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
      </div>}

      {showConfirmList && confirmRows.length > 0 && <div className="confirm-list-wrap">
        <div className="confirm-list-head">
          <h3>Baris butuh konfirmasi titik asal ({confirmRows.length})</h3>
          <p>Pilih wilayah Kota/Kabupaten atau masukkan lokasi spesifik. Setelah dikonfirmasi, baris otomatis masuk ke antrean pemulihan.</p>
        </div>
        {confirmRows.slice(0, 12).map(row => <OriginConfirmBox key={row.key} row={row} info={byRow[row.key]} onConfirm={onConfirmOrigin} busy={busy}/>)}
        {confirmRows.length > 12 && <p className="recovery-hint">Menampilkan 12 baris pertama. Pilih baris lain dari tabel untuk mengonfirmasi titik asalnya.</p>}
      </div>}
    </section>

    <RecoveryRecap recap={recap} demo={demo} onDownloadBackup={onDownloadBackup} busy={busy}/>
  </>
}
