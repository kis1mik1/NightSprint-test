const rows = require('../public/assets/coastal-sprint/route/survey.json').rows
const path = rows.map(([s, x, , z]) => ({ x, z: -z, s }))
function at(s) {
  let l = 1,
    r = path.length - 1
  while (l < r) {
    const m = (l + r) >>> 1
    if (path[m].s < s) l = m + 1
    else r = m
  }
  const a = path[l - 1],
    b = path[l],
    f = (s - a.s) / (b.s - a.s)
  return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f }
}
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a))
const yaw = (s) => {
  const a = at(s - 2),
    b = at(s + 2)
  return Math.atan2(b.x - a.x, b.z - a.z)
}
function controls(sample, cruise, offset = 0) {
  const s = sample.progress,
    v = sample.speed / 3.6
  const ahead = Math.max(4, Math.min(34, 4 + v * 0.73))
  const center = at(s + ahead),
    angle = yaw(s + ahead)
  const aim = Math.atan2(
    center.x + Math.cos(angle) * offset - sample.x,
    center.z - Math.sin(angle) * offset - sample.z
  )
  const err = wrap(aim - sample.a)
  let target = cruise / 3.6
  for (let d = 0; d < 110; d += 4) {
    const curve = Math.abs(wrap(yaw(s + d + 3) - yaw(s + d - 3))) / 6
    target = Math.min(target, Math.sqrt(4.0 / Math.max(0.0001, curve) + 2 * 3.4 * Math.max(0, d - 6)))
  }
  const next = []
  if (v < target) next.push('w')
  if (v > target + 0.65) next.push('s')
  const desired = Math.atan2(5.3 * Math.sin(err), ahead)
  const current = ((sample.steer ?? 0) * Math.PI) / 180
  if (desired > 0.0025 && desired > current - 0.004) next.push('d')
  if (desired < -0.0025 && desired < current + 0.004) next.push('a')
  return next
}
module.exports = { controls, at, yaw }
