import test from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { createApp } from './app.js'
import { openDatabase } from './db.js'
import { Store } from './store.js'
import { sectors } from '../shared/course.js'
import { rankStandings, track } from '../shared/catalog.js'

test('standings share places on ties and preserve the original order', () => {
  for (const [times, places] of [
    [[], []],
    [[10], [1]],
    [
      [10, 10, 12, 14, 14, 14, 20],
      [1, 1, 3, 4, 4, 4, 7]
    ]
  ]) {
    const rows = times.map((time, id) => Object.freeze({ time, id }))
    assert.deepEqual(
      rankStandings(rows),
      rows.map((row, i) => ({ ...row, place: places[i] }))
    )
  }
})

const db = openDatabase(':memory:')
let now = Date.now()
const server = createApp(new Store(db, () => now), { origins: ['sprint://game'] })
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
test.after(() => {
  server.close()
  db.close()
})

async function api(
  method: string,
  path: string,
  body?: unknown,
  token?: string,
  headers: Record<string, string> = {}
) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const text = await res.text()
  return { status: res.status, headers: res.headers, data: text ? JSON.parse(text) : undefined }
}
async function signup(name: string) {
  const r = await api('POST', '/api/auth/register', { name, password: 'password123' })
  assert.equal(r.status, 201)
  return r.data.token as string
}
async function start(token: string, difficulty = 'medium') {
  const r = await api('POST', '/api/runs', { track: track.id, difficulty }, token)
  assert.equal(r.status, 201)
  return '/api/runs/' + r.data.id
}
async function run(token: string, time: number, difficulty = 'medium') {
  const path = await start(token, difficulty)
  const epoch = now
  assert.equal((await api('POST', path + '/timing', { kind: 'begin', ms: 0 }, token)).status, 204)
  for (const [index, point] of sectors.entries()) {
    const ms = Math.round((time * point.s) / sectors.at(-1)!.s)
    now = epoch + ms
    assert.equal(
      (await api('POST', path + '/timing', { kind: 'sector', index, ms, x: point.x, z: point.z }, token))
        .status,
      204
    )
  }
  const body = { time }
  const result = await api('POST', path + '/finish', body, token)
  assert.deepEqual((await api('POST', path + '/finish', body, token)).data, result.data)
  return result
}
test('регистрация, вход и дубликат логина', async () => {
  const r = await api('POST', '/api/auth/register', { name: 'Alice', password: 'password123' })
  assert.equal(r.status, 201)
  assert.equal(r.data.profile.name, 'Alice')
  assert.ok(r.data.token)
  assert.equal(
    (await api('POST', '/api/auth/register', { name: 'ALICE', password: 'password123' })).status,
    409
  )
  assert.equal((await api('POST', '/api/auth/register', { name: 'Short', password: '123' })).status, 400)
  assert.equal((await api('POST', '/api/auth/login', { name: 'alice', password: 'wrong-pass' })).status, 401)
  assert.equal((await api('POST', '/api/auth/login', { name: 'alice', password: 'password123' })).status, 200)
  assert.equal((await api('POST', '/api/auth/login', { name: 'ghost', password: 'password123' })).status, 401)
})

test('без токена доступа нет, после выхода токен перестаёт работать', async () => {
  assert.equal((await api('GET', '/api/standings')).status, 401)
  assert.equal((await api('POST', '/api/runs')).status, 401)
  const token = await signup('Bob')
  assert.equal((await api('GET', '/api/me', undefined, token)).status, 200)
  assert.equal((await api('POST', '/api/auth/logout', undefined, token)).status, 204)
  assert.equal((await api('GET', '/api/me', undefined, token)).status, 401)
})

test('выбор машины проверяется', async () => {
  const token = await signup('Carl')
  assert.equal(
    (await api('PUT', '/api/me/selection', { car: 'vector-rs', paint: 'graphite' }, token)).status,
    200
  )
  assert.equal((await api('GET', '/api/me', undefined, token)).data.car, 'vector-rs')
  assert.equal(
    (await api('PUT', '/api/me/selection', { car: 'vector-rs', paint: 'nope' }, token)).status,
    400
  )
  assert.equal((await api('PUT', '/api/me/selection', { car: 1 }, token)).status, 400)
})

test('заезд, общий рейтинг и места', async () => {
  const a = await signup('RaceA'),
    b = await signup('RaceB')
  const first = await run(a, 180000)
  assert.equal(first.status, 200)
  assert.deepEqual(first.data, { best: 180000, place: 1 })
  assert.deepEqual((await run(b, 150000)).data, { best: 150000, place: 1 })
  // Худший повторный результат не меняет личный рекорд.
  assert.deepEqual((await run(a, 190000)).data, { best: 180000, place: 2 })

  const table = await api('GET', '/api/standings', undefined, a)
  assert.equal(table.status, 200)
  const mine = table.data.filter((r: { player: string }) => r.player === 'RaceA' || r.player === 'RaceB')
  assert.deepEqual(
    mine.map((r: { player: string; time: number }) => [r.player, r.time]),
    [
      ['RaceB', 150000],
      ['RaceA', 180000]
    ]
  )
  // Рейтинг общий: те же строки видит другой игрок.
  assert.deepEqual((await api('GET', '/api/standings', undefined, b)).data, table.data)
})

test('проверки завершения заезда', async () => {
  const a = await signup('Check1'),
    b = await signup('Check2')
  const path = await start(a)
  assert.equal((await api('POST', path + '/finish', { time: 150000 }, a)).status, 400)
  assert.equal((await api('POST', path + '/timing', { kind: 'begin', ms: 0 }, b)).status, 404)
  assert.equal((await api('POST', path + '/timing', { kind: 'begin', ms: 0 }, a)).status, 204)
  now += 2000
  assert.equal((await api('POST', path + '/timing', { kind: 'pause', ms: 2000 }, a)).status, 204)
  now += 25000
  assert.equal((await api('POST', path + '/timing', { kind: 'resume', ms: 2000 }, a)).status, 204)
  assert.equal(
    (
      await api(
        'POST',
        path + '/timing',
        { kind: 'sector', ms: 2000, index: 0, x: sectors[0].x, z: sectors[0].z },
        a
      )
    ).status,
    400
  )
  assert.equal((await run(a, 175000, 'hard')).status, 200)
  assert.equal(
    (await api('GET', '/api/standings?difficulty=medium', undefined, a)).data.some(
      (r: { player: string }) => r.player === 'Check1'
    ),
    false
  )
})

test('сектор принимается только по порядку и внутри коридора маршрута', async () => {
  const token = await signup('SectorQA')
  const path = await start(token)
  await api('POST', path + '/timing', { kind: 'begin', ms: 0 }, token)
  now += 20000
  const p = sectors[0]
  const sample = { kind: 'sector', index: 0, ms: 20000, x: p.x, z: p.z }
  for (const body of [
    { ...sample, index: 1 },
    { ...sample, x: p.x + 100 }
  ]) {
    assert.equal((await api('POST', path + '/timing', body, token)).status, 400)
  }
  assert.equal((await api('POST', path + '/timing', sample, token)).status, 204)
  const id = path.split('/').pop()!
  const state = () => db.prepare('SELECT beginning,sector,last_ms FROM race_timing WHERE run=?').get(id)
  const before = state()
  now += 2000
  assert.equal((await api('POST', path + '/timing', { kind: 'begin', ms: 0 }, token)).status, 204)
  assert.deepEqual(state(), before)

  assert.equal((await api('POST', path + '/timing', sample, token)).status, 400)
  assert.equal((await api('POST', path + '/finish', { time: 20000 }, token)).status, 400)
})

test('неизвестная трасса, неизвестный маршрут, CORS', async () => {
  const token = await signup('Misc')
  assert.equal((await api('GET', '/api/standings?track=nope', undefined, token)).status, 400)
  assert.equal((await api('GET', '/api/nothing')).status, 404)
  const ok = await api('OPTIONS', '/api/standings', undefined, undefined, { Origin: 'sprint://game' })
  assert.equal(ok.status, 204)
  assert.equal(ok.headers.get('access-control-allow-origin'), 'sprint://game')
  const bad = await api('OPTIONS', '/api/standings', undefined, undefined, { Origin: 'https://evil.example' })
  assert.equal(bad.headers.get('access-control-allow-origin'), null)
})

test('подбор пароля ограничивается', async () => {
  await signup('Victim')
  let last = 0
  for (let i = 0; i < 12; i++)
    last = (await api('POST', '/api/auth/login', { name: 'Victim', password: 'bad-password' })).status
  assert.equal(last, 429)
})
