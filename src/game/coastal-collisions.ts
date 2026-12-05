import { Body, Box, Material, Quaternion, Vec3, World } from 'cannon-es'
import { addCoastalRoad, staticSurface } from './road-surface.mjs'
import { breakableFixture, type FallenFixture } from './breakable-fixtures'
import { roadsideProps } from './traffic-layout'
import { edgeSections } from './track-edges'
import { survey } from './track'
import chunks from './routes/coastal-colliders.json'

export const roadLayer = 2
export const obstacleLayer = 4
export const woodSurfaces = new WeakSet<Box>()
export const metalSurfaces = new WeakSet<Box>()
const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer
export function coastalColliders(world: World, rail: Material) {
  const road = addCoastalRoad(world, survey, {
    material: world.defaultMaterial,
    collisionFilterGroup: roadLayer
  })
  const fallen = new Set<FallenFixture>(),
    loose = new Material('fixture')
  const sections = chunks.map((c) => {
    const origin = new Vec3(...c.origin)
    const obstacles = new Body({
      mass: 0,
      material: rail,
      position: origin,
      collisionFilterGroup: obstacleLayer
    })
    // Each offset and rotation is newly allocated for this shape. Build the static
    // compound before inserting it into the world, then compute its bounds once.
    function attachBox(shape: Box, offset: Vec3, orientation: Quaternion) {
      obstacles.shapes.push(shape)
      obstacles.shapeOffsets.push(offset)
      obstacles.shapeOrientations.push(orientation)
      shape.body = obstacles
    }
    for (const a of c.boxes) {
      const q = new Quaternion(a[3], a[4], a[5], a[6])
      const offset = q.vmult(new Vec3(a[7], a[8], a[9])).vadd(new Vec3(a[0], a[1], a[2]))
      const shape = new Box(new Vec3(a[10], a[11], a[12]))
      if (a[13] === 1) metalSurfaces.add(shape)
      attachBox(shape, offset, q)
    }
    for (const p of edgeSections.get(Math.round(c.station / 240)) ?? []) {
      const rotation = new Quaternion().setFromEuler(p.pitch, p.yaw, 0, 'YXZ')
      const center = rotation
        .vmult(new Vec3(0, 0.42, 0))
        .vadd(new Vec3(p.x - origin.x, p.y - origin.y, p.z - origin.z))
      const face = new Box(new Vec3(0.13, 0.36, (p.length + 0.06) * 0.5))
      metalSurfaces.add(face)
      attachBox(face, center, rotation)
    }
    for (const prop of roadsideProps) {
      if (Math.floor(prop.station / 240) !== Math.round(c.station / 240)) continue
      const { width, height, length } = prop.spec
      const shape = new Box(new Vec3(width / 2, height / 2, length / 2))
      if (prop.type === 5) woodSurfaces.add(shape)
      attachBox(
        shape,
        new Vec3(prop.x - origin.x, prop.y + height / 2 - origin.y, prop.z - origin.z),
        new Quaternion().setFromEuler(0, prop.yaw, 0)
      )
    }
    obstacles.updateMassProperties()
    obstacles.updateBoundingRadius()
    obstacles.aabbNeedsUpdate = true
    const mesh = staticSurface(
      Array.from(new Float32Array(bytes(c.xyz))),
      Array.from(new Uint16Array(bytes(c.triangles)))
    )
    mesh.collisionFilterGroup = roadLayer
    const shoulder = new Body({
      mass: 0,
      material: world.defaultMaterial,
      shape: mesh,
      position: origin,
      collisionFilterGroup: roadLayer
    })
    return {
      s: c.station,
      bodies: [shoulder, obstacles, ...c.fixtures.map((f) => breakableFixture(f, origin, loose, fallen))]
    }
  })
  let lastStations: number[] = []
  return {
    fallen,
    update(position: number | number[], force = false) {
      const stations = Array.isArray(position) ? position : [position]
      if (
        !force &&
        stations.length === lastStations.length &&
        stations.every((s, i) => Math.abs(lastStations[i] - s) < 12)
      )
        return
      road.update(stations)
      for (const { s: start, bodies } of sections) {
        const needed = stations.some((s) => s >= start - 100 && s < start + 340)
        for (const b of bodies) {
          if (needed && !b.world) world.addBody(b)
          if (!needed && b.world) world.removeBody(b)
        }
      }
      lastStations = [...stations]
    },
    dispose() {
      road.dispose()
      for (const section of sections) for (const b of section.bodies) if (b.world) world.removeBody(b)
    }
  }
}
