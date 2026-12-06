import express from 'express'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {readPoint} from './src/domain.mjs'
import {parseInput, planGoogle, validKey} from './src/google.mjs'

const root = path.dirname(fileURLToPath(import.meta.url))

export function readConfig(env = process.env) {
  const key = (env.GOOGLE_MAPS_API_KEY || env.VITE_GOOGLE_MAPS_API_KEY || '').trim()
  const mapKey = (env.GOOGLE_MAPS_BROWSER_KEY || env.VITE_GOOGLE_MAPS_BROWSER_KEY || '').trim()
  return {
    key,
    mapKey,
    destination: readPoint(env.CAMPUS_LAT, env.CAMPUS_LON) || {lat: -6.1675, lon: 106.7900},
  }
}

function proxySafeErrorStatus(httpStatus) {
  if (httpStatus === 429) return 429
  if (httpStatus === 400 || httpStatus === 413 || httpStatus === 404 || httpStatus === 422) return httpStatus
  if (httpStatus === 401 || httpStatus === 403) return 422
  if (httpStatus === 502 || httpStatus === 503 || httpStatus === 504) return 422
  return 500
}

function redactSecrets(text, ...secrets) {
  let safe = String(text || '')
  safe = safe.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED]')
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.trim().length >= 4) {
      const clean = secret.trim()
      const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const replacement = validKey(clean) ? '[REDACTED]' : '[alamat disamarkan]'
      safe = safe.replace(new RegExp(escaped, 'gi'), replacement)
    }
  }
  return safe
}

export async function createApp(config = readConfig(), options = {}) {
  const app = express()
  app.disable('x-powered-by')
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    res.set('X-Route-Lab-Handler', 'express')
    next()
  })
  app.use('/api', express.json({limit: '64kb'}))
  app.get('/api/health', (_req, res) => {
    const backendValid = validKey(config.key)
    const browserValid = validKey(config.mapKey)
    const mapKeySameAsBackend = Boolean(config.mapKey && config.key && config.mapKey === config.key)
    const mapKey = browserValid && !mapKeySameAsBackend ? config.mapKey : ''
    const payload = {
      ok: true,
      handler: 'express',
      service: 'trisakti-route-lab',
      configured: backendValid,
      mapKey,
      mapKeyConfigured: Boolean(mapKey),
      mapKeySameAsBackend,
      mapKeyInvalidFormat: Boolean(config.mapKey && !browserValid),
      destination: config.destination,
    }
    console.log(`[api] GET /api/health -> 200 configured=${payload.configured} mapKeyConfigured=${payload.mapKeyConfigured}`)
    return res.json(payload)
  })

  let active = 0
  app.post('/api/route', async (req, res) => {
    const manualKey = req.get('X-Route-Lab-Key')
    const key = manualKey ?? config.key
    if (!validKey(key)) {
      console.log('[api] POST /api/route -> 400 code=MISSING_KEY source=backend')
      return res.status(400).json({
        status: 'ERROR',
        code: 'MISSING_KEY',
        errorType: 'api_config',
        source: 'backend',
        reason: 'API key Google Maps belum terpasang. Isi GOOGLE_MAPS_API_KEY di Secrets server atau masukkan key sesi di pengaturan.',
        cloudConsoleHint: 'Buat atau salin API key dari Google Cloud Console → APIs & Services → Credentials.',
      })
    }
    const input = parseInput(req.body)
    if (!input) {
      console.log('[api] POST /api/route -> 400 code=INVALID_INPUT source=backend')
      return res.status(400).json({
        status: 'ERROR',
        code: 'INVALID_INPUT',
        errorType: 'api_config',
        source: 'backend',
        reason: 'Parameter rute tidak valid.',
      })
    }
    if (active >= 4) {
      console.log('[api] POST /api/route -> 429 code=SERVER_BUSY source=backend')
      return res.status(429).json({
        status: 'ERROR',
        code: 'SERVER_BUSY',
        errorType: 'quota',
        source: 'backend',
        reason: 'Server sedang sibuk. Lanjutkan batch beberapa saat lagi.',
      })
    }
    active += 1
    try {
      const result = await planGoogle(input, key, options.fetcher)
      const sentSummary = Array.isArray(result.sentModes) && result.sentModes.length ? result.sentModes.join(';') : '-'
      console.log(`[api] POST /api/route -> 200 id=${input.rowId || '-'} status=${result.status} modes=${input.modes.join('->')} sent=${sentSummary}`)
      return res.json(result)
    } catch (error) {
      const upstreamStatus = error.upstreamStatus || error.httpStatus || 502
      const status = proxySafeErrorStatus(error.httpStatus || 502)
      const source = error.source || 'google_maps'
      const code = error.code || 'GOOGLE_UNAVAILABLE'
      const errorType = error.errorType || (status === 429 ? 'quota' : 'api_config')
      const api = error.api || ''
      const testedId = error.testedId || input.rowId || ''
      const sentModes = Array.isArray(error.sentModes) ? error.sentModes : []
      const rawReason = error.httpStatus ? error.message : 'Google Maps tidak dapat dijangkau atau responsnya tidak lengkap.'
      const reason = redactSecrets(rawReason, key, manualKey, config.key, input.query)
      const googleMessage = redactSecrets(error.googleMessage || '', key, manualKey, config.key, input.query)
      const cloudConsoleHint = redactSecrets(error.cloudConsoleHint || '', key, manualKey, config.key, input.query)
      console.warn(`[api] POST /api/route -> ${status} id=${testedId || '-'} code=${code} errorType=${errorType} source=${source} api=${api || '-'} upstream=${upstreamStatus} sent=${sentModes.join(';') || '-'}`)
      return res.status(status).json({
        status: 'ERROR',
        code,
        errorType,
        source,
        upstreamStatus,
        ...(api ? {api} : {}),
        ...(testedId ? {testedId} : {}),
        ...(sentModes.length ? {sentModes} : {}),
        ...(googleMessage ? {googleMessage} : {}),
        ...(cloudConsoleHint ? {cloudConsoleHint} : {}),
        reason,
      })
    } finally {
      active -= 1
    }
  })
  app.use('/api', (req, res) => {
    console.log(`[api] ${req.method} ${req.originalUrl} -> 404 code=NOT_FOUND`)
    return res.status(404).json({status: 'ERROR', code: 'NOT_FOUND', errorType: 'preview_access', source: 'backend', reason: 'Endpoint tidak ditemukan.'})
  })
  app.use('/api', (error, _req, res, _next) => {
    if (error?.type === 'entity.too.large') {
      return res.status(413).json({status: 'ERROR', code: 'PAYLOAD_TOO_LARGE', errorType: 'api_config', source: 'backend', reason: 'Payload permintaan rute terlalu besar.'})
    }
    if (error?.type === 'entity.parse.failed' || error instanceof SyntaxError) {
      return res.status(400).json({status: 'ERROR', code: 'INVALID_JSON', errorType: 'api_config', source: 'backend', reason: 'Body permintaan JSON tidak valid.'})
    }
    return res.status(proxySafeErrorStatus(error?.status || 500)).json({
      status: 'ERROR',
      code: 'SERVER_ERROR',
      errorType: 'preview_access',
      source: 'backend',
      reason: 'Terjadi kesalahan internal pada server backend.',
    })
  })
  if (options.apiOnly) return app
  if (options.production) {
    app.use(express.static(path.join(root, 'dist')))
    app.get('/{*splat}', (_req, res) => res.sendFile(path.join(root, 'dist/index.html')))
  } else {
    const {createServer} = await import('vite')
    const vite = await createServer({
      root,
      server: {middlewareMode: true, allowedHosts: true, hmr: process.env.DISABLE_HMR === 'true' ? false : undefined},
      appType: 'spa',
    })
    app.use(vite.middlewares)
  }
  return app
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = await createApp(undefined, {production: process.argv.includes('--production')})
  const port = Number(process.env.PORT || 3000)
  app.listen(port, '0.0.0.0', () => console.log('Trisakti Route Lab · port ' + port))
}
