import { bendPole } from './pole-bend.mjs'
import { Body, Box, Material, Quaternion, Vec3, type ContactEquation, type World } from 'cannon-es'

type Descriptor = { node: string; index: number; kind: string; pose: number[] }
export type FallenFixture = {
  node: string
  index: number
  kind: string
  body: Body
  rest: Vec3
  orientation: Quaternion
  foot: Vec3
  strike: Vec3
  direction: Vec3
  height: number
  angle: number
  age: number
  impact: number
}
export const fixtureKinds = new WeakMap<Body, string>()
export const lastFixtureHit = new WeakMap<Body, string>()

// Cannon iterates its live listener array. Keep one post-step listener per world
// so finishing one fixture cannot skip another fixture or a vehicle listener.
type FoldStep = () => boolean
const foldingByWorld = new WeakMap<World, Set<FoldStep>>()
function scheduleFold(world: World, step: FoldStep) {
  let active = foldingByWorld.get(world)
  if (!active) {
    const steps = new Set<FoldStep>()
    world.addEventListener('postStep', () => {
      for (const advance of steps) if (advance()) steps.delete(advance)
    })
    foldingByWorld.set(world, steps)
    active = steps
  }
  active.add(step)
}

// The first solver impulse transfers momentum to the mounting. After it yields,
// gravity folds the fitting about its foot, independently of the vehicle's speed.
export function attachFoldingMount(
  body: Body,
  kind: string,
  node: string,
  index: number,
  fallen?: Set<FallenFixture>
) {
  fixtureKinds.set(body, kind)
  const box = body.shapes[0] as Box,
    half = box.halfExtents.clone()
  const rest = body.position.clone(),
    orientation = body.quaternion.clone()
  const foot = rest.clone()
  foot.y -= half.y
  let broken = false
  body.addEventListener('collide', ({ body: other, contact }: { body: Body; contact: ContactEquation }) => {
    if (broken || other.material?.name !== 'chassis' || !body.world) return
    const impact = Math.abs(contact.getImpactVelocityAlongNormal())
    const shelter = kind === 'shelter',
      sign = kind === 'sign'
    if (impact < (shelter ? 4 : 1.6)) return
    const world = body.world,
      direction = new Vec3(other.velocity.x, 0, other.velocity.z)
    if (direction.normalize() < 0.1) return
    const normal = contact.ni.scale(contact.bi === other ? 1 : -1)
    normal.y = 0
    // A clipped corner pushes across the mounting; a square hit carries it forward.
    direction.scale(0.55, direction)
    direction.addScaledVector(0.45, normal, direction)
    direction.normalize()
    const hitArm = contact.bi === body ? contact.ri : contact.rj
    const strike = body.position.vadd(hitArm).vsub(foot)
    broken = true
    const axis = new Vec3(direction.z, 0, -direction.x),
      turn = new Quaternion()
    const offset = rest.vsub(foot),
      state = {
        node,
        index,
        kind,
        body,
        rest,
        orientation,
        foot,
        strike,
        direction,
        impact,
        height: 2 * half.y,
        angle: 0,
        age: 0
      }
    const localDir = orientation.conjugate().vmult(direction)
    const toe = Math.abs(localDir.x) * half.x + Math.abs(localDir.z) * half.z
    const arm = node.startsWith('ExpressLamp') ? 4.35 : node.startsWith('BoulevardLamp') ? 2.6 : 0
    let limit = shelter ? Math.min(1.38, 0.85 + 0.028 * impact) : Math.PI / 2 - 0.022
    if (kind === 'lamp') {
      // Stop when the head or shaft meets the pavement, including the overhanging lamp arm.
      let low = 1.1,
        high = 1.78
      for (let i = 0; i < 12; i++) {
        const mid = (low + high) / 2,
          tip = bendPole(state.height, mid)
        if (tip.y - Math.max(0.1, -localDir.z * arm) * Math.sin(mid) > 0.09) low = mid
        else high = mid
      }
      limit = (low + high) / 2
    }
    const slide = sign ? Math.min(0.85, 0.045 * impact) : 0
    let landed = -1
    let omega = Math.min(
      sign ? 3.5 : 2.6,
      0.38 + impact * (shelter ? 0.09 : 0.078) * Math.max(0.7, Math.min(1.3, strike.y / 0.55))
    )
    body.mass = shelter ? 1250 : sign ? 46 : 82
    body.type = Body.DYNAMIC
    body.updateMassProperties()
    body.updateSolveMassProperties()
    body.wakeUp()
    lastFixtureHit.set(other, kind)
    fallen?.add(state)
    function fold() {
      const dt = world.dt
      state.age += dt
      omega += dt * (((1.5 * 9.81) / state.height) * Math.sin(state.angle + 0.08) - 0.42 * omega)
      if (landed < 0) {
        state.angle = Math.min(limit, state.angle + omega * dt)
        if (state.angle === limit) landed = 0
      } else {
        landed += dt
        const bounce = shelter ? 0.018 : sign ? 0.105 : 0.041
        state.angle = limit - bounce * Math.exp(-landed * 9) * Math.abs(Math.sin(landed * 24))
      }
      body.type = Body.KINEMATIC
      body.collisionFilterMask = 0
      body.velocity.setZero()
      body.angularVelocity.setZero()
      if (shelter) {
        const rise = Math.cos(state.angle)
        body.position.copy(rest)
        body.position.addScaledVector(half.y * 0.85 * Math.sin(state.angle), direction, body.position)
        body.position.y = foot.y + half.y * rise
        box.halfExtents.y = half.y * rise
        box.updateConvexPolyhedronRepresentation()
        box.updateBoundingSphereRadius()
        body.quaternion.copy(orientation)
      } else {
        turn.setFromAxisAngle(axis, state.angle)
        turn.mult(orientation, body.quaternion)
        if (sign) {
          turn.vmult(offset, body.position)
          body.position.vadd(foot, body.position)
          body.position.y += toe * Math.sin(state.angle)
          body.position.addScaledVector(slide * (1 - Math.exp(-state.age * 7)), direction, body.position)
        } else {
          const center = bendPole(half.y, state.angle)
          body.position.copy(foot)
          body.position.addScaledVector(center.shift, direction, body.position)
          body.position.y += center.y
        }
      }
      body.aabbNeedsUpdate = true
      if (landed < 0.54 || (shelter && state.age < 1)) return false
      body.updateAABB()
      // Only re-enable the grounded wreck once every overlapping car has cleared it.
      if (world.bodies.some((b) => b.material?.name === 'chassis' && b.aabb.overlaps(body.aabb))) return false
      body.mass = 0
      body.type = Body.STATIC
      body.updateMassProperties()
      body.collisionFilterMask = -1
      state.age = Math.max(2, state.age)
      return true
    }
    scheduleFold(world, fold)
  })
}

export function breakableFixture(
  f: Descriptor,
  origin: Vec3,
  material: Material,
  fallen: Set<FallenFixture>
) {
  const a = f.pose,
    q = new Quaternion(a[3], a[4], a[5], a[6])
  const rest = q
    .vmult(new Vec3(a[7], a[8], a[9]))
    .vadd(new Vec3(a[0] + origin.x, a[1] + origin.y, a[2] + origin.z))
  const body = new Body({ material, position: rest, quaternion: q, collisionFilterGroup: 4 })
  body.addShape(new Box(new Vec3(a[10], a[11], a[12])))
  attachFoldingMount(body, f.kind, f.node, f.index, fallen)
  return body
}
