import type { Group, Texture } from 'three'
export function createExhaust(
  model: string,
  noise: Texture,
  flame?: Texture
): { root: Group; update(seconds: number, amount: number, reduced?: boolean): void; dispose(): void }
