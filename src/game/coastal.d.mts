import type { Camera, Group, Mesh, Scene, Vector3, WebGLRenderer } from 'three'
export type CoastalRoute = {
  rows: number[][]
  zones: [number, number, number, string][]
  length: number
  displacement: number
  segments: { start: number; end: number; R: number; angle: number; kind: string }[]
}
export const reviewStations: number[]
export function loadCoastal(options: {
  scene: Scene
  renderer: WebGLRenderer
  baseURL?: URL | string
  look?: Awaited<ReturnType<typeof import('./night-assets').nightAssets>>
  read?: (name: string) => Promise<ArrayBuffer>
}): Promise<{
  root: Group
  route: CoastalRoute
  sample(station: number): number[]
  position(station: number, right?: number, height?: number): Vector3
  update(
    camera: Camera,
    station: number,
    seconds?: number,
    options?: { reflections?: boolean; range?: number; quality?: 'performance' | 'balanced' | 'high' }
  ): void
  updateFixtures(fallen: Set<import('./breakable-fixtures').FallenFixture>): void
  warm(camera: Camera): Promise<void>
  addRoadApron(mesh: Mesh): void
  dispose(): void
}>
