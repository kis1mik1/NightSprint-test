import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
// Track.at() uses gameplay +z. Three.js uses -z for the forward world axis.
export function roadPose(track, s, right = 0, height = 0) {
  const p = track.at(s),
    dx = p.fx,
    dz = p.fz,
    len = Math.hypot(dx, dz),
    fx = dx / len,
    fz = dz / len
  return {
    position: new T.Vector3(p.x + fz * right, p.y + height, -p.z + fx * right),
    yaw: -Math.atan2(fx, fz),
    width: p.width
  }
}
export async function buildSites(track, sites, base) {
  const loader = new GLTFLoader(),
    texture = new T.TextureLoader(),
    root = new T.Group(),
    footprints = []
  const names = ['traffic-cone', 'road-roller', 'traffic-barrel', 'barrier', 'arrow-board']
  const models = await Promise.all(
    names.map(async (n) => {
      const gltf = await loader.loadAsync(
          new URL(n === 'barrier' ? 'barrier/barrier.gltf' : n + '.glb', base).href
        ),
        obj = gltf.scene
      const box = new T.Box3().setFromObject(obj, true),
        size = box.getSize(new T.Vector3()),
        center = box.getCenter(new T.Vector3())
      const scale = n === 'barrier' ? 2.4 / Math.max(size.x, size.z) : 1
      obj.scale.multiplyScalar(scale)
      obj.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale)
      obj.traverse((mesh) => {
        if (!mesh.isMesh) return
        mesh.castShadow = true
        mesh.receiveShadow = true
        if (!['traffic-cone', 'traffic-barrel'].includes(n)) return
        for (const mat of [].concat(mesh.material)) {
          // Simulate the white reflective bands when a headlight is close to the camera axis.
          mat.onBeforeCompile = (shader) => {
            shader.fragmentShader = shader.fragmentShader.replace(
              '#include <opaque_fragment>',
              `
         float neutral=min(diffuseColor.r,min(diffuseColor.g,diffuseColor.b));
         float band=smoothstep(.12,.52,neutral)*(1.-smoothstep(.08,.30,max(diffuseColor.r,max(diffuseColor.g,diffuseColor.b))-neutral));
         outgoingLight+=vec3(.23,.24,.21)*band*clamp(normalize(vViewPosition).z,0.,1.);
         #include <opaque_fragment>`
            )
          }
        }
      })
      const canonical = new T.Group()
      canonical.add(obj)
      if (n === 'barrier' && size.z > size.x) canonical.rotation.y = Math.PI / 2
      return canonical
    })
  )
  const patch = await texture.loadAsync(new URL('repair-patch.png', base).href)
  patch.colorSpace = T.SRGBColorSpace
  const surface = new T.MeshStandardMaterial({
    map: patch,
    roughness: 0.92,
    metalness: 0.015,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2
  })
  for (const site of sites) {
    const group = new T.Group()
    group.name = site.name
    root.add(group)
    for (const item of site.objects) {
      const model = models[names.indexOf(item.asset)].clone(true),
        pose = roadPose(track, item.station),
        right = site.side * (pose.width / 2 - item.inset)
      const frame = new T.Group()
      frame.add(model)
      frame.position.copy(roadPose(track, item.station, right).position)
      frame.rotation.y = pose.yaw + (item.yaw * Math.PI) / 180
      if (item.mirror) frame.scale.x = -1
      group.add(frame)
      frame.updateMatrixWorld(true)
      if (item.asset === 'road-roller') {
        const lamp = new T.SpotLight(0xffdfb1, 72, 17, 0.94, 0.78, 1.55)
        lamp.position.set(0, 2.93, 1)
        lamp.target.position.set(site.side * -1.4, 0.15, 4.4)
        frame.add(lamp, lamp.target)
      }
      const bounds = new T.Box3().setFromObject(model, true)
      const local = new T.Box3()
        .setFromObject(models[names.indexOf(item.asset)], true)
        .getSize(new T.Vector3())
      const angle = (item.yaw * Math.PI) / 180,
        halfWidth = (Math.abs(Math.cos(angle)) * local.x + Math.abs(Math.sin(angle)) * local.z) / 2
      footprints.push({
        site: site.name,
        asset: item.asset,
        station: item.station,
        right,
        blockedFromEdge: item.inset + halfWidth,
        freeWidth: pose.width - item.inset - halfWidth,
        position: frame.position.toArray(),
        dimensions: local.toArray(),
        height: bounds.max.y - bounds.min.y
      })
    }
    const pos = [],
      uv = [],
      idx = [],
      start = site.full,
      end = site.end - 16
    for (let i = 0; i <= 12; i++) {
      const f = i / 12,
        s = start + (end - start) * f,
        p = track.at(s)
      for (const [j, gap] of [0.55, site.nominalClosure - 0.32].entries()) {
        pos.push(...roadPose(track, s, site.side * (p.width / 2 - gap), 0.019).position.toArray())
        uv.push(j, f)
      }
      if (i > 0) {
        const j = i * 2
        idx.push(j - 2, j - 1, j, j, j - 1, j + 1)
      }
    }
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
    g.setIndex(idx)
    g.computeVertexNormals()
    const normals = g.getAttribute('normal')
    if (normals.getY(0) < 0) {
      for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]]
      g.setIndex(idx)
      g.computeVertexNormals()
    }
    const mesh = new T.Mesh(g, surface)
    mesh.renderOrder = 1
    group.add(mesh)
  }
  return { root, footprints }
}
