import type { Material, World } from 'cannon-es'
import type { CoastalRoute } from './coastal.mjs'
export function addCoastalRoad(
  world: World,
  route: Pick<CoastalRoute, 'rows'>,
  options?: { material?: Material; collisionFilterGroup?: number }
): {
  update(station: number | number[]): void
  dispose(): void
}

export function staticSurface(vertices: number[], indices: number[]): import('cannon-es').Trimesh
