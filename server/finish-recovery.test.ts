import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { AddressInfo } from 'node:net'
import { createApp } from './app.js'
import { Store } from './store.js'
import { openDatabase } from './db.js'
import { sectors } from '../shared/course.js'

const require = createRequire(import.meta.url)
const { NetworkStore } = require('../../dist-electron/electron/network.js')
const { Store: Local } = require('../../dist-electron/electron/store.js')

for (const fault of ['before', 'after', 'restart'] as const) {
  test('восстановление финиша: ' + fault, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'nightsprint-finish-'))
    const db = openDatabase(':memory:')
    let now = Date.now()
    const store = new Store(db, () => now)
    const api = createApp(store, { origins: [] })
    api.listen(0, '127.0.0.1')
    await once(api, 'listening')
    t.after(async () => {
      await new Promise<void>((ok) => api.close(() => ok()))
      db.close()
      rmSync(dir, { recursive: true, force: true })
    })
    const origin = 'http://127.0.0.1:' + (api.address() as AddressInfo).port
    const makeClient = () =>
      new NetworkStore(new Local(':memory:'), new Local(join(dir, 'cache.sqlite')), origin)
    const client = makeClient()
    await client.auth(true, 'Racer', 'test-finish-123')
    const { id } = await client.start('medium')
    const { id: remote, player } = db.prepare('SELECT id,player FROM runs').get() as {
      id: string
      player: number
    }
    const epoch = now
    store.timing(player, remote, { kind: 'begin', ms: 0 })
    for (const [index, s] of sectors.entries()) {
      const ms = Math.round(s.s * 22)
      now = epoch + ms
      store.timing(player, remote, { kind: 'sector', index, ms, x: s.x, z: s.z })
    }
    const finishTime = now - epoch
    const original = globalThis.fetch
    let drop = true
    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, options?: RequestInit) => {
      if (drop && String(input).endsWith('/finish')) {
        drop = false
        if (fault === 'after') await (await original(input, options)).text()
        throw new TypeError('Test connection closed')
      }
      return original(input, options)
    })
    const count = () => Number(db.prepare('SELECT COUNT(*) AS n FROM verified WHERE result=?').get(remote)!.n)
    assert.equal((await client.finish(id, finishTime, true)).pending, true)
    assert.equal(count(), fault === 'after' ? 1 : 0)
    if (fault === 'restart') {
      const relaunched = makeClient()
      await relaunched.auth(true, 'Other', 'other-test-456')
      assert.equal(count(), 0)
      await relaunched.auth(false, 'Racer', 'test-finish-123')
      assert.equal((await relaunched.standings())[0].time, finishTime)
    } else {
      const receipts = await Promise.all([
        client.finish(id, finishTime, true),
        client.finish(id, finishTime, true)
      ])
      assert(receipts.every((r) => r.online && r.place === 1 && r.best === finishTime))
    }
    assert.equal(count(), 1)
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM results').get()!.n, 1)
  })
}
