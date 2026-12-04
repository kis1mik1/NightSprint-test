// Bake road, scenery and lights together. Each source survey advances one version.
import fs from 'node:fs'
import path from 'node:path'
import { Quaternion, Vector3 } from 'three'
import { addTurnBoards, replacesChevron } from './coastal-turn-boards.mjs'
const [src, dest] = process.argv.slice(2)
if (!src || !dest || path.resolve(src) === path.resolve(dest))
  throw Error('Usage: node scripts/reshape-coastal.mjs <source assets> <output assets>')
const survey = JSON.parse(fs.readFileSync(path.join(src, 'route/survey.json'))),
  old = survey.rows
const sourceVersion = survey.version ?? 2
if (![2, 3].includes(sourceVersion)) throw Error('Expected Coastal v2 or v3 source assets')
const rad = Math.PI / 180
const ease = (s, a, b) => (1 - Math.cos(Math.PI * Math.max(0, Math.min(1, (s - a) / (b - a))))) / 2
const turns = [
  [810, 960, 1010, 1150, -38],
  [2630, 2785, 2830, 2990, 49],
  [4270, 4420, 4485, 4640, -54],
  [8510, 8660, 8700, 8870, -49],
  [9660, 9820, 9865, 10030, -59],
  [10680, 10835, 10915, 11100, 44]
]
function delta(s, heading) {
  if (sourceVersion === 3) {
    // Headings in degrees, distances along the survey in metres. Cosine ramps
    // bring curvature back to zero before each following straight.
    let target, weight
    if (s >= 600 && s < 1620) {
      target = 19 + 86 * ease(s, 835, 1045) - 46 * ease(s, 1320, 1510)
      weight = ease(s, 600, 795) - ease(s, 1510, 1620)
    } else if (s >= 3290 && s < 7330) {
      target = 16 + 86 * ease(s, 6700, 6910)
      weight = ease(s, 3290, 3680) - ease(s, 7020, 7330)
    } else if (s >= 9400 && s < 10430) {
      target = -18 - 80 * ease(s, 9660, 9865) + 69 * ease(s, 10045, 10250)
      weight = ease(s, 9400, 9580) - ease(s, 10250, 10430)
    } else return 0
    return (target * rad - heading) * weight
  }
  let angle = 0
  for (const [a, b, c, d, turn] of turns) angle += turn * rad * (ease(s, a, b) - ease(s, c, d))
  return angle + (-11 * rad - heading) * (ease(s, 5530, 5585) - ease(s, 6940, 7180))
}
// Rotate each centreline segment without changing its length or gradient.
const next = old.map((r) => ({ x: r[1], z: r[3], angle: delta(r[0], r[4]) }))
for (let i = 1; i < old.length; i++) {
  const a = old[i - 1],
    b = old[i],
    dx = b[1] - a[1],
    dz = b[3] - a[3],
    angle = delta((a[0] + b[0]) / 2, (a[4] + b[4]) / 2)
  next[i].x = next[i - 1].x + dx * Math.cos(angle) + dz * Math.sin(angle)
  next[i].z = next[i - 1].z + dz * Math.cos(angle) - dx * Math.sin(angle)
}
function tree(ids, depth = 0) {
  if (!ids.length) return null
  const axis = depth % 2 ? 3 : 1,
    m = ids.length >> 1
  ids.sort((i, j) => old[i][axis] - old[j][axis])
  return { i: ids[m], axis, left: tree(ids.slice(0, m), depth + 1), right: tree(ids.slice(m + 1), depth + 1) }
}
const root = tree(old.map((_, i) => i))
function project(x, z) {
  let best = Infinity,
    index = 0
  function visit(n) {
    if (!n) return
    const a = old[n.i],
      dx = x - a[1],
      dz = z - a[3],
      d = dx * dx + dz * dz,
      h = n.axis === 1 ? dx : dz
    if (d < best) {
      best = d
      index = n.i
    }
    visit(h < 0 ? n.left : n.right)
    if (h * h <= best) visit(h < 0 ? n.right : n.left)
  }
  visit(root)
  let station = index
  best = Infinity
  for (let i = Math.max(0, index - 1); i <= Math.min(old.length - 2, index); i++) {
    const a = old[i],
      b = old[i + 1],
      dx = b[1] - a[1],
      dz = b[3] - a[3]
    const t = Math.max(0, Math.min(1, ((x - a[1]) * dx + (z - a[3]) * dz) / (dx * dx + dz * dz)))
    const d = (x - a[1] - t * dx) ** 2 + (z - a[3] - t * dz) ** 2
    if (d < best) {
      station = i + t
      best = d
    }
  }
  return station
}
function move(x, z, station = project(x, z)) {
  const i = Math.min(old.length - 2, Math.floor(station)),
    t = station - i
  const a = old[i],
    b = old[i + 1],
    p = next[i],
    q = next[i + 1]
  const dx = x - a[1] - t * (b[1] - a[1]),
    dz = z - a[3] - t * (b[3] - a[3])
  const d = p.angle + t * (q.angle - p.angle),
    c = Math.cos(d),
    s = Math.sin(d)
  return [p.x + t * (q.x - p.x) + c * dx + s * dz, p.z + t * (q.z - p.z) + c * dz - s * dx, d]
}
const rows = old.map((r, i) => {
  const v = r.slice()
  for (const k of [1, 6, 9]) [v[k], v[k + 2]] = move(r[k], r[k + 2], i)
  v[4] += next[i].angle
  return v
})
function rebuild(file) {
  const packed = fs.readFileSync(path.join(src, file)),
    size = packed.readUInt32LE(12)
  const g = JSON.parse(packed.toString('utf8', 20, 20 + size))
  let data = packed.subarray(28 + size)
  function access(id) {
    const a = g.accessors[id],
      v = g.bufferViews[a.bufferView],
      w = { VEC3: 3, VEC4: 4 }[a.type]
    if (a.componentType !== 5126 || !w || (v.byteStride && v.byteStride !== 4 * w))
      throw Error('Unsupported accessor')
    return new Float32Array(
      data.buffer,
      data.byteOffset + (v.byteOffset || 0) + (a.byteOffset || 0),
      w * a.count
    )
  }
  function bounds(id, xyz) {
    const min = [Infinity, Infinity, Infinity],
      max = min.map(() => -Infinity)
    for (let i = 0; i < xyz.length; i++) {
      const k = i % 3
      min[k] = Math.min(min[k], xyz[i])
      max[k] = Math.max(max[k], xyz[i])
    }
    Object.assign(g.accessors[id], { min, max })
  }
  const done = new Set()
  const keptChevronStations = []
  function mesh(id, origin, after, road) {
    for (const p of g.meshes[id].primitives) {
      const attr = p.attributes
      if (done.has(attr.POSITION)) continue
      done.add(attr.POSITION)
      const xyz = access(attr.POSITION),
        norm = attr.NORMAL === undefined ? null : access(attr.NORMAL)
      if (road && xyz.length !== rows.length * 6) throw Error('Road differs from survey')
      for (let j = 0; j < xyz.length; j += 3) {
        const [x, z, d] = move(
          xyz[j] + origin[0],
          xyz[j + 2] + origin[2],
          road ? Math.floor(j / 6) : undefined
        )
        xyz[j] = x - after[0]
        xyz[j + 2] = z - after[2]
        if (norm) {
          const nx = norm[j],
            nz = norm[j + 2]
          norm[j] = nx * Math.cos(d) + nz * Math.sin(d)
          norm[j + 2] = nz * Math.cos(d) - nx * Math.sin(d)
        }
      }
      bounds(attr.POSITION, xyz)
    }
  }
  for (const id of g.scenes[0].nodes) {
    const n = g.nodes[id]
    if (n.mesh !== undefined) {
      mesh(n.mesh, [0, 0, 0], [0, 0, 0], true)
      continue
    }
    const origin = n.translation.slice(),
      [x, z] = move(origin[0], origin[2])
    n.translation = [x, origin[1], z]
    for (const childId of [...n.children]) {
      const child = g.nodes[childId],
        attrs = child.extensions?.EXT_mesh_gpu_instancing?.attributes
      if (!attrs) {
        mesh(child.mesh, origin, n.translation, false)
        continue
      }
      const xyz = access(attrs.TRANSLATION),
        rot = access(attrs.ROTATION),
        scale = access(attrs.SCALE)
      const model = g.meshes[child.mesh],
        rail = ['Guardrail', 'QuayRail'].includes(model.name)
      const chevrons = sourceVersion === 3 && model.name === 'Chevron'
      // These city-kit meshes retain their coordinates from a larger scene.
      // Pick the station under the visible object, then move its whole transform rigidly.
      let centre
      if (/^(building\d+|busstop|foodcart|palm|cypress2?|grove|othergrove|green)$/.test(model.name)) {
        const parts = model.primitives.map((p) => g.accessors[p.attributes.POSITION])
        centre = new Vector3(
          ...[0, 1, 2].map(
            (k) => (Math.min(...parts.map((p) => p.min[k])) + Math.max(...parts.map((p) => p.max[k]))) / 2
          )
        )
      }
      const offset = new Vector3(),
        instanceScale = new Vector3(),
        rotation = new Quaternion()
      const keep = []
      for (let j = 0, k = 0; j < xyz.length; j += 3, k += 4) {
        const wx = xyz[j] + origin[0],
          wz = xyz[j + 2] + origin[2]
        if (chevrons) {
          const station = old[Math.round(project(wx, wz))][0]
          if (!replacesChevron(station) && !keptChevronStations.some((s) => Math.abs(s - station) < 12)) {
            keep.push(j / 3)
            keptChevronStations.push(station)
          }
        }
        if (centre)
          offset
            .copy(centre)
            .multiply(instanceScale.fromArray(scale, j))
            .applyQuaternion(rotation.fromArray(rot, k))
        let [xx, zz, d] = move(wx, wz, centre ? project(wx + offset.x, wz + offset.z) : undefined)
        const [qx, qy, qz, qw] = rot.subarray(k, k + 4)
        if (rail) {
          const ax = 1 - 2 * (qy * qy + qz * qz),
            az = 2 * (qx * qz - qy * qw)
          const a = move(wx - ax, wz - az),
            b = move(wx + ax, wz + az)
          d = Math.atan2(az, ax) - Math.atan2(b[1] - a[1], b[0] - a[0])
          scale[j] *= Math.hypot(b[0] - a[0], b[1] - a[1]) / 2
        }
        const sn = Math.sin(d / 2),
          cs = Math.cos(d / 2)
        rot.set([cs * qx + sn * qz, cs * qy + sn * qw, cs * qz - sn * qx, cs * qw - sn * qy], k)
        xyz[j] = xx - x
        xyz[j + 2] = zz - z
      }
      if (chevrons && keep.length !== xyz.length / 3) {
        if (!keep.length) {
          n.children = n.children.filter((id) => id !== childId)
          continue
        }
        for (const [id, array, width] of [
          [attrs.TRANSLATION, xyz, 3],
          [attrs.ROTATION, rot, 4],
          [attrs.SCALE, scale, 3]
        ]) {
          keep.forEach((index, i) => array.copyWithin(i * width, index * width, (index + 1) * width))
          g.accessors[id].count = keep.length
          delete g.accessors[id].min
          delete g.accessors[id].max
        }
      }
      bounds(attrs.TRANSLATION, access(attrs.TRANSLATION))
    }
  }
  if (sourceVersion === 3 && file === 'coastal.glb') data = addTurnBoards(g, data, rows)
  const json = Buffer.from(JSON.stringify(g)),
    pad = Buffer.alloc(Math.ceil(json.length / 4) * 4, 32)
  json.copy(pad)
  const head = Buffer.from(packed.subarray(0, 20))
  head.writeUInt32LE(28 + pad.length + data.length, 8)
  head.writeUInt32LE(pad.length, 12)
  const binHeader = Buffer.from(packed.subarray(20 + size, 28 + size))
  binHeader.writeUInt32LE(data.length, 0)
  fs.writeFileSync(path.join(dest, file), Buffer.concat([head, pad, binHeader, data]))
}
fs.mkdirSync(path.join(dest, 'route'), { recursive: true })
rebuild('coastal.glb')
rebuild('route/review-surface.glb')
const lamps = JSON.parse(fs.readFileSync(path.join(src, 'lights.json')))
for (const l of lamps) [l[1], l[3]] = move(l[1], l[3])
fs.writeFileSync(path.join(dest, 'lights.json'), JSON.stringify(lamps))
const segments = []
for (let i = 0; i < rows.length - 1; i++) {
  const a = rows[i],
    b = rows[i + 1],
    turn = b[4] - a[4],
    ds = b[0] - a[0]
  const kind = Math.abs(turn) / ds < 1 / 1600 ? 'straight' : 'arc',
    direction = kind === 'arc' ? Math.sign(turn) : 0
  let seg = segments.at(-1)
  if (!seg || kind !== seg.kind || direction !== seg.direction) {
    seg = { start: a[0], end: a[0], angle: 0, R: 0, kind, direction }
    segments.push(seg)
  }
  seg.angle += turn / rad
  seg.end = b[0]
}
for (const seg of segments) {
  if (seg.kind === 'arc') seg.R = (seg.end - seg.start) / Math.abs(seg.angle * rad)
  delete seg.direction
}
const end = rows.at(-1),
  displacement = Math.hypot(end[1] - rows[0][1], end[3] - rows[0][3])
fs.writeFileSync(
  path.join(dest, 'route/survey.json'),
  JSON.stringify({ ...survey, version: sourceVersion + 1, rows, segments, displacement })
)
