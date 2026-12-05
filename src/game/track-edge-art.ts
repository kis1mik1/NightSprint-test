import * as T from 'three'
import { edgeSections } from './track-edges'

export function edgeArt() {
  const root = new T.Group()
  const steel = new T.MeshStandardMaterial({ color: 0x9ca6aa, metalness: 0.54, roughness: 0.48 })
  const base = new T.MeshStandardMaterial({ color: 0x4a5154, metalness: 0.45, roughness: 0.66 })
  const amber = new T.MeshStandardMaterial({
    color: 0xffde9d,
    emissive: 0xd19243,
    emissiveIntensity: 0.42,
    roughness: 0.45
  })
  // Roll-formed steel with folded lips catches the headlights at grazing angles.
  const profile = new T.Shape()
  const front = [
    [0.04, 0.34],
    [0.13, 0.42],
    [0.045, 0.52],
    [0.13, 0.63],
    [0.045, 0.73],
    [0.04, 0.78]
  ]
  profile.moveTo(...(front[0] as [number, number]))
  for (const [x, y] of front.slice(1)) profile.lineTo(x, y)
  for (const [x, y] of front.slice().reverse()) profile.lineTo(-x, y)
  profile.closePath()
  const beam = new T.ExtrudeGeometry(profile, { depth: 1, bevelEnabled: false }).translate(0, 0, -0.5)
  const post = new T.BoxGeometry(0.115, 0.79, 0.095).translate(0, 0.39, 0)
  const reflector = new T.BoxGeometry(0.28, 0.067, 0.105).translate(0, 0.67, 0)
  const pose = new T.Object3D()
  for (const panels of edgeSections.values()) {
    const beams = new T.InstancedMesh(beam, steel, panels.length)
    const posts = new T.InstancedMesh(post, base, panels.length)
    const markers = new T.InstancedMesh(reflector, amber, Math.ceil(panels.length / 3))
    panels.forEach((p, i) => {
      pose.position.set(p.x, p.y, p.z)
      pose.rotation.set(p.pitch, p.yaw, 0, 'YXZ')
      pose.scale.set(1, 1, p.length + 0.06)
      pose.updateMatrix()
      beams.setMatrixAt(i, pose.matrix)
      pose.scale.z = 1
      pose.updateMatrix()
      posts.setMatrixAt(i, pose.matrix)
      if (i % 3 === 0) markers.setMatrixAt(i / 3, pose.matrix)
    })
    for (const mesh of [beams, posts, markers]) {
      mesh.computeBoundingSphere()
      mesh.receiveShadow = true
      root.add(mesh)
    }
  }
  return root
}
