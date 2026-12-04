import type { Material, Body } from 'cannon-es'
import type { racingCourse } from '../track'
export function makePortalBody(
  track: typeof racingCourse,
  station: number,
  rail: Material,
  layer: number
): Body

export function portalWidth(roadWidth: number, start: boolean): number
