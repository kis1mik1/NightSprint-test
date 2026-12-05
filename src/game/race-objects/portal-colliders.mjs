import { Body, Box, Vec3 } from 'cannon-es'

// The supplied production gantry has authored scale (.72, .72, 1).
// At the start, put the inner face of each concrete foot outside the grid rail.
export function portalWidth(roadWidth, start) {
  return start ? ((roadWidth / 2 + 0.5) * 17.4) / (8 - 0.7) : roadWidth + 2
}
export function makePortalBody(track, station, rail, obstacleLayer) {
  const p = track.at(station)
  const xScale = portalWidth(p.width, station === 0) / 17.4
  const portal = new Body({ mass: 0, material: rail, collisionFilterGroup: obstacleLayer })
  portal.position.set(p.x, p.y, -p.z)
  portal.quaternion.setFromEuler(0, -Math.atan2(p.fx, p.fz), 0)
  function box(x, y, z, w, h, d) {
    portal.addShape(
      new Box(new Vec3((w * xScale) / 2, (h * 0.72) / 2, d / 2)),
      new Vec3(x * xScale, y * 0.72, z)
    )
  }
  for (const sign of [-1, 1]) {
    box(sign * 8, 0.2, 0, 1.4, 0.4, 1.4)
    box(sign * 8, 3.54, 0, 0.78, 6.3, 0.78)
  }
  box(0, 7.0, 0, 16.78, 0.78, 0.78)
  box(0, 5.63, 0.47, 4.4, 1.65, 0.43)
  return portal
}
