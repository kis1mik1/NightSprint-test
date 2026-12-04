import {
  Body,
  Box,
  Sphere,
  RaycastResult,
  ContactMaterial,
  ContactEquation,
  Material,
  SAPBroadphase,
  Quaternion,
  RaycastVehicle,
  Vec3,
  World
} from 'cannon-es'
import { racingCourse } from './track'
import { coastalColliders, obstacleLayer, roadLayer } from './coastal-collisions'
import { Powertrain } from './powertrain'
import { cars } from '../../shared/catalog'
import type { Controls } from './race'

export const physicsStep = 1 / 120
const wheelRadius = 0.35
const restLength = 0.3
const forwardAxis = new Vec3(0, 0, -1)
const rightAxis = new Vec3(1, 0, 0)
const idleHeight = wheelRadius + restLength - 9.81 / (4 * 32)

// RaycastVehicle calls World.rayTest for suspension. Roadside geometry receives chassis impacts.
class DrivingWorld extends World {
  override rayTest(from: Vec3, to: Vec3, result: Parameters<World['rayTest']>[2]) {
    if (result instanceof RaycastResult)
      this.raycastClosest(from, to, { skipBackfaces: true, collisionFilterMask: roadLayer }, result)
    else super.rayTest(from, to, result)
  }
}

export function createCircuit() {
  const world = new DrivingWorld({ gravity: new Vec3(0, -9.81, 0) })
  const broadphase = new SAPBroadphase(world)
  broadphase.axisIndex = 2
  broadphase.useBoundingBoxes = true
  world.broadphase = broadphase
  const chassis = new Material('chassis'),
    rail = new Material('rail')

  // Wheel rays supply tire friction. The undertray and roof pads slide on
  // the road when suspension bottoms out, without a second tire impulse.
  world.addContactMaterial(
    new ContactMaterial(chassis, world.defaultMaterial, { friction: 0.002, restitution: 0 })
  )
  world.addContactMaterial(
    new ContactMaterial(chassis, rail, {
      friction: 0.035,
      restitution: 0,
      contactEquationStiffness: 5e6,
      contactEquationRelaxation: 7
    })
  )
  world.addContactMaterial(new ContactMaterial(chassis, chassis, { friction: 0.08, restitution: 0.08 }))
  const sections = coastalColliders(world, rail)
  return { world, rail, chassis, sections }
}

export class Vehicle {
  readonly world: DrivingWorld
  nitro = 1
  boost = 0
  private rechargeDelay = 0
  private depleted = false
  private readonly onBodyContact: (event: { body: Body; contact: ContactEquation }) => void
  readonly body = new Body({
    mass: 1250,
    position: new Vec3(0, idleHeight, 0),
    angularDamping: 0.24,
    linearDamping: 0.014
  })
  readonly controller = new RaycastVehicle({
    chassisBody: this.body,
    indexRightAxis: 0,
    indexUpAxis: 1,
    indexForwardAxis: 2
  })
  private readonly forward = new Vec3()
  private readonly lateral = new Vec3()
  private readonly hub = new Vec3()
  readonly engine: Powertrain
  private drifting = false
  private brakePedal = 0
  // Local chassis acceleration from solid contact, sampled by the chase camera.
  readonly impactMotion = new Vec3()
  private impactStrength = 0
  private steering = 0
  private reverse = false
  private readonly impactNormal = new Vec3()
  private readonly impactImpulse = new Vec3()
  private impactTicks = 0
  private wallReleaseTicks = 0
  private wallNormal = new Vec3()
  private compressionTicks = 0
  private compressionCeiling = 0
  private contactSteps = 0
  private readonly bumper = new Vec3()
  private readonly sweepEnd = new Vec3()
  private readonly sweepHit = new RaycastResult()
  private readonly stepForce = new Vec3()
  private readonly stepTorque = new Vec3()
  private readonly stepOrigin = new Vec3()
  private readonly stepOrientation = new Quaternion()
  private rearGrip = 1
  private invertedFor = 0
  private rollSign = 1
  private rollAxis = new Vec3()
  rightAfterRollover() {
    const b = this.body,
      q = b.quaternion,
      up = 1 - 2 * (q.x * q.x + q.z * q.z)
    if (up > 0.8 || this.speed > 2) {
      this.invertedFor = 0
      return
    }
    if (this.invertedFor === 0) this.rollSign = 2 * (q.x * q.y - q.w * q.z) >= 0 ? 1 : -1
    this.invertedFor += physicsStep
    if (this.invertedFor < 1.6) return
    // An assisted recovery rolls the stopped chassis around its longitudinal axis, without changing its position.
    b.vectorToWorldFrame(forwardAxis, this.rollAxis)
    const omega = b.angularVelocity.dot(this.rollAxis)
    b.torque.addScaledVector(b.mass * (this.rollSign * 22 - omega * 6), this.rollAxis, b.torque)
  }
  signedSpeed = 0
  readonly priorWheels = Array.from({ length: 4 }, () => ({
    rotation: 0,
    steer: 0,
    length: restLength,
    misses: 3,
    point: new Vec3(),
    normal: new Vec3()
  }))

  speed = 0
  heading = 0
  slipDegrees = 0
  railContacts = 0
  carContacts = 0

  readonly sections: ReturnType<typeof coastalColliders>
  progress = 0
  constructor(
    private readonly route = racingCourse,
    private readonly spec = cars[0].physics,
    circuit = createCircuit()
  ) {
    this.engine = new Powertrain(spec.transmission, spec.rearRadius)
    const { world, chassis, rail, sections } = circuit
    this.world = world
    this.sections = sections
    this.body.material = chassis
    this.onBodyContact = (event) => {
      // A grounded side or nose impact loads the suspension. Dissipate excess lift
      // from the rigid-body solver while keeping horizontal momentum and yaw.
      const surface = event.body.material?.name
      if (
        (surface === 'fixture' || surface === 'rail' || surface === 'worksite' || surface === 'chassis') &&
        Math.abs(event.contact.ni.y) < 0.8 &&
        Math.abs(event.contact.getImpactVelocityAlongNormal()) > 5 &&
        this.controller.wheelInfos.some((w) => w.isInContact) &&
        !this.compressionTicks
      ) {
        this.compressionTicks = 36
        this.compressionCeiling = Math.max(0, this.body.velocity.y) + 1.4
      }
      if (event.body.material === chassis) {
        this.carContacts++
        const normal = event.contact.ni,
          sign = event.contact.bi === this.body ? -1 : 1
        const strength = Math.min(1, Math.abs(event.contact.getImpactVelocityAlongNormal()) / 18)
        this.impactMotion.x = sign * strength * normal.dot(this.lateral)
        this.impactMotion.z = sign * strength * normal.dot(this.forward)
      }
      if (event.body.material !== rail) return
      this.railContacts++
      const contact = event.contact
      const sign = contact.bi === this.body ? -1 : 1
      const normal = contact.ni
      const approach = -sign * this.body.velocity.dot(normal)
      if (approach > 2 && Math.abs(normal.y) < 0.45 && !this.impactTicks) {
        this.impactNormal.set(sign * normal.x, 0, sign * normal.z)
        this.impactNormal.normalize()
        this.impactStrength = Math.min(1, approach / 12)
        this.impactTicks = 12
        this.impactMotion.x = this.impactStrength * this.impactNormal.dot(this.lateral)
        this.impactMotion.z = this.impactStrength * this.impactNormal.dot(this.forward)
        // Sliding friction can consume only a fraction of the incoming normal
        // momentum. Apply it at the contact patch so the struck corner can rotate.
        const arm = contact.bi === this.body ? contact.ri : contact.rj
        const tangent = this.impactImpulse.set(this.impactNormal.z, 0, -this.impactNormal.x)
        const along =
          this.body.velocity.dot(tangent) +
          this.body.angularVelocity.y * (arm.z * tangent.x - arm.x * tangent.z)
        const loss = Math.min(Math.abs(along) * 0.35, approach * 0.14)
        tangent.scale(-Math.sign(along) * loss * this.body.mass, tangent)
        this.body.applyImpulse(tangent, arm)
      }
    }
    this.body.addEventListener('collide', this.onBodyContact)
    this.body.mass = spec.mass
    this.body.addShape(new Box(new Vec3(spec.width * 0.48, 0.24, spec.length * 0.49)), new Vec3(0, -0.08, 0))
    this.body.addShape(
      new Box(new Vec3(spec.width * 0.36, (spec.height - 0.74) / 2, spec.length * 0.23)),
      new Vec3(0, (spec.height + 0.74) / 2 - idleHeight, 0)
    )
    // Cannon supports sphere–Trimesh contacts. These pads are inside the bodywork and
    // support the underside and roof when the four suspension rays lose the ground.
    for (const roof of [false, true])
      for (const x of [-1, 1])
        for (const z of [-1, 1]) {
          const pad = new Sphere(roof ? 0.15 : 0.14)
          pad.collisionFilterMask = roadLayer
          this.body.addShape(
            pad,
            new Vec3(
              x * spec.width * (roof ? 0.26 : 0.38),
              roof ? spec.height - idleHeight - 0.15 : -0.18,
              z * spec.length * (roof ? 0.16 : 0.36)
            )
          )
        }
    this.body.updateMassProperties()
    for (const z of [spec.frontZ, spec.rearZ]) {
      const radius = z < 0 ? spec.frontRadius : spec.rearRadius
      const halfTrack = z < 0 ? spec.frontX : spec.rearX
      for (const x of [-halfTrack, halfTrack]) {
        this.controller.addWheel({
          chassisConnectionPointLocal: new Vec3(x, radius - wheelRadius, z),
          directionLocal: new Vec3(0, -1, 0),
          axleLocal: new Vec3(1, 0, 0),
          radius,
          suspensionRestLength: restLength,
          suspensionStiffness: 32,
          dampingCompression: z < 0 ? 4.25 : 4.0,
          dampingRelaxation: z < 0 ? 5.0 : 5.25,
          maxSuspensionTravel: 0.18,
          rollInfluence: spec.mass > 1400 ? 0.18 : 0.15,
          frictionSlip: 1.35,
          isFrontWheel: z < 0
        })
      }
    }
    this.controller.addToWorld(this.world)
    this.updatePose()
  }

  reset(x: number, z: number, heading: number, groundY = 0, progress = 0) {
    this.boost = 0
    this.progress = progress
    this.sections.update(progress, true)
    this.body.position.set(x, idleHeight + groundY, -z)
    this.body.quaternion.setFromEuler(0, -heading, 0)
    this.body.previousPosition.copy(this.body.position)
    this.body.interpolatedPosition.copy(this.body.position)
    this.body.previousQuaternion.copy(this.body.quaternion)
    this.body.interpolatedQuaternion.copy(this.body.quaternion)
    this.body.velocity.setZero()
    this.body.angularVelocity.setZero()
    this.body.force.setZero()
    this.body.torque.setZero()
    this.body.aabbNeedsUpdate = true
    this.body.wakeUp()
    this.wallReleaseTicks = 0
    this.contactSteps = 0
    this.compressionTicks = 0
    this.engine.reset()
    this.drifting = false
    this.brakePedal = 0
    this.steering = 0
    this.rearGrip = 1
    this.reverse = false
    this.impactTicks = 0
    this.impactMotion.setZero()
    for (const w of this.priorWheels) {
      w.rotation = w.steer = 0
      w.length = restLength
      w.misses = 3
    }
    for (const wheel of this.controller.wheelInfos) {
      wheel.rotation = wheel.deltaRotation = wheel.steering = wheel.engineForce = wheel.brake = 0
      wheel.suspensionLength = restLength
      wheel.isInContact = false
      wheel.raycastResult.reset()
      wheel.suspensionForce = 0
    }
    this.updatePose()
  }

  private updatePose() {
    this.body.vectorToWorldFrame(forwardAxis, this.forward)
    this.body.vectorToWorldFrame(rightAxis, this.lateral)
    const longitudinal = this.body.velocity.dot(this.forward)
    this.signedSpeed = longitudinal
    this.heading = Math.atan2(this.forward.x, -this.forward.z)
    this.speed = Math.hypot(this.body.velocity.x, this.body.velocity.z)
    this.slipDegrees =
      (Math.atan2(this.body.velocity.dot(this.lateral), Math.max(0.5, Math.abs(longitudinal))) * 180) /
      Math.PI
  }

  // Resolve a near-frontal strike before the bumper can penetrate a thin rail
  // far enough for the discrete solver to select its top face.
  private detectImpact(v: number, nearEdge: boolean) {
    const body = this.body
    if (nearEdge && v > 48 && !this.contactSteps) {
      for (const side of [0, -0.43, 0.43]) {
        this.bumper.set(side * this.spec.width, -0.08, -this.spec.length * 0.49 + 0.08)
        body.pointToWorldFrame(this.bumper, this.bumper)
        this.bumper.addScaledVector(physicsStep * 2.5, body.velocity, this.sweepEnd)
        this.world.raycastClosest(
          this.bumper,
          this.sweepEnd,
          { collisionFilterMask: obstacleLayer },
          this.sweepHit
        )
        if (this.sweepHit.hasHit && -this.sweepHit.hitNormalWorld.dot(this.forward) > 0.78) {
          this.contactSteps = 5
          break
        }
      }
    }
  }

  static advance(vehicles: Vehicle[]) {
    const world = vehicles[0].world
    if (!vehicles.some((v) => v.contactSteps > 0)) {
      world.step(physicsStep)
      return
    }
    const slices = 8
    for (const v of vehicles) {
      v.contactSteps = Math.max(0, v.contactSteps - 1)
      v.stepForce.copy(v.body.force)
      v.stepTorque.copy(v.body.torque)
      v.stepOrigin.copy(v.body.position)
      v.stepOrientation.copy(v.body.quaternion)
      for (const wheel of v.controller.wheelInfos) wheel.brake /= slices
    }
    for (let i = 0; i < slices; i++) {
      for (const v of vehicles) {
        v.body.force.copy(v.stepForce)
        v.body.torque.copy(v.stepTorque)
        v.incoming = v.body.velocity.dot(v.forward)
        v.priorPitch = v.body.angularVelocity.dot(v.lateral)
      }
      world.step(physicsStep / slices)
      for (const v of vehicles) {
        if (
          v.impactTicks &&
          v.forward.dot(v.impactNormal) < -0.9 &&
          v.incoming - v.body.velocity.dot(v.forward) > 2
        ) {
          const kick = v.body.angularVelocity.dot(v.lateral) - v.priorPitch
          v.body.angularVelocity.addScaledVector(-kick * 0.72, v.lateral, v.body.angularVelocity)
        }
      }
    }
    for (const v of vehicles) {
      for (const wheel of v.controller.wheelInfos) wheel.brake *= slices
      v.body.previousPosition.copy(v.stepOrigin)
      v.body.previousQuaternion.copy(v.stepOrientation)
    }
  }
  private incoming = 0
  private priorPitch = 0
  private braking = false

  step(input: Controls) {
    this.sections.update(this.progress)
    this.prepare(input)
    Vehicle.advance([this])
    this.complete(input)
  }

  dispose() {
    this.body.removeEventListener('collide', this.onBodyContact)
    if (this.body.world) this.controller.removeFromWorld(this.world)
  }

  prepare(input: Controls) {
    const v = this.body.velocity.dot(this.forward)
    const parkingLimit = 0.65 / (1 + Math.abs(v) * 0.035)
    const wheelbase = this.spec.rearZ - this.spec.frontZ
    // At speed a saturated front tire needs only a small steering angle.
    const fastTurn = Math.max(0, Math.min(1, (v - 19) / 22))
    const quickTurn =
      input.steer === undefined && (input.left || input.right) && !input.handbrake
        ? Math.min(1, Math.max(0, (v - 38) / 29))
        : 0
    const gripLimit =
      0.095 +
      0.034 * fastTurn +
      Math.atan((wheelbase * this.spec.grip * 9.81) / Math.max(1, v * v)) +
      0.014 * quickTurn
    const steerLimit = input.handbrake || this.drifting ? parkingLimit : Math.min(parkingLimit, gripLimit)
    const target = (input.steer ?? Number(input.left) - Number(input.right)) * steerLimit
    const catching = this.slipDegrees * target < 0 && Math.abs(this.slipDegrees) > 7
    const delta = (physicsStep * (catching ? 5.6 : target === 0 ? 3.9 : 3.65)) / (1 + Math.abs(v) * 0.011)
    const steerStep = delta * (1 + 0.36 * quickTurn)
    this.steering += Math.max(-steerStep, Math.min(steerStep, target - this.steering))

    // One pedal brakes to a walking pace, then engages the opposite gear.
    // Latch the gear so contact solver jitter cannot repeatedly reapply the brakes.
    const bothPedals = input.gas && input.brake
    const grounded = this.controller.wheelInfos[2].isInContact || this.controller.wheelInfos[3].isInContact
    const stopped = Math.hypot(this.body.velocity.x, this.body.velocity.z) < 0.85
    const rollingStraight = grounded && Math.abs(this.body.velocity.dot(this.lateral)) < 1
    if (!bothPedals) {
      if (input.brake && (stopped || (rollingStraight && v < -0.5))) this.reverse = true
      if (input.gas && (stopped || (rollingStraight && v > 0.5))) this.reverse = false
    }
    const braking = bothPedals || (this.reverse ? input.gas : input.brake)
    let drive = this.engine.force(
      v,
      this.reverse,
      !braking && (this.reverse ? input.brake : input.gas),
      grounded,
      physicsStep
    )
    this.braking = braking
    if (!input.nitro || this.nitro > 0.22) this.depleted = false
    const boostDemand = Boolean(
      input.nitro &&
        input.gas &&
        !braking &&
        !input.handbrake &&
        !this.reverse &&
        grounded &&
        !this.depleted &&
        this.nitro > 0
    )
    this.boost += (Number(boostDemand) - this.boost) * (1 - Math.exp(-physicsStep * (boostDemand ? 8 : 11)))
    if (boostDemand) {
      this.nitro = Math.max(0, this.nitro - physicsStep / 4)
      this.rechargeDelay = 2
      if (this.nitro === 0) this.depleted = true
    } else {
      this.rechargeDelay = Math.max(0, this.rechargeDelay - physicsStep)
      if (!this.rechargeDelay) this.nitro = Math.min(1, this.nitro + physicsStep / 16)
    }
    if (!braking && grounded && !this.reverse && input.gas) {
      const limiter = Math.min(1, Math.max(0, (this.spec.transmission.topKmh - v * 3.6) / 8))
      drive += this.spec.mass * 4.2 * this.boost * limiter
    }
    if (this.reverse) {
      // Limit reverse launch acceleration independently of first-gear torque.
      drive =
        Math.max(drive, -this.spec.mass * 9.0 * this.engine.load) * Math.max(0, 1 - Math.max(0, -v) / 16)
    }
    this.brakePedal += Math.max(
      -physicsStep * 15,
      Math.min(physicsStep * 12, Number(braking) - this.brakePedal)
    )
    const handbrake = Boolean(input.handbrake)
    const demand = Math.min(1, Math.abs(this.steering) / 0.23)
    const slip = Math.abs(this.slipDegrees)
    const driftEntry = handbrake && v > 7 && demand > 0.28 && grounded
    if (driftEntry) this.drifting = true
    else if (!grounded || v < 3 || (!handbrake && slip < 4)) this.drifting = false

    // The throttle by itself must leave lateral grip available. A handbrake
    // entry transfers grip progressively back to the rear axle as sideslip grows.
    const holding = this.drifting && (handbrake || input.gas) && !catching
    const stretch = Math.max(0, Math.min(1, (slip - 12) / 17))
    // Reduce rear grip only as the steering builds. Once the requested slip
    // is reached, grow the tire envelope again even with the key held.
    const unwinding = target * this.slipDegrees < 0 && slip > 2
    const cornering =
      grounded && !unwinding && target * this.steering > 0
        ? Math.min(1, Math.abs(this.steering) / steerLimit) * fastTurn
        : 0
    const desiredSlip = cornering * (braking ? 12 : input.gas ? 2.85 : 0)
    const gripReturn = desiredSlip > 0 ? Math.min(1, slip / desiredSlip) : 1
    // At high speed a loaded rear axle can retain full grip even at steering lock.
    // Briefly reduce the reserve on power, releasing it as soon as slip develops.
    const transmission = this.engine.spec
    const nearLimiter =
      transmission.continuous || this.engine.gear === transmission.ratios.length
        ? Math.max(0, Math.min(1, (this.engine.rpm / transmission.upshift - 0.92) / 0.08))
        : 0
    const highGear = transmission.continuous || this.engine.gear >= transmission.ratios.length - 1
    const highSpeed = highGear ? Math.min(1, Math.max(0, (v - 45) / 17)) : 0
    const initialReserve = highSpeed * 0.16 * Math.max(0, 1 - slip / 2.5)
    const gripReduction = braking
      ? 0.7
      : 0.245 + Math.max(initialReserve, 0.035 * nearLimiter) * this.engine.load
    const cornerGrip = 1 - cornering * gripReduction * (1 - gripReturn * gripReturn)
    const targetGrip = holding ? (handbrake ? 0.27 : 0.62) + (handbrake ? 0.73 : 0.38) * stretch : cornerGrip
    const response = targetGrip < this.rearGrip ? 18 : unwinding ? 12 : highSpeed > 0.5 ? 10 : 4
    this.rearGrip += (targetGrip - this.rearGrip) * (1 - Math.exp(-response * physicsStep))
    if (handbrake) drive *= 0.16
    const rearBrake = handbrake ? (this.drifting ? 10200 * (1 - 0.7 * stretch) : 11200) : 0

    // At a solid edge a powered rear axle can pivot the body around the
    // loaded front corner. Only assist the driver's steering away from that face.
    let wallTraction = 0
    if (
      grounded &&
      Math.abs(v) < 16 &&
      !braking &&
      Math.abs(this.steering) > 0.04 &&
      (input.gas || input.brake)
    ) {
      for (const contact of this.world.contacts) {
        const self = contact.bi === this.body,
          other = self ? contact.bj : contact.bi
        if (
          (!self && contact.bj !== this.body) ||
          other.material?.name !== 'rail' ||
          Math.abs(contact.ni.y) > 0.35
        )
          continue
        this.wallNormal.copy(contact.ni)
        if (self) this.wallNormal.negate(this.wallNormal)
        this.wallReleaseTicks = 28
        break
      }
      const normal = this.wallNormal
      if (
        this.wallReleaseTicks &&
        (this.steering * normal.dot(this.lateral) < 0.04 || this.forward.dot(normal) < -0.8)
      ) {
        wallTraction = Math.min(1, Math.abs(this.steering) * 2) * Math.max(0, 1 - Math.abs(v) / 16)
        const tangent = this.sweepEnd.copy(this.forward)
        tangent.addScaledVector(-Math.tan(this.steering), this.lateral, tangent)
        tangent.addScaledVector(-tangent.dot(normal), normal, tangent)
        const length = tangent.normalize()
        if (length > 0.06) {
          tangent.scale(wallTraction * drive * Math.min(1, length), tangent)
          const arm = this.forward.scale(-this.spec.frontZ, this.hub)
          this.body.applyForce(tangent, arm)
        }
        const desired = Math.sign(drive) * this.steering * 2
        const error = desired - this.body.angularVelocity.y
        const maxTorque = Math.min(this.body.mass * 9.81, Math.abs(drive)) * wheelbase
        this.body.torque.y += Math.max(-maxTorque, Math.min(maxTorque, error * this.body.inertia.y * 12))
      }
    }
    this.wallReleaseTicks = Math.max(0, this.wallReleaseTicks - 1)
    let nearEdge = false
    for (const [i, wheel] of this.controller.wheelInfos.entries()) {
      // Classify each tyre independently when the car straddles the verge.
      const point = this.body.pointToWorldFrame(wheel.chassisConnectionPointLocal, this.hub)
      const surface = this.route.locate(point.x, -point.z, point.y - 0.55, this.progress)
      if (surface.width / 2 - surface.dist < 5) nearEdge = true
      const asphalt = surface.dist <= surface.width / 2
      const previous = this.priorWheels[i]
      previous.rotation = wheel.rotation
      previous.steer = wheel.steering
      previous.length = wheel.suspensionLength
      if (wheel.isInContact && wheel.raycastResult.hasHit) {
        previous.misses = 0
        previous.point.copy(wheel.raycastResult.hitPointWorld)
        previous.normal.copy(wheel.raycastResult.hitNormalWorld)
      } else previous.misses = Math.min(3, previous.misses + 1)
      wheel.frictionSlip =
        (asphalt ? this.spec.grip * 1.16 : 0.73) *
        (i >= 2 ? (1.16 + 0.3 * fastTurn) * this.rearGrip : 1.07 + 0.2 * fastTurn)
      if (asphalt)
        wheel.frictionSlip *= 1 + quickTurn * (i < 2 ? 0.13 : this.engine.spec.continuous ? 0.15 : 0.2)
      wheel.frictionSlip *= 1 - wallTraction * (i >= 2 ? 0.95 : 0.68)
      this.controller.setSteeringValue(i < 2 ? this.steering : 0, i)
      const rollingResistance = (asphalt ? 24 : 460) * Math.max(-1, Math.min(1, v))
      this.controller.applyEngineForce((i >= 2 ? (drive * (1 - wallTraction)) / 2 : 0) - rollingResistance, i)
      // cannon-es expects brake impulse per step, engine force in newtons.
      const brakeForce = this.brakePedal * (i < 2 ? 4400 : 2470) + (i >= 2 ? rearBrake : 0)
      this.controller.setBrake(brakeForce * this.spec.brakes * physicsStep, i)
    }
    // Vehicle +Y yaw and signed lateral slip grow in the same direction.
    // Bound the requested yaw rate by the lateral acceleration available at
    // the current speed. Countersteer and neutral steering aim for low slip.
    const releasing = fastTurn > 0.5 && (target === 0 || unwinding) && !holding
    const freeSlip = releasing ? 1 : 3
    if (grounded && v > 4 && slip > freeSlip) {
      const drifting = this.drifting && holding
      const allowance = drifting ? 17 * demand : Math.max(freeSlip, desiredSlip)
      const excess = Math.max(0, slip - allowance)
      const yawLimit = (this.spec.grip * 9.81) / Math.max(8, v)
      const bicycle =
        (v * Math.tan(releasing ? target : this.steering)) / (this.spec.rearZ - this.spec.frontZ)
      const requested = Math.max(-yawLimit, Math.min(yawLimit, bicycle))
      const signed = Math.sign(this.slipDegrees)
      const error = signed * (this.body.angularVelocity.y - requested) + ((excess * Math.PI) / 180) * 3.4
      if (error > 0 && (!drifting || slip > 10)) {
        const support = this.controller.wheelInfos.reduce(
          (sum, w) => sum + (w.isInContact ? w.suspensionForce : 0),
          0
        )
        const moment = Math.min(
          support * (this.spec.rearZ - this.spec.frontZ) * 0.65,
          error * this.body.inertia.y * 9
        )
        this.body.torque.y -= signed * moment * Math.min(1, (slip - freeSlip) / (releasing ? 2 : 5))
      }
    }
    // Aerodynamic load acts through the chassis and the existing tire solver.
    if (v > 12 && this.controller.wheelInfos.some((w) => w.isInContact)) {
      this.body.force.y -= this.spec.mass * Math.min(7, 0.0021 * v * v)
    }
    const drag = 0.43 * this.speed
    this.body.force.x -= drag * this.body.velocity.x
    this.body.force.z -= drag * this.body.velocity.z
    this.impactMotion.scale(Math.exp(-physicsStep * 10), this.impactMotion)
    this.detectImpact(v, nearEdge)
  }

  complete(input: Controls) {
    const v = this.signedSpeed,
      braking = this.braking
    // An abrupt compression at a raised pavement edge is distinct from the
    // gradual travel on a bank or a grade. Keep the existing suspension solver.
    if (v > 3)
      for (const [i, wheel] of this.controller.wheelInfos.entries()) {
        const before = this.priorWheels[i]
        const travel = before.length - wheel.suspensionLength
        if (!wheel.isInContact || before.misses > 2 || travel <= 0.045) continue
        const hit = wheel.raycastResult.hitPointWorld
        const rise =
          (hit.x - before.point.x) * before.normal.x +
          (hit.y - before.point.y) * before.normal.y +
          (hit.z - before.point.z) * before.normal.z
        if (rise > 0.035) {
          const bump = Math.min(1, (travel - 0.045) / 0.11)
          this.impactMotion.y = Math.max(this.impactMotion.y, bump)
          this.impactMotion.x = Math.max(
            -1,
            Math.min(1, this.impactMotion.x + Math.sign(wheel.chassisConnectionPointLocal.x) * bump * 0.35)
          )
        }
      }
    if (this.impactTicks > 0) {
      this.impactTicks--
      // Dissipate compression energy at the barrier, preserving tangential travel.
      // Release immediately when the driver powers away from the contact.
      const powerAway =
        !braking &&
        (this.reverse ? input.brake : input.gas) &&
        (this.reverse ? -1 : 1) * this.forward.dot(this.impactNormal) > 0.15
      const steerAway = this.steering * this.lateral.dot(this.impactNormal) < -0.035
      if (powerAway || steerAway) this.impactTicks = 0
      else {
        const rebound = this.body.velocity.dot(this.impactNormal)
        if (rebound > 0.45) {
          this.impactNormal.scale((0.45 - rebound) * this.body.mass, this.impactImpulse)
          this.body.applyImpulse(this.impactImpulse)
        }
        this.body.angularVelocity.y *= 1 - 0.12 * this.impactStrength
      }
    }
    if (this.compressionTicks > 0) {
      this.compressionTicks--
      const b = this.body,
        spin = Math.hypot(b.angularVelocity.x, b.angularVelocity.z)
      b.velocity.y = Math.min(b.velocity.y, this.compressionCeiling)
      if (spin > 1.1) {
        b.angularVelocity.x *= 1.1 / spin
        b.angularVelocity.z *= 1.1 / spin
      }
    }
    this.updatePose()
  }
}
