const assert = require('node:assert/strict')
require('./register-typescript.cjs')()
const { Sprint } = require('../src/game/opponents.ts')
const { cars } = require('../shared/catalog.ts')
const { controls } = require('./city-driver.cjs')
const [level = 'medium', model = 'selva', seconds = '650'] = process.argv.slice(2)
const race = new Sprint(cars.find((c) => c.id === model).physics, level)
let passes = 0,
  last = '',
  boosted = 0
const changed = new Set(),
  crossings = new Set()
const minSide = [Infinity, Infinity]
for (let i = 0; i < 120 * Number(seconds); i++) {
  const v = race.vehicle
  const keys = controls(
    {
      progress: race.progress,
      speed: v.speed * 3.6,
      x: race.x,
      z: race.z,
      a: race.heading,
      steer: (-v.controller.wheelInfos[0].steering * 180) / Math.PI
    },
    175,
    2.1
  )
  race.step({
    gas: keys.includes('w'),
    brake: keys.includes('s'),
    left: keys.includes('a'),
    right: keys.includes('d'),
    nitro: race.progress > 300 && i % 2800 < 400
  })
  if (i % 120 === 0) {
    const order = race
      .standings()
      .map((e) => e.id)
      .join('')
    assert.equal(new Set(order).size, 6)
    if (last && order !== last) passes++
    last = order
    if (race.entries.some((e) => e.race.vehicle.boost > 0.25)) boosted++
    for (const entry of race.entries.slice(1)) {
      const r = entry.race,
        p = r.route.at(r.progress),
        side = (r.x - p.x) * p.fz - (r.z - p.z) * p.fx
      if (r.vehicle.boost > 0.2) changed.add(entry.name)
      for (const [j, [lo, hi, sign]] of [
        [5025, 5167, 1],
        [9165, 9260, -1]
      ].entries()) {
        if (r.progress >= lo && r.progress <= hi) {
          minSide[j] = Math.min(minSide[j], p.width / 2 - side * sign - 1.15)
          crossings.add(entry.id + '-' + j)
        }
      }
    }
    if (i % (120 * 45) === 0)
      console.log(
        i / 120,
        race.entries.map(({ race: r }) => {
          const b = r.vehicle.body,
            p = r.route.at(r.progress)
          return [
            Math.round(r.progress),
            Math.round(r.speed * 3.6),
            r.next,
            r.vehicle.railContacts,
            Math.round((r.x - p.x) * p.fz - (r.z - p.z) * p.fx),
            +(b.position.y - p.y).toFixed(2)
          ]
        })
      )
    if (race.entries.every((e) => e.race.finished)) break
  }
}
console.log(
  JSON.stringify({
    model,
    level,
    orderChanges: passes,
    boosted,
    botsUsingNitro: [...changed],
    worksitePasses: crossings.size,
    minimumEdgeClearance: minSide,
    results: race.standings().map((e) => ({
      name: e.name,
      seconds: e.race.elapsed,
      s: e.race.progress,
      gates: e.race.next,
      finished: e.race.finished,
      contacts: e.race.vehicle.railContacts,
      positionJumps: e.race.positionJumps
    }))
  })
)

assert(
  race.entries.every((e) => e.race.finished && e.race.next === 1),
  'An entrant missed the finish'
)
assert(passes > 0 && changed.size === 5 && crossings.size === 10)
