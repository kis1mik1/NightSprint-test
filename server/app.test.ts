import test from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { createApp } from './app.js'
import { openDatabase } from './db.js'
import { Store } from './store.js'
import { track } from '../electron/catalog.js'

const db = openDatabase(':memory:')
const server = createApp(new Store(db), { origins: ['sprint://game'] })
await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok))
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
test.after(() => { server.close(); db.close() })

async function api(method: string, path: string, body?: unknown, token?: string, headers: Record<string, string> = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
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
async function run(token: string, time: number, gates = track.checkpoints) {
  const start = await api('POST', '/api/runs', undefined, token)
  assert.equal(start.status, 201)
  return api('POST', `/api/runs/${start.data.id}/finish`, { time, gates }, token)
}

test('регистрация, вход и дубликат логина', async () => {
  const r = await api('POST', '/api/auth/register', { name: 'Alice', password: 'password123' })
  assert.equal(r.status, 201)
  assert.equal(r.data.profile.name, 'Alice')
  assert.ok(r.data.token)
  assert.equal((await api('POST', '/api/auth/register', { name: 'ALICE', password: 'password123' })).status, 409)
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
  assert.equal((await api('PUT', '/api/me/selection', { car: 'coupe90', paint: 'graphite' }, token)).status, 200)
  assert.equal((await api('GET', '/api/me', undefined, token)).data.car, 'coupe90')
  assert.equal((await api('PUT', '/api/me/selection', { car: 'coupe90', paint: 'nope' }, token)).status, 400)
  assert.equal((await api('PUT', '/api/me/selection', { car: 1 }, token)).status, 400)
})

test('заезд, общий рейтинг и места', async () => {
  const a = await signup('RaceA'), b = await signup('RaceB')
  const first = await run(a, 1800)
  assert.equal(first.status, 200)
  assert.deepEqual(first.data, { best: 1800, place: 1 })
  assert.deepEqual((await run(b, 1500)).data, { best: 1500, place: 1 })
  // Худший повторный результат не меняет личный рекорд.
  assert.deepEqual((await run(a, 1900)).data, { best: 1800, place: 2 })

  const table = await api('GET', '/api/standings', undefined, a)
  assert.equal(table.status, 200)
  const mine = table.data.filter((r: { player: string }) => r.player === 'RaceA' || r.player === 'RaceB')
  assert.deepEqual(mine.map((r: { player: string; time: number }) => [r.player, r.time]), [['RaceB', 1500], ['RaceA', 1800]])
  // Рейтинг общий: те же строки видит другой игрок.
  assert.deepEqual((await api('GET', '/api/standings', undefined, b)).data, table.data)
})

test('проверки завершения заезда', async () => {
  const a = await signup('Check1'), b = await signup('Check2')
  assert.equal((await run(a, 1000, track.checkpoints - 1)).status, 400)
  assert.equal((await run(a, 600000)).status, 400)
  assert.equal((await run(a, -5)).status, 400)
  assert.equal((await api('POST', '/api/runs/00000000-0000-0000-0000-000000000000/finish', { time: 1000, gates: track.checkpoints }, a)).status, 400)

  const start = await api('POST', '/api/runs', undefined, a)
  const path = `/api/runs/${start.data.id}/finish`
  const body = { time: 1000, gates: track.checkpoints }
  assert.equal((await api('POST', path, body, b)).status, 400, 'чужой заезд завершить нельзя')
  const ok = await api('POST', path, body, a)
  assert.equal(ok.status, 200)
  const again = await api('POST', path, body, a)
  assert.deepEqual(again.data, ok.data, 'повторная отправка идемпотентна')
  const rows = (await api('GET', '/api/standings', undefined, a)).data.filter((r: { player: string }) => r.player === 'Check1')
  assert.equal(rows.length, 1)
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
  for (let i = 0; i < 12; i++) last = (await api('POST', '/api/auth/login', { name: 'Victim', password: 'bad-password' })).status
  assert.equal(last, 429)
})
