import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import { racingCourse } from './track'
import { settings } from '../settings'

const base = () => new URL('assets/night-environment/', document.baseURI)
const assets = {
  shop: ['housing-facade-shop-lod0'],
  office: ['facade-office-module-lod0'],
  corner: ['pencil-building-lod1', 'pencil-building-lod2'],
  tower: ['korean-apartment-tower-lod1', 'korean-apartment-tower-lod2'],
  trees: ['plane-tree-lod1', 'plane-tree-lod2'],
  poplar: ['lombardy-poplar-lod1', 'lombardy-poplar-lod2'],
  yard: ['warehouse-lod1'],
  tank: ['roof-water-tower-lod0'],
  vending: ['drink-vending-machine-blue-lod0']
}
type Placement = {
  s: number
  right: number
  height: number
  yaw: number
  scale: number
  model: keyof typeof assets
  sign?: number
}
export async function nightAssets() {
  const url = base(),
    loader = new T.TextureLoader()
  const load = (path: string) => loader.loadAsync(new URL(path, url).href)
  const [
    cloud,
    cloudShape,
    wetness,
    beam,
    environment,
    albedo,
    normal,
    roughness,
    smoke,
    spark,
    flame,
    ...signs
  ] = await Promise.all([
    load('maps/cloud-deck.jpg'),
    load('maps/cloud-structure.jpg'),
    load('maps/wetness.png'),
    load('maps/low-beam.png'),
    new HDRLoader().loadAsync(new URL('maps/urban-reflection.hdr', url).href),
    load('maps/asphalt-color.jpg'),
    load('maps/asphalt-normal.jpg'),
    load('maps/asphalt-rough.jpg'),
    load('fx/smoke_04.png'),
    load('fx/spark_06.png'),
    load('fx/flame_05.png'),
    ...['market', 'auto', 'port'].map((s) => load('maps/' + s + '.png'))
  ])
  environment.mapping = T.EquirectangularReflectionMapping
  for (const t of [albedo, cloud, ...signs]) t.colorSpace = T.SRGBColorSpace
  cloud.wrapS = cloudShape.wrapS = T.RepeatWrapping
  for (const t of [albedo, normal, roughness, wetness]) {
    t.wrapS = t.wrapT = T.RepeatWrapping
    t.anisotropy = 4
  }
  const models = new GLTFLoader()
  const templates = new Map<string, T.Group>()
  await Promise.all(
    Object.values(assets)
      .flat()
      .map(async (file) => {
        const mesh = (await models.loadAsync(new URL('models/' + file + '.glb', url).href)).scene
        const box = new T.Box3().setFromObject(mesh, true),
          center = box.getCenter(new T.Vector3())
        const trunk = mesh.getObjectByName(file.endsWith('lod1') ? 'trunk_lod1' : 'trunk_lod2')
        if (trunk instanceof T.Mesh) {
          const vertices = trunk.geometry.getAttribute('position'),
            point = new T.Vector3(),
            foot = new T.Box3()
          for (let i = 0; i < vertices.count; i++) {
            point.fromBufferAttribute(vertices, i).applyMatrix4(trunk.matrixWorld)
            if (point.y < box.min.y + 0.38) foot.expandByPoint(point)
          }
          if (!foot.isEmpty()) foot.getCenter(center)
        }
        mesh.position.sub(new T.Vector3(center.x, box.min.y + (trunk ? 0.22 : 0), center.z))
        if (trunk)
          mesh.traverse((o) => {
            if (!(o instanceof T.Mesh)) return
            const m = o.material as T.MeshStandardMaterial
            if (m.userData.forestNight) return
            m.userData.forestNight = true
            m.color.multiplyScalar(0.71)
            m.onBeforeCompile = (shader) => {
              shader.vertexShader =
                'varying float treeDistance;\n' +
                shader.vertexShader.replace(
                  '#include <project_vertex>',
                  '#include <project_vertex>\n treeDistance=length(mvPosition.xyz);'
                )
              shader.fragmentShader =
                'varying float treeDistance;\n' +
                shader.fragmentShader.replace(
                  '#include <alphatest_fragment>',
                  `#include <alphatest_fragment>
          float threshold=fract(52.9829189*fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715))));
          if(threshold < smoothstep(320.,480.,treeDistance))discard;`
                )
            }
          })
        mesh.traverse((o) => {
          if (o instanceof T.Mesh) {
            o.receiveShadow = true
            o.layers.enable(1)
          }
        })
        const group = new T.Group()
        group.add(mesh)
        templates.set(file, group)
      })
  )
  const response = await fetch(new URL('placements.json', url))
  if (!response.ok) throw Error('Не загружена расстановка Coastal')
  const placements: Placement[] = await response.json(),
    root = new T.Group(),
    panel = new T.PlaneGeometry(4.2, 1.17)
  const signage = signs.map(
    (map) =>
      new T.MeshStandardMaterial({
        map,
        emissiveMap: map,
        emissive: 0xffffff,
        emissiveIntensity: 1.55,
        roughness: 0.7,
        side: T.DoubleSide
      })
  )
  const cells = placements.map((row) => {
    const p = racingCourse.at(row.s),
      length = Math.hypot(p.fx, p.fz),
      group = new T.Group()
    group.position.set(
      p.x + (p.fz * row.right) / length,
      p.y + row.height,
      -p.z + (p.fx * row.right) / length
    )
    group.rotation.y = -Math.atan2(p.fx, p.fz) + (row.yaw * Math.PI) / 180
    const levels = assets[row.model].map((file) => {
      const level = templates.get(file)!.clone(true)
      level.scale.setScalar(row.scale)
      group.add(level)
      return level
    })
    if (row.sign !== undefined) {
      const sign = new T.Mesh(panel, signage[row.sign])
      sign.position.set(0, 2.44, 1.19)
      sign.layers.enable(1)
      group.add(sign)
    }
    root.add(group)
    return { station: row.s, group, levels, tree: row.model === 'trees' || row.model === 'poplar' }
  })
  root.updateMatrixWorld(true)
  root.traverse((o) => {
    o.matrixAutoUpdate = false
    o.matrixWorldAutoUpdate = false
  })
  root.updateMatrixWorld = () => {}
  const textures = [
    cloud,
    cloudShape,
    wetness,
    beam,
    environment,
    albedo,
    normal,
    roughness,
    smoke,
    spark,
    flame,
    ...signs
  ]
  let lastStation = Infinity,
    lastQuality = ''
  return {
    root,
    headlight: {
      origin: { value: new T.Vector2() },
      heading: { value: new T.Vector2() },
      gain: { value: 0 }
    },
    cloud,
    cloudShape,
    wetness,
    beam,
    environment,
    albedo,
    normal,
    roughness,
    smoke,
    spark,
    flame,
    update(s: number) {
      if (Math.abs(s - lastStation) < 4 && lastQuality === settings.quality) return
      lastStation = s
      lastQuality = settings.quality
      for (const { station, group, levels, tree } of cells) {
        const d = Math.abs(s - station)
        group.visible = d < (tree ? 550 : settings.quality === 'performance' ? 400 : 610)
        if (group.visible && levels.length === 2) {
          levels[0].visible = tree
            ? settings.quality === 'high'
            : d < (settings.quality === 'high' ? 165 : 90)
          levels[1].visible = !levels[0].visible
        }
      }
    },
    dispose() {
      for (const t of textures) t.dispose()
    }
  }
}
