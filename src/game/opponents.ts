import { RoadTraffic, type RoadUser } from './traffic'
import workZones from './race-objects/worksites.json'
import { installWorksites } from './worksites'
import grid from './race-objects/grid.json'
import { cars } from '../../shared/catalog'
import { Race, type Controls } from './race'
import { Vehicle, createCircuit, physicsStep } from './vehicle'
import { racingCourse } from './track'

export const levels = { easy: 'Лёгкая', medium: 'Средняя', hard: 'Сложная' }
export type Difficulty = keyof typeof levels
const levelTuning = {
  easy: { straightKmh: 310, reaction: 0.1, corner: 30, braking: 14, risk: 0.66, noise: 0.29 },
  medium: { straightKmh: 316, reaction: 0.075, corner: 33, braking: 15, risk: 0.82, noise: 0.18 },
  hard: { straightKmh: 326, reaction: 0.055, corner: 33.5, braking: 15, risk: 0.96, noise: 0.1 }
}
const styles = [
  { pace: 0.97, line: -0.55 },
  { pace: 1.04, line: 0.42 },
  { pace: 1.02, line: -0.31 },
  { pace: 0.95, line: 0.6 },
  { pace: 1.01, line: -0.44 }
]
export const opponents = grid.slice(0, 5).map((slot, i) => ({
  ...styles[i],
  ...slot,
  color: slot.marker,
  model: cars.findIndex((c) => c.id === slot.model),
  shortName: slot.name,
  name: slot.fullName ?? slot.name
}))
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle))
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))
const idle: Controls = { left: false, right: false, gas: false, brake: false }
export type Hazard = { from: number; to: number; offset: number; halfWidth: number }
type Entry = { id: number; name: string; shortName: string; color: string; race: Race }

class Driver {
  input = { ...idle }
  private clock = 0
  private lane = 0
  private lastStation: number
  private stalled = 0
  private reverseUntil = 0
  private reverseTo = -Infinity
  private reverseOffset = 0
  constructor(
    readonly race: Race,
    private index: number,
    private difficulty: Difficulty,
    startLane: number
  ) {
    this.lane = startLane
    this.lastStation = race.progress
  }
  afterFinish(): Controls {
    const r = this.race,
      end = r.route.length + 82 + this.index * 17
    if (r.progress >= end && r.speed < 1.6) return r.coast()
    const p = r.route.at(r.progress + Math.max(8, r.speed * 0.55))
    const lane = (this.index % 2 === 0 ? 1 : -1) * (p.width * 0.5 - 2.4)
    const angle = Math.atan2(p.x + p.fz * lane - r.x, p.z - p.fx * lane - r.z)
    const steer = clamp(-wrap(angle - r.heading) * 1.6, -0.58, 0.58)
    const target = Math.min(19, Math.sqrt(Math.max(0, 2 * 2.7 * (end - r.progress))))
    return { ...idle, steer, gas: r.speed < target - 1, brake: r.speed > target + 1 }
  }
  decide(roadUsers: RoadUser[], hazards: Hazard[]) {
    this.race.vehicle.rightAfterRollover()
    const r = this.race,
      t = levelTuning[this.difficulty],
      style = opponents[this.index]
    this.clock -= physicsStep
    if (this.clock > 0) return this.input
    const dt = t.reaction * (1 + 0.045 * this.index)
    this.clock = dt
    const time = r.elapsed,
      p = r.route.at(r.progress),
      v = r.speed
    const offset = (r.x - p.x) * p.fz - (r.z - p.z) * p.fx
    const limit = p.width / 2 - 2.6
    const lateralAt = (station: number) => r.route.at(station)
    const preview = clamp(4 + v * 0.44, 5, 34),
      ahead = lateralAt(r.progress + preview)
    const bend = wrap(Math.atan2(ahead.fx, ahead.fz) - Math.atan2(p.fx, p.fz))
    const preferred = clamp(
      style.line * (p.width * 0.32) + Math.sin(time * 0.49 + this.index) * t.noise + clamp(bend * 13, -2, 2),
      -limit,
      limit
    )
    const candidates = [preferred, this.lane, -limit * 0.85, 0, limit * 0.85, -limit * 0.44, limit * 0.44]
    let best = preferred,
      lowest = Infinity,
      following = Infinity
    for (const lane of candidates) {
      let cost = 0.16 * Math.abs(lane - preferred) + 0.25 * Math.abs(lane - this.lane),
        blocked = Infinity
      for (const other of roadUsers) {
        if (other === r) continue
        const gap = other.progress - r.progress
        if (gap < -7 || gap > Math.max(28, v * 1.7, 2.4 * (v - other.speed))) continue
        const op = lateralAt(other.progress)
        const side = (other.x - op.x) * op.fz - (other.z - op.z) * op.fx
        const clearance = Math.abs(lane - side)
        if (clearance < 3.35) {
          cost +=
            ((3.35 - clearance) * (gap < 0 ? 3 : other.speed < v - 12 ? 16 : 6)) /
            (1 + Math.max(0, gap) * 0.025)
          if (gap > 0 && Math.abs(offset - side) < 2.8)
            blocked = Math.min(blocked, Math.max(0, other.speed + (gap - 7) * 0.5))
        }
        // Do not cross a car that already overlaps either door.
        if (Math.abs(gap) < 5.5 && (side - offset) * (side - lane) < 0) cost += 35
      }
      for (const h of hazards) {
        if (h.to < r.progress - 4 || h.from > r.progress + Math.max(45, v * 2.7)) continue
        const clearance = Math.abs(lane - h.offset) - h.halfWidth
        if (clearance < 2.1) cost += 40 + (2.1 - clearance) * 6
      }
      if (cost < lowest) {
        lowest = cost
        best = lane
        following = blocked
      }
    }
    if (Math.abs(offset) > limit) {
      best = clamp(best, -limit * 0.65, limit * 0.65)
    }
    const change = (2.6 + t.risk * 1.8) * dt
    this.lane += clamp(best - this.lane, -change, change)
    const aim = Math.atan2(ahead.x + ahead.fz * this.lane - r.x, ahead.z - ahead.fx * this.lane - r.z)
    const err = wrap(aim - r.heading)
    // Use the car's own limiter on clear straights. Brake for the next corner or car.
    let target = Math.min(Math.min(t.straightKmh, r.vehicle.engine.spec.topKmh) / 3.6 + 0.2, following)
    if (Math.abs(offset) > limit + 0.6)
      target = Math.min(target, Math.max(14, 32 - 8 * (Math.abs(offset) - limit)))
    for (let d = 0; d <= Math.max(125, (v * v) / (2 * t.braking)); d += 9) {
      const a = lateralAt(r.progress + d - 5),
        b = lateralAt(r.progress + d + 5)
      const curve = Math.abs(wrap(Math.atan2(b.fx, b.fz) - Math.atan2(a.fx, a.fz))) / 10
      target = Math.min(
        target,
        Math.sqrt(
          (t.corner * style.pace) / Math.max(0.0001, curve) + 2 * t.braking * Math.max(0, d - v * t.reaction)
        )
      )
    }
    const wheelbase = 2.74
    const maxWheel = Math.min(
      0.65 / (1 + v * 0.035),
      0.095 + 0.034 * clamp((v - 19) / 22, 0, 1) + Math.atan((wheelbase * 1.5 * 9.81) / Math.max(1, v * v))
    )
    const steer = clamp(-Math.atan2(wheelbase * 2 * Math.sin(err), preview) / maxWheel, -1, 1)
    if (r.progress > 0 && v < 1.6 && Math.abs(r.progress - this.lastStation) < 0.6 && time > 2)
      this.stalled += dt
    else this.stalled = 0
    this.lastStation = r.progress
    if (this.stalled > 1.3) {
      const site = workZones.find(
        (zone) =>
          r.progress > zone.start &&
          r.progress < zone.end &&
          offset * zone.side > p.width / 2 - zone.nominalClosure - 0.6
      )
      if (site && this.reverseTo === -Infinity) {
        this.reverseTo = site.start - 12
        this.reverseOffset = site.side * (p.width / 2 - 1.6)
      } else this.reverseUntil = time + 1.25
      this.stalled = 0
    }
    if (r.progress <= this.reverseTo) {
      this.reverseTo = -Infinity
      this.lane = 0
    }
    const escaping = Number.isFinite(this.reverseTo)
    const reverse = this.reverseUntil > time || escaping
    const rear = lateralAt(r.progress - 7)
    const reverseLane = escaping ? this.reverseOffset : 0
    const rearAngle = Math.atan2(r.x - rear.x - rear.fz * reverseLane, r.z - rear.z + rear.fx * reverseLane)
    const reverseSteer = clamp(2 * wrap(rearAngle - r.heading), -1, 1)
    const gas = time > (0.035 + this.index * 0.013) * (1.3 - t.risk * 0.6) && v < target
    this.input = {
      ...idle,
      steer: escaping ? reverseSteer : reverse ? -steer : steer,
      gas: !reverse && gas,
      brake: reverse ? v < 6 || r.vehicle.signedSpeed > 0 : v > Math.max(2, target + 1),
      nitro:
        !reverse &&
        gas &&
        v > 2 &&
        target - v > 3 &&
        Math.abs(err) < 0.09 &&
        r.vehicle.nitro > 0.95 - t.risk * 0.67
    }
    return this.input
  }
}

export class Sprint extends Race {
  readonly entries: Entry[]
  readonly traffic: RoadTraffic
  readonly drivers: Driver[]
  private readonly vehicles: Vehicle[]
  readonly sites: ReturnType<typeof installWorksites>
  private readonly onTrafficContact = ({ body }: { body: Vehicle['body'] }) => {
    if (this.traffic.active.some((c) => c.vehicle?.body === body)) this.traffic.playerContacts++
  }
  constructor(
    spec = cars[0].physics,
    readonly difficulty: Difficulty = 'medium',
    name = 'Вы'
  ) {
    const circuit = createCircuit()
    super(racingCourse, spec, circuit, grid[5].station, grid[5].right)
    this.traffic = new RoadTraffic(circuit)
    this.vehicle.body.addEventListener('collide', this.onTrafficContact)
    this.sites = installWorksites(circuit.world, circuit.chassis, circuit.rail)
    this.drivers = opponents.map((o, i) => {
      const lane = o.right
      return new Driver(
        new Race(racingCourse, cars[o.model].physics, circuit, o.station, lane),
        i,
        difficulty,
        lane
      )
    })
    this.entries = [
      { id: 0, name, shortName: 'Вы', color: '#ffffff', race: this },
      ...this.drivers.map((d, i) => ({
        id: i + 1,
        name: opponents[i].name,
        shortName: opponents[i].shortName,
        color: opponents[i].color,
        race: d.race
      }))
    ]
    this.vehicles = this.entries.map((e) => e.race.vehicle)
  }
  dispose() {
    this.vehicle.body.removeEventListener('collide', this.onTrafficContact)
    for (const v of this.vehicles) v.dispose()
    this.traffic.dispose()
    this.sites.dispose()
    this.vehicle.sections.dispose()
  }
  standings() {
    const score = (r: Race) => Math.min(r.progress, r.route.length)
    return [...this.entries].sort((a, b) => {
      const x = a.race,
        y = b.race
      if (x.finished || y.finished)
        return x.finished && y.finished ? x.elapsed - y.elapsed : x.finished ? -1 : 1
      return score(y) - score(x) || a.id - b.id
    })
  }
  override step(input: Controls) {
    if (this.countdown()) {
      this.drivers.forEach((d) => d.race.countdown())
      return
    }
    const racers = this.entries.map((entry) => entry.race)
    this.traffic.update(racers)
    const traffic = this.traffic.active
    const roadUsers: RoadUser[] = [...racers, ...traffic]
    const stations = roadUsers.map((u) => u.progress)
    this.vehicle.sections.update(stations)
    this.sites.update(stations)
    this.vehicle.rightAfterRollover()
    for (const car of traffic) car.drive(roadUsers)
    const inputs = [
      input,
      ...this.drivers.map((d) =>
        d.race.finished ? d.afterFinish() : d.decide(roadUsers, this.sites.hazards)
      )
    ]
    this.entries.forEach(({ race: r }, i) => {
      if (i === 0 && r.finished) inputs[i] = r.rollToResults()
      r.vehicle.prepare(inputs[i])
    })
    Vehicle.advance([...this.vehicles, ...traffic.map((c) => c.vehicle!)])
    for (const car of traffic) car.observe()
    this.entries.forEach(({ race: r }, i) => {
      r.vehicle.complete(inputs[i])
      r.observe()
    })
  }
}
