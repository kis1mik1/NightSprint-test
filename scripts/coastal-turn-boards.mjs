// Distances to the beginning of each bend, in metres along the road.
const corners = [
  { start: 835, end: 1045, advance: [200, 80], urban: true, leftApproach: [200] },
  { start: 6700, end: 6910, advance: [700, 400, 150] },
  { start: 8730, end: 8850, advance: [], chevrons: [0.26, 0.68] },
  { start: 9660, end: 9865, advance: [220, 90], urban: true },
  { start: 10045, end: 10250, advance: [100], urban: true, chevrons: [0.14, 0.43, 0.68] }
]

export function replacesChevron(station) {
  return corners.some(
    ({ start, end, advance }) => station >= start - (advance[0] ?? 0) && station <= end + 160
  )
}

// Reuse the original metal assembly. Bake the new markings into the GLB so
// the game, stand-alone scene viewer and collision importer share each sign.
export function addTurnBoards(g, bin, rows) {
  const base = g.meshes.find((m) => m.name === 'Chevron')
  const ink =
    g.materials.push({
      name: 'Coastal_reflector',
      doubleSided: true,
      pbrMetallicRoughness: { baseColorFactor: [1, 0.8, 0.25, 1], metallicFactor: 0, roughnessFactor: 0.8 },
      emissiveFactor: [1, 0.68, 0.13]
    }) - 1
  const parts = [bin],
    designs = new Map()
  let size = bin.length
  function design(left, distance) {
    const key = (left ? 'left' : 'right') + '-' + distance
    if (designs.has(key)) return designs.get(key)
    const verts = []
    function quad(points) {
      for (const i of [0, 1, 2, 0, 2, 3]) {
        const [x, y] = points[i]
        verts.push(-x, y, -0.163)
      }
    }
    function arrow(x, y, w, h) {
      const sign = left ? -1 : 1
      const pt = (a, b) => [x + sign * a * w, y + b * h]
      quad([pt(-0.5, 0.5), pt(-0.17, 0.5), pt(0.5, 0), pt(0.15, 0)])
      quad([pt(0.15, 0), pt(0.5, 0), pt(-0.17, -0.5), pt(-0.5, -0.5)])
    }
    if (distance) {
      arrow(-0.48, 1.66, 0.35, 0.6)
      const strokes = [
        [0, 1, 1, 1],
        [1, 1, 1, 0.5],
        [1, 0.5, 1, 0],
        [1, 0, 0, 0],
        [0, 0, 0, 0.5],
        [0, 0.5, 0, 1],
        [0, 0.5, 1, 0.5]
      ]
      const digits = ['012345', '12', '01643', '01623', '5612', '05623', '056432', '012', '0123456', '012356']
      const text = String(distance),
        width = 0.235
      for (const [i, digit] of [...text].entries())
        for (const index of digits[Number(digit)]) {
          const [a, b, c, d] = strokes[Number(index)],
            x = -0.18 + i * 0.3,
            y = 1.41
          const x1 = x + a * width,
            y1 = y + b * 0.49,
            x2 = x + c * width,
            y2 = y + d * 0.49
          const l = Math.min(x1, x2) - 0.024,
            r = Math.max(x1, x2) + 0.024,
            bot = Math.min(y1, y2) - 0.024,
            top = Math.max(y1, y2) + 0.024
          quad([
            [l, bot],
            [r, bot],
            [r, top],
            [l, top]
          ])
        }
    } else for (const x of [-0.4, 0.13]) arrow(x, 1.65, 0.48, 0.68)
    const bytes = Buffer.from(new Float32Array(verts).buffer)
    const view =
      g.bufferViews.push({ buffer: 0, byteOffset: size, byteLength: bytes.length, target: 34962 }) - 1
    parts.push(bytes)
    size += bytes.length
    const xyz = [0, 1, 2].map((k) => verts.filter((_, i) => i % 3 === k))
    const pos =
      g.accessors.push({
        bufferView: view,
        componentType: 5126,
        type: 'VEC3',
        count: verts.length / 3,
        min: xyz.map((v) => Math.min(...v)),
        max: xyz.map((v) => Math.max(...v))
      }) - 1
    const mesh =
      g.meshes.push({
        name: 'Coastal_board_' + key,
        primitives: [
          ...base.primitives.filter((p) => g.materials[p.material].name !== 'Sign_letters'),
          { attributes: { POSITION: pos }, material: ink }
        ]
      }) - 1
    designs.set(key, mesh)
    return mesh
  }
  const chunks = g.nodes.filter((n) => n.extras?.station !== undefined)
  const at = (s) => rows.reduce((a, b) => (Math.abs(a[0] - s) < Math.abs(b[0] - s) ? a : b))
  for (const { start, end, advance, urban, leftApproach = [], chevrons = [0.14, 0.43, 0.72] } of corners) {
    const left = at(end)[4] > at(start)[4]
    function place(station, distance) {
      const r = at(station),
        yaw = r[4] + Math.PI / 2
      const chunk = chunks.reduce((a, b) =>
        b.extras.station <= station && b.extras.station > a.extras.station ? b : a
      )
      const setback = urban ? 1.7 : distance ? 4.7 : 3.1
      const rightSide = distance ? !leftApproach.includes(distance) : left
      const offset = (rightSide ? 1 : -1) * (r[5] / 2 + setback)
      const [x, y, z] = chunk.translation
      const node =
        g.nodes.push({
          name: 'Turn_board_' + station,
          mesh: design(left, distance),
          translation: [r[1] + offset * Math.sin(r[4]) - x, r[2] - y, r[3] + offset * Math.cos(r[4]) - z],
          rotation: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
          scale: urban ? [1.65, 1.55, 1] : distance ? [3.5, 2.1, 1] : [2.4, 1.65, 1]
        }) - 1
      chunk.children.push(node)
    }
    for (const distance of advance) place(start - distance, distance)
    for (const fraction of chevrons) place(Math.round(start + (end - start) * fraction), 0)
  }
  g.buffers[0].byteLength = size
  return Buffer.concat(parts)
}
