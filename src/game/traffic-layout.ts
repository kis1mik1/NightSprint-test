import shapes from './race-objects/traffic-models.json'
import { racingCourse as route } from './track'

export const civilianModels = shapes.slice(0, 4)
export function civilianType(index: number) {
  if (index === 14) return 3
  if (index <= 3 || index >= 17) return index % 3 === 2 ? 1 : 0
  if (index <= 10) return 1
  return 2
}
const placements: { type: number; station: number; side: number }[] = []
for (let s = 6350; s < 9200; s += 32) {
  const a = route.at(s - 14),
    b = route.at(s + 14),
    bend = b.fx * a.fz - b.fz * a.fx
  if (Math.abs(bend) > 0.047) placements.push({ type: 4, station: s, side: -Math.sign(bend) })
}
for (const s of [9780, 9784, 10430, 10434]) placements.push({ type: 5, station: s, side: 1 })
export const roadsideProps = placements.map(({ station, side, type }) => {
  const p = route.at(station),
    offset = side * (p.width / 2 + (type === 4 ? 3.5 : 3.85))
  return {
    type,
    spec: shapes[type],
    station,
    x: p.x + p.fz * offset,
    y: p.y,
    z: -p.z + p.fx * offset,
    yaw: -Math.atan2(p.fx, p.fz) + (type === 5 ? Math.PI / 2 : side > 0 ? 0 : Math.PI)
  }
})
