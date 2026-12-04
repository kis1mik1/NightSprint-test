import type { Group, Vector3 } from 'three'
import type { racingCourse } from '../track'
import type sites from './worksites.json'
export function buildSites(
  track: typeof racingCourse,
  spec: typeof sites,
  base: URL
): Promise<{
  root: Group
  footprints: {
    site: string
    asset: string
    station: number
    right: number
    position: number[]
    dimensions: number[]
  }[]
}>
export function roadPose(
  track: typeof racingCourse,
  s: number,
  right?: number,
  height?: number
): { position: Vector3; yaw: number; width: number }
