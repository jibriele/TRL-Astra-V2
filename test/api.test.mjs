import {test} from 'node:test'
import assert from 'node:assert/strict'
import {parseApiResponse, requestBackendJson, resolveApiUrl} from '../src/api.mjs'

test('resolveApiUrl builds canonical backend endpoint URLs', () => {
  assert.equal(resolveApiUrl('/api/route', '/', 'https://preview.example'), 'https://preview.example/api/route')
  assert.equal(resolveApiUrl('api/route', '/app/', 'https://preview.example'), 'https://preview.example/app/api/route')
  assert.equal(resolveApiUrl('/api/health', '/app', 'https://preview.example'), 'https://preview.example/app/api/health')
})

test('parseApiResponse returns parsed JSON for valid backend payloads', async () => {
  const response = Response.json({status: 'OK', meters: 1200}, {status: 200})
  const parsed = await parseApiResponse(response, '/api/route')
  assert.equal(parsed.isJson, true)
  assert.equal(parsed.ok, true)
  assert.deepEqual(parsed.data, {status: 'OK', meters: 1200})
})

test('parseApiResponse reports a clear diagnostic error for HTML 200 SPA fallback', async () => {
  const response = new Response('<!doctype html><html><body>SPA</body></html>', {
    status: 200,
    statusText: 'OK',
    headers: {'Content-Type': 'text/html; charset=utf-8'},
  })
  const parsed = await parseApiResponse(response, '/api/route')
  assert.equal(parsed.isJson, false)
  assert.equal(parsed.ok, false)
  assert.match(parsed.error, /\/api\/route/)
  assert.match(parsed.error, /HTTP 200/)
  assert.match(parsed.error, /text\/html/)
  assert.match(parsed.error, /HTML/i)
  assert.doesNotMatch(parsed.error, /Unexpected token/)
})

test('parseApiResponse reports a clear diagnostic error for HTML 403/502 proxy errors', async () => {
  const forbidden = new Response('<html><body>Sign in required</body></html>', {
    status: 403,
    statusText: 'Forbidden',
    headers: {'Content-Type': 'text/html'},
  })
  const parsed403 = await parseApiResponse(forbidden, '/api/route')
  assert.equal(parsed403.isJson, false)
  assert.match(parsed403.error, /HTTP 403/)
  assert.match(parsed403.error, /text\/html/)

  const badGateway = new Response('<!DOCTYPE html><html><body>502 Bad Gateway</body></html>', {
    status: 502,
    statusText: 'Bad Gateway',
    headers: {'Content-Type': 'text/html; charset=utf-8'},
  })
  const parsed502 = await parseApiResponse(badGateway, '/api/route')
  assert.equal(parsed502.isJson, false)
  assert.match(parsed502.error, /HTTP 502/)
  assert.match(parsed502.error, /text\/html/)
})

test('parseApiResponse handles empty or plain-text non-JSON responses cleanly', async () => {
  const empty = new Response('', {status: 500, headers: {'Content-Type': 'text/plain'}})
  const parsedEmpty = await parseApiResponse(empty, '/api/route')
  assert.equal(parsedEmpty.isJson, false)
  assert.match(parsedEmpty.error, /kosong/i)
  assert.match(parsedEmpty.error, /HTTP 500/)

  const plain = new Response('Internal Server Error', {status: 500, headers: {'Content-Type': 'text/plain'}})
  const parsedPlain = await parseApiResponse(plain, '/api/route')
  assert.equal(parsedPlain.isJson, false)
  assert.match(parsedPlain.error, /bukan JSON/i)
  assert.match(parsedPlain.error, /text\/plain/)
})

test('requestBackendJson sends Accept: application/json and same-origin credentials', async () => {
  const seen = []
  const result = await requestBackendJson('/api/route', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({hello: true}),
  }, async (url, init) => {
    seen.push({url, init})
    return Response.json({status: 'ERROR', reason: 'Key kosong'}, {status: 400})
  })
  assert.equal(seen.length, 1)
  assert.equal(seen[0].url, '/api/route')
  assert.equal(seen[0].init.credentials, 'same-origin')
  assert.equal(seen[0].init.headers.Accept, 'application/json')
  assert.equal(result.isJson, true)
  assert.equal(result.data.status, 'ERROR')
})

test('parseApiResponse distinguishes Preview proxy HTML 403 without express handler header', async () => {
  const proxy403 = new Response('<html><body>403 Forbidden</body></html>', {
    status: 403,
    statusText: 'Forbidden',
    headers: {'Content-Type': 'text/html'},
  })
  const parsed = await parseApiResponse(proxy403, '/api/route', 'https://preview.example/api/route')
  assert.equal(parsed.isJson, false)
  assert.equal(parsed.errorType, 'preview_access')
  assert.equal(parsed.meta.handler, '')
  assert.match(parsed.error, /proxy Preview/i)
  assert.match(parsed.error, /tidak masuk ke handler Express/i)
})
