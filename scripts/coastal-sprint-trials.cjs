require('./register-typescript.cjs')()
const { Race } = require('../src/game/race.ts')
const { cars } = require('../shared/catalog.ts')
const { racingCourse } = require('../src/game/track.ts')
const { controls } = require('./city-driver.cjs')
const sectors = [
  [220, 675],
  [1020, 1510],
  [2010, 2660],
  [3100, 4180],
  [5100, 5610],
  [6650, 7120],
  [7540, 8180]
]
function run(model, start, end, mode, initialSpeed) {
  const race = new Race(racingCourse, model.physics)
  const v = race.vehicle
  const p = racingCourse.at(start)
  const yaw = Math.atan2(p.fx, p.fz)
  v.reset(p.x, p.z, yaw, p.y, start)
  v.body.velocity.set((Math.sin(yaw) * initialSpeed) / 3.6, 0, (-Math.cos(yaw) * initialSpeed) / 3.6)
  let s = start,
    maxOffset = 0,
    minSpeed = Infinity,
    peakSpeed = 0,
    brakes = 0,
    slip = 0,
    releaseSlip = null,
    contacts = 0
  let pulse = 0,
    exit = false,
    minMargin = Infinity,
    prevS = start,
    resets = 0
  if (mode === 'course') for (let i = 0; i < 360; i++) race.step({ gas: false })
  for (let tick = 0; tick < (mode === 'course' ? 120 * 650 : 120 * 105); tick++) {
    const currentSpeed = v.speed * 3.6
    const keys = controls(
      {
        progress: s,
        speed: currentSpeed,
        x: v.body.position.x,
        z: -v.body.position.z,
        a: v.heading,
        steer: (-v.controller.wheelInfos[0].steering * 180) / Math.PI
      },
      196
    )
    const input = {
      gas: keys.includes('w'),
      brake: keys.includes('s'),
      left: keys.includes('a'),
      right: keys.includes('d'),
      handbrake: false
    }
    if (mode === 'full') {
      input.gas = true
      input.brake = false
    }
    if (mode === 'drift' && s > 5300 && pulse < 20) {
      input.handbrake = true
      input.gas = false
      input.brake = false
      pulse++
    }
    if (mode === 'course') {
      race.step(input)
      s = race.progress
      if (race.finished) {
        exit = true
        break
      }
      if (prevS - s > 1 || (currentSpeed > 30 && race.speed < 0.5)) resets++
      prevS = s
    } else {
      v.step(input)
      const location = racingCourse.locate(v.body.position.x, -v.body.position.z, v.body.position.y - 0.57, s)
      s = v.progress = location.s
      maxOffset = Math.max(maxOffset, location.dist)
      const margin = location.width / 2 - model.physics.width / 2 - location.dist
      minMargin = Math.min(minMargin, margin)
      if (margin < 0 || v.railContacts > 0) break
      if (s >= end) {
        exit = true
        break
      }
    }
    if (tick > 10) {
      minSpeed = Math.min(minSpeed, currentSpeed)
      peakSpeed = Math.max(peakSpeed, currentSpeed)
    }
    brakes += Number(input.brake)
    slip = Math.max(slip, Math.abs(v.slipDegrees))
    if (mode === 'drift' && pulse === 20 && s > end - 25) releaseSlip = Math.abs(v.slipDegrees)
  }
  return {
    mode,
    start,
    end,
    entry: initialSpeed,
    exit,
    station: Math.round(s),
    minimum: Math.round(minSpeed),
    peak: Math.round(peakSpeed),
    brakeSeconds: +(brakes / 120).toFixed(2),
    peakSlip: +slip.toFixed(1),
    exitSlip: releaseSlip === null ? null : +releaseSlip.toFixed(1),
    railContacts: v.railContacts,
    resets,
    gateCount: mode === 'course' ? race.next : null,
    elapsed: mode === 'course' ? +race.elapsed.toFixed(2) : null,
    margin: Number.isFinite(minMargin) ? +minMargin.toFixed(2) : null
  }
}
for (const model of cars) {
  const results = []
  for (const [a, b] of sectors) {
    for (const mode of ['brake', 'full']) results.push(run(model, a - 160, b, mode, 175))
  }
  results.push(run(model, 4950, 5530, 'drift', 150))
  results.push(run(model, -4.5, racingCourse.length, 'course', 0))
  console.log(JSON.stringify({ car: model.id, results }))
}
