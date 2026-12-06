import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createApp} from '../server.mjs'
import {parseInput, planGoogle} from '../src/google.mjs'

const departure = '2026-12-04T00:30:00Z'
const now = Date.parse(departure)
const key = 'example-session-key-for-tests-1'
const input = {origin: {lat: -6.2, lon: 106.8}, destination: {lat: -6.1675, lon: 106.79}, modes: ['CAR'], departure}
const drive = {distanceMeters: 900, duration: '300s', legs: [{steps: [{travelMode: 'DRIVE', distanceMeters: 900, staticDuration: '300s'}]}]}
const payload = (value, status = 200) => Response.json(value, {status})

test('unspecified transit prioritizes actual TransJakarta inside DKI and rail outside DKI', async () => {
  const variant = (name,meters,duration) => ({distanceMeters:meters,duration,legs:[{steps:[
    {travelMode:'TRANSIT',distanceMeters:meters,transitDetails:{transitLine:{name}}},
  ]}]})
  for (const [originCity,mode] of [['Jakarta Barat','TJ'],['Kota Bekasi','KRL'],['','TJ']]) {
    const query = parseInput({...input,originCity,modeText:'Angkutan Umum (jenis layanan tidak dirinci)',modes:[null]})
    const result = await planGoogle(query,key,async()=>payload({routes:[
      variant('TransJakarta',14000,'1500s'),variant('KRL Commuter Line',16000,'1800s'),
    ]}),now)
    assert.equal(result.status,'ESTIMATED')
    assert.equal(result.legs[0].mode,mode)
    assert.equal(result.meters,mode==='TJ'?14000:16000)
    assert.match(result.reportedModes,/tidak dirinci/)
    assert.ok(result.modeAssumption)
  }
  const lrt = parseInput({...input,modeText:'LRT Jakarta/Jabodebek',modes:[null]})
  assert.equal(lrt.modePlan.primaryMode,'LRT')
})

test('ambiguous ride-hailing routes as motorcycle and explicit GrabCar stays car', async () => {
  const requestModes = []
  for (const [modeText,expected] of [['Ride Hailing / tidak dirinci','TWO_WHEELER'],['Ride Hailing (GrabCar)','DRIVE']]) {
    const result = await planGoogle(parseInput({...input,modeText,modes:[null]}),key,async (_url,options) => {
      requestModes.push(JSON.parse(options.body).travelMode)
      return payload({routes:[{...drive,legs:[{distanceMeters:900}]}]})
    },now)
    assert.equal(requestModes.at(-1),expected)
    assert.equal(result.meters,900)
    if (expected === 'TWO_WHEELER') assert.match(result.modeAssumption,/sepeda motor/)
  }
})

test('missing transfer distance is computed as a walk between verified rail and bus stops', async () => {
  const stop = (name,latitude,longitude) => ({name,location:{latLng:{latitude,longitude}}})
  const krlEnd = stop('Stasiun',-6.185,106.81)
  const busStart = stop('Halte',-6.186,106.811)
  const step = (name,from,to,meters) => ({travelMode:'TRANSIT',distanceMeters:meters,
    transitDetails:{transitLine:{name},stopDetails:{departureStop:from,arrivalStop:to}}})
  const fixture = {duration:'3000s',legs:[{steps:[
    step('KRL Commuter Line',stop('Awal',-6.3,106.8),krlEnd,20000),
    {travelMode:'WALK',staticDuration:'100s'},
    step('TransJakarta',busStart,stop('Grogol',-6.17,106.79),3400),
  ]}]}
  const requested = []
  const result = await planGoogle(parseInput({...input,modes:['KRL','TJ'],
    modeText:'KRL Commuter Line → TransJakarta (Busway)',requiresBrt:true}),key,async (_url,options) => {
    const body = JSON.parse(options.body)
    requested.push(body)
    return payload({routes:body.travelMode === 'WALK' ? [{distanceMeters:210,duration:'180s'}] : [fixture]})
  },now)
  assert.equal(requested.length,2)
  assert.deepEqual(requested[1].origin.location.latLng,krlEnd.location.latLng)
  assert.deepEqual(requested[1].destination.location.latLng,busStart.location.latLng)
  assert.equal(result.meters,23610)
  assert.equal(result.auditStatus,'COMPLETE_ESTIMATE')
  assert.equal(result.legs[1].meters,210)
})

test('driving uses a coordinate waypoint and one Routes API call', async () => {
  const calls = []
  const result = await planGoogle(parseInput(input), key, async (url, options) => {
    calls.push([url, options.headers, JSON.parse(options.body)])
    return payload({routes: [drive]})
  }, now)
  assert.equal(calls.length, 1)
  assert.equal(calls[0][1]['X-Goog-Api-Key'], key)
  assert.equal(calls[0][2].travelMode, 'DRIVE')
  assert.deepEqual(calls[0][2].origin.location.latLng, {latitude: -6.2, longitude: 106.8})
  assert.equal(result.meters, 900)
  assert.equal(result.seconds, 300)
})

test('an ambiguous geocode never reaches Routes API', async () => {
  const urls = []
  const result = await planGoogle(parseInput({...input, origin: null, query: 'Asal Contoh, Jakarta'}), key, async url => {
    urls.push(String(url))
    if (String(url).includes('places:searchText')) return payload({places: []})
    return payload({status: 'OK', results: [{place_id: 'a'}, {place_id: 'b'}]})
  }, now)
  assert.equal(urls.some(u => u.includes('computeRoutes')), false)
  assert.equal(result.status, 'REVIEW')
})

test('transit classifies an observed operator and flags a route that differs from the workbook', async () => {
  const route = {distanceMeters: 1000, duration: '600s', legs: [{steps: [
    {travelMode: 'WALK', staticDuration: '60s', distanceMeters: 50},
    {travelMode: 'TRANSIT', distanceMeters: 950, transitDetails: {
      transitLine: {name: 'MRT Jakarta'}, stopDetails: {departureTime: '2026-12-04T00:32:00Z', arrivalTime: '2026-12-04T00:40:00Z'},
    }},
  ]}]}
  const send = async () => payload({routes: [route]})
  const matching = await planGoogle(parseInput({...input, modes: ['MRT']}), key, send, now)
  const different = await planGoogle(parseInput({...input, modes: ['KRL']}), key, send, now)
  assert.equal(matching.status, 'OK')
  assert.equal(matching.wait, 60)
  assert.equal(different.status, 'REVIEW')
  assert.equal(different.legs[1].mode, 'MRT')
})

test('server returns quota error, does not retry and accepts a manually changed key', async t => {
  const keys = []
  const app = await createApp({key: 'example-server-key-default-2', mapKey: '', destination: input.destination}, {
    apiOnly: true,
    fetcher: async (_url, opts) => {
      keys.push(opts.headers['X-Goog-Api-Key'])
      return keys.length === 1 ? payload({error: {status: 'RESOURCE_EXHAUSTED'}}, 429) : payload({routes: [drive]})
    },
  })
  const server = app.listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port
  const health = await fetch(url + '/api/health').then(res => res.json())
  assert.equal(health.configured, true)
  assert.equal(Object.hasOwn(health, 'key'), false)
  const send = credential => fetch(url + '/api/route', {method: 'POST',
    headers: {'Content-Type': 'application/json', 'X-Route-Lab-Key': credential}, body: JSON.stringify(input)})
  const first = await send(key)
  assert.equal(first.status, 429)
  assert.equal((await first.json()).code, 'GOOGLE_QUOTA')
  assert.deepEqual(keys, [key])
  const replacement = 'replacement-session-key-test-3'
  assert.equal((await send(replacement)).status, 200)
  assert.deepEqual(keys, [key, replacement])
})

test('server always returns JSON (never HTML) for malformed JSON, oversized body, unknown /api path, and HTML upstream errors', async t => {
  const app = await createApp({key, mapKey: '', destination: input.destination}, {
    apiOnly: true,
    fetcher: async () => new Response('<!DOCTYPE html><html><body>502 Bad Gateway</body></html>', {
      status: 502,
      headers: {'Content-Type': 'text/html; charset=utf-8'},
    }),
  })
  const server = app.listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port

  const badJson = await fetch(url + '/api/route', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: '{invalid-json',
  })
  assert.equal(badJson.status, 400)
  assert.match(badJson.headers.get('content-type') || '', /application\/json/)
  assert.equal((await badJson.json()).code, 'INVALID_JSON')

  const tooLarge = await fetch(url + '/api/route', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({query: 'a'.repeat(70000)}),
  })
  assert.equal(tooLarge.status, 413)
  assert.match(tooLarge.headers.get('content-type') || '', /application\/json/)
  assert.equal((await tooLarge.json()).code, 'PAYLOAD_TOO_LARGE')

  const missing = await fetch(url + '/api/unknown')
  assert.equal(missing.status, 404)
  assert.match(missing.headers.get('content-type') || '', /application\/json/)
  assert.equal((await missing.json()).code, 'NOT_FOUND')

  const upstreamHtml = await fetch(url + '/api/route', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(input),
  })
  assert.equal(upstreamHtml.status, 422)
  assert.equal(upstreamHtml.headers.get('x-route-lab-handler'), 'express')
  assert.match(upstreamHtml.headers.get('content-type') || '', /application\/json/)
  const upstreamBody = await upstreamHtml.json()
  assert.equal(upstreamBody.code, 'GOOGLE_NON_JSON')
  assert.equal(upstreamBody.source, 'google_maps')
  assert.equal(upstreamBody.upstreamStatus, 502)
  assert.match(upstreamBody.reason, /bukan JSON/i)
})

test('server maps Google Maps 403 to proxy-safe 422 JSON with source attribution and never exposes API key', async t => {
  const secretKey = 'secret-test-key-never-echo-999'
  const app = await createApp({key: secretKey, mapKey: '', destination: input.destination}, {
    apiOnly: true,
    fetcher: async () => payload({error: {code: 403, status: 'PERMISSION_DENIED', message: 'API key blocked'}}, 403),
  })
  const server = app.listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port

  const res = await fetch(url + '/api/route', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'X-Route-Lab-Key': secretKey},
    body: JSON.stringify(input),
  })
  assert.equal(res.status, 422)
  assert.equal(res.headers.get('x-route-lab-handler'), 'express')
  assert.match(res.headers.get('content-type') || '', /application\/json/)
  const raw = await res.text()
  assert.equal(raw.includes(secretKey), false)
  const body = JSON.parse(raw)
  assert.equal(body.status, 'ERROR')
  assert.equal(body.code, 'GOOGLE_ACCESS')
  assert.equal(body.source, 'google_maps')
  assert.equal(body.upstreamStatus, 403)
  assert.equal(body.api, 'Routes API')
})

test('multimodal M-002 searches nearby KRL stations, picks shortest motor route with valid KRL, uses motor arrival time, and computes walk to Trisakti', async () => {
  const m002Input = {
    origin: {lat: -6.266, lon: 106.48},
    destination: {lat: -6.1675, lon: 106.79},
    query: 'Kantor Bupati Tangerang',
    originPrecision: 'ADMINISTRATIVE_CENTER_PROXY',
    modes: ['MOTOR', 'KRL'],
    departure,
  }
  const requests = []
  const fetcher = async (url, options = {}) => {
    const href = String(url)
    const body = options.body ? JSON.parse(options.body) : null
    requests.push({href, body, headers: options.headers})

    // 1. Nearby search returns 3 KRL station candidates
    if (href.includes('places:searchNearby')) {
      return payload({
        places: [
          {id: 'st-near-no-krl', displayName: {text: 'Stasiun A (Tanpa KRL)'}, location: {latitude: -6.27, longitude: 106.49}, types: ['train_station']},
          {id: 'st-far', displayName: {text: 'Stasiun C (Jauh)'}, location: {latitude: -6.29, longitude: 106.52}, types: ['train_station']},
          {id: 'st-mid-valid', displayName: {text: 'Stasiun B (Valid)'}, location: {latitude: -6.25, longitude: 106.51}, types: ['train_station']},
        ],
      })
    }

    // 2. Motor routes to each candidate station
    if (href.includes('computeRoutes') && body.travelMode === 'TWO_WHEELER') {
      const destId = body.destination?.placeId
      if (destId === 'st-near-no-krl') {
        return payload({routes: [{distanceMeters: 2500, duration: '360s', legs: [{steps: [{travelMode: 'TWO_WHEELER', distanceMeters: 2500, staticDuration: '360s'}]}]}]})
      }
      if (destId === 'st-mid-valid') {
        return payload({routes: [{distanceMeters: 4200, duration: '600s', legs: [{steps: [{travelMode: 'TWO_WHEELER', distanceMeters: 4200, staticDuration: '600s'}]}]}]})
      }
      if (destId === 'st-far') {
        return payload({routes: [{distanceMeters: 9100, duration: '1200s', legs: [{steps: [{travelMode: 'TWO_WHEELER', distanceMeters: 9100, staticDuration: '1200s'}]}]}]})
      }
    }

    // 3. Transit checks: st-near-no-krl returns only TransJakarta (mode mismatch), st-mid-valid returns KRL!
    if (href.includes('computeRoutes') && body.travelMode === 'TRANSIT') {
      if (body.origin?.placeId === 'st-near-no-krl') {
        return payload({
          routes: [{
            distanceMeters: 28000,
            duration: '3600s',
            legs: [{
              steps: [{
                travelMode: 'TRANSIT',
                distanceMeters: 28000,
                transitDetails: {
                  transitLine: {name: 'TransJakarta Koridor 9', nameShort: '9'},
                  stopDetails: {departureStop: {name: 'Halte A'}, arrivalStop: {name: 'Halte Grogol'}, departureTime: '2026-12-04T00:40:00Z', arrivalTime: '2026-12-04T01:30:00Z'},
                },
              }],
            }],
          }],
        })
      }
      if (body.origin?.placeId === 'st-mid-valid') {
        // Verify motor arrival time (departure + 600s = 00:40:00Z) is used as transit departureTime!
        assert.equal(body.departureTime, '2026-12-04T00:40:00.000Z')
        return payload({
          routes: [{
            distanceMeters: 31500,
            duration: '3300s',
            legs: [{
              steps: [
                {
                  travelMode: 'TRANSIT',
                  distanceMeters: 30000,
                  transitDetails: {
                    transitLine: {name: 'KRL Commuter Line', agencies: [{name: 'KAI Commuter'}]},
                    stopDetails: {
                      departureStop: {name: 'Stasiun B (Valid)'},
                      arrivalStop: {name: 'Stasiun Grogol', location: {latLng: {latitude: -6.1618, longitude: 106.7885}}},
                      departureTime: '2026-12-04T00:45:00Z',
                      arrivalTime: '2026-12-04T01:25:00Z',
                    },
                  },
                },
                {travelMode: 'WALK', distanceMeters: 1500, staticDuration: '900s'},
              ],
            }],
          }],
        })
      }
    }

    // 4. Explicit WALK from alighting station to Trisakti Kampus A
    if (href.includes('computeRoutes') && body.travelMode === 'WALK') {
      assert.deepEqual(body.origin.location.latLng, {latitude: -6.1618, longitude: 106.7885})
      assert.deepEqual(body.destination.location.latLng, {latitude: -6.1675, longitude: 106.79})
      return payload({routes: [{distanceMeters: 950, duration: '720s', legs: [{steps: [{travelMode: 'WALK', distanceMeters: 950, staticDuration: '720s'}]}]}]})
    }

    throw new Error('Unexpected fetch: ' + href)
  }

  const result = await planGoogle(parseInput(m002Input), key, fetcher, now)
  assert.equal(result.status, 'ESTIMATED')
  assert.equal(result.proxyEstimated, true)
  assert.equal(result.transfer.selectionMode, 'AUTO')
  assert.equal(result.transfer.boardingStation, 'Stasiun B (Valid)')
  assert.equal(result.transfer.alightingStation, 'Stasiun Grogol')
  assert.equal(result.transfer.checkedStations.length, 2)
  assert.equal(result.transfer.checkedStations[0].outcome, 'OPERATOR_MISMATCH')
  assert.equal(result.transfer.checkedStations[1].outcome, 'SELECTED')
  assert.equal(result.breakdown.roadMeters, 4200)
  assert.equal(result.breakdown.transitMeters, 30000)
  assert.equal(result.breakdown.walkMeters, 950)
  assert.equal(result.breakdown.totalMeters, 35150)
  assert.equal(result.meters, 35150)
  assert.deepEqual(result.legs.map(l => l.mode), ['MOTOR', 'KRL', 'WALK'])
  // Verify st-far was never queried for TRANSIT because st-mid-valid already won!
  const transitCalls = requests.filter(r => r.body?.travelMode === 'TRANSIT')
  assert.equal(transitCalls.length, 2)
  assert.equal(requests[0].headers['X-Goog-Maps-Solution-ID'], 'gmp_mcp_codeassist_v1_aistudio')
})

test('multimodal M-002 uses respondent-recorded boarding station without nearby search', async () => {
  const recordedInput = {
    origin: {lat: -6.266, lon: 106.48},
    destination: {lat: -6.1675, lon: 106.79},
    query: 'Kantor Bupati Tangerang',
    boardingStation: 'Stasiun Tigaraksa',
    modes: ['MOTOR', 'KRL'],
    departure,
  }
  const calls = []
  const fetcher = async (url, options = {}) => {
    const href = String(url)
    const body = options.body ? JSON.parse(options.body) : null
    calls.push(href)
    if (href.includes('places:searchText')) {
      return payload({places: [{id: 'st-tigaraksa', displayName: {text: 'Stasiun Tigaraksa'}, location: {latitude: -6.30, longitude: 106.47}, types: ['train_station']}]})
    }
    if (body?.travelMode === 'TWO_WHEELER') {
      return payload({routes: [{distanceMeters: 5100, duration: '720s', legs: [{steps: [{travelMode: 'TWO_WHEELER', distanceMeters: 5100, staticDuration: '720s'}]}]}]})
    }
    if (body?.travelMode === 'TRANSIT') {
      return payload({
        routes: [{
          distanceMeters: 42000,
          duration: '4200s',
          legs: [{
            steps: [{
              travelMode: 'TRANSIT',
              // Deliberately omit distanceMeters to test null/belum tersedia propagation
              transitDetails: {
                transitLine: {name: 'KRL Commuter Line', agencies: [{name: 'KAI Commuter'}]},
                stopDetails: {
                  departureStop: {name: 'Stasiun Tigaraksa'},
                  arrivalStop: {name: 'Stasiun Grogol', location: {latLng: {latitude: -6.1618, longitude: 106.7885}}},
                  departureTime: '2026-12-04T00:46:00Z',
                  arrivalTime: '2026-12-04T01:46:00Z',
                },
              },
            }],
          }],
        }],
      })
    }
    if (body?.travelMode === 'WALK') {
      return payload({routes: [{distanceMeters: 900, duration: '660s', legs: [{steps: [{travelMode: 'WALK', distanceMeters: 900, staticDuration: '660s'}]}]}]})
    }
    throw new Error('Unexpected call: ' + href)
  }

  const result = await planGoogle(parseInput(recordedInput), key, fetcher, now)
  assert.equal(calls.some(href => href.includes('places:searchNearby')), false)
  assert.equal(result.status, 'ESTIMATED')
  assert.equal(result.transfer.selectionMode, 'RECORDED')
  assert.equal(result.transfer.boardingStation, 'Stasiun Tigaraksa')
  assert.equal(result.transfer.alightingStation, 'Stasiun Grogol')
  assert.equal(result.breakdown.roadMeters, 5100)
  assert.equal(result.breakdown.transitMeters, null)
  assert.equal(result.breakdown.walkMeters, 900)
  assert.equal(result.breakdown.totalMeters, 47100)
  assert.equal(result.meters, 47100)
  assert.match(result.reason, /jarak agregat/)
})

test('multimodal returns REVIEW with reason when Google replaces KRL with another mode on all candidates', async () => {
  const m002Input = {
    origin: {lat: -6.266, lon: 106.48},
    destination: {lat: -6.1675, lon: 106.79},
    query: 'Kantor Bupati Tangerang',
    modes: ['MOTOR', 'KRL'],
    departure,
  }
  const fetcher = async (url, options = {}) => {
    const href = String(url)
    const body = options.body ? JSON.parse(options.body) : null
    if (href.includes('places:searchNearby')) {
      return payload({places: [{id: 'st-1', displayName: {text: 'Stasiun Uji 1'}, location: {latitude: -6.27, longitude: 106.49}, types: ['train_station']}]})
    }
    if (body?.travelMode === 'TWO_WHEELER') {
      return payload({routes: [{distanceMeters: 3000, duration: '420s', legs: [{steps: [{travelMode: 'TWO_WHEELER', distanceMeters: 3000, staticDuration: '420s'}]}]}]})
    }
    if (body?.travelMode === 'TRANSIT') {
      return payload({
        routes: [{
          distanceMeters: 25000,
          duration: '3600s',
          legs: [{
            steps: [{
              travelMode: 'TRANSIT',
              distanceMeters: 25000,
              transitDetails: {
                transitLine: {name: 'TransJakarta', nameShort: '13'},
                stopDetails: {departureStop: {name: 'Halte X'}, arrivalStop: {name: 'Halte Y'}, departureTime: '2026-12-04T00:45:00Z', arrivalTime: '2026-12-04T01:35:00Z'},
              },
            }],
          }],
        }],
      })
    }
    return payload({places: []})
  }

  const result = await planGoogle(parseInput(m002Input), key, fetcher, now)
  assert.equal(result.status, 'REVIEW')
  assert.match(result.reason, /mengganti KRL.*dengan moda lain/i)
  assert.match(result.reason, /Transjakarta/i)
})

test('multimodal M-002 falls back to Routes API station discovery when Places API returns 403', async () => {
  const m002Input = {
    origin: {lat: -6.266, lon: 106.48},
    destination: {lat: -6.1675, lon: 106.79},
    query: 'Kantor Bupati Tangerang',
    originPrecision: 'ADMINISTRATIVE_CENTER_PROXY',
    modes: ['MOTOR', 'KRL'],
    departure,
  }
  let transitCallIndex = 0
  const fetcher = async (url, options = {}) => {
    const href = String(url)
    const body = options.body ? JSON.parse(options.body) : null
    if (href.includes('places.googleapis.com')) {
      return payload({error: {code: 403, status: 'PERMISSION_DENIED', message: 'Places API has not been used'}}, 403)
    }
    if (href.includes('computeRoutes') && body.travelMode === 'TRANSIT') {
      transitCallIndex += 1
      if (transitCallIndex === 1) {
        // Fallback discovery from origin -> destination returns a KRL route departing from Stasiun Daru
        return payload({
          routes: [{
            distanceMeters: 44000,
            duration: '5400s',
            legs: [{
              steps: [{
                travelMode: 'TRANSIT',
                distanceMeters: 39000,
                transitDetails: {
                  transitLine: {name: 'KRL Commuter Line', agencies: [{name: 'KAI Commuter'}]},
                  stopDetails: {
                    departureStop: {name: 'Stasiun Daru', location: {latLng: {latitude: -6.3065, longitude: 106.4978}}},
                    arrivalStop: {name: 'Stasiun Grogol', location: {latLng: {latitude: -6.1618, longitude: 106.7885}}},
                    departureTime: '2026-12-04T00:50:00Z',
                    arrivalTime: '2026-12-04T01:45:00Z',
                  },
                },
              }],
            }],
          }],
        })
      }
      // Second TRANSIT call verifies KRL from Stasiun Daru using motor arrival time
      return payload({
        routes: [{
          distanceMeters: 40000,
          duration: '3900s',
          legs: [{
            steps: [{
              travelMode: 'TRANSIT',
              distanceMeters: 39000,
              transitDetails: {
                transitLine: {name: 'KRL Commuter Line', agencies: [{name: 'KAI Commuter'}]},
                stopDetails: {
                  departureStop: {name: 'Stasiun Daru'},
                  arrivalStop: {name: 'Stasiun Grogol', location: {latLng: {latitude: -6.1618, longitude: 106.7885}}},
                  departureTime: '2026-12-04T00:48:00Z',
                  arrivalTime: '2026-12-04T01:43:00Z',
                },
              },
            }],
          }],
        }],
      })
    }
    if (href.includes('computeRoutes') && body.travelMode === 'TWO_WHEELER') {
      return payload({routes: [{distanceMeters: 6400, duration: '780s', legs: [{steps: [{travelMode: 'TWO_WHEELER', distanceMeters: 6400, staticDuration: '780s'}]}]}]})
    }
    if (href.includes('computeRoutes') && body.travelMode === 'WALK') {
      return payload({routes: [{distanceMeters: 920, duration: '660s', legs: [{steps: [{travelMode: 'WALK', distanceMeters: 920, staticDuration: '660s'}]}]}]})
    }
    throw new Error('Unexpected fetch: ' + href)
  }

  const result = await planGoogle(parseInput(m002Input), key, fetcher, now)
  assert.equal(result.status, 'ESTIMATED')
  assert.equal(result.transfer.selectionMode, 'AUTO')
  assert.equal(result.transfer.boardingStation, 'Stasiun Daru')
  assert.equal(result.transfer.alightingStation, 'Stasiun Grogol')
  assert.equal(result.breakdown.roadMeters, 6400)
  assert.equal(result.breakdown.transitMeters, 39000)
  assert.equal(result.breakdown.walkMeters, 920)
  assert.equal(result.breakdown.totalMeters, 46320)
  assert.equal(result.proxyOrigin.lat, -6.266)
  assert.equal(result.proxyOrigin.lon, 106.48)
})

test('server includes cloudConsoleHint and errorType for 403 API config errors without leaking key', async t => {
  const secretKey = 'secret-key-should-never-leak-1234'
  const app = await createApp({key: secretKey, mapKey: '', destination: input.destination}, {
    apiOnly: true,
    fetcher: async () => payload({
      error: {
        code: 403,
        status: 'PERMISSION_DENIED',
        message: 'Geocoding API has not been used in project before or it is disabled.',
        details: [{reason: 'API_KEY_SERVICE_BLOCKED'}],
      },
    }, 403),
  })
  const server = app.listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/route', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'X-Route-Lab-Key': secretKey},
    body: JSON.stringify(input),
  })
  assert.equal(res.status, 422)
  const raw = await res.text()
  assert.equal(raw.includes(secretKey), false)
  const body = JSON.parse(raw)
  assert.equal(body.errorType, 'api_config')
  assert.match(body.cloudConsoleHint, /APIs & Services/i)
  assert.match(body.cloudConsoleHint, /Billing/i)
})

test('multimodal M-002 falls back to Places Text Search when Geocoding API returns 403', async () => {
  const m002TextOnly = {
    destination: {lat: -6.1675, lon: 106.79},
    query: 'Kantor Bupati Tangerang, Kabupaten Tangerang',
    originPrecision: 'ADMINISTRATIVE_CENTER_PROXY',
    modes: ['MOTOR', 'KRL'],
    departure,
  }
  const fetcher = async (url, options = {}) => {
    const href = String(url)
    const body = options.body ? JSON.parse(options.body) : null
    if (href.includes('maps/api/geocode')) {
      return payload({error_message: 'This API project is not authorized to use this API.', status: 'REQUEST_DENIED'}, 403)
    }
    if (href.includes('places:searchText')) {
      return payload({
        places: [{
          id: 'place-bupati-tgr',
          displayName: {text: 'Kantor Bupati Tangerang'},
          location: {latitude: -6.2667, longitude: 106.4819},
          types: ['local_government_office'],
        }],
      })
    }
    if (href.includes('places:searchNearby')) {
      return payload({
        places: [{
          id: 'st-tigaraksa',
          displayName: {text: 'Stasiun Tigaraksa'},
          location: {latitude: -6.298, longitude: 106.471},
          types: ['train_station'],
        }],
      })
    }
    if (body?.travelMode === 'TWO_WHEELER') {
      return payload({routes: [{distanceMeters: 4800, duration: '600s', legs: [{steps: [{travelMode: 'TWO_WHEELER', distanceMeters: 4800, staticDuration: '600s'}]}]}]})
    }
    if (body?.travelMode === 'TRANSIT') {
      return payload({
        routes: [{
          distanceMeters: 41000,
          duration: '4200s',
          legs: [{
            steps: [{
              travelMode: 'TRANSIT',
              distanceMeters: 40000,
              transitDetails: {
                transitLine: {name: 'KRL Commuter Line', agencies: [{name: 'KAI Commuter'}]},
                stopDetails: {
                  departureStop: {name: 'Stasiun Tigaraksa'},
                  arrivalStop: {name: 'Stasiun Grogol', location: {latLng: {latitude: -6.1618, longitude: 106.7885}}},
                  departureTime: '2026-12-04T00:45:00Z',
                  arrivalTime: '2026-12-04T01:45:00Z',
                },
              },
            }],
          }],
        }],
      })
    }
    if (body?.travelMode === 'WALK') {
      return payload({routes: [{distanceMeters: 950, duration: '720s', legs: [{steps: [{travelMode: 'WALK', distanceMeters: 950, staticDuration: '720s'}]}]}]})
    }
    throw new Error('Unexpected fetch: ' + href)
  }

  const result = await planGoogle(parseInput(m002TextOnly), key, fetcher, now)
  assert.equal(result.status, 'ESTIMATED')
  assert.equal(result.proxyOrigin.label, 'Kantor Bupati Tangerang, Kabupaten Tangerang')
  assert.equal(result.proxyOrigin.lat, -6.2667)
  assert.equal(result.proxyOrigin.lon, 106.4819)
  assert.equal(result.transfer.boardingStation, 'Stasiun Tigaraksa')
  assert.equal(result.transfer.boardingPoint.lat, -6.298)
  assert.equal(result.transfer.boardingPoint.lon, 106.471)
  assert.equal(result.transfer.alightingStation, 'Stasiun Grogol')
  assert.equal(result.transfer.alightingPoint.lat, -6.1618)
  assert.equal(result.transfer.alightingPoint.lon, 106.7885)
  assert.equal(result.breakdown.totalMeters, 45750)
})

test('consecutive same-mode road steps collapse into one leg with merged polyline points and scenario destination', async () => {
  const scenarioDest = {lat: -6.175, lon: 106.827}
  const route = {
    distanceMeters: 15000,
    duration: '1800s',
    legs: [{
      steps: [
        {travelMode: 'DRIVE', distanceMeters: 5000, staticDuration: '600s', polyline: {encodedPolyline: '_p~iF~ps|U_ulLnnqC'}},
        {travelMode: 'DRIVE', distanceMeters: 10000, staticDuration: '1200s', polyline: {encodedPolyline: '_mqNvxq`@_seK_seK'}},
      ],
    }],
  }
  const result = await planGoogle(parseInput({
    origin: {lat: -6.43, lon: 106.84},
    destination: scenarioDest,
    query: 'Cilodong, Kota Depok',
    originPrecision: 'DISTRICT_AREA',
    modes: ['CAR'],
    departure,
  }), key, async () => payload({routes: [route]}), now)

  assert.equal(result.legs.length, 1)
  assert.equal(result.legs[0].mode, 'CAR')
  assert.equal(result.legs[0].meters, 15000)
  assert.equal(result.legs[0].seconds, 1800)
  assert.equal(result.legs[0].stepsCollapsed, 2)
  assert.ok(result.legs[0].points.length >= 3)
  assert.deepEqual(result.destination, scenarioDest)
  assert.equal(result.proxyOrigin.isProxy, true)
})

test('/api/health separates browser key from backend key and keeps CAMPUS_LAT/CAMPUS_LON optional', async t => {
  const {readConfig} = await import('../server.mjs')
  const sameCfg = readConfig({GOOGLE_MAPS_API_KEY: key, GOOGLE_MAPS_BROWSER_KEY: key})
  assert.deepEqual(sameCfg.destination, {lat: -6.1675, lon: 106.79})

  const appSame = await createApp(sameCfg, {apiOnly: true})
  const serverSame = appSame.listen(0, '127.0.0.1')
  t.after(() => serverSame.close())
  await once(serverSame, 'listening')
  const healthSame = await fetch('http://127.0.0.1:' + serverSame.address().port + '/api/health').then(r => r.json())
  assert.equal(healthSame.configured, true)
  assert.equal(healthSame.mapKey, '')
  assert.equal(healthSame.mapKeyConfigured, false)
  assert.equal(healthSame.mapKeySameAsBackend, true)

  const separateBrowserKey = 'browser-only-maps-key-for-test-99'
  const appSep = await createApp(readConfig({
    GOOGLE_MAPS_API_KEY: key,
    GOOGLE_MAPS_BROWSER_KEY: separateBrowserKey,
    CAMPUS_LAT: '-6.175',
    CAMPUS_LON: '106.827',
  }), {apiOnly: true})
  const serverSep = appSep.listen(0, '127.0.0.1')
  t.after(() => serverSep.close())
  await once(serverSep, 'listening')
  const healthSep = await fetch('http://127.0.0.1:' + serverSep.address().port + '/api/health').then(r => r.json())
  assert.equal(healthSep.mapKey, separateBrowserKey)
  assert.equal(healthSep.mapKeyConfigured, true)
  assert.equal(healthSep.mapKeySameAsBackend, false)
  assert.deepEqual(healthSep.destination, {lat: -6.175, lon: 106.827})
})

test('parser keeps Mikrotrans/JakLingko/Angkot as one label and hierarchy prioritizes rail then TransJakarta', async () => {
  const {analyzeModePlan, preflight, readModes} = await import('../src/domain.mjs')
  const m016Text = 'Mikrotrans/JakLingko/Angkot → TransJakarta (Busway)'
  assert.deepEqual(readModes(m016Text), ['ANGKOT', 'TJ'])
  const m016Plan = analyzeModePlan(m016Text)
  assert.equal(m016Plan.primaryMode, 'TJ')
  assert.equal(m016Plan.hasCompositeFeeder, true)
  assert.equal(preflight({key: 2, id: 'M-016', query: 'Pasar Minggu, Jakarta Selatan', modeText: m016Text, modes: readModes(m016Text), originStatus: '', modeStatus: 'UNCERTAIN'}).status, 'READY')

  const m019Plan = analyzeModePlan('Ojek Online → KRL Commuter Line → TransJakarta (Busway)')
  assert.equal(m019Plan.primaryMode, 'KRL')
  assert.deepEqual(m019Plan.transitSequence, ['KRL', 'TJ'])

  const m007Check = preflight({key: 3, id: 'M-007', query: '', modeText: 'KRL Commuter Line', modes: ['KRL'], originStatus: 'NO_ROUTABLE_PROXY', modeStatus: ''})
  assert.equal(m007Check.status, 'REVIEW')
  assert.equal(m007Check.auditStatus, 'MISSING_ORIGIN')
  assert.match(m007Check.reason, /Titik asal belum tersedia/i)
})

test('classifyOperator recognizes PT Transportasi Jakarta as TJ, separates JAK Mikrotrans as ANGKOT, and rejects non-TJ buses', async () => {
  const {classifyOperator} = await import('../src/google.mjs')
  assert.equal(classifyOperator({name: 'Koridor 9', nameShort: '9', agencies: [{name: 'PT Transportasi Jakarta'}]}), 'TJ')
  assert.equal(classifyOperator({name: 'Mikrotrans JAK 30', nameShort: 'JAK-30', agencies: [{name: 'PT Transportasi Jakarta'}]}), 'ANGKOT')
  assert.equal(classifyOperator({name: 'Mayasari Bakti P9B', nameShort: 'P9B', agencies: [{name: 'PT Mayasari Bakti'}]}), 'TRANSIT_OTHER')
})

test('M-004 / M-013 non-TJ bus candidate is flagged UNVERIFIED_SERVICE with observedCandidateMeters and null total', async () => {
  const m004Input = parseInput({
    origin: {lat: -6.22, lon: 106.85},
    destination: {lat: -6.1675, lon: 106.79},
    query: 'Cipinang, Jakarta Timur',
    modeText: 'TransJakarta (Busway)',
    modes: ['TJ'],
    departure,
  })
  const nonTjRoute = {
    distanceMeters: 10540,
    duration: '2400s',
    legs: [{
      steps: [{
        travelMode: 'TRANSIT',
        distanceMeters: 10540,
        transitDetails: {
          transitLine: {name: 'Mayasari Bakti', nameShort: 'P9B', agencies: [{name: 'PT Mayasari Bakti'}]},
          stopDetails: {departureStop: {name: 'Halte A'}, arrivalStop: {name: 'Halte B'}, departureTime: '2026-12-04T00:35:00Z', arrivalTime: '2026-12-04T01:10:00Z'},
        },
      }],
    }],
  }
  const result = await planGoogle(m004Input, key, async url => {
    if (String(url).includes('places')) return payload({places: []})
    return payload({routes: [nonTjRoute]})
  }, now)
  assert.equal(result.status, 'REVIEW')
  assert.equal(result.auditStatus, 'UNVERIFIED_SERVICE')
  assert.equal(result.meters, null)
  assert.equal(result.observedCandidateMeters, 10540)
  assert.match(result.foundModes[0], /Mayasari Bakti/)
})

test('M-016 composite Mikrotrans/JakLingko/Angkot -> TransJakarta keeps TJ segment as PARTIAL_ESTIMATE when feeder is not in Google feed', async () => {
  const m016Input = parseInput({
    origin: {lat: -6.28, lon: 106.84},
    destination: {lat: -6.1675, lon: 106.79},
    query: 'Pasar Minggu, Jakarta Selatan',
    originPrecision: 'DISTRICT_AREA',
    modeText: 'Mikrotrans/JakLingko/Angkot → TransJakarta (Busway)',
    modes: ['ANGKOT', 'TJ'],
    departure,
  })
  const tjRoute = {
    distanceMeters: 16200,
    duration: '3000s',
    legs: [{
      steps: [
        {travelMode: 'WALK', distanceMeters: 400, staticDuration: '300s'},
        {
          travelMode: 'TRANSIT',
          distanceMeters: 15000,
          transitDetails: {
            transitLine: {name: 'Koridor 9', nameShort: '9', agencies: [{name: 'PT Transportasi Jakarta'}]},
            stopDetails: {
              departureStop: {name: 'Pancoran Barat', location: {latLng: {latitude: -6.24, longitude: 106.84}}},
              arrivalStop: {name: 'Grogol 2', location: {latLng: {latitude: -6.166, longitude: 106.789}}},
              departureTime: '2026-12-04T00:40:00Z',
              arrivalTime: '2026-12-04T01:18:00Z',
            },
          },
        },
        {travelMode: 'WALK', distanceMeters: 800, staticDuration: '600s'},
      ],
    }],
  }
  const result = await planGoogle(m016Input, key, async () => payload({routes: [tjRoute]}), now)
  assert.equal(result.selectedPrimaryMode, 'TransJakarta')
  assert.equal(result.auditStatus, 'PARTIAL_ESTIMATE')
  assert.equal(result.status, 'REVIEW')
  assert.equal(result.meters, null)
  assert.ok(result.legs.some(leg => leg.mode === 'TJ' && leg.meters === 15000))
  assert.ok(result.segmentStates.some(item => item.status === 'UNVERIFIED'))
})

test('M-019 / M-021 prioritizes KRL and stitches TransJakarta connection from alighting station', async () => {
  const m019Input = parseInput({
    origin: {lat: -6.38, lon: 106.83},
    destination: {lat: -6.1675, lon: 106.79},
    query: 'Depok',
    originPrecision: 'DISTRICT_AREA',
    modeText: 'KRL Commuter Line → TransJakarta (Busway)',
    modes: ['KRL', 'TJ'],
    departure,
  })
  let callIndex = 0
  const result = await planGoogle(m019Input, key, async (_url, options = {}) => {
    callIndex += 1
    const body = JSON.parse(options.body)
    if (callIndex === 1) {
      // First query returns KRL only (ends at Tanah Abang)
      assert.deepEqual(body.transitPreferences.allowedTravelModes, ['RAIL', 'BUS'])
      return payload({
        routes: [{
          distanceMeters: 22000,
          duration: '2700s',
          legs: [{
            steps: [{
              travelMode: 'TRANSIT',
              distanceMeters: 21500,
              transitDetails: {
                transitLine: {name: 'Bogor Line', agencies: [{name: 'KAI Commuter'}]},
                stopDetails: {
                  departureStop: {name: 'Stasiun Depok', location: {latLng: {latitude: -6.404, longitude: 106.817}}},
                  arrivalStop: {name: 'Stasiun Tanah Abang', location: {latLng: {latitude: -6.185, longitude: 106.81}}},
                  departureTime: '2026-12-04T00:35:00Z',
                  arrivalTime: '2026-12-04T01:10:00Z',
                },
              },
            }],
          }],
        }],
      })
    }
    // Second query tests TJ continuation from Stasiun Tanah Abang -> Kampus A
    return payload({
      routes: [{
        distanceMeters: 4800,
        duration: '1200s',
        legs: [{
          steps: [
            {
              travelMode: 'TRANSIT',
              distanceMeters: 4200,
              transitDetails: {
                transitLine: {name: 'Koridor 8', nameShort: '8', agencies: [{name: 'PT Transportasi Jakarta'}]},
                stopDetails: {
                  departureStop: {name: 'Tanah Abang', location: {latLng: {latitude: -6.185, longitude: 106.81}}},
                  arrivalStop: {name: 'Grogol', location: {latLng: {latitude: -6.166, longitude: 106.789}}},
                  departureTime: '2026-12-04T01:15:00Z',
                  arrivalTime: '2026-12-04T01:30:00Z',
                },
              },
            },
            {travelMode: 'WALK', distanceMeters: 600, staticDuration: '420s'},
          ],
        }],
      }],
    })
  }, now)

  assert.equal(callIndex, 2)
  assert.equal(result.selectedPrimaryMode, 'KRL Commuter Line')
  assert.equal(result.auditStatus, 'COMPLETE_ESTIMATE')
  assert.equal(result.status, 'ESTIMATED')
  assert.deepEqual(result.legs.map(l => l.mode), ['KRL', 'TJ', 'WALK'])
  assert.equal(result.meters, 26300)
})

test('LRT, LRTJ, and LRTJB always send LIGHT_RAIL (never TRAM) in all transitPreferences.allowedTravelModes paths including multimodal and fallback discovery', async () => {
  const {buildAllowedTravelModes, classifyOperator} = await import('../src/google.mjs')
  assert.deepEqual(buildAllowedTravelModes(['LRT']), ['LIGHT_RAIL'])
  assert.deepEqual(buildAllowedTravelModes(['LRTJ', 'TJ']), ['LIGHT_RAIL', 'BUS'])
  assert.deepEqual(buildAllowedTravelModes(['LRTJB'], {includeBus: true}), ['LIGHT_RAIL', 'BUS'])
  // Preserve TRAM when reading vehicle types from Google's response
  assert.equal(classifyOperator({name: 'Light Rail Line', vehicle: {type: 'TRAM'}}), 'LRT')
  assert.equal(classifyOperator({name: 'Light Rail Line', vehicle: {type: 'LIGHT_RAIL'}}), 'LRT')
  assert.equal(classifyOperator({name: 'LRT Jabodebek Cibubur Line', vehicle: {type: 'TRAM'}}), 'LRTJB')

  // Single-mode M-032 LRTJB + multimodal M-038 MOTOR -> LRTJ -> TJ with Places 403 fallback
  const sentAllowedModes = []
  const m032 = parseInput({
    rowId: 'M-032',
    origin: {lat: -6.25, lon: 106.95},
    destination: {lat: -6.1675, lon: 106.79},
    query: 'Bekasi Barat',
    modeText: 'LRT Jabodebek',
    modes: ['LRTJB'],
    departure,
  })
  const lrtjbRes = await planGoogle(m032, key, async (_url, options = {}) => {
    const body = JSON.parse(options.body)
    if (body.transitPreferences?.allowedTravelModes) {
      sentAllowedModes.push(body.transitPreferences.allowedTravelModes)
    }
    return payload({
      routes: [{
        distanceMeters: 18500,
        duration: '2400s',
        legs: [{
          steps: [{
            travelMode: 'TRANSIT',
            distanceMeters: 18500,
            transitDetails: {
              transitLine: {name: 'LRT Jabodebek Bekasi Line', vehicle: {type: 'TRAM'}},
              stopDetails: {
                departureStop: {name: 'Stasiun LRT Bekasi Barat'},
                arrivalStop: {name: 'Stasiun LRT Dukuh Atas'},
                departureTime: '2026-12-04T00:35:00Z',
                arrivalTime: '2026-12-04T01:15:00Z',
              },
            },
          }],
        }],
      }],
    })
  }, now)
  assert.equal(lrtjbRes.status, 'ESTIMATED')
  assert.equal(lrtjbRes.auditStatus, 'COMPLETE_ESTIMATE')
  assert.equal(lrtjbRes.testedId, 'M-032')
  assert.ok(lrtjbRes.sentModes.includes('TRANSIT [LIGHT_RAIL]'))
  assert.equal(lrtjbRes.legs[0].mode, 'LRTJB')

  // Multimodal M-038: MOTOR -> LRTJ -> TJ with Places 403 forcing Routes fallback discovery + connecting TJ leg
  const m038 = parseInput({
    rowId: 'M-038',
    origin: {lat: -6.156, lon: 106.909},
    destination: {lat: -6.1675, lon: 106.79},
    query: 'Kelapa Gading, Jakarta Utara',
    originPrecision: 'DISTRICT_AREA',
    modeText: 'Sepeda Motor → LRT Jakarta → TransJakarta (Busway)',
    modes: ['MOTOR', 'LRTJ', 'TJ'],
    departure,
  })
  let transitCalls = 0
  const m038Res = await planGoogle(m038, key, async (url, options = {}) => {
    const href = String(url)
    const body = options.body ? JSON.parse(options.body) : null
    if (body?.transitPreferences?.allowedTravelModes) {
      sentAllowedModes.push(body.transitPreferences.allowedTravelModes)
    }
    if (href.includes('places.googleapis.com')) {
      return payload({error: {code: 403, status: 'PERMISSION_DENIED', message: 'Places disabled'}}, 403)
    }
    if (body?.travelMode === 'TWO_WHEELER') {
      return payload({routes: [{distanceMeters: 2100, duration: '300s', legs: [{steps: [{travelMode: 'TWO_WHEELER', distanceMeters: 2100, staticDuration: '300s'}]}]}]})
    }
    if (body?.travelMode === 'TRANSIT') {
      transitCalls += 1
      if (transitCalls <= 2) {
        return payload({
          routes: [{
            distanceMeters: 6200,
            duration: '900s',
            legs: [{
              steps: [{
                travelMode: 'TRANSIT',
                distanceMeters: 5800,
                transitDetails: {
                  transitLine: {name: 'LRT Jakarta', vehicle: {type: 'TRAM'}},
                  stopDetails: {
                    departureStop: {name: 'Stasiun LRT Boulevard Utara', location: {latLng: {latitude: -6.157, longitude: 106.905}}},
                    arrivalStop: {name: 'Stasiun LRT Velodrome', location: {latLng: {latitude: -6.192, longitude: 106.89}}},
                    departureTime: '2026-12-04T00:38:00Z',
                    arrivalTime: '2026-12-04T00:50:00Z',
                  },
                },
              }],
            }],
          }],
        })
      }
      // Connecting TransJakarta leg from Velodrome
      return payload({
        routes: [{
          distanceMeters: 11400,
          duration: '1500s',
          legs: [{
            steps: [{
              travelMode: 'TRANSIT',
              distanceMeters: 11000,
              transitDetails: {
                transitLine: {name: 'Koridor 4', agencies: [{name: 'PT Transportasi Jakarta'}]},
                stopDetails: {
                  departureStop: {name: 'Halte Pemuda Rawamangun', location: {latLng: {latitude: -6.192, longitude: 106.89}}},
                  arrivalStop: {name: 'Halte Grogol', location: {latLng: {latitude: -6.166, longitude: 106.789}}},
                  departureTime: '2026-12-04T00:55:00Z',
                  arrivalTime: '2026-12-04T01:20:00Z',
                },
              },
            }],
          }],
        }],
      })
    }
    if (body?.travelMode === 'WALK') {
      return payload({routes: [{distanceMeters: 450, duration: '360s', legs: [{steps: [{travelMode: 'WALK', distanceMeters: 450, staticDuration: '360s'}]}]}]})
    }
    throw new Error('Unexpected fetch: ' + href)
  }, now)
  assert.equal(m038Res.status, 'ESTIMATED')
  assert.equal(m038Res.testedId, 'M-038')
  assert.ok(sentAllowedModes.length >= 3)
  for (const modes of sentAllowedModes) {
    assert.equal(modes.includes('TRAM'), false, 'TRAM must never be sent in allowedTravelModes')
  }
  assert.ok(sentAllowedModes.some(modes => modes.includes('LIGHT_RAIL')))
})

test('HTTP 400 differentiates request-mapping errors (pauses batch) from single-row data errors (REVIEW) and sanitizes secrets/addresses', async t => {
  const {sanitizeGoogleMessage} = await import('../src/google.mjs')
  const secretKey = 'AIzaSyFakeKeyForSanitizationTest1234567890'
  const privateAddress = 'Jl. Melati No. 88 RT 04/05 Kel. Rahasia, Jakarta Timur'
  const sanitized = sanitizeGoogleMessage(
    `Invalid value at 'origin.address' ("${privateAddress}") using key=${secretKey}`,
    [secretKey, privateAddress],
  )
  assert.equal(sanitized.includes(secretKey), false)
  assert.equal(sanitized.includes('Melati'), false)
  assert.match(sanitized, /Invalid value at 'origin\.address'/)

  let scenario = 'mapping'
  const app = await createApp({key: secretKey, mapKey: '', destination: input.destination}, {
    apiOnly: true,
    fetcher: async () => {
      if (scenario === 'mapping') {
        return payload({
          error: {
            code: 400,
            status: 'INVALID_ARGUMENT',
            message: `Invalid JSON payload received. Unknown name "TRAM" at 'transit_preferences.allowed_travel_modes[0]' with key=${secretKey}`,
          },
        }, 400)
      }
      return payload({
        error: {
          code: 400,
          status: 'INVALID_ARGUMENT',
          message: `Could not geocode origin.address "${privateAddress}" for request`,
        },
      }, 400)
    },
  })
  const server = app.listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port

  // 1. Request-mapping 400 -> HTTP 422 ERROR (pauses batch) with testedId, sentModes, sanitized googleMessage
  scenario = 'mapping'
  const mappingRes = await fetch(url + '/api/route', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'X-Route-Lab-Key': secretKey},
    body: JSON.stringify({
      ...input,
      rowId: 'M-032',
      query: privateAddress,
      modes: ['LRTJB'],
      modeText: 'LRT Jabodebek',
    }),
  })
  assert.equal(mappingRes.status, 422)
  const mappingRaw = await mappingRes.text()
  assert.equal(mappingRaw.includes(secretKey), false)
  assert.equal(mappingRaw.includes('Melati'), false)
  const mappingBody = JSON.parse(mappingRaw)
  assert.equal(mappingBody.status, 'ERROR')
  assert.equal(mappingBody.code, 'GOOGLE_REQUEST_MAPPING')
  assert.equal(mappingBody.errorType, 'request_mapping')
  assert.equal(mappingBody.upstreamStatus, 400)
  assert.equal(mappingBody.testedId, 'M-032')
  assert.deepEqual(mappingBody.sentModes, ['TRANSIT [LIGHT_RAIL]'])
  assert.match(mappingBody.googleMessage, /allowed_travel_modes/)

  // 2. Single-row data 400 -> HTTP 200 REVIEW (row_data) so batch continues
  scenario = 'row_data'
  const rowRes = await fetch(url + '/api/route', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'X-Route-Lab-Key': secretKey},
    body: JSON.stringify({
      ...input,
      rowId: 'M-038',
      query: privateAddress,
      modes: ['LRTJ'],
      modeText: 'LRT Jakarta',
    }),
  })
  assert.equal(rowRes.status, 200)
  const rowRaw = await rowRes.text()
  assert.equal(rowRaw.includes(secretKey), false)
  assert.equal(rowRaw.includes('Melati'), false)
  const rowBody = JSON.parse(rowRaw)
  assert.equal(rowBody.status, 'REVIEW')
  assert.equal(rowBody.errorType, 'row_data')
  assert.equal(rowBody.upstreamStatus, 400)
  assert.equal(rowBody.testedId, 'M-038')
  assert.deepEqual(rowBody.sentModes, ['TRANSIT [LIGHT_RAIL]'])
  assert.match(rowBody.googleMessage, /origin\.address/)
})

test('M-019 / M-114 missed transfer walk reschedules next connecting departure and produces complete total distance', async () => {
  const stop = (name, latitude, longitude) => ({name, location: {latLng: {latitude, longitude}}})
  const krlEnd = stop('Stasiun Tanah Abang', -6.1856, 106.8109)
  const tjStart = stop('Halte Jati Baru', -6.1825, 106.8135)
  const initialRoute = {
    duration: '3600s',
    legs: [{
      steps: [
        {
          travelMode: 'TRANSIT',
          distanceMeters: 21000,
          transitDetails: {
            transitLine: {name: 'KRL Commuter Line', agencies: [{name: 'KAI Commuter'}]},
            stopDetails: {
              departureStop: stop('Stasiun Depok', -6.404, 106.817),
              arrivalStop: krlEnd,
              departureTime: '2026-12-04T00:35:00Z',
              arrivalTime: '2026-12-04T01:10:00Z',
            },
          },
        },
        {travelMode: 'WALK', staticDuration: '120s'},
        {
          travelMode: 'TRANSIT',
          distanceMeters: 4200,
          transitDetails: {
            transitLine: {name: 'Koridor 8', nameShort: '8', agencies: [{name: 'PT Transportasi Jakarta'}]},
            stopDetails: {
              departureStop: tjStart,
              arrivalStop: stop('Halte Grogol', -6.166, 106.789),
              departureTime: '2026-12-04T01:12:00Z',
              arrivalTime: '2026-12-04T01:28:00Z',
            },
          },
        },
        {travelMode: 'WALK', distanceMeters: 400, staticDuration: '300s'},
      ],
    }],
  }
  const nextConnectionRoute = {
    distanceMeters: 4600,
    duration: '1200s',
    legs: [{
      steps: [
        {
          travelMode: 'TRANSIT',
          distanceMeters: 4200,
          transitDetails: {
            transitLine: {name: 'Koridor 8', nameShort: '8', agencies: [{name: 'PT Transportasi Jakarta'}]},
            stopDetails: {
              departureStop: tjStart,
              arrivalStop: stop('Halte Grogol', -6.166, 106.789),
              departureTime: '2026-12-04T01:22:00Z',
              arrivalTime: '2026-12-04T01:38:00Z',
            },
          },
        },
        {travelMode: 'WALK', distanceMeters: 400, staticDuration: '300s'},
      ],
    }],
  }

  let transitCount = 0
  let walkRequested = false
  let rescheduledDeparture = ''
  const result = await planGoogle(parseInput({
    rowId: 'M-114',
    origin: {lat: -6.404, lon: 106.817},
    destination: {lat: -6.1675, lon: 106.79},
    modeText: 'KRL Commuter Line → TransJakarta (Busway)',
    modes: ['KRL', 'TJ'],
    departure,
  }), key, async (_url, options = {}) => {
    const body = JSON.parse(options.body)
    if (body.travelMode === 'WALK') {
      walkRequested = true
      return payload({routes: [{distanceMeters: 620, duration: '480s'}]})
    }
    if (body.travelMode === 'TRANSIT') {
      transitCount += 1
      if (transitCount === 1) return payload({routes: [initialRoute]})
      rescheduledDeparture = body.departureTime
      return payload({routes: [nextConnectionRoute]})
    }
    throw new Error('Unexpected mode: ' + body.travelMode)
  }, now)

  assert.equal(walkRequested, true)
  assert.equal(transitCount, 2)
  assert.equal(rescheduledDeparture, '2026-12-04T01:18:00.000Z')
  assert.equal(result.auditStatus, 'COMPLETE_ESTIMATE')
  assert.equal(result.meters, 21000 + 620 + 4200 + 400)
  assert.equal(result.legs[1].meters, 620)
  assert.equal(result.legs[1].rescheduledTransfer, true)
})

test('M-037 falls back from empty Geocoding to Places Text Search matching city and to verifiable admin proxy when exact address fails', async () => {
  const resPlaces = await planGoogle(parseInput({
    rowId: 'M-037',
    origin: null,
    query: 'Citra Raya Cikupa',
    originCity: 'Kabupaten Tangerang',
    destination: {lat: -6.1675, lon: 106.79},
    modeText: 'Sepeda Motor',
    modes: ['MOTOR'],
    departure,
  }), key, async (url, options = {}) => {
    const href = String(url)
    if (href.includes('maps/api/geocode')) return payload({status: 'ZERO_RESULTS', results: []})
    if (href.includes('places:searchText')) {
      return payload({
        places: [
          {id: 'p-wrong', displayName: {text: 'Citra Raya'}, formattedAddress: 'Surabaya, Jawa Timur', location: {latitude: -7.28, longitude: 112.64}},
          {id: 'p-match', displayName: {text: 'Citra Raya Cikupa'}, formattedAddress: 'Cikupa, Kabupaten Tangerang, Banten', location: {latitude: -6.246, longitude: 106.525}},
        ],
      })
    }
    const body = JSON.parse(options.body)
    assert.equal(body.travelMode, 'TWO_WHEELER')
    assert.equal(body.origin.placeId, 'p-match')
    return payload({routes: [{distanceMeters: 31500, duration: '3600s', legs: [{steps: [{travelMode: 'TWO_WHEELER', distanceMeters: 31500, staticDuration: '3600s'}]}]}]})
  }, now)

  assert.equal(resPlaces.auditStatus, 'COMPLETE_ESTIMATE')
  assert.equal(resPlaces.meters, 31500)
  assert.equal(resPlaces.proxyOrigin.lat, -6.246)
  assert.equal(resPlaces.proxyOrigin.lon, 106.525)

  let geocodeCalls = 0
  const resProxy = await planGoogle(parseInput({
    rowId: 'M-037',
    origin: null,
    query: 'Jl. Gang Sempit Tidak Terdaftar No. 99',
    originCity: 'Kabupaten Tangerang',
    destination: {lat: -6.1675, lon: 106.79},
    modeText: 'Sepeda Motor',
    modes: ['MOTOR'],
    departure,
  }), key, async (url) => {
    const href = String(url)
    if (href.includes('maps/api/geocode')) {
      geocodeCalls += 1
      if (geocodeCalls === 1) return payload({status: 'ZERO_RESULTS', results: []})
      return payload({
        status: 'OK',
        results: [{place_id: 'proxy-kab-tangerang', formatted_address: 'Kabupaten Tangerang, Banten, Indonesia', geometry: {location: {lat: -6.266, lng: 106.481}}}],
      })
    }
    if (href.includes('places:searchText')) return payload({places: []})
    return payload({routes: [{distanceMeters: 36800, duration: '4200s', legs: [{steps: [{travelMode: 'TWO_WHEELER', distanceMeters: 36800, staticDuration: '4200s'}]}]}]})
  }, now)

  assert.equal(resProxy.status, 'ESTIMATED')
  assert.equal(resProxy.proxyEstimated, true)
  assert.equal(resProxy.meters, 36800)
  assert.match(resProxy.originAssumption, /Estimasi berbasis proxy/)
})

test('unverified service captures unrestricted alternative distance and actual operator when restricted mode has no route', async () => {
  let call = 0
  const result = await planGoogle(parseInput({
    rowId: 'M-055',
    origin: {lat: -6.25, lon: 106.95},
    destination: {lat: -6.1675, lon: 106.79},
    modeText: 'LRT Jabodebek',
    modes: ['LRTJB'],
    departure,
  }), key, async (_url, options = {}) => {
    call += 1
    const body = JSON.parse(options.body)
    if (call === 1) {
      assert.deepEqual(body.transitPreferences.allowedTravelModes, ['LIGHT_RAIL'])
      return payload({routes: []})
    }
    return payload({
      routes: [{
        distanceMeters: 21400,
        duration: '2900s',
        legs: [{
          steps: [{
            travelMode: 'TRANSIT',
            distanceMeters: 21400,
            transitDetails: {
              transitLine: {name: 'Cikarang Line', agencies: [{name: 'KAI Commuter'}]},
              stopDetails: {departureStop: {name: 'Stasiun Bekasi'}, arrivalStop: {name: 'Stasiun Grogol'}, departureTime: '2026-12-04T00:35:00Z', arrivalTime: '2026-12-04T01:20:00Z'},
            },
          }],
        }],
      }],
    })
  }, now)

  assert.equal(result.status, 'REVIEW')
  assert.equal(result.auditStatus, 'UNVERIFIED_SERVICE')
  assert.equal(result.meters, null)
  assert.equal(result.observedCandidateMeters, 21400)
  assert.ok(result.observedCandidateOperators.some(op => /KRL|KAI Commuter/i.test(op)))
})





