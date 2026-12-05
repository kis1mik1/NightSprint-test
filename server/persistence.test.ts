import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { openDatabase } from './db.js'
import { Store } from './store.js'
import { createApp } from './app.js'
import { track } from '../shared/catalog.js'
import { sectors } from '../shared/course.js'

test('two sessions survive restart; offline finish is private', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'nightsprint-api-'))
  const database = join(directory, 'service.sqlite')
  let clock = Date.now(),
    db = openDatabase(database),
    store = new Store(db, () => clock)
  const users = await Promise.all(['One', 'Two'].map((name) => store.register(name, 'test-pass-123')))
  const tokens = users.map((u) => store.createSession(u.id))
  for (const [i, user] of users.entries()) {
    if (i === 1) store.select(user.id, { car: 'vector-rs', paint: 'graphite' })
    const run = store.startRun(user.id, 'hard', track.id)
    const begin = clock
    store.timing(user.id, run, { kind: 'begin', ms: 0 })
    for (const [index, p] of sectors.entries()) {
      const ms = Math.round(p.s * (23 + i))
      clock = begin + ms
      store.timing(user.id, run, { kind: 'sector', index, ms, x: p.x, z: p.z })
    }
    store.finishRun(user.id, run, clock - begin)
  }
  db.close()
  db = openDatabase(database)
  store = new Store(db)
  const server = createApp(store, { origins: [] })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  try {
    const tables = await Promise.all(
      tokens.map(async (token) => {
        const response = await fetch(base + '/api/standings?difficulty=hard', {
          headers: { authorization: 'Bearer ' + token }
        })
        assert.equal(response.status, 200)
        return response.json()
      })
    )
    assert.deepEqual(tables[0], tables[1])
    assert.equal(tables[0].length, 2)
    assert.equal(store.profile(users[1].id).car, 'vector-rs')
    // Exercise the shipped main-process client with a real service interruption.
    const { createRequire } = await import('node:module')
    const require = createRequire(import.meta.url)
    const { NetworkStore } = require('../../dist-electron/electron/network.js')
    const { Store: Local } = require('../../dist-electron/electron/store.js')
    const client = new NetworkStore(new Local(':memory:'), new Local(':memory:'), base)
    await client.auth(false, 'One', 'test-pass-123')
    const race = await client.start('hard')
    assert.equal(race.online, true)
    await new Promise<void>((ok) => server.close(() => ok()))
    client.timing(race.id, { kind: 'begin', ms: 0 })
    const record = await client.finish(race.id, 180000, true)
    assert.equal(record.online, false)
    const local = await client.auth(false, 'One', 'test-pass-123', true)
    assert.equal(local.online, false)
    assert.equal((await client.standings(track.id, 'hard'))[0].time, 180000)
    assert.equal(store.standings(track.id, 'hard').length, 2)
    assert.notEqual(store.standings(track.id, 'hard')[0].time, 180000)
  } finally {
    if (server.listening) server.close()
    db.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

test('offline login selects the matching account and keeps results in its own database', async () => {
  const { createRequire } = await import('node:module')
  const require = createRequire(import.meta.url)
  const { NetworkStore } = require('../../dist-electron/electron/network.js')
  const { Store: Local } = require('../../dist-electron/electron/store.js')
  const legacy = new Local(':memory:'),
    cache = new Local(':memory:')
  const db = openDatabase(':memory:')
  const remote = new Store(db)
  const server = createApp(remote, { origins: [] })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const client = new NetworkStore(legacy, cache, 'http://127.0.0.1:' + (server.address() as AddressInfo).port)
  try {
    assert.equal(await client.connection(), 'reachable')
    await client.auth(true, 'Driver', 'local-password', true)
    await client.logout()
    assert.equal((await client.auth(true, 'Driver', 'network-password')).online, true)
    await client.select({ car: 'vector-rs', paint: 'graphite' })
    await client.logout()
    assert.equal((await client.auth(false, 'Driver', 'network-password')).car, 'vector-rs')
    await client.logout()
    await assert.rejects(client.auth(false, 'Driver', 'local-password'), /парол/i)
    assert.equal(remote.standings(track.id, 'medium').length, 0)
  } finally {
    await new Promise<void>((ok) => server.close(() => ok()))
    db.close()
  }
  assert.equal(await client.connection(), 'unreachable')
  await assert.rejects(client.auth(true, 'NeverCreated', 'local-password'))
  await assert.rejects(client.auth(false, 'NeverCreated', 'local-password'), /первого/)
  for (const [password, car, time] of [
    ['network-password', 'vector-rs', 180000],
    ['local-password', 'selva', 190000]
  ] as const) {
    const profile = await client.auth(false, '  DRIVER  ', password)
    assert.equal(profile.car, car)
    assert.equal(profile.online, false)
    const run = await client.start('medium')
    await client.finish(run.id, time, true)
    await assert.rejects(client.auth(false, 'Driver', 'incorrect', true), /Неверный/)
    await assert.rejects(client.start('medium'), /Войдите/)
  }
  for (const [password, car, time] of [
    ['local-password', 'selva', 190000],
    ['network-password', 'vector-rs', 180000]
  ] as const) {
    await client.auth(false, 'Driver', password, true)
    const rows = await client.standings(track.id, 'medium')
    assert.deepEqual(
      rows.map((r: { player: string; car: string; time: number }) => [r.player, r.car, r.time]),
      [['Driver', car, time]]
    )
  }
  await cache.cacheProfile({ name: 'Driver', car: 'vector-rs', paint: 'graphite' }, 'local-password')
  assert.equal((await client.auth(false, 'Driver', 'local-password', true)).car, 'selva')
  await assert.rejects(client.auth(true, 'Driver', 'other-password', true), /уже занят/)
})
