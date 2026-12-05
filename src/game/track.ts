import data from '../../public/assets/coastal-sprint/route/survey.json'
export type Point = { x: number; y: number; z: number }
const rows = data.rows
const first = rows[0],
  last = rows[rows.length - 1]
// The grid and stopping lane extend the two terminal tangents, outside the timed survey.
function extend(end: number[], near: number[], distance: number) {
  const r = [...end],
    ratio = distance / (end[0] - near[0])
  r[0] += distance
  for (const k of [1, 2, 3, 6, 7, 8, 9, 10, 11]) r[k] += ratio * (end[k] - near[k])
  return r
}
export const survey = {
  ...data,
  rows: [extend(first, rows[1], -55), ...rows, extend(last, rows.at(-2)!, 230)]
}
const path = survey.rows,
  length = last[0]
function indexAt(s: number) {
  let low = 0,
    high = path.length - 2
  while (low < high) {
    const mid = (low + high + 1) >>> 1
    if (path[mid][0] <= s) low = mid
    else high = mid - 1
  }
  return low
}
function at(s: number) {
  const i = indexAt(s),
    a = path[i],
    b = path[i + 1],
    ds = b[0] - a[0],
    t = Math.min(1, Math.max(0, (s - a[0]) / ds))
  const lerp = (n: number) => a[n] + t * (b[n] - a[n])
  return {
    x: lerp(1),
    y: lerp(2),
    z: -lerp(3),
    width: lerp(5),
    fx: (b[1] - a[1]) / ds,
    fz: (a[3] - b[3]) / ds
  }
}
function locate(x: number, z: number, y?: number, hint?: number) {
  const begin = hint === undefined ? 0 : indexAt(hint - 28),
    end = hint === undefined ? path.length - 2 : indexAt(hint + 28)
  let score = Infinity,
    s = 0,
    dist = 0,
    height = 0,
    width = 0
  for (let i = begin; i <= end; i++) {
    const a = path[i],
      b = path[i + 1],
      dx = b[1] - a[1],
      dz = a[3] - b[3],
      dy = b[2] - a[2]
    const t = Math.max(0, Math.min(1, ((x - a[1]) * dx + (z + a[3]) * dz) / (dx * dx + dz * dz)))
    const planar = (x - a[1] - t * dx) ** 2 + (z + a[3] - t * dz) ** 2,
      h = a[2] + t * dy
    const cost = planar + (y === undefined ? 0 : (y - h) ** 2)
    if (cost < score) {
      score = cost
      dist = planar
      s = a[0] + t * (b[0] - a[0])
      height = h
      width = a[5] + t * (b[5] - a[5])
    }
  }
  return { s, dist: Math.sqrt(dist), y: height, width }
}
const finish = at(length)
export const gates = [{ ...finish, s: length, negative: finish.width / 2, positive: finish.width / 2 }]
export const road = rows.map((r) => ({ x: r[1], y: r[2], z: -r[3] }))
export const racingCourse = { at, locate, length, runout: 230, gates, path: road }
const motorway = data.zones.find((z) => z[3] === 'Магистраль')!
export const motorwayRange = { start: Number(motorway[0]), end: Number(motorway[1]) }
export const districtAt = (s: number) =>
  data.zones.find((z) => s < Number(z[1]))?.[3] ?? data.zones.at(-1)![3]
export const centerline = road
  .filter((_, i) => i % 5 === 0 || i === road.length - 1)
  .map((p) => p.x + ',' + -p.z)
  .join(' ')
const xs = road.map((p) => p.x),
  ys = road.map((p) => -p.z)
export const mapView = [
  Math.min(...xs) - 70,
  Math.min(...ys) - 70,
  Math.max(...xs) - Math.min(...xs) + 140,
  Math.max(...ys) - Math.min(...ys) + 140
].join(' ')
