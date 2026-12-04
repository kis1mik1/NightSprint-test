const assert = require('node:assert/strict')
const root = process.cwd()
require('./register-typescript.cjs')()
const { Vehicle } = require(root + '/src/game/vehicle.ts'),
  { racingCourse: r } = require(root + '/src/game/track.ts'),
  { cars } = require(root + '/shared/catalog.ts'),
  { controls } = require(root + '/scripts/city-driver.cjs')
for (const m of cars) {
  const v = new Vehicle(r, m.physics)
  for (const speed of [86, 106, 135, 195])
    for (const mode of ['held', 'tap', 'hand']) {
      const s0 = mode === 'held' ? 100 : 5304,
        p = r.at(s0),
        h = Math.atan2(p.fx, p.fz)
      v.reset(p.x, p.z, h, p.y, s0)
      for (let n = 0; n < 65; n++) v.step({ left: false, right: false, gas: false, brake: false })
      v.body.velocity.set((Math.sin(h) * speed) / 3.6, 0, (-Math.cos(h) * speed) / 3.6)
      let peak = 0,
        yaw = 0,
        last = v.heading,
        margin = Infinity,
        correct = null,
        peakAt = 0,
        tail = 0,
        settled = null,
        startX = v.body.position.x,
        startZ = v.body.position.z,
        post = 0
      const contacts = v.railContacts
      let t0 = mode === 'held' ? 0.72 : 0.9
      for (let i = 0; i < 300; i++) {
        const t = i / 120,
          turn = t > 0.2 && t < t0,
          gas = t < t0 && !(mode === 'tap' && t >= 0.38 && t < 0.51)
        const catchSteer = t >= t0 && t < t0 + 0.34 && v.slipDegrees < -4
        const keys = controls(
          {
            progress: v.progress,
            x: v.body.position.x,
            z: -v.body.position.z,
            speed: v.speed * 3.6,
            a: v.heading,
            steer: (-v.controller.wheelInfos[0].steering * 180) / Math.PI
          },
          100
        )
        const c = {
          right: turn,
          left: catchSteer,
          gas,
          brake: false,
          handbrake: mode === 'hand' && t >= 0.46 && t < 0.77
        }
        if (mode !== 'held' && t > t0 + 0.4) {
          c.left = keys.includes('a')
          c.right = keys.includes('d')
          c.gas = keys.includes('w')
        }
        v.step(c)
        const loc = r.locate(v.body.position.x, -v.body.position.z, v.body.position.y - 0.57, v.progress)
        v.progress = loc.s
        const off = loc.width / 2 - loc.dist - m.physics.width / 2
        margin = Math.min(margin, off)
        const beta = Math.abs(v.slipDegrees)
        if (beta > peak) {
          peak = beta
          peakAt = t
        }
        if (t >= t0 + 0.34) tail = Math.max(beta, tail)
        yaw += Math.atan2(Math.sin(v.heading - last), Math.cos(v.heading - last))
        last = v.heading
        if (t > t0) {
          if (beta < 3) {
            post++
            if (post === 18 && !settled) settled = t - t0 - 17 / 120
          } else post = 0
        }
        if (mode === 'held' && t > 0.72 + 0.5) break
      }
      console.log(
        JSON.stringify({
          car: m.id,
          speed,
          mode,
          peak: +peak.toFixed(1),
          yaw: Math.round((yaw * 180) / Math.PI),
          margin: +margin.toFixed(2),
          contacts: v.railContacts - contacts,
          residual: +v.slipDegrees.toFixed(1),
          settled: settled === null ? null : +settled.toFixed(2)
        })
      )
      // A glancing impact at the joint between guardrail panels must not catch the bumper.
      if (speed === 195 && mode === 'tap') {
        assert(v.railContacts > contacts)
        assert(peak < 35 && Math.abs(yaw) < Math.PI / 2 && Math.abs(v.slipDegrees) < 5)
      }
    }
}
