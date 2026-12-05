import * as T from 'three'
import type { Body, Box, ContactEquation } from 'cannon-es'
import { metalSurfaces } from './coastal-collisions'
import { racingCourse } from './track'
import { metalContact, tireSlip } from './contact-effects'
import type { Vehicle } from './vehicle'

// World-space ribbon segments survive camera turns. All buffers are bounded.
export function tireEffects(scene: T.Scene, smoke: T.Texture, spark: T.Texture) {
  const count = 768,
    vertices = new Float32Array(count * 18)
  const trail = new T.BufferGeometry(),
    positions = new T.BufferAttribute(vertices, 3).setUsage(T.DynamicDrawUsage)
  trail.setAttribute('position', positions)
  trail.setDrawRange(0, 0)
  const rubber = new T.Mesh(
    trail,
    new T.MeshBasicMaterial({
      color: 0x151220,
      transparent: true,
      opacity: 0.46,
      side: T.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2
    })
  )
  rubber.frustumCulled = false
  scene.add(rubber)
  const last = [new T.Vector3(), new T.Vector3()],
    continuing = [false, false]
  let head = 0,
    used = 0,
    clock = 0,
    emitAt = 0,
    sparkAt = 0
  const max = 96,
    xyz = new Float32Array(max * 3),
    life = new Float32Array(max),
    kind = new Float32Array(max)
  const velocity = new Float32Array(max * 3),
    lifetime = new Float32Array(max)
  const geo = new T.BufferGeometry()
  const attrs = [
    new T.BufferAttribute(xyz, 3),
    new T.BufferAttribute(life, 1),
    new T.BufferAttribute(kind, 1)
  ]
  for (const [i, n] of ['position', 'life', 'spark'].entries())
    geo.setAttribute(n, attrs[i].setUsage(T.DynamicDrawUsage))
  const mat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { height: { value: 700 }, smokeMap: { value: smoke }, sparkMap: { value: spark } },
    vertexShader: `attribute float life,spark;uniform float height;varying float fade,metal;
    void main(){vec4 p=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*p;
      fade=life;metal=spark;float size=mix(.24+.95*(1.-life),.07,step(.9,spark));
      gl_PointSize=clamp(height*projectionMatrix[1][1]*size/max(1.,-2.*p.z),1.,96.);}`,
    fragmentShader: `uniform sampler2D smokeMap,sparkMap;varying float fade,metal;void main(){float r=length(gl_PointCoord-.5)*2.;
      float opacity=(1.-smoothstep(.06,1.,r))*fade*mix(.21,1.,step(.9,metal));opacity*=metal>.9?texture2D(sparkMap,gl_PointCoord).a:texture2D(smokeMap,gl_PointCoord).a;if(opacity<.003)discard;
      gl_FragColor=vec4(mix(mix(vec3(.22,.25,.28),vec3(.32,.23,.15),step(.25,metal)),vec3(4.2,1.4,.28),step(.9,metal)),opacity);}`
  })
  const particles = new T.Points(geo, mat)
  particles.frustumCulled = false
  scene.add(particles)
  let particle = 0,
    alive = false
  const here = new T.Vector3()
  function emit(x: number, y: number, z: number, metal: boolean, dust = false) {
    const i = particle++ % max,
      o = i * 3,
      scatter = metal ? 4 : 0.35
    xyz.set([x, y + 0.05, z], o)
    velocity.set(
      [
        (Math.random() - 0.5) * scatter,
        metal ? 1 + Math.random() * 1.8 : 0.65,
        (Math.random() - 0.5) * scatter
      ],
      o
    )
    life[i] = 1
    kind[i] = metal ? 1 : dust ? 0.5 : 0
    lifetime[i] = metal ? 0.17 + Math.random() * 0.16 : 0.64 + Math.random() * 0.3
    alive = true
  }
  // Record the contact in its actual physics step, even if several steps precede one render.
  const flash = new T.PointLight(0xff9d43, 0, 4.2, 2)
  flash.layers.enable(1)
  particles.layers.enable(1)
  scene.add(flash)
  let source: Vehicle | undefined
  function strike(e: { body: Body; contact: ContactEquation }) {
    if (!source) return
    const c = e.contact,
      first = c.bi === source.body
    if (
      !metalSurfaces.has((first ? c.sj : c.si) as Box) &&
      !['chassis', 'fixture'].includes(e.body.material?.name ?? '')
    )
      return
    const power = Math.abs(c.getImpactVelocityAlongNormal())
    if (power < 3 || clock < sparkAt) return
    const arm = first ? c.ri : c.rj,
      p = source.body.position
    sparkAt = clock + 0.055
    flash.position.set(p.x + arm.x, p.y + arm.y, p.z + arm.z)
    flash.intensity = Math.min(35, power * 1.6)
    for (let i = 0; i < Math.min(16, 3 + power * 0.65); i++)
      emit(flash.position.x, flash.position.y, flash.position.z, true)
  }
  function mark(a: T.Vector3, b: T.Vector3) {
    const length = Math.hypot(b.x - a.x, b.z - a.z)
    if (length < 0.12 || length > 6) return
    const dx = ((b.z - a.z) * 0.092) / length,
      dz = ((a.x - b.x) * 0.092) / length
    const p = (n: T.Vector3, side: number) => [n.x + side * dx, n.y + 0.025, n.z + side * dz]
    const o = head * 18
    vertices.set([...p(a, 1), ...p(a, -1), ...p(b, -1), ...p(a, 1), ...p(b, -1), ...p(b, 1)], o)
    positions.addUpdateRange(o, 18)
    positions.needsUpdate = true
    head = (head + 1) % count
    used = Math.min(used + 1, count)
    trail.setDrawRange(0, used * 6)
  }
  function reset() {
    continuing.fill(false)
    life.fill(0)
    alive = false
    particles.visible = false
    used = head = 0
    trail.setDrawRange(0, 0)
  }
  reset()
  return {
    reset,
    resize(height: number) {
      mat.uniforms.height.value = height
    },
    update(v: Vehicle, dt: number) {
      if (source !== v) {
        source?.body.removeEventListener('collide', strike)
        source = v
        v.body.addEventListener('collide', strike)
      }
      flash.intensity *= Math.exp(-dt * 27)
      clock += dt
      if (clock >= emitAt) {
        emitAt = clock + 0.035
        const road = racingCourse.at(v.progress)
        for (let i = 0; i < 2; i++) {
          const w = v.controller.wheelInfos[i + 2],
            slip = tireSlip(v, i + 2)
          const hit = w.raycastResult.hitPointWorld
          const shoulder =
            Math.abs((hit.x - road.x) * road.fz + (hit.z + road.z) * road.fx) > road.width * 0.5
          if (w.isInContact && v.speed > 8 && shoulder) emit(hit.x, hit.y, hit.z, false, true)
          if (slip < 0.16) {
            continuing[i] = false
            continue
          }
          const p = w.raycastResult.hitPointWorld
          here.set(p.x, p.y, p.z)
          if (continuing[i]) mark(last[i], here)
          last[i].copy(here)
          continuing[i] = true
          if (slip > 0.37) emit(p.x, p.y, p.z, false)
        }
        const c = metalContact(v)
        if (c && c.speed > 6 && clock >= sparkAt && (c.impact > 1 || c.speed > 14)) {
          sparkAt = clock + 0.065
          for (let i = 0; i < 4; i++) emit(c.x, c.y, c.z, true)
        }
      }
      particles.visible = alive
      if (!alive) return
      alive = false
      for (let i = 0; i < max; i++) {
        if (life[i] <= 0) continue
        life[i] = Math.max(0, life[i] - dt / lifetime[i])
        alive ||= life[i] > 0
        const o = i * 3
        if (kind[i] === 1) velocity[o + 1] -= 9.8 * dt
        for (let k = 0; k < 3; k++) xyz[o + k] += velocity[o + k] * dt
      }
      for (const attr of attrs) attr.needsUpdate = true
    },
    dispose() {
      source?.body.removeEventListener('collide', strike)
      flash.removeFromParent()
      flash.dispose()
      particles.removeFromParent()
      rubber.removeFromParent()
      geo.dispose()
      trail.dispose()
      mat.dispose()
      rubber.material.dispose()
    }
  }
}
