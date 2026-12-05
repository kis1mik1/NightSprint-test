import type { Box } from 'cannon-es'
import type { Vehicle } from './vehicle'
import { metalSurfaces } from './coastal-collisions'

export function tireSlip(v: Vehicle, i: number) {
  const w = v.controller.wheelInfos[i]
  if (!w.isInContact || v.speed < 3) return 0
  const side = Math.abs(Math.sin((v.slipDegrees * Math.PI) / 180)) * v.speed
  const locked = w.brake > 20 ? 1 - Math.max(0, Math.min(1, w.skidInfo)) : 0
  return Math.min(1, Math.max(locked, (side - 1.6) / 8))
}

// Use the active solver contact, including sustained glancing contact.
export function metalContact(v: Vehicle) {
  for (const c of v.world.contacts) {
    const first = c.bi === v.body
    if (!first && c.bj !== v.body) continue
    if (!metalSurfaces.has((first ? c.sj : c.si) as Box)) continue
    const local = first ? c.ri : c.rj
    return {
      x: v.body.position.x + local.x,
      y: v.body.position.y + local.y,
      z: v.body.position.z + local.z,
      impact: Math.abs(c.getImpactVelocityAlongNormal()),
      speed: v.speed
    }
  }
}
