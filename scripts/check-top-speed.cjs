const assert = require('node:assert/strict')
const root = process.cwd()
require('./register-typescript.cjs')(process.env.QA_PHYSICS)
const { Vehicle } = require(root + '/src/game/vehicle.ts'),
  { racingCourse: r } = require(root + '/src/game/track.ts'),
  { cars } = require(root + '/shared/catalog.ts'),
  { Body, Trimesh } = require(root + '/node_modules/cannon-es')
const idle = { gas: false, brake: false, left: false, right: false, handbrake: false }
for (const m of cars)
  for (const direction of ['left', 'right'])
    for (const terminal of [false, true]) {
      const steeringTime = terminal ? 1.05 : 0.47
      const v = new Vehicle({ ...r, locate: () => ({ dist: 0, width: 500 }) }, m.physics)
      v.sections.dispose()
      v.sections.update = () => {}
      v.world.addBody(
        new Body({
          mass: 0,
          shape: new Trimesh(
            [-2000, 0, 500, 2000, 0, 500, -2000, 0, -7000, 2000, 0, -7000],
            [0, 1, 2, 2, 1, 3]
          ),
          collisionFilterGroup: 2
        })
      )
      v.reset(0, 0, 0)
      for (let i = 0; i < 120; i++) v.step(idle)
      let before
      for (let i = 0; i < 120 * 65 && (terminal || v.speed * 3.6 < 254); i++) {
        v.step({ ...idle, gas: true })
        if (i === 120 * 60) before = v.speed
      }
      const entry = v.speed * 3.6,
        last5 = terminal ? (v.speed - before) * 3.6 : 0,
        op = direction === 'left' ? 'right' : 'left'
      const start = v.body.position.clone(),
        entryHeading = v.heading
      let lateralTravel = 0
      let prev = v.heading,
        rotation = 0,
        maxRotation = 0,
        maxSlip = 0,
        settle = null,
        ok = 0,
        afterRelease = null
      for (let i = 0; i < 120 * 5; i++) {
        const t = i / 120,
          turn = t < steeringTime,
          catchTime = t >= steeringTime && t < steeringTime + 0.39
        const side = Math.sign(v.slipDegrees),
          counter = catchTime && Math.abs(v.slipDegrees) > 4 && side === (direction === 'left' ? 1 : -1)
        v.step({ ...idle, gas: turn, [direction]: turn, [op]: counter })
        const beta =
          (Math.atan2(
            v.body.velocity.x * Math.cos(v.heading) + v.body.velocity.z * Math.sin(v.heading),
            v.signedSpeed
          ) *
            180) /
          Math.PI
        maxSlip = Math.max(maxSlip, Math.abs(beta))
        rotation += Math.atan2(Math.sin(v.heading - prev), Math.cos(v.heading - prev))
        prev = v.heading
        maxRotation = Math.max(maxRotation, (Math.abs(rotation) * 180) / Math.PI)
        if (i === Math.ceil(steeringTime * 120)) {
          afterRelease = rotation
          lateralTravel =
            (v.body.position.x - start.x) * Math.cos(entryHeading) +
            (v.body.position.z - start.z) * Math.sin(entryHeading)
        }
        if (!turn) {
          if (Math.abs(beta) < 3 && Math.abs(v.body.angularVelocity.y) < 0.12) {
            if (++ok === 24 && settle === null) settle = t - steeringTime - 23 / 120
          } else ok = 0
        }
      }
      if (terminal)
        assert(
          Math.abs(last5) < 1 && Math.abs(entry - m.specs.top) < 2,
          'The maneuver must begin at sustained terminal speed'
        )
      else assert(entry >= 254 && entry < 255, 'The maneuver must begin under full acceleration')
      // A grip turn must move the centre outside the starting tyre tracks in
      // the requested direction. Body sideslip alone cannot establish that.
      const sign = direction === 'left' ? -1 : 1
      assert(
        afterRelease * sign > 0 && lateralTravel * sign > m.physics.width / 2,
        JSON.stringify({ car: m.id, direction, afterRelease, lateralTravel })
      )
      assert(
        (!terminal || maxSlip > 2) && maxSlip < 9 && settle !== null && settle < 1,
        JSON.stringify({ car: m.id, direction, entry, maxSlip, settle })
      )
      console.log(
        JSON.stringify({
          car: m.id,
          direction,
          entry: +entry.toFixed(1),
          last5: +last5.toFixed(2),
          peakSlip: +maxSlip.toFixed(1),
          lateralAtRelease: +lateralTravel.toFixed(2),
          maxYaw: +maxRotation.toFixed(1),
          extraYaw: +Math.abs(((rotation - afterRelease) * 180) / Math.PI).toFixed(1),
          settled: settle === null ? null : +settle.toFixed(2)
        })
      )
    }
