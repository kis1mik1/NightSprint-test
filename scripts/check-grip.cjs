// A wide asphalt skidpad isolates tire behavior from contact with a Coastal barrier.
const assert = require('node:assert/strict')
const { Body, Trimesh } = require('cannon-es')
require('./register-typescript.cjs')()
const { Vehicle, physicsStep } = require('../src/game/vehicle.ts')
const { racingCourse } = require('../src/game/track.ts')
const { cars } = require('../shared/catalog.ts')
const idle = { gas: false, brake: false, left: false, right: false, handbrake: false }
const asphalt = { ...racingCourse, locate: () => ({ dist: 0, width: 1200 }) }

function testVehicle(model) {
  const v = new Vehicle(asphalt, model.physics)
  v.sections.dispose()
  v.sections.update = () => {}
  const surface = new Trimesh([-600, 0, 600, 600, 0, 600, -600, 0, -600, 600, 0, -600], [0, 1, 2, 2, 1, 3])
  v.world.addBody(new Body({ mass: 0, shape: surface, collisionFilterGroup: 2 }))
  return v
}
function maneuver(v, kmh, action, right) {
  v.reset(0, 0, 0)
  for (let i = 0; i < 100; i++) v.step(idle)
  v.body.velocity.set(0, 0, -kmh / 3.6)
  let peak = 0,
    exit = 0,
    held = 0,
    reverseAt = 0,
    stopDistance = 0,
    steerYaw = 0
  const heading = v.heading
  for (let i = 0; i < (action === 'brake' ? 1200 : 480); i++) {
    const t = i * physicsStep
    const input = { ...idle, gas: true }
    const steer = right ? 'right' : 'left',
      counter = right ? 'left' : 'right'
    if (action === 'brake') {
      input.gas = false
      input.brake = true
    } else if (action === 'weave') {
      if (t < 0.27 || (t >= 0.6 && t < 0.82)) input[steer] = true
      else if (t < 0.6) input[counter] = true
    } else if (action === 'grip' || action === 'trailBrake') {
      input[steer] = t < 0.75
      if (action === 'trailBrake') {
        input.gas = false
        input.brake = t < 0.75
      }
    } else {
      const release = action === 'late' ? 1.45 : 0.28
      const correction = action === 'late' ? 1.55 : 0.75
      input.handbrake = t < release
      input.gas = t < correction
      input[steer] = t < correction
      input[counter] = t >= correction && t < correction + 0.8 && (right ? -v.slipDegrees : v.slipDegrees) > 3
    }
    const before = v.speed
    v.step(input)
    if (i === 89)
      steerYaw =
        (Math.abs(Math.atan2(Math.sin(v.heading - heading), Math.cos(v.heading - heading))) * 180) / Math.PI
    if (v.engine.gear < 0 && reverseAt === 0) reverseAt = before * 3.6
    if (action === 'brake' && v.speed < 0.85) {
      stopDistance = -v.body.position.z
      break
    }
    const beta =
      (Math.abs(
        Math.atan2(
          v.body.velocity.x * Math.cos(v.heading) + v.body.velocity.z * Math.sin(v.heading),
          v.signedSpeed
        )
      ) *
        180) /
      Math.PI
    if (v.speed > 3) {
      peak = Math.max(peak, beta)
      if (input.gas && beta > 8 && beta < 38) held += physicsStep
    }
    exit = beta
  }
  assert(reverseAt < 3.1)
  if (action === 'brake') {
    assert(stopDistance > 0 && v.speed < 0.85)
  } else {
    assert(peak < (action === 'grip' || action === 'weave' ? 9 : 38), modelMessage())
    if (kmh >= 160 && action === 'trailBrake') assert(peak > 8 && peak < 23, modelMessage())
    if (kmh >= 160 && action === 'grip') {
      if (v.engine.spec.continuous) {
        // A rolling start bypasses the stepped gearbox's shift from first gear.
        // Confirm that the automatic still turns under power without requiring that slide.
        assert(steerYaw > 12, modelMessage())
      } else assert(peak > 2.5, modelMessage())
    }
    if (kmh === 200 && action === 'grip') assert(peak < 5.5, modelMessage())
    assert(exit < 4, modelMessage())
    if (action === 'late') assert(held > 0.2, modelMessage())
  }
  function modelMessage() {
    return JSON.stringify({ kmh, action, right, peak, exit, held, steerYaw })
  }
  return {
    peak: +peak.toFixed(2),
    exit: +exit.toFixed(2),
    slideSeconds: +held.toFixed(2),
    endKmh: +(v.speed * 3.6).toFixed(1),
    stopMetres: +stopDistance.toFixed(1)
  }
}
for (const model of cars) {
  const v = testVehicle(model)
  for (const kmh of [65, 110, 160, 200, Math.round(model.specs.top * 0.9)]) {
    for (const action of ['grip', 'weave', 'trailBrake', 'pulse', 'late', 'brake']) {
      const left = maneuver(v, kmh, action, false),
        right = maneuver(v, kmh, action, true)
      assert(Math.abs(left.peak - right.peak) < 1.6)
      console.log(model.id, kmh, action, JSON.stringify(right))
    }
  }
}
