const assert = require('node:assert/strict')
const fs = require('node:fs')
require('./register-typescript.cjs')()
const { Race } = require('../src/game/race.ts')
const { racingCourse } = require('../src/game/track.ts')
const idle = { gas: false, brake: false, left: false, right: false }
function place(r, s) {
  const p = r.route.at(s)
  r.vehicle.reset(p.x, p.z, Math.atan2(p.fx, p.fz), p.y, s)
  r.x = p.x
  r.z = p.z
  r.progress = s
}
for (const model of require('../shared/catalog.ts').cars) {
  const car = new Race(racingCourse, model.physics).vehicle
  for (const file of [model.file, model.showroom]) {
    const packed = fs.readFileSync('public/' + file)
    const gltf = JSON.parse(packed.toString('utf8', 20, 20 + packed.readUInt32LE(12)))
    car.controller.wheelInfos.forEach((wheel, i) => {
      const wheelIndex = gltf.nodes.findIndex((n) => n.name === model.wheels[i])
      const pivot = i < 2 ? gltf.nodes.find((n) => n.name === model.steering[i]) : gltf.nodes[wheelIndex]
      assert(wheelIndex >= 0 && (i >= 2 || pivot.children.includes(wheelIndex)))
      const [x, y, z] = pivot.translation,
        mount = wheel.chassisConnectionPointLocal
      // The controller uses symmetric axles. Selva's front hubs differ by 11 mm lengthwise.
      assert(
        Math.abs(mount.x - x) < 0.001 && Math.abs(mount.z - z) < 0.006 && Math.abs(wheel.radius - y) < 0.001
      )
    })
    console.log(file, '4 центра колёс сверены, масса', car.body.mass)
  }
  car.sections.dispose()
}
const { Vec3, RaycastResult } = require('cannon-es')
for (const model of require('../shared/catalog.ts').cars) {
  const r = new Race(racingCourse, model.physics),
    v = r.vehicle
  while (r.readyIn > 0) r.step(idle)
  for (const s of [-4.5, 1600, 3450, 8150, 10500, 11295]) {
    place(r, s)
    const p = r.route.at(s),
      hit = new RaycastResult()
    v.world.raycastClosest(
      new Vec3(p.x, p.y + 1, -p.z),
      new Vec3(p.x, p.y - 1, -p.z),
      { collisionFilterMask: 2 },
      hit
    )
    assert(hit.hasHit && Math.abs(hit.hitPointWorld.y - p.y) < 0.06)
  }
  for (const kmh of [54, 108, 155]) {
    place(r, 500)
    const p = r.route.at(500)
    v.body.velocity.set((p.fx * kmh) / 3.6, 0, (-p.fz * kmh) / 3.6)
    const heading = v.heading
    for (let i = 0; i < 42; i++) v.step({ ...idle, right: true })
    const yaw = (Math.abs(v.heading - heading) * 180) / Math.PI
    assert(yaw > 1)
    console.log('TURN', model.id, kmh, 'km/h, 350ms heading change', yaw.toFixed(2))
  }
  place(r, 470)
  const p = r.route.at(470)
  v.body.velocity.set(p.fx * 16, 0, -p.fz * 16)
  let peak = 0
  for (let i = 0; i < 200; i++) {
    const angle = v.slipDegrees
    v.step({ ...idle, right: i < 36, handbrake: i < 36, left: i >= 36 && i < 97 && angle < -5 })
    peak = Math.max(peak, Math.abs(v.slipDegrees))
  }
  console.log('DRIFT', model.id, peak.toFixed(1), 'exit', v.slipDegrees.toFixed(1))
  assert(peak > 10 && Math.abs(v.slipDegrees) < 7)
  // Approach the raised boulevard paving with the right tires. The road edge
  // is 14 cm high here. It should compress one side without a barrier impact.
  const curb = r.route.at(400),
    angle = Math.atan2(curb.fx, curb.fz) + 0.17,
    offset = curb.width / 2 - 2.7
  v.reset(curb.x + curb.fz * offset, curb.z - curb.fx * offset, angle, curb.y, 400)
  for (let tick = 0; tick < 120; tick++) v.step(idle)
  v.body.velocity.set(18 * Math.sin(angle), 0, -18 * Math.cos(angle))
  const contactsBefore = v.railContacts
  let curbSignal = 0,
    flatSignal = 0
  for (let tick = 0; tick < 125; tick++) {
    v.step(idle)
    const pos = r.route.locate(v.body.position.x, -v.body.position.z, v.body.position.y - 0.57, v.progress)
    v.progress = pos.s
    curbSignal = Math.max(curbSignal, v.impactMotion.y)
    if (pos.dist < curb.width / 2 - 1.6) flatSignal = Math.max(flatSignal, v.impactMotion.y)
  }
  assert(curbSignal > 0.3 && flatSignal < 0.01 && contactsBefore === v.railContacts)
  assert(v.speed * 3.6 > 50)
  console.log('CURB', model.id, '64.8 km/h approach, exit', (v.speed * 3.6).toFixed(1), 'km/h')
  place(r, 3450)
  const h = r.route.at(3450)
  v.reset(h.x + h.fz * 9.5, h.z - h.fx * 9.5, Math.atan2(h.fx, h.fz) + 0.35, h.y, 3450)
  v.body.velocity.set(h.fx * 32 + h.fz * 12, 0, -h.fz * 32 + h.fx * 12)
  let impactSpeed = 0,
    exitSpeed = 0,
    normal = 0
  for (let i = 0; i < 190; i++) {
    const prev = v.speed
    v.step(idle)
    if (!impactSpeed && v.railContacts) {
      impactSpeed = prev * 3.6
      exitSpeed = v.speed * 3.6
    }
    if (impactSpeed) normal = Math.min(normal, v.body.velocity.x * h.fz + v.body.velocity.z * h.fx)
  }
  console.log(
    'GUARD',
    model.id,
    'entry/exit',
    impactSpeed.toFixed(1),
    exitSpeed.toFixed(1),
    'inward speed',
    normal.toFixed(1)
  )
  assert(impactSpeed - exitSpeed > 5 && impactSpeed - exitSpeed < 17 && normal > -2)
  v.reset(h.x + h.fz * 9.5, h.z - h.fx * 9.5, Math.atan2(h.fx, h.fz) + Math.PI / 2, h.y, 3450)
  v.body.velocity.set(h.fz * 12, 0, h.fx * 12)
  const previousContacts = v.railContacts
  for (let i = 0; i < 100 && v.railContacts === previousContacts; i++) v.step(idle)
  assert(v.railContacts > previousContacts)
  for (let i = 0; i < 48; i++) v.step(idle)
  const atRest = v.body.position.clone()
  for (let i = 0; i < 120; i++) v.step({ ...idle, brake: true })
  const clearance = atRest.vsub(v.body.position).dot(new Vec3(h.fz, 0, h.fx))
  console.log(
    'REVERSE',
    model.id,
    '1s after impact',
    (-v.signedSpeed * 3.6).toFixed(1),
    'km/h,',
    clearance.toFixed(2),
    'm'
  )
  assert(clearance > 3 && v.signedSpeed < -5)
  // Square impact, first coasting and then intentionally backing away. A
  // throttle lift must not turn engine braking into a powered escape.
  for (const kmh of [110, 195, 300]) {
    for (const gas of [false, true]) {
      place(r, 3450)
      v.reset(h.x, h.z, Math.atan2(h.fx, h.fz) + Math.PI / 2, h.y, 3450)
      for (let i = 0; i < 100; i++) v.step(idle)
      v.body.velocity.set((h.fz * kmh) / 3.6, 0, (h.fx * kmh) / 3.6)
      const hits = v.railContacts
      let impact = -1,
        rebound = 0,
        highest = 0
      for (let tick = 0; tick < 450; tick++) {
        const reverse = impact >= 0 && tick - impact >= 90
        v.step({ ...idle, gas: gas && !reverse, brake: reverse })
        if (impact < 0 && v.railContacts > hits) impact = tick
        if (impact < 0) continue
        highest = Math.max(highest, v.body.position.y - h.y)
        assert(1 - 2 * (v.body.quaternion.x ** 2 + v.body.quaternion.z ** 2) > 0.9)
        if (!reverse) rebound = Math.max(rebound, -v.signedSpeed * 3.6)
        if (tick - impact === 209) break
      }
      assert(impact >= 0 && highest < 1 && rebound < (kmh >= 300 ? 10 : 5))
      assert(v.engine.gear === -1 && -v.signedSpeed * 3.6 > 14 && -v.signedSpeed * 3.6 < 30)
    }
  }
  // Use the port straight to isolate the gearbox from corner entry.
  place(r, 5650)
  const shifts = []
  let prevGear = 1
  for (let tick = 0; tick < 1850; tick++) {
    v.progress = r.route.locate(v.body.position.x, -v.body.position.z, v.body.position.y - 0.57, v.progress).s
    v.step({ ...idle, gas: true })
    if (v.engine.gear !== prevGear) {
      assert.equal(v.engine.gear, prevGear + 1)
      shifts.push(Math.round(v.speed * 3.6))
      prevGear = v.engine.gear
    }
  }
  if (model.physics.transmission.continuous) assert.deepEqual(shifts, [])
  else assert(shifts.length >= 3 && shifts.every((v, i) => !i || v > shifts[i - 1] + 10))
  console.log('UPSHIFTS', model.id, shifts, 'km/h')
  place(r, 3450)
  assert.equal(v.engine.gear, 1)
  assert.equal(v.engine.rpm, 900)
  const g = r.route.gates[0]
  place(r, g.s + 9)
  r.step(idle)
  assert(!r.finished && r.next === 0)
  assert(r.progress > g.s && r.positionJumps === 0)
  // Opposed pedals hold a stationary car. Releasing W must still engage reverse.
  place(r, 5650)
  for (let i = 0; i < 180; i++) v.step({ ...idle, gas: true, brake: true })
  assert(v.speed < 0.2 && v.engine.gear === 1)
  for (let i = 0; i < 120; i++) v.step({ ...idle, brake: true })
  assert(v.signedSpeed < -5 && v.engine.gear === -1)

  // Exercise the real finish trigger and the full physical runout at maximum speed.
  const approach = r.route.length - 13
  place(r, approach)
  r.next = r.route.gates.length - 1
  for (let i = 0; i < 90; i++) v.step(idle)
  const kmh = model.specs.top,
    heading = v.heading
  v.body.velocity.set((Math.sin(heading) * kmh) / 3.6, 0, (-Math.cos(heading) * kmh) / 3.6)
  const initialHits = v.railContacts
  let finishTime,
    highest = 0
  for (let i = 0; i < 1800; i++) {
    r.step(idle)
    if (!r.finished) continue
    if (finishTime === undefined) {
      finishTime = r.elapsed
      assert(r.speed * 3.6 > kmh * 0.98)
    }
    assert.equal(r.elapsed, finishTime)
    highest = Math.max(highest, v.body.position.y - r.route.at(r.progress).y)
    assert(1 - 2 * (v.body.quaternion.x ** 2 + v.body.quaternion.z ** 2) > 0.92)
    if (v.speed <= 0.18) break
  }
  assert(r.finished && v.speed <= 0.18 && highest < 0.95)
  assert(r.progress > r.route.length && r.progress < r.route.length + r.route.runout)
  assert.equal(v.railContacts, initialHits)
  console.log(
    'RUNOUT',
    model.id,
    kmh,
    'km/h, stopping distance',
    (r.progress - r.route.length).toFixed(1),
    'm, maximum chassis height',
    highest.toFixed(2),
    'm'
  )
  r.vehicle.sections.dispose()
}

// The accelerated octree query must agree with Cannon's original ray test on both verges.
const r = new Race(racingCourse),
  v = r.vehicle,
  rayFrom = new Vec3(),
  rayTo = new Vec3()
let compared = 0,
  oldCandidates = 0,
  newCandidates = 0
for (let station = 0; station < r.route.length; station += 75) {
  place(r, station)
  const p = r.route.at(station),
    trees = v.world.bodies.flatMap((b) => b.shapes.filter((m) => m.tree).map((m) => m.tree))
  const own = trees.map((tree) => tree.aabbQuery)
  for (const offset of [0, p.width / 2 - 0.2, p.width / 2 + 1, -p.width / 2 - 2]) {
    rayFrom.set(p.x + p.fz * offset, p.y + 2, -p.z + p.fx * offset)
    rayTo.set(rayFrom.x + 0.15, p.y - 4, rayFrom.z - 0.07)
    const hit = []
    for (const original of [true, false]) {
      trees.forEach((tree, i) => {
        const query = original ? Object.getPrototypeOf(tree).aabbQuery : own[i]
        tree.aabbQuery = function (box, out) {
          const n = out.length
          query.call(this, box, out)
          if (original) oldCandidates += out.length - n
          else newCandidates += out.length - n
          return out
        }
      })
      const result = new RaycastResult()
      v.world.raycastClosest(rayFrom, rayTo, { collisionFilterMask: 2, skipBackfaces: true }, result)
      hit.push(result.hasHit ? result.distance : -1)
    }
    assert(Math.abs(hit[0] - hit[1]) < 0.00001)
    compared++
  }
  trees.forEach((tree, i) => (tree.aabbQuery = own[i]))
}
console.log('ROAD QUERIES', compared, 'equal, candidates', oldCandidates, '->', newCandidates)
v.sections.dispose()
