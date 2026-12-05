import { cars } from '../../shared/catalog'
import { Vehicle, physicsStep, createCircuit } from './vehicle'

import { racingCourse } from './track'
export { gates, road } from './track'

export type Controls = {
  gas: boolean
  brake: boolean
  left: boolean
  right: boolean
  handbrake?: boolean
  nitro?: boolean
  steer?: number
}
export const finishRollSeconds = 2.2
export class Race {
  x = 0
  z = 0
  heading = 0
  speed = 0
  readyIn = 3
  elapsed = 0
  next = 0
  finished = false
  secondsAfterFinish = 0

  readonly vehicle: Vehicle
  progress = 0
  constructor(
    readonly route = racingCourse,
    spec = cars[0].physics,
    circuit = createCircuit(),
    station = -4.5,
    lateral = 0
  ) {
    this.vehicle = new Vehicle(route, spec, circuit)
    this.progress = station
    const p = route.at(this.progress)
    this.x = p.x + p.fz * lateral
    this.z = p.z - p.fx * lateral
    this.vehicle.reset(this.x, this.z, Math.atan2(p.fx, p.fz), p.y, this.progress)
    this.heading = this.vehicle.heading
  }
  private countdownTicks = 360

  positionJumps = 0

  countdown() {
    if (this.countdownTicks === 0) return false
    this.readyIn = --this.countdownTicks * physicsStep
    return true
  }
  coast(): Controls {
    return { gas: false, brake: this.vehicle.signedSpeed > 1, left: false, right: false, handbrake: true }
  }
  rollToResults(): Controls {
    const distance = Math.max(0, this.progress - this.route.length)
    const remaining = Math.max(0, 170 - distance)
    const target = this.route.at(this.progress + Math.max(14, this.speed * 0.9))
    const angle = Math.atan2(target.x - this.x, target.z - this.z) - this.heading
    const steer = Math.max(-0.55, Math.min(0.55, -1.7 * Math.atan2(Math.sin(angle), Math.cos(angle))))
    const speedLimit = Math.sqrt(2 * 8 * remaining)
    if (remaining < 2 && this.speed < 1.6) return this.coast()
    if (this.speed > speedLimit) {
      // Extra drag on the short runoff for arrivals near maximum speed.
      this.vehicle.body.linearDamping = Math.max(this.vehicle.body.linearDamping, 0.24)
    }
    return {
      steer,
      gas: distance < 18 && this.speed < 5,
      brake: this.speed > speedLimit && this.speed > 1,
      left: false,
      right: false
    }
  }
  step(input: Controls) {
    if (this.countdown()) return
    this.vehicle.step(this.finished ? this.rollToResults() : input)
    this.observe()
  }
  observe() {
    if (this.finished) {
      this.secondsAfterFinish += physicsStep
      this.x = this.vehicle.body.position.x
      this.z = -this.vehicle.body.position.z
      this.heading = this.vehicle.heading
      this.speed = this.vehicle.speed
      this.progress = this.vehicle.progress = this.route.locate(
        this.x,
        this.z,
        this.vehicle.body.position.y - 0.57,
        this.progress
      ).s
      return
    }
    const dx = this.vehicle.body.position.x - this.x
    const dz = -this.vehicle.body.position.z - this.z
    this.speed = this.vehicle.speed
    this.heading = this.vehicle.heading
    const gate = this.route.gates[0]
    const body = this.vehicle.body
    const z = -body.position.z
    const pos = this.route.locate(body.position.x, z, body.position.y - 0.57, this.progress)
    this.progress = this.vehicle.progress = pos.s
    if (Math.hypot(dx, dz) > 2.5) this.positionJumps++
    const before = (this.x - gate.x) * gate.fx + (this.z - gate.z) * gate.fz
    const travel = dx * gate.fx + dz * gate.fz
    if (
      Math.abs(pos.s - gate.s) < 10 &&
      Math.abs(body.position.y - 0.57 - gate.y) < 5 &&
      before < 0 &&
      before + travel >= 0 &&
      Math.hypot(dx, dz) < 1
    ) {
      const fraction = -before / travel
      const lateral =
        (this.x + dx * fraction - gate.x) * gate.fz - (this.z + dz * fraction - gate.z) * gate.fx
      if (lateral >= -gate.negative && lateral <= gate.positive) {
        this.next = 1
        this.x += dx * fraction
        this.z += dz * fraction
        this.elapsed += physicsStep * fraction
        this.finished = true
        return
      }
    }
    this.x += dx
    this.z += dz
    this.elapsed += physicsStep
  }
}
export function timeText(seconds: number) {
  return timeMillis(Math.floor(seconds * 1000))
}
export function timeMillis(ms: number) {
  return (
    [Math.floor(ms / 60000), Math.floor(ms / 1000) % 60].map((n) => String(n).padStart(2, '0')).join(':') +
    '.' +
    String(ms % 1000).padStart(3, '0')
  )
}
