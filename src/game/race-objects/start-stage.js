import * as T from 'three'
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js'

// Local rig in metres, origin at the start beam, -Z is forward.
export async function buildStartStage(assetBase) {
  RectAreaLightUniformsLib.init()
  const street = new T.Group()
  const loader = new T.TextureLoader()
  const maps = await Promise.all(
    ['color', 'normal', 'rough'].map(async (name) => {
      const tex = await loader.loadAsync(new URL('garage/street/asphalt-' + name + '.jpg', assetBase).href)
      tex.wrapS = tex.wrapT = T.RepeatWrapping
      tex.anisotropy = 4
      if (name === 'color') tex.colorSpace = T.SRGBColorSpace
      return tex
    })
  )
  const ground = new T.MeshStandardMaterial({
    map: maps[0],
    normalMap: maps[1],
    roughnessMap: maps[2],
    roughness: 0.89,
    color: 0x9ea4a3,
    normalScale: new T.Vector2(0.75, 0.75)
  })
  const line = new T.MeshStandardMaterial({ color: 0xbab9a8, roughness: 0.81 })
  const yellow = new T.MeshStandardMaterial({ color: 0xb18740, roughness: 0.84 })
  function plane(x, z, w, h, y, mat, uv = false) {
    const geo = new T.PlaneGeometry(w, h).rotateX(-Math.PI / 2)
    if (uv) {
      const p = geo.attributes.position,
        t = geo.attributes.uv
      for (let i = 0; i < t.count; i++) t.setXY(i, (x + p.getX(i)) / 4.3, (z + p.getZ(i)) / 4.3)
    }
    const o = new T.Mesh(geo, mat)
    o.position.set(x, y, z)
    o.receiveShadow = true
    street.add(o)
  }
  plane(0, 37, 96, 79, -0.055, ground, true)
  for (const side of [-1, 1]) {
    plane(side * 8.46, 30, 0.12, 60, 0.014, line)
    for (let i = 0; i < 15; i++) plane(side * 6.55, i * 4 + 1, 0.1, 1.85, 0.022, line)
    for (let i = 0; i < 9; i++) {
      plane(side * (9.6 + i * 0.09), 6 + i * 3.1, 0.2, 1.66, 0.018, yellow)
    }
  }
  for (const side of [-1, 1]) plane(side * 0.13, 24, 0.1, 48, 0.018, yellow)

  // The key comes from the existing truss; the broad, cooler return is off-camera.
  const key = new T.RectAreaLight(0xffcb9a, 11.5, 8, 1.15)
  key.position.set(-5.4, 5.25, 0.25)
  key.lookAt(0, 0.15, 9)
  street.add(key)
  const fill = new T.RectAreaLight(0xa6ccec, 7.8, 9, 2.4)
  fill.position.set(6.6, 4.2, 17.0)
  fill.lookAt(-1, 0.5, 11)
  street.add(fill)
  return street
}
