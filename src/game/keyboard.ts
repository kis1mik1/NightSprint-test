import type { Controls } from './race'

const keys = {
  gas: ['KeyW', 'ArrowUp'],
  brake: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  handbrake: ['Space'],
  nitro: ['ShiftLeft', 'ShiftRight']
} as const

export const drivingKeys = new Set<string>(Object.values(keys).flat())

export function readControls(pressed: ReadonlySet<string>): Controls {
  const held = (action: keyof typeof keys) => keys[action].some((key) => pressed.has(key))
  return {
    gas: held('gas'),
    brake: held('brake'),
    left: held('left'),
    right: held('right'),
    handbrake: held('handbrake'),
    nitro: held('nitro')
  }
}
