import { cars } from '../../shared/catalog'
import { racingCourse as route, motorwayRange } from './track'
import { Vehicle, physicsStep, type createCircuit } from './vehicle'
import { civilianModels, civilianType } from './traffic-layout'
import sites from './race-objects/worksites.json'
import type { Controls } from './race'

export type RoadUser = { progress: number; x: number; z: number; speed: number }
const idle: Controls = { left: false, right: false, gas: false, brake: false }
const stock = cars[1].physics
const near = (station: number, others: RoadUser[], distance: number) =>
  others.some((o) => Math.abs(o.progress - station) < distance)

class Commuter implements RoadUser {
  vehicle?: Vehicle
  x = 0
  z = 0
  speed = 0
  input: Controls = idle
  private nextDecision = 0
  constructor(
    public progress: number,
    readonly direction: number,
    readonly cruise: number,
    readonly type: number,
    readonly laneFraction = 0.34
  ) {}
  lane(s: number) {
    const p = route.at(s)
    let offset = this.direction * p.width * this.laneFraction
    for (const zone of sites) {
      if (this.direction !== zone.side || s < zone.start - 135 || s > zone.end + 135) continue
      const merge = Math.max(0, Math.min(1, (s - zone.start + 135) / 115, (zone.end + 135 - s) / 115))
      offset *= 1 - 0.76 * merge
    }
    return offset
  }
  activate(circuit: ReturnType<typeof createCircuit>) {
    const p = route.at(this.progress),
      lane = this.lane(this.progress)
    const m = civilianModels[this.type]
    const spec = {
      ...stock,
      width: m.width,
      height: m.height,
      length: m.length,
      mass: [1530, 1270, 2010, 2370][this.type],
      frontX: m.frontX!,
      rearX: m.rearX!,
      frontZ: m.frontZ!,
      rearZ: m.rearZ!,
      frontRadius: m.frontRadius!,
      rearRadius: m.rearRadius!
    }
    const v = (this.vehicle = new Vehicle(route, spec, circuit))
    this.x = p.x + p.fz * lane
    this.z = p.z - p.fx * lane
    v.reset(this.x, this.z, Math.atan2(p.fx, p.fz) + (this.direction < 0 ? Math.PI : 0), p.y, this.progress)
    this.speed = this.direction * this.cruise
    v.body.velocity.set(p.fx * this.speed, 0, -p.fz * this.speed)
    this.nextDecision = 0
  }
  release() {
    this.vehicle?.dispose()
    this.vehicle = undefined
  }
  drive(others: RoadUser[]) {
    const v = this.vehicle!
    this.nextDecision -= physicsStep
    if (this.nextDecision <= 0) {
      this.nextDecision = 0.12
      const d = this.direction,
        look = 5 + v.speed * 0.62,
        s = this.progress + d * look,
        p = route.at(s),
        offset = this.lane(s)
      const aim = Math.atan2(p.x + p.fz * offset - this.x, p.z - p.fx * offset - this.z)
      const error = Math.atan2(Math.sin(aim - v.heading), Math.cos(aim - v.heading))
      const here = route.at(this.progress)
      const side = (this.x - here.x) * here.fz - (this.z - here.z) * here.fx
      let target = this.cruise
      for (const other of others) {
        const gap = (other.progress - this.progress) * d
        if (other === this || gap <= 0 || gap > 36) continue
        const op = route.at(other.progress),
          lateral = (other.x - op.x) * op.fz - (other.z - op.z) * op.fx
        if (Math.abs(lateral - side) < 2.6)
          target = Math.min(target, Math.max(0, (gap - 6) * 0.65 + Math.max(0, d * other.speed)))
      }
      if ((d < 0 && this.progress < 5) || (d > 0 && this.progress > route.length + 185)) target = 0
      const steer = -Math.atan2(5.3 * Math.sin(error), look) / (0.65 / (1 + v.speed * 0.035))
      this.input = {
        ...idle,
        steer: Math.max(-1, Math.min(1, steer)),
        gas: v.speed < target - 0.3,
        brake: v.speed > Math.max(1.5, target + 1),
        handbrake: target < 1 && v.speed < 2
      }
    }
    v.prepare(this.input)
  }
  observe() {
    const v = this.vehicle!
    v.complete(this.input)
    this.x = v.body.position.x
    this.z = -v.body.position.z
    this.progress = v.progress = route.locate(this.x, this.z, v.body.position.y - 0.57, this.progress).s
    const p = route.at(this.progress)
    this.speed = v.body.velocity.x * p.fx - v.body.velocity.z * p.fz
  }
}
export class RoadTraffic {
  readonly cars = Array.from(
    { length: 20 },
    (_, i) =>
      new Commuter(
        420 + i * 548 + (i % 3) * 35,
        i % 3 === 0 || i === 14 ? 1 : -1,
        (53 + ((i * 11) % 34)) / 3.6,
        civilianType(i)
      )
  )
  // Place the motorway trips ahead of the leading racer, beyond the draw distance.
  // Both carriageways use the same physical vehicles that the AI sees.
  private motorwayTrips = new Set<Commuter>()
  private dispatched = false
  playerContacts = 0
  active: Commuter[] = []
  private ticks = 0
  private motorwayOnly = new Set<Commuter>()
  constructor(private circuit: ReturnType<typeof createCircuit>) {
    // Every other companion travels the whole course. The others join only the motorway.
    for (const [i, trip] of this.cars.slice().entries()) {
      const companion = new Commuter(trip.progress + 250, trip.direction, trip.cruise, (trip.type + 1) % 3)
      this.cars.push(companion)
      if (i % 2 === 1) this.motorwayOnly.add(companion)
    }
  }
  update(racers: RoadUser[]) {
    // Outside visibility, advance only the trip distance. Physical cars stay live
    // through every close pass and collision, even when they are forced off their lane.
    const refresh = this.ticks++ % 24 === 0
    if (refresh && !this.dispatched && racers.some((r) => r.progress >= 2770)) {
      this.dispatched = true
      for (const [station, direction, kmh, type, lane] of [
        [3730, 1, 69, 1, 0.13],
        [4270, 1, 78, 2, 0.34],
        [4710, -1, 84, 0, 0.32],
        [5720, 1, 61, 3, 0.32],
        [6420, -1, 80, 1, 0.16],
        [3590, 1, 55, 0, 0.32],
        [6120, -1, 71, 2, 0.34]
      ]) {
        const car = new Commuter(station, direction, kmh / 3.6, type, lane)
        this.cars.push(car)
        this.motorwayTrips.add(car)
        const companion = new Commuter(station - direction * 105, direction, car.cruise, (type + 1) % 3, lane)
        this.cars.push(companion)
        this.motorwayOnly.add(companion)
        this.motorwayTrips.add(companion)
      }
    }
    for (const c of this.cars) {
      if (!c.vehicle) c.progress += physicsStep * c.direction * c.cruise
      if (!refresh) continue
      if (c.vehicle && !near(c.progress, racers, 800)) c.release()
      if (c.vehicle) continue
      if (this.motorwayTrips.has(c) && (c.progress < 3100 || c.progress > 7200)) continue
      if (c.progress < -12 || c.progress > route.length + 204) {
        const entry = c.direction > 0 ? 0 : route.length
        if (near(entry, racers, 800)) continue
        c.progress = entry
      }
      if (this.motorwayOnly.has(c)) {
        if (c.progress < motorwayRange.start || c.progress > motorwayRange.end) continue
        // At a district boundary wait for a gap rather than appearing beside a racer.
        if (near(c.progress, racers, 540)) continue
      }
      if (near(c.progress, racers, 680) && c.progress >= -12 && c.progress <= route.length + 204)
        c.activate(this.circuit)
    }
    if (refresh) this.active = this.cars.filter((c) => c.vehicle)
  }
  dispose() {
    for (const c of this.cars) c.release()
  }
}
