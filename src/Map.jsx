import React, {useEffect, useMemo, useRef, useState} from 'react'
import {MODES} from './domain.mjs'

const DEFAULT_CENTER = {lat: -6.1675, lng: 106.79}
const SOLUTION_ID = 'gmp_mcp_codeassist_v1_aistudio'

const MODE_STYLE = {
  WALK: {color: '#334155', dashed: true, weight: 4, zIndex: 5, className: 'walk', label: 'Jalan kaki'},
  CAR: {color: '#1d4ed8', dashed: false, weight: 5, zIndex: 3, className: 'car', label: 'Mobil'},
  MOTOR: {color: '#d97706', dashed: false, weight: 5, zIndex: 3, className: 'motor', label: 'Motor'},
  BIKE: {color: '#15803d', dashed: false, weight: 5, zIndex: 3, className: 'bike', label: 'Sepeda'},
  TJ: {color: '#0284c7', dashed: false, weight: 5, zIndex: 4, className: 'tj', label: 'Transjakarta'},
  KRL: {color: '#dc2626', dashed: false, weight: 6, zIndex: 4, className: 'krl', label: 'KRL'},
  MRT: {color: '#4338ca', dashed: false, weight: 6, zIndex: 4, className: 'mrt', label: 'MRT Jakarta'},
  LRT: {color: '#a16207', dashed: false, weight: 6, zIndex: 4, className: 'lrt', label: 'LRT'},
  LRTJ: {color: '#a16207', dashed: false, weight: 6, zIndex: 4, className: 'lrtj', label: 'LRT Jakarta'},
  LRTJB: {color: '#9333ea', dashed: false, weight: 6, zIndex: 4, className: 'lrtjb', label: 'LRT Jabodebek'},
  ANGKOT: {color: '#0f766e', dashed: false, weight: 5, zIndex: 4, className: 'angkot', label: 'Mikrotrans / Angkot'},
  TRANSIT_OTHER: {color: '#475569', dashed: false, weight: 5, zIndex: 4, className: 'other', label: 'Transit lain'},
}

let loaderState = null
let activeMapErrorCode = ''
const errorListeners = new Set()

function extractMapErrorCode(args) {
  const joined = args.map(item => (typeof item === 'string' ? item : item?.message || '')).join(' ')
  const match = joined.match(/\b([A-Z][A-Za-z]+MapError)\b/)
  return match ? match[1] : ''
}

function formatMapError(code, fallbackMessage = '') {
  const originHint = typeof window !== 'undefined' && window.location?.origin
    ? `${window.location.origin}/*`
    : 'URL domain Preview/*'
  switch (code) {
    case 'RefererNotAllowedMapError':
      return {
        code,
        message: `Domain Preview tidak diizinkan oleh GOOGLE_MAPS_BROWSER_KEY (${code}). Di Google Cloud Console → APIs & Services → Credentials → pilih browser key → Application restrictions → Websites, tambahkan referrer: ${originHint}`,
      }
    case 'ApiNotActivatedMapError':
      return {
        code,
        message: `Maps JavaScript API belum aktif untuk key ini (${code}). Buka Google Cloud Console → APIs & Services → Enabled APIs & services dan aktifkan "Maps JavaScript API" (serta cek API restrictions di Credentials).`,
      }
    case 'InvalidKeyMapError':
      return {
        code,
        message: `GOOGLE_MAPS_BROWSER_KEY tidak valid (${code}). Periksa nilai key di Secrets / .env dan cocokkan dengan Google Cloud Console → APIs & Services → Credentials.`,
      }
    case 'BillingNotEnabledMapError':
      return {
        code,
        message: `Billing proyek belum aktif untuk Maps JavaScript API (${code}). Buka Google Cloud Console → Billing dan hubungkan proyek ke akun billing aktif.`,
      }
    case 'OverQuotaMapError':
      return {
        code,
        message: `Kuota Maps JavaScript API tercapai (${code}). Periksa kuota di Google Cloud Console → APIs & Services → Maps JavaScript API → Quotas & System Limits.`,
      }
    case 'ApiTargetBlockedMapError':
      return {
        code,
        message: `API restrictions key memblokir Maps JavaScript API (${code}). Tambahkan Maps JavaScript API pada daftar API restrictions di Credentials.`,
      }
    case 'ExpiredKeyMapError':
      return {
        code,
        message: `GOOGLE_MAPS_BROWSER_KEY sudah kedaluwarsa atau dinonaktifkan (${code}). Buat atau perbarui key di Google Cloud Console → Credentials.`,
      }
    case 'MissingKeyMapError':
      return {
        code,
        message: `Browser key Google Maps tidak terbaca (${code}). Isi GOOGLE_MAPS_BROWSER_KEY di Secrets atau .env.`,
      }
    case 'GM_AUTH_FAILURE':
      return {
        code,
        message: `Autentikasi Maps JavaScript API gagal (${code}). Cek GOOGLE_MAPS_BROWSER_KEY di Credentials: pastikan Maps JavaScript API aktif, Billing aktif, dan HTTP referrer mengizinkan ${originHint}`,
      }
    case 'SCRIPT_LOAD_ERROR':
      return {
        code,
        message: `Skrip Maps JavaScript API gagal dimuat (${code}). Periksa koneksi jaringan browser Preview atau pemblokir skrip ke maps.googleapis.com.`,
      }
    default:
      return {
        code: code || 'MAP_LOAD_ERROR',
        message: fallbackMessage || `Google Maps gagal dimuat (${code || 'MAP_LOAD_ERROR'}). Periksa GOOGLE_MAPS_BROWSER_KEY, aktivasi Maps JavaScript API, dan izin domain Preview.`,
      }
  }
}

function installConsoleObserver() {
  if (typeof window === 'undefined' || window.__routeLabConsolePatched) return
  window.__routeLabConsolePatched = true
  const originalError = console.error.bind(console)
  console.error = (...args) => {
    const code = extractMapErrorCode(args)
    if (code) {
      activeMapErrorCode = code
      for (const listener of errorListeners) listener(code)
    }
    originalError(...args)
  }
}

function loadMap(key) {
  installConsoleObserver()
  if (window.google?.maps?.importLibrary && loaderState?.key === key) {
    return Promise.resolve(window.google.maps)
  }
  if (loaderState && loaderState.key === key && !loaderState.failed) {
    return loaderState.promise
  }

  activeMapErrorCode = ''
  const existingScripts = document.querySelectorAll('script[data-route-lab-maps="true"]')
  for (const node of existingScripts) node.remove()

  const url = new URL('https://maps.googleapis.com/maps/api/js')
  url.search = new URLSearchParams({key, v: 'weekly', loading: 'async', callback: 'routeLabMapReady'})

  const entry = {key, failed: false, promise: null}
  entry.promise = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.dataset.routeLabMaps = 'true'
    const rejectWith = (fallbackCode, fallbackMsg = '') => {
      entry.failed = true
      script.remove()
      const detectedCode = activeMapErrorCode || fallbackCode
      const formatted = formatMapError(detectedCode, fallbackMsg)
      const err = new Error(formatted.message)
      err.code = formatted.code
      reject(err)
    }
    window.routeLabMapReady = () => {
      if (window.google?.maps) {
        resolve(window.google.maps)
      } else {
        rejectWith('MAP_LOAD_ERROR', 'Objek google.maps tidak tersedia setelah skrip dimuat.')
      }
    }
    window.gm_authFailure = () => {
      const detected = activeMapErrorCode || 'GM_AUTH_FAILURE'
      for (const listener of errorListeners) listener(detected)
      rejectWith(detected)
    }
    script.src = url.toString()
    script.async = true
    script.onerror = () => rejectWith('SCRIPT_LOAD_ERROR')
    document.head.append(script)
  })
  loaderState = entry
  return entry.promise
}

function normalizeLatLng(point) {
  if (!point) return null
  const lat = Number(point.lat)
  const lng = Number(point.lng ?? point.lon)
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  return {lat, lng}
}

function inspectPayloadPolylines(result) {
  const legs = Array.isArray(result?.legs) ? result.legs : []
  const validLegs = legs.filter(leg => Array.isArray(leg.points) && leg.points.length >= 2)
  const missingLegs = legs.filter(leg => !Array.isArray(leg.points) || leg.points.length < 2)
  const hasRouteFallback = Array.isArray(result?.routePoints) && result.routePoints.length >= 2

  if (!legs.length && !hasRouteFallback) {
    return {
      totalLegs: 0,
      drawnCount: 0,
      missingLegs: [],
      hasRouteFallback: false,
      diagnostic: 'Payload hasil routing belum berisi segmen rute (legs kosong). Jalankan ulang perhitungan rute untuk responden ini.',
    }
  }
  if (!validLegs.length && !hasRouteFallback) {
    const modeNames = [...new Set(missingLegs.map(leg => MODES[leg.mode] || leg.mode))].join(', ')
    return {
      totalLegs: legs.length,
      drawnCount: 0,
      missingLegs,
      hasRouteFallback: false,
      diagnostic: `Peta tampil, tetapi ${legs.length} segmen pada payload routing (${modeNames}) tidak memiliki titik koordinat encodedPolyline dari Google Routes API (mis. langkah terlalu pendek atau geometri polyline tidak dikembalikan).`,
    }
  }
  if (!validLegs.length && hasRouteFallback) {
    return {
      totalLegs: legs.length,
      drawnCount: 1,
      missingLegs,
      hasRouteFallback: true,
      diagnostic: 'Polyline tingkat langkah tidak tersedia; menampilkan garis rute utama dari polyline ringkasan Google Routes API.',
    }
  }
  if (missingLegs.length > 0) {
    const missingNames = [...new Set(missingLegs.map(leg => MODES[leg.mode] || leg.mode))].join(', ')
    return {
      totalLegs: legs.length,
      drawnCount: validLegs.length,
      missingLegs,
      hasRouteFallback: false,
      diagnostic: `Catatan: ${missingLegs.length} dari ${legs.length} segmen (${missingNames}) tidak mengembalikan titik polyline pada payload routing.`,
    }
  }
  return {
    totalLegs: legs.length,
    drawnCount: validLegs.length,
    missingLegs: [],
    hasRouteFallback: false,
    diagnostic: '',
  }
}

export default function RouteMap({result, row, browserKey, mapKeySameAsBackend, mapKeyInvalidFormat, destination}) {
  const element = useRef(null)
  const overlaysRef = useRef({map: null, lines: [], markers: [], infoWindow: null})
  const [errorState, setErrorState] = useState(null)

  const envBrowserKey = (import.meta.env?.VITE_GOOGLE_MAPS_BROWSER_KEY || '').trim()
  const effectiveKey = (browserKey || envBrowserKey || '').trim()

  const resolvedDestination = useMemo(
    () => normalizeLatLng(result?.destination) || normalizeLatLng(destination) || DEFAULT_CENTER,
    [result?.destination, destination],
  )

  const polylineInfo = useMemo(() => inspectPayloadPolylines(result), [result])

  const renderKey = useMemo(() => JSON.stringify({
    status: result?.status,
    meters: result?.meters,
    seconds: result?.seconds,
    proxyOrigin: result?.proxyOrigin,
    destination: resolvedDestination,
    transfer: {
      boardingStation: result?.transfer?.boardingStation,
      boardingPoint: result?.transfer?.boardingPoint,
      alightingStation: result?.transfer?.alightingStation,
      alightingPoint: result?.transfer?.alightingPoint,
    },
    legs: (result?.legs || []).map(leg => [leg.mode, leg.line, leg.meters, leg.points?.length || 0]),
    routePoints: result?.routePoints?.length || 0,
  }), [result, resolvedDestination])

  useEffect(() => {
    setErrorState(null)
  }, [effectiveKey])

  useEffect(() => {
    if (!effectiveKey) return undefined
    const onAsyncMapError = code => {
      setErrorState(formatMapError(code))
    }
    errorListeners.add(onAsyncMapError)
    return () => {
      errorListeners.delete(onAsyncMapError)
    }
  }, [effectiveKey])

  useEffect(() => {
    if (!effectiveKey || !element.current) return undefined
    let active = true

    const clearOverlays = () => {
      for (const line of overlaysRef.current.lines) line.setMap(null)
      for (const marker of overlaysRef.current.markers) marker.map = null
      if (overlaysRef.current.infoWindow) overlaysRef.current.infoWindow.close()
      overlaysRef.current.lines = []
      overlaysRef.current.markers = []
    }

    loadMap(effectiveKey).then(async googleMaps => {
      if (!active || !element.current) return
      const [mapsLib, coreLib, markerLib] = await Promise.all([
        googleMaps.importLibrary('maps'),
        googleMaps.importLibrary('core'),
        googleMaps.importLibrary('marker'),
      ])
      if (!active || !element.current) return

      const MapCtor = mapsLib.Map || googleMaps.Map
      const PolylineCtor = mapsLib.Polyline || googleMaps.Polyline
      const InfoWindowCtor = mapsLib.InfoWindow || googleMaps.InfoWindow
      const LatLngBoundsCtor = coreLib.LatLngBounds || googleMaps.LatLngBounds
      const {AdvancedMarkerElement, PinElement} = markerLib

      clearOverlays()
      const map = new MapCtor(element.current, {
        center: resolvedDestination,
        zoom: 12,
        mapId: 'DEMO_MAP_ID',
        internalUsageAttributionIds: [SOLUTION_ID],
        streetViewControl: false,
        mapTypeControl: false,
      })
      const infoWindow = new InfoWindowCtor()
      const bounds = new LatLngBoundsCtor()
      const lines = []
      const markers = []
      let pointsCount = 0

      const addMarker = ({position, title, detail, glyph, background, borderColor, glyphColor = '#ffffff'}) => {
        if (!position) return
        bounds.extend(position)
        pointsCount += 1
        const pin = new PinElement({
          glyph,
          background,
          borderColor,
          glyphColor,
          scale: 1,
        })
        const marker = new AdvancedMarkerElement({
          map,
          position,
          title,
          content: pin.element,
        })
        marker.addListener('click', () => {
          infoWindow.setContent(`<div><strong>${title}</strong>${detail ? `<div>${detail}</div>` : ''}</div>`)
          infoWindow.open({anchor: marker, map})
        })
        markers.push(marker)
      }

      const legs = Array.isArray(result?.legs) ? result.legs : []
      let drawnPolylines = 0
      const allPolylinePoints = []

      for (const leg of legs) {
        const path = Array.isArray(leg.points)
          ? leg.points.map(([lat, lng]) => ({lat: Number(lat), lng: Number(lng)})).filter(pt => Number.isFinite(pt.lat) && Number.isFinite(pt.lng))
          : []
        if (path.length < 2) continue
        drawnPolylines += 1
        const style = MODE_STYLE[leg.mode] || MODE_STYLE.TRANSIT_OTHER
        for (const pt of path) {
          bounds.extend(pt)
          allPolylinePoints.push(pt)
          pointsCount += 1
        }
        lines.push(new PolylineCtor({
          map,
          path,
          strokeColor: style.color,
          strokeOpacity: style.dashed ? 0 : 0.92,
          strokeWeight: style.weight,
          zIndex: style.zIndex,
          ...(style.dashed ? {
            icons: [{
              icon: {path: 'M 0,-1 0,1', strokeOpacity: 1, strokeColor: style.color, scale: 2.6},
              offset: '0',
              repeat: '11px',
            }],
          } : {}),
        }))
      }

      if (drawnPolylines === 0 && Array.isArray(result?.routePoints) && result.routePoints.length >= 2) {
        const fallbackPath = result.routePoints
          .map(([lat, lng]) => ({lat: Number(lat), lng: Number(lng)}))
          .filter(pt => Number.isFinite(pt.lat) && Number.isFinite(pt.lng))
        if (fallbackPath.length >= 2) {
          const primaryMode = legs[0]?.mode || 'CAR'
          const style = MODE_STYLE[primaryMode] || MODE_STYLE.CAR
          for (const pt of fallbackPath) {
            bounds.extend(pt)
            allPolylinePoints.push(pt)
            pointsCount += 1
          }
          lines.push(new PolylineCtor({
            map,
            path: fallbackPath,
            strokeColor: style.color,
            strokeOpacity: 0.9,
            strokeWeight: style.weight,
            zIndex: style.zIndex,
          }))
        }
      }

      const originPos = normalizeLatLng(result?.proxyOrigin) || allPolylinePoints[0] || null
      const originTitle = result?.proxyOrigin?.isProxy || result?.proxyEstimated ? 'Titik proxy asal' : 'Titik asal'
      const originDetail = [
        result?.proxyOrigin?.label || row?.query || '',
        originPos ? `${originPos.lat.toFixed(5)}, ${originPos.lng.toFixed(5)}` : '',
      ].filter(Boolean).join(' · ')
      addMarker({
        position: originPos,
        title: originTitle,
        detail: originDetail,
        glyph: 'A',
        background: '#14634f',
        borderColor: '#0c4234',
      })

      const boardingPos = normalizeLatLng(result?.transfer?.boardingPoint)
      if (boardingPos) {
        addMarker({
          position: boardingPos,
          title: `Stasiun naik${result.transfer.selectionMode === 'AUTO' ? ' (Dipilih otomatis)' : ''}`,
          detail: result.transfer.boardingStation || 'Stasiun keberangkatan',
          glyph: 'N',
          background: '#d97706',
          borderColor: '#92400e',
        })
      }

      const alightingPos = normalizeLatLng(result?.transfer?.alightingPoint)
      if (alightingPos) {
        addMarker({
          position: alightingPos,
          title: 'Stasiun turun',
          detail: result.transfer.alightingStation || 'Stasiun tujuan transit',
          glyph: 'T',
          background: '#7c3aed',
          borderColor: '#5b21b6',
        })
      }

      const destPos = resolvedDestination || allPolylinePoints.at(-1) || null
      addMarker({
        position: destPos,
        title: 'Titik tujuan skenario',
        detail: destPos ? `${destPos.lat.toFixed(5)}, ${destPos.lng.toFixed(5)}` : '',
        glyph: 'B',
        background: '#be123c',
        borderColor: '#881337',
      })

      overlaysRef.current = {map, lines, markers, infoWindow}
      if (!bounds.isEmpty()) {
        if (pointsCount <= 1 && destPos) {
          map.setCenter(destPos)
          map.setZoom(14)
        } else {
          map.fitBounds(bounds, 40)
        }
      }
    }).catch(problem => {
      if (!active) return
      const code = activeMapErrorCode || problem?.code || 'MAP_LOAD_ERROR'
      const formatted = formatMapError(code, problem?.message)
      setErrorState(formatted)
    })

    return () => {
      active = false
      clearOverlays()
    }
  }, [effectiveKey, renderKey, resolvedDestination, result, row?.query])

  if (!effectiveKey) {
    return (
      <div className="map-placeholder map-guidance" role="status">
        <strong>Peta Google Maps belum aktif</strong>
        {mapKeySameAsBackend ? (
          <p>
            <code>GOOGLE_MAPS_BROWSER_KEY</code> saat ini bernilai sama dengan <code>GOOGLE_MAPS_API_KEY</code> (key backend) sehingga sengaja disembunyikan demi pemisahan key.
            Buat key browser terpisah di Google Cloud Console → APIs & Services → Credentials (aktifkan <strong>Maps JavaScript API</strong> dan batasi dengan HTTP referrers untuk domain Preview), lalu simpan ke Secret <code>GOOGLE_MAPS_BROWSER_KEY</code>.
          </p>
        ) : mapKeyInvalidFormat ? (
          <p>
            Nilai <code>GOOGLE_MAPS_BROWSER_KEY</code> di konfigurasi server tidak valid. Periksa Secret <code>GOOGLE_MAPS_BROWSER_KEY</code> di lingkungan server / <code>.env</code>, pastikan terpisah dari <code>GOOGLE_MAPS_API_KEY</code>, lalu muat ulang halaman.
          </p>
        ) : (
          <p>
            Isi environment variable / Secret <code>GOOGLE_MAPS_BROWSER_KEY</code> (terpisah dari key backend <code>GOOGLE_MAPS_API_KEY</code>) dengan <strong>Maps JavaScript API</strong> aktif dan pembatasan HTTP referrer untuk Preview, lalu klik <em>Uji koneksi backend</em> atau muat ulang halaman.
          </p>
        )}
      </div>
    )
  }

  if (errorState) {
    return (
      <div className="map-placeholder map-guidance map-error" role="alert">
        <strong>Google Maps gagal dimuat ({errorState.code})</strong>
        <p>{errorState.message}</p>
      </div>
    )
  }

  const uniqueLegendModes = [...new Set((result?.legs || []).map(leg => leg.mode).filter(Boolean))]
  const hasOriginMarker = Boolean(normalizeLatLng(result?.proxyOrigin) || polylineInfo.drawnCount > 0)
  const hasBoardingMarker = Boolean(normalizeLatLng(result?.transfer?.boardingPoint))
  const hasAlightingMarker = Boolean(normalizeLatLng(result?.transfer?.alightingPoint))

  return (
    <div className="map-wrap">
      <div className="map" ref={element} aria-label="Peta Google dengan marker dan garis rute"/>
      <div className="map-legend" aria-label="Legenda peta rute">
        {uniqueLegendModes.map(mode => {
          const style = MODE_STYLE[mode] || MODE_STYLE.TRANSIT_OTHER
          return (
            <span className="legend-item" key={mode}>
              <i className={'legend-line line-' + style.className + (style.dashed ? ' line-dashed' : '')}/>
              {MODES[mode] || style.label}
            </span>
          )
        })}
        {hasOriginMarker && <span className="legend-item"><i className="legend-pin pin-origin">A</i>Asal / Proxy</span>}
        {hasBoardingMarker && <span className="legend-item"><i className="legend-pin pin-board">N</i>Stasiun naik</span>}
        {hasAlightingMarker && <span className="legend-item"><i className="legend-pin pin-alight">T</i>Stasiun turun</span>}
        <span className="legend-item"><i className="legend-pin pin-dest">B</i>Tujuan</span>
      </div>
      {polylineInfo.diagnostic && (
        <p className={'map-diagnostic' + (polylineInfo.drawnCount === 0 ? ' map-diagnostic-warn' : '')} role="status">
          {polylineInfo.diagnostic}
        </p>
      )}
    </div>
  )
}
