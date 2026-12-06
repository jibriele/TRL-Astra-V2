function readBaseUrl() {
  try {
    const base = import.meta.env?.BASE_URL
    return typeof base === 'string' && base.trim() ? base.trim() : '/'
  } catch {
    return '/'
  }
}

export function resolveApiUrl(endpoint, base = readBaseUrl(), origin) {
  const cleanEndpoint = String(endpoint || '').replace(/^\/+/, '')
  const normalizedBase = base.endsWith('/') ? base : base + '/'
  const resolvedPath = (normalizedBase.startsWith('/') ? normalizedBase : '/' + normalizedBase) + cleanEndpoint
  if (origin) return new URL(resolvedPath, origin).toString()
  if (typeof window !== 'undefined' && window.location?.origin) {
    return new URL(resolvedPath, window.location.origin).toString()
  }
  return resolvedPath
}

function looksLikeHtml(contentType, text) {
  if (/\b(?:text\/html|application\/xhtml\+xml)\b/i.test(contentType)) return true
  const trimmed = text.trimStart()
  return /^<(?:!doctype\s+html|html\b|head\b|body\b|pre\b)/i.test(trimmed) || trimmed.startsWith('<')
}

export function describeNonJsonResponse({endpoint, initialUrl, url, status, statusText, contentType, text, redirected, handler}) {
  const target = endpoint || url || '/api/route'
  const statusLabel = status ? `HTTP ${status}${statusText ? ' ' + statusText : ''}` : 'status HTTP tidak diketahui'
  const typeLabel = contentType ? contentType.split(';')[0].trim() : 'tanpa Content-Type'
  const routeTrace = initialUrl && url && initialUrl !== url ? ` (redirect ke ${url})` : ''
  const handlerNote = handler ? ` [handler: ${handler}]` : ' [tidak masuk ke handler Express]'
  const html = looksLikeHtml(contentType || '', text || '')
  if (html && status >= 200 && status < 300) {
    return `Endpoint backend ${target}${routeTrace} mengembalikan halaman HTML (${statusLabel}, Content-Type: ${typeLabel})${handlerNote}, bukan JSON. Permintaan jatuh ke halaman aplikasi/SPA atau Preview proxy belum meneruskan rute ini ke Express.`
  }
  if (html && (status === 401 || status === 403 || redirected)) {
    return `Kegagalan akses Preview: ${target}${routeTrace} ditahan proxy Preview (${statusLabel}, Content-Type: ${typeLabel})${handlerNote}. Muat ulang halaman Preview atau buka Preview di tab baru lalu coba lagi.`
  }
  if (html) {
    return `Kegagalan akses Preview: ${target}${routeTrace} mengembalikan HTML error (${statusLabel}, Content-Type: ${typeLabel})${handlerNote}, bukan JSON. Periksa server backend atau muat ulang Preview.`
  }
  if (!text || !text.trim()) {
    return `Endpoint backend ${target}${routeTrace} mengembalikan respons kosong (${statusLabel}, Content-Type: ${typeLabel})${handlerNote}, bukan JSON.`
  }
  return `Endpoint backend ${target}${routeTrace} mengembalikan respons bukan JSON (${statusLabel}, Content-Type: ${typeLabel})${handlerNote}. Periksa koneksi ke server backend.`
}

export async function parseApiResponse(response, endpoint = '', initialUrl = '') {
  const contentType = response.headers?.get?.('content-type') || ''
  const handler = response.headers?.get?.('x-route-lab-handler') || ''
  const text = await response.text()
  const trimmed = text.trim()
  const url = response.url || endpoint
  const meta = {
    endpoint: endpoint || url,
    initialUrl: initialUrl || endpoint || url,
    finalUrl: url,
    url,
    status: response.status,
    statusText: response.statusText || '',
    contentType,
    redirected: Boolean(response.redirected),
    handler,
  }
  if (!trimmed || looksLikeHtml(contentType, trimmed)) {
    return {
      ok: false,
      isJson: false,
      errorType: 'preview_access',
      data: null,
      error: describeNonJsonResponse({...meta, text}),
      meta,
    }
  }
  try {
    const data = JSON.parse(trimmed)
    if (!data || typeof data !== 'object') {
      return {
        ok: false,
        isJson: false,
        errorType: 'preview_access',
        data: null,
        error: describeNonJsonResponse({...meta, text}),
        meta,
      }
    }
    return {ok: response.ok, isJson: true, errorType: data.errorType || '', data, error: '', meta}
  } catch {
    return {
      ok: false,
      isJson: false,
      errorType: 'preview_access',
      data: null,
      error: describeNonJsonResponse({...meta, text}),
      meta,
    }
  }
}

export async function requestBackendJson(endpoint, init = {}, fetcher = fetch) {
  const url = resolveApiUrl(endpoint)
  const headers = {Accept: 'application/json', ...(init.headers || {})}
  const response = await fetcher(url, {credentials: 'same-origin', ...init, headers})
  return parseApiResponse(response, endpoint, url)
}
