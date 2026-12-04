import { attachFoldingMount } from './breakable-fixtures'
import { makePortalBody } from './race-objects/portal-colliders.mjs'
import { Body, Box, ContactMaterial, Material, Sphere, Vec3, type World } from 'cannon-es'
import sites from './race-objects/worksites.json'
import { racingCourse } from './track'
import { obstacleLayer } from './coastal-collisions'

const sizes: Record<string, [number, number, number]> = {
  'traffic-cone': [0.38, 0.75, 0.38],
  'traffic-barrel': [0.687, 1, 0.687],
  'road-roller': [2.28, 3.284, 5.28],
  barrier: [2.4, 1.29, 0.99],
  'arrow-board': [1.74, 1.855, 0.76]
}
export const obstacles = sites.flatMap((site) =>
  site.objects.map((o) => {
    const p = racingCourse.at(o.station),
      right = site.side * (p.width / 2 - o.inset)
    const norm = Math.hypot(p.fx, p.fz)
    const [width, height, length] = sizes[o.asset],
      angle = (o.yaw * Math.PI) / 180
    const side = Math.abs(Math.cos(angle)) * width + Math.abs(Math.sin(angle)) * length
    const along = Math.abs(Math.sin(angle)) * width + Math.abs(Math.cos(angle)) * length
    return {
      asset: o.asset,
      station: o.station,
      x: p.x + (p.fz / norm) * right,
      y: p.y,
      z: -p.z + (p.fx / norm) * right,
      width,
      height,
      length,
      yaw: -Math.atan2(p.fx, p.fz) + angle,
      from: o.station - along / 2,
      to: o.station + along / 2,
      offset: right,
      halfWidth: side / 2
    }
  })
)
export function installWorksites(world: World, chassis: Material, rail: Material) {
  const portals = [0, racingCourse.length].map((s) => makePortalBody(racingCourse, s, rail, obstacleLayer))
  for (const portal of portals) world.addBody(portal)
  const light = new Material('worksite')
  world.addContactMaterial(
    new ContactMaterial(chassis, light, {
      friction: 0.12,
      restitution: 0.08,
      contactEquationStiffness: 1.2e5,
      contactEquationRelaxation: 5
    })
  )
  const bodies = obstacles.map((o) => {
    const mass = o.asset === 'traffic-cone' ? 4 : o.asset === 'traffic-barrel' ? 22 : 0
    const b = new Body({
      mass,
      material: mass || o.asset === 'arrow-board' ? light : rail,
      allowSleep: true,
      linearDamping: 0.28,
      angularDamping: 0.32,
      position: new Vec3(o.x, o.y + o.height / 2, o.z),
      collisionFilterGroup: obstacleLayer
    })
    b.quaternion.setFromEuler(0, o.yaw, 0)
    if (mass) {
      // Four feet support the flat base on the road mesh. A solitary sphere lets untouched barrels roll into traffic.
      const foot = o.width * 0.13
      for (const x of [-1, 1])
        for (const z of [-1, 1]) {
          b.addShape(new Sphere(foot), new Vec3(x * o.width * 0.25, foot - o.height / 2, z * o.length * 0.25))
        }
      const radius = o.width * 0.46
      b.addShape(new Sphere(radius), new Vec3(0, -o.height * 0.18, 0))
      b.addShape(new Sphere(radius * (mass === 4 ? 0.38 : 0.82)), new Vec3(0, o.height * 0.3, 0))
      b.sleep()
    } else b.addShape(new Box(new Vec3(o.width * 0.5, o.height * 0.5, o.length * 0.5)))
    if (o.asset === 'arrow-board') attachFoldingMount(b, 'sign', o.asset, 0)
    return b
  })
  const hazards = obstacles.map((o) => ({ from: o.from, to: o.to, offset: o.offset, halfWidth: o.halfWidth }))
  let last: number[] = []
  let ticks = 0
  return {
    bodies,
    hazards,
    dispose() {
      for (const body of [...portals, ...bodies]) if (body.world) world.removeBody(body)
    },
    update(stations: number[]) {
      if (++ticks % 16 === 0)
        bodies.forEach((b, i) => {
          if (!b.mass || !b.world || b.sleepState === Body.SLEEPING) return
          const h = hazards[i],
            p = b.position,
            pos = racingCourse.locate(p.x, -p.z, p.y, (h.from + h.to) / 2)
          const center = racingCourse.at(pos.s)
          h.from = pos.s - obstacles[i].length / 2
          h.to = pos.s + obstacles[i].length / 2
          h.offset = (p.x - center.x) * center.fz - (-p.z - center.z) * center.fx
        })
      if (stations.length === last.length && stations.every((s, i) => Math.abs(s - last[i]) < 15)) return
      last = [...stations]
      obstacles.forEach((o, i) => {
        const active = stations.some((s) => Math.abs(s - o.station) < 190),
          b = bodies[i]
        if (active && !b.world) world.addBody(b)
        else if (!active && b.world) world.removeBody(b)
      })
    }
  }
}
