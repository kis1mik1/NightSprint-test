const assert = require('node:assert/strict')
require('./register-typescript.cjs')()
const { Vehicle, physicsStep, createCircuit } = require('../src/game/vehicle.ts')
const { Sprint } = require('../src/game/opponents.ts')
const { racingCourse: route } = require('../src/game/track.ts')
const { cars } = require('../shared/catalog.ts')
const { obstacles, installWorksites } = require('../src/game/worksites.ts')
const { Body, Trimesh } = require('cannon-es')
const idle = { gas: false, brake: false, left: false, right: false }
function flat(model) {
  const v = new Vehicle({ ...route, locate: () => ({ dist: 0, width: 500 }) }, model.physics)
  v.sections.dispose()
  v.sections.update = () => {}
  v.world.addBody(
    new Body({
      mass: 0,
      shape: new Trimesh([-3000, 0, 500, 3000, 0, 500, -3000, 0, -9500, 3000, 0, -9500], [0, 1, 2, 2, 1, 3]),
      collisionFilterGroup: 2
    })
  )
  v.reset(0, 0, 0)
  for (let i = 0; i < 120; i++) v.step(idle)
  return v
}
for (const model of cars) {
  const results = []
  for (const nitro of [false, true]) {
    const v = flat(model)
    let top = 0,
      t100 = 0,
      t160 = 0,
      minCharge = 1,
      fullAgain = false,
      maxStep = 0
    for (let i = 1; i <= 120 * 65; i++) {
      const before = v.boost
      v.step({ ...idle, gas: true, nitro: nitro && (i < 520 || i > 6500) })
      maxStep = Math.max(maxStep, Math.abs(v.boost - before))
      minCharge = Math.min(minCharge, v.nitro)
      if (i > 1000 && v.nitro >= 0.999) fullAgain = true
      const k = v.speed * 3.6
      if (!t100 && k >= 100) t100 = i * physicsStep
      if (!t160 && k >= 160) t160 = i * physicsStep
      top = Math.max(top, k)
    }
    assert(Math.abs(top - 326) < 0.5)
    assert(!nitro || (minCharge < 0.02 && fullAgain && maxStep < 0.1))
    const b = flat(model)
    while (b.speed * 3.6 < 100) b.step({ ...idle, gas: true, nitro })
    const entry = b.body.position.z
    for (let i = 0; i < 600 && b.speed > 0.5; i++) b.step({ ...idle, nitro, brake: true })
    const stop = entry - b.body.position.z
    assert(stop > 28 && stop < 44 && b.boost < 0.01)
    const turn = flat(model)
    while (turn.speed * 3.6 < 135) turn.step({ ...idle, gas: true })
    let peakSlip = 0
    for (let i = 0; i < 95; i++) {
      turn.step({ ...idle, gas: true, right: i < 42, nitro })
      peakSlip = Math.max(peakSlip, Math.abs(turn.slipDegrees))
    }
    assert(peakSlip < 20 && Number.isFinite(turn.heading))
    results.push({ nitro, t100, t160, top, stop, minCharge, fullAgain, maxStep, peakSlip })
  }
  assert(results[1].t160 < results[0].t160 - 0.35)
  console.log(JSON.stringify({ model: model.id, results }))
}
function put(v, s, offset, speed) {
  const p = route.at(s),
    yaw = Math.atan2(p.fx, p.fz)
  v.reset(p.x + p.fz * offset, p.z - p.fx * offset, yaw, p.y, s)
  v.body.velocity.set(Math.sin(yaw) * speed, 0, -Math.cos(yaw) * speed)
}
// Deliberately strike each type at the same speed. Both visual and physical positions use the Work survey.
for (const asset of ['traffic-cone', 'traffic-barrel', 'barrier', 'road-roller', 'arrow-board']) {
  const circuit = createCircuit(),
    v = new Vehicle(route, cars[0].physics, circuit)
  const sites = installWorksites(circuit.world, circuit.chassis, circuit.rail)
  const i = obstacles.findIndex((o) => o.asset === asset),
    o = obstacles[i],
    b = sites.bodies[i]
  put(v, o.station - 11, o.offset, 18)
  sites.update([o.station])
  // Isolate this object from its neighboring cones.
  for (const other of sites.bodies) if (other !== b && other.world) circuit.world.removeBody(other)
  let hit = false,
    entry = 0,
    min = Infinity
  v.body.addEventListener('collide', (e) => {
    if (e.body === b) {
      hit = true
      entry ||= v.speed * 3.6
    }
  })
  for (let t = 0; t < 120; t++) {
    v.step(idle)
    if (hit) min = Math.min(min, v.speed * 3.6)
  }
  assert(hit && min < entry, asset + ' collision')
  console.log(JSON.stringify({ asset, entry, min, loss: entry - min }))
}
{
  const c = createCircuit(),
    a = new Vehicle(route, cars[0].physics, c),
    b = new Vehicle(route, cars[1].physics, c)
  put(a, 580, 0, 20)
  put(b, 590, 0, 3)
  let contact = false
  a.body.addEventListener('collide', (e) => {
    if (e.body === b.body) contact = true
  })
  for (let i = 0; i < 110; i++) {
    a.prepare(idle)
    b.prepare(idle)
    Vehicle.advance([a, b])
    a.complete(idle)
    b.complete(idle)
  }
  assert(contact && a.speed < 18 && b.speed > 5)
  console.log(JSON.stringify({ carContact: contact, closing: 17, postSpeeds: [a.speed, b.speed] }))
}
{
  const r = new Sprint(),
    g = r.route.gates[0]
  for (let i = 0; i < 361; i++) r.step(idle)
  // Start downstream of the control and stay there: position alone must never pass it.
  put(r.vehicle, g.s + 20, 0, 0)
  r.progress = g.s + 20
  r.x = r.vehicle.body.position.x
  r.z = -r.vehicle.body.position.z
  r.step(idle)
  assert(!r.finished && r.next === 0)
  for (let i = 0; i < 850 && r.progress > g.s - 7; i++) r.step({ ...idle, brake: true })
  assert(r.progress < g.s && r.next === 0)
  for (let i = 0; i < 750 && r.next === 0; i++) r.step({ ...idle, gas: true })
  assert.equal(r.next, 1)
  assert.equal(r.positionJumps, 0)
  console.log(
    JSON.stringify({ skippedGateRejected: true, recrossedUnderPower: true, positionJumps: r.positionJumps })
  )
  r.dispose()
}
// Approach each surveyed fixture from its adjacent lane at the same speed.
for (const grazing of [false, true]) {
  const impacts = {}
  for (const kind of ['lamp', 'shelter']) {
    const row = require('../src/game/routes/coastal-colliders.json').find((c) =>
      c.fixtures.some((f) => f.kind === kind)
    )
    const f = row.fixtures.find((f) => f.kind === kind),
      a = f.pose
    const { Quaternion, Vec3 } = require('cannon-es')
    const pos = new Quaternion(...a.slice(3, 7)).vmult(new Vec3(...a.slice(7, 10)))
    pos.vadd(new Vec3(...row.origin), pos)
    pos.vadd(new Vec3(...a.slice(0, 3)), pos)
    const s = route.locate(pos.x, -pos.z).s,
      p = route.at(s)
    const side = Math.sign((pos.x - p.x) * p.fz - (-pos.z - p.z) * p.fx)
    const yaw = Math.atan2(p.fx, p.fz) + side * (grazing ? 0.58 : Math.PI / 2)
    const c = createCircuit(),
      v = new Vehicle(route, cars[0].physics, c)
    v.reset(pos.x - 8 * Math.sin(yaw), -pos.z - 8 * Math.cos(yaw), yaw, p.y, s)
    for (let i = 0; i < 120; i++) v.step(idle)
    v.body.velocity.set(16 * Math.sin(yaw), 0, -16 * Math.cos(yaw))
    let entry = 0,
      after = 0,
      peakRise = 0,
      maxStep = 0,
      hitTick = -1
    const base = v.body.position.y
    for (let i = 0; i < 102; i++) {
      const before = v.speed * 3.6,
        last = v.body.position.clone()
      v.step(idle)
      if (hitTick < 0 && [...c.sections.fallen].some((o) => o.node === f.node && o.index === f.index)) {
        hitTick = i
        entry = before
      }
      if (i === hitTick + 8 && hitTick >= 0) after = v.speed * 3.6
      peakRise = Math.max(peakRise, v.body.position.y - base)
      maxStep = Math.max(maxStep, last.distanceTo(v.body.position))
    }
    const fallen = [...c.sections.fallen].find((o) => o.node === f.node && o.index === f.index)
    const displaced = fallen?.body.position.distanceTo(fallen.rest) ?? 0
    console.log(JSON.stringify({ kind, grazing, entry, after, peakRise, maxStep, displaced }))
    assert(
      hitTick >= 0 && displaced > 0.2 && peakRise < 0.7 && maxStep < 0.5 && after < entry,
      kind + ' contact'
    )
    impacts[kind] = entry - after
    c.sections.dispose()
  }
  assert(impacts.shelter > impacts.lamp, 'shelter absorbs more speed')
}
// Test the full race loop while the player holds the throttle against the physical guardrail.
for (const model of cars) {
  const race = new Sprint(model.physics),
    station = 3450,
    p = route.at(station),
    v = race.vehicle
  for (let i = 0; i < 360; i++) race.step(idle)
  const yaw = Math.atan2(p.fx, p.fz) + Math.PI / 2
  race.x = p.x + p.fz * 9.5
  race.z = p.z - p.fx * 9.5
  race.progress = station
  race.next = route.gates.findIndex((g) => g.s > station)
  v.reset(race.x, race.z, yaw, p.y, station)
  v.body.velocity.set(12 * p.fz, 0, 12 * p.fx)
  let maxStep = 0
  for (let i = 0; i < 480; i++) {
    const previous = v.body.position.clone()
    race.step({ ...idle, gas: true })
    maxStep = Math.max(maxStep, v.body.position.distanceTo(previous))
  }
  assert(v.railContacts > 0 && maxStep < 0.5 && race.positionJumps === 0, model.id + ' wall contact')
  const pinned = v.body.position.clone()
  for (let i = 0; i < 190; i++) race.step({ ...idle, brake: true })
  const escape = v.body.position.distanceTo(pinned)
  assert(escape > 2 && v.signedSpeed < -3 && race.positionJumps === 0)
  console.log(
    JSON.stringify({
      model: model.id,
      wallContacts: v.railContacts,
      maxStep,
      reverseMetres: escape,
      automaticReturns: race.positionJumps
    })
  )
  race.dispose()
}
for (const [type, sideHit] of [
  [1, false],
  [2, true]
]) {
  const r = new Sprint(),
    s = 3500
  for (let i = 0; i < 360; i++) r.step(idle)
  const c = r.traffic.cars.find((c) => c.type === type && c.direction > 0)
  c.progress = s + 22
  const p = route.at(sideHit ? s + 24 : s),
    lane = c.lane(s) - (sideHit ? 6 : 0)
  const yaw = Math.atan2(p.fx, p.fz) + (sideHit ? Math.PI / 2 : 0),
    speed = (sideHit ? 100 : 326) / 3.6
  r.x = p.x + p.fz * lane
  r.z = p.z - p.fx * lane
  r.progress = sideHit ? s + 24 : s
  r.next = route.gates.findIndex((g) => g.s > r.progress)
  r.vehicle.reset(r.x, r.z, yaw, p.y, r.progress)
  r.vehicle.body.velocity.set(speed * Math.sin(yaw), 0, -speed * Math.cos(yaw))
  let entry = 0,
    lowest = Infinity,
    otherBefore = 0,
    otherAfter = 0
  for (let i = 0; i < 100; i++) {
    const prev = r.vehicle.speed
    if (!r.traffic.playerContacts) otherBefore = c.vehicle?.speed ?? 0
    r.step(idle)
    if (r.traffic.playerContacts) {
      entry ||= prev
      lowest = Math.min(lowest, r.speed)
      otherAfter = Math.max(otherAfter, c.vehicle.speed)
    }
  }
  assert(r.traffic.playerContacts > 0 && entry - lowest > 2 && r.positionJumps === 0)
  console.log(
    JSON.stringify({
      traffic: type === 1 ? 'hatchback' : 'pickup',
      sideHit,
      launchKmh: speed * 3.6,
      impactKmh: entry * 3.6,
      lowestKmh: lowest * 3.6,
      otherBefore: otherBefore * 3.6,
      otherAfter: otherAfter * 3.6
    })
  )
  r.dispose()
}

// The motorway has a companion for each original trip. Only half the
// background companions travel outside it; the start and finish stay clear.
{
  const { RoadTraffic } = require('../src/game/traffic.ts')
  const road = createCircuit()
  const traffic = new RoadTraffic(road)
  assert.equal(traffic.cars.length, 40)
  assert.equal(traffic.motorwayOnly.size, 10)
  assert(traffic.cars.every((c) => c.progress > 400 && c.progress < route.length - 100))
  const racer = { progress: 2770, x: 0, z: 0, speed: 0 }
  traffic.update([racer])
  assert.equal(traffic.motorwayTrips.size, 14)
  assert.equal(traffic.cars.length, 54)
  for (let i = 0; i < 48; i++) traffic.update([racer])
  assert.equal(traffic.cars.length, 54)
  console.log(JSON.stringify({ courseWide: 30, motorwayBackground: 40, motorwayTrips: 14 }))
  traffic.dispose()
  road.sections.dispose()
}
