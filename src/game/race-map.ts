import chunks from './routes/coastal-colliders.json'
import { Vector3, Quaternion } from 'three'
import { racingCourse } from './track'

// Build the navigation silhouettes once from surveyed collision footprints.
export const mapBlocks = chunks.map((chunk) => {
  const paths = chunk.boxes
    .filter((b) => b[11] > 2 && b[10] > 1.8 && b[12] > 1.8)
    .map((b) => {
      const rotation = new Quaternion(b[3], b[4], b[5], b[6])
      const corners = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1]
      ].map(([x, z]) => {
        const point = new Vector3(b[7] + x * b[10], b[8], b[9] + z * b[12]).applyQuaternion(rotation)
        return (
          Math.round(chunk.origin[0] + b[0] + point.x) + ' ' + Math.round(chunk.origin[2] + b[2] + point.z)
        )
      })
      return 'M' + corners.join('L') + 'Z'
    })
  const road = []
  const end = Math.min(racingCourse.length, chunk.station + 240)
  for (let m = chunk.station; m <= end + 9; m += 10) {
    const p = racingCourse.at(Math.min(m, end))
    road.push(p.x.toFixed(1) + ',' + (-p.z).toFixed(1))
    if (m >= end) break
  }
  return { station: chunk.station, path: paths.join(''), road: road.join(' ') }
})
