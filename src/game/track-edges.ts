// Existing Work rails cover both motorway shoulders and the seaward quay.
// Join those surveyed panel ends to protect the open verges and runoff.
import { racingCourse as route, survey } from './track'

type Point = { x: number; y: number; z: number }
export type EdgePanel = { x: number; y: number; z: number; yaw: number; pitch: number; length: number }
export const edgeSections = new Map<number, EdgePanel[]>()
const motorwayEnd = 6231,
  quayStart = 9298.5,
  quayEnd = 11283.5
const gridBack = survey.rows[0][0] + 2,
  runoutEnd = route.length + route.runout - 2

function verge(s: number, side: number): Point {
  const p = route.at(s)
  // Meet the native rails at 2.75 m beyond the motorway and 1.08 m on the quay.
  const quayBlend = side < 0 ? Math.max(0, Math.min(1, (s - quayStart + 36) / 36)) : 0
  const shoulder =
    (2.75 - 1.67 * quayBlend) * Math.max(0, Math.min(1, (s + 1) / 14, (route.length + 14 - s) / 14))
  const width = p.width / 2 + (s <= 4 ? 0 : shoulder)
  return { x: p.x + side * p.fz * width, y: p.y, z: -p.z + side * p.fx * width }
}
function panel(s: number, a: Point, b: Point) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    dz = b.z - a.z
  const index = Math.max(0, Math.min(Math.floor(route.length / 240), Math.floor(s / 240)))
  const panels = edgeSections.get(index) ?? []
  panels.push({
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    z: (a.z + b.z) / 2,
    yaw: Math.atan2(dx, dz),
    pitch: -Math.atan2(dy, Math.hypot(dx, dz)),
    length: Math.hypot(dx, dy, dz)
  })
  edgeSections.set(index, panels)
}
function run(from: number, to: number, side: number) {
  const count = Math.ceil((to - from) / 4)
  let a = verge(from, side)
  for (let i = 1; i <= count; i++) {
    const s = from + ((to - from) * i) / count,
      b = verge(s, side)
    panel(s, a, b)
    a = b
  }
}
for (const side of [-1, 1]) {
  run(gridBack, 4, side)
  run(motorwayEnd - 0.12, quayStart + 0.12, side)
}
run(quayEnd - 0.12, runoutEnd, -1)
run(route.length, runoutEnd, 1)
for (const s of [gridBack, runoutEnd]) panel(s, verge(s, -1), verge(s, 1))
