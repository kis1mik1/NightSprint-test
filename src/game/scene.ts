import { portalWidth } from './race-objects/portal-colliders.mjs'
import { trafficArt } from './traffic-art'
import { edgeArt } from './track-edge-art'
import { buildStartStage } from './race-objects/start-stage'
import gridSlots from './race-objects/grid.json'
import { buildSites } from './race-objects/placement'
import { createExhaust } from './race-objects/nitro'
import { obstacles } from './worksites'
import sites from './race-objects/worksites.json'
import * as T from 'three'
import { opponents, type Sprint } from './opponents'
import { racingCourse as route, survey } from './track'
import { loadCoastal } from './coastal.mjs'
import { loadCar, disposeArt, contactShadow, type ModelCache } from './car-art'
import { worldArt, importSet, instanceArt } from './world-art'
import { tireEffects } from './tire-effects'
import { nightAssets } from './night-assets'
import { settings } from '../settings'
import { finishHarbour } from './finish-harbour'
import { finishStage } from './finish-stage'
import { finishRollSeconds } from './race'
import { nightRenderer } from './night-render'
import { cars, type Selection } from '../../shared/catalog'

export async function createScene(
  canvas: HTMLCanvasElement,
  selection: Selection,
  grid = false,
  cancel?: AbortSignal
) {
  const manifest = await worldArt(),
    renderer = nightRenderer(canvas)
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(61, 1, 0.12, 2400)
  const cleanup: Array<() => void> = []
  function dispose() {
    for (const release of cleanup.splice(0).reverse()) release()
    scene.traverse((object) => {
      if (object instanceof T.InstancedMesh) object.dispose()
    })
    disposeArt(scene)
    renderer.dispose()
  }
  try {
    const look = await nightAssets()
    cleanup.push(() => look.dispose())
    scene.add(look.root)
    cancel?.throwIfAborted()
    const start = route.at(0),
      coast = await loadCoastal({
        scene,
        look,
        renderer: renderer.gl,
        baseURL: new URL('assets/coastal-sprint/', document.baseURI)
      })
    cleanup.push(() => coast.dispose())
    cancel?.throwIfAborted()
    scene.add(edgeArt())
    renderer.gl.toneMappingExposure = 0.98
    const roadObject = coast.root.getObjectByName('ApprovedRoad') as T.Mesh
    // Extend only outside the survey. The finish stays at the final surveyed station.
    for (const [a, b] of [
      [survey.rows[0], survey.rows[1]],
      [survey.rows.at(-2)!, survey.rows.at(-1)!]
    ]) {
      if (grid && a[0] < 0) {
        const size = start.width / 2
        const x = start.x - 55 * start.fx,
          z = -start.z + 55 * start.fz
        const geometry = new T.BufferGeometry()
        geometry.setAttribute(
          'position',
          new T.Float32BufferAttribute(
            [
              x - size * start.fz,
              start.y,
              z - size * start.fx,
              x + size * start.fz,
              start.y,
              z + size * start.fx,
              ...b.slice(6, 12)
            ],
            3
          )
        )
        geometry.setAttribute(
          'uv',
          new T.Float32BufferAttribute([0, -55 / 6, start.width / 6, -55 / 6, 0, 0, start.width / 6, 0], 2)
        )
        geometry.setIndex([0, 3, 2, 0, 1, 3])
        geometry.computeVertexNormals()
        const extended = new T.Mesh(geometry, roadObject.material)
        extended.receiveShadow = true
        coast.addRoadApron(extended)
        continue
      }
      const geometry = new T.BufferGeometry()
      geometry.setAttribute(
        'position',
        new T.Float32BufferAttribute([...a.slice(6, 12), ...b.slice(6, 12)], 3)
      )
      geometry.setAttribute(
        'uv',
        new T.Float32BufferAttribute([0, a[0] / 6, a[5] / 6, a[0] / 6, 0, b[0] / 6, b[5] / 6, b[0] / 6], 2)
      )
      geometry.setIndex([0, 3, 2, 0, 1, 3])
      geometry.computeVertexNormals()
      const apron = new T.Mesh(geometry, roadObject.material)
      apron.receiveShadow = true
      coast.addRoadApron(apron)
    }
    const harbour = await finishHarbour()
    harbour.update(0, 0)
    scene.add(harbour.root)
    const startStage = grid ? await buildStartStage(new URL('assets/', document.baseURI)) : undefined
    if (startStage) {
      const street = startStage
      street.position.set(start.x, start.y, -start.z)
      street.rotation.y = -Math.atan2(start.fx, start.fz)
      const paint = new T.MeshStandardMaterial({
        color: 0xb8b8a8,
        roughness: 0.91,
        transparent: true,
        opacity: 0.65,
        depthWrite: false
      })
      const stripe = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
      for (const slot of gridSlots) {
        for (const [offset, ds, width, length] of [
          [0, 2.38, 2.8, 0.1],
          [-1.35, 1.94, 0.09, 0.8],
          [1.35, 1.94, 0.09, 0.8]
        ]) {
          const line = new T.Mesh(stripe, paint)
          line.position.set(slot.right + offset, 0.025, -slot.station - ds)
          line.scale.set(width, 1, length)
          street.add(line)
        }
      }
      scene.add(street)
    }
    const cache: ModelCache | undefined = grid ? new Map() : undefined
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    let art: Awaited<ReturnType<typeof loadCar>>, signal: T.MeshStandardMaterial | undefined
    {
      const identity = { scale: 1, yaw: 0, position: [0, 0, 0] as [number, number, number] }
      const gantries = [start, route.at(route.length)].map((p) => ({
        position: [p.x, p.y, -p.z],
        yawRadians: -Math.atan2(p.fx, p.fz),
        width: p.width
      }))
      const gantry = await importSet(scene, { ...identity, file: manifest.gantry })
      if (gantry) {
        gantry.traverse((o) => {
          if (o instanceof T.Mesh && o.material.name === 'StartLensRed') signal = o.material
        })
        const matrices = gantries.map((p, i) => {
          const pose = new T.Object3D()
          pose.position.fromArray(p.position)
          pose.rotation.y = p.yawRadians
          pose.scale.x =
            portalWidth(p.width, i === 0) / new T.Box3().setFromObject(gantry).getSize(new T.Vector3()).x
          pose.updateMatrix()
          return pose.matrix
        })
        scene.add(instanceArt(gantry, matrices))
      }
      art = await loadCar(selection, false, undefined, cache)
    }

    const car = new T.Group()
    car.add(art.root)
    art.root.position.y = -0.57
    scene.add(car)
    const underbody = contactShadow(2.45, 4.85)
    scene.add(underbody)
    const shadowUp = new T.Vector3(),
      worldUp = new T.Vector3(0, 1, 0),
      shadowYaw = new T.Quaternion()
    function groundShadow(x: number, z: number, y: number, heading: number, s: number, shadow = underbody) {
      const road = route.at(s),
        ahead = route.at(s + 1)
      const rise = (ahead.y - road.y) / Math.max(0.001, Math.hypot(ahead.x - road.x, ahead.z - road.z))
      shadowUp.set(-road.fx * rise, 1, road.fz * rise).normalize()
      shadow.position.set(x, road.y + 0.044, -z)
      shadow.quaternion
        .setFromUnitVectors(worldUp, shadowUp)
        .multiply(shadowYaw.setFromAxisAngle(worldUp, -heading))
      shadow.material.opacity = 0.58 * (1 - T.MathUtils.smoothstep(y - road.y, 0.65, 1.35))
    }
    function roadFinish(root: T.Object3D) {
      root.traverse((o) => {
        if (!(o instanceof T.Mesh)) return
        for (const m of ([] as T.MeshStandardMaterial[]).concat(o.material)) {
          // The opaque body and tyres already cast the shadow of enclosed brakes, seats and trim.
          o.castShadow = /paint|tyre|tireside|tiretread|aero|plastic_black/i.test(m.name)
          const paint = /^paint(?:$| [12] )/i.test(m.name),
            glass = /^glass$/i.test(m.name)
          if (paint || glass) {
            m.envMap = look.environment
            m.envMapIntensity = paint ? 0.18 : 0.22
            m.roughness = glass ? 0.11 : Math.max(0.23, Math.min(0.32, m.roughness))
          }
          // Only the silhouettes and lamps need to appear in the small planar probe.
          if (paint || /redlens|headlight|emission_white/i.test(m.name)) o.layers.enable(1)
        }
      })
    }
    roadFinish(art.root)
    const finishSet = grid ? finishStage(art.root, look.environment, look.roughness) : undefined
    if (finishSet) cleanup.push(() => finishSet.dispose())
    if (finishSet) {
      finishSet.pose(canvas.clientWidth, canvas.clientHeight, 0, true)
      await renderer.gl.compileAsync(finishSet.scene, finishSet.camera)
      renderer.draw(finishSet.scene, finishSet.camera)
    }
    const tailSpill = new T.PointLight(0xff2914, 0, 6, 2)
    tailSpill.position.set(0, -0.31, 2.77)
    car.add(tailSpill)
    const headlamps: T.SpotLight[] = []
    for (const side of [-1, 1]) {
      // A broad low beam keeps facade details visible at bumper distance.
      // The intensity/decay pair preserves illuminance at 25 m on the road.
      const lamp = new T.SpotLight(0xf3f4ed, 760, 98, 0.43, 0.65, 1.54)
      lamp.map = look.beam
      lamp.position.set(side * 0.68, 0.1, -1.7)
      lamp.target.position.set(side * 2.0, -0.72, -31)
      car.add(lamp, lamp.target)
      headlamps.push(lamp)
    }
    const base = new URL('assets/roadworks/', document.baseURI)
    const works = grid ? await buildSites(route, sites, base) : undefined
    if (works) scene.add(works.root)
    // Keep the spotlight count constant as each construction zone enters view.
    // Changing the count would recompile the road and every visible car material.
    const siteLamps: { lamp: T.SpotLight; station: number; power: number }[] = []
    works?.root.children.forEach((site, i) => {
      const lights: T.SpotLight[] = []
      site.traverse((o) => {
        if (o instanceof T.SpotLight) lights.push(o)
      })
      for (const lamp of lights) {
        scene.attach(lamp.target)
        scene.attach(lamp)
        siteLamps.push({ lamp, station: sites[i].full, power: lamp.intensity })
      }
    })
    const fittings =
      works?.root.children.flatMap((site, i) => site.children.slice(0, sites[i].objects.length)) ?? []
    const noise = grid
      ? await new T.TextureLoader().loadAsync(new URL('flame-noise.png', base).href)
      : undefined
    if (noise) cleanup.push(() => noise.dispose())
    const exhaust = noise ? createExhaust(selection.car, noise, look.flame) : undefined
    if (exhaust) {
      cleanup.push(() => exhaust.dispose())
      art.root.add(exhaust.root)
    }
    const loadedRivals = grid
      ? await Promise.allSettled(
          opponents.map(async (o) => {
            const model = cars[o.model]
            const art = await loadCar({ car: model.id, paint: model.paints[0].id }, false, o.paint, cache)
            const group = new T.Group()
            art.root.position.y = -0.57
            group.add(art.root)
            scene.add(group)
            roadFinish(art.root)
            const shadow = contactShadow(model.physics.width * 1.15, model.physics.length * 1.09)
            scene.add(shadow)
            const exhaust = createExhaust(model.id, noise!, look.flame)
            cleanup.push(() => exhaust.dispose())
            art.root.add(exhaust.root)
            return { art, group, exhaust, shadow }
          })
        )
      : []

    const rivals = loadedRivals.map((result) => {
      if (result.status === 'rejected') throw result.reason
      return result.value
    })
    const civilians = grid ? await trafficArt(scene) : undefined
    if (civilians) cleanup.push(() => civilians.dispose())
    cache?.clear()
    const moon = new T.DirectionalLight(0xaec6e1, 0.45)
    cleanup.push(() => moon.shadow.dispose())
    moon.castShadow = true
    moon.shadow.mapSize.set(1024, 1024)
    moon.shadow.normalBias = 0.024
    moon.shadow.bias = -0.00015
    Object.assign(moon.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, near: 1, far: 65 })
    moon.shadow.camera.updateProjectionMatrix()
    scene.add(moon, moon.target)
    roadObject.receiveShadow = true
    const sunOffset = new T.Vector3(-14, 26, 13)
    const lightRight = new T.Vector3(sunOffset.z, 0, -sunOffset.x).normalize()
    const lightUp = new T.Vector3().crossVectors(sunOffset, lightRight).normalize()
    const texel = 28 / moon.shadow.mapSize.x
    function lighting(x: number, z: number, y: number) {
      const anchor = moon.target.position.set(x, y, -z)
      for (const axis of [lightRight, lightUp]) {
        const offset = anchor.dot(axis)
        anchor.addScaledVector(axis, Math.round(offset / texel) * texel - offset)
      }
      moon.position.copy(anchor).add(sunOffset)
    }
    // Compile the district materials during loading, before the race clock starts.
    scene.traverse((o) => {
      if (o instanceof T.Light || o === car) o.layers.enable(1)
    })
    car.traverse((o) => o.layers.enable(1))
    const effects = tireEffects(scene, look.smoke, look.spark)
    cleanup.push(() => effects.dispose())
    // Compile the actual boost programs before the first Shift and upload worksite textures while loading.
    const flames = exhaust ? [exhaust, ...rivals.map((r) => r.exhaust)] : []
    flames.forEach((f) => f.update(0, 1))
    works?.root.traverse((o) => {
      if (!(o instanceof T.Mesh)) return
      const materials = Array.isArray(o.material) ? o.material : [o.material]
      for (const m of materials)
        for (const value of Object.values(m)) if (value instanceof T.Texture) renderer.gl.initTexture(value)
    })
    if (noise) renderer.gl.initTexture(noise)
    cancel?.throwIfAborted()
    await coast.warm(camera)
    cancel?.throwIfAborted()
    civilians?.warm(renderer.gl, camera)
    flames.forEach((f) => f.update(0, 0))
    if (works) {
      // Visit the actual materials, index buffers and shader variants before timing starts.
      camera.aspect = renderer.resize()
      camera.updateProjectionMatrix()
      for (const station of [
        ...sites.map((site) => site.full),
        route.length - 50,
        route.length - 660,
        505,
        545,
        0
      ]) {
        const eye = route.at(station - 19),
          target = route.at(station + 8)
        camera.position.set(eye.x, eye.y + 2, -eye.z)
        camera.lookAt(target.x, target.y + 1, -target.z)
        camera.updateMatrixWorld()
        await new Promise<void>((ready) => requestAnimationFrame(() => ready()))
        harbour.update(station, 0)
        look.update(station)
        coast.update(camera, station, 0)
        renderer.draw(scene, camera)
      }
    }
    let snap = true,
      lastSignal = -1
    const rotation = new T.Quaternion(),
      direction = new T.Vector3()
    let chaseYaw = 0,
      boom = 0,
      chaseHeight = 0
    let previousSpeed = 0,
      previousGear = 1,
      surge = 0,
      shiftKick = 0
    const eye = new T.Vector3(),
      target = new T.Vector3()
    function resize() {
      camera.aspect = renderer.resize()
      effects.resize(canvas.height)
      camera.updateProjectionMatrix()
    }
    const observer = new ResizeObserver(resize)
    cleanup.push(() => observer.disconnect())
    observer.observe(canvas)
    resize()
    let showcaseStart: number | undefined
    const tagPoint = new T.Vector3()
    return {
      labelBounds() {
        const w = canvas.clientWidth,
          h = canvas.clientHeight
        return [car, ...rivals.map((r) => r.group)].map((group, i) => {
          const spec = i
            ? cars[opponents[i - 1].model].physics
            : cars.find((m) => m.id === selection.car)!.physics
          let left = Infinity,
            top = Infinity,
            right = -Infinity,
            bottom = -Infinity
          for (const x of [-0.5, 0.5])
            for (const z of [-0.5, 0.5])
              for (const y of [0, spec.height]) {
                tagPoint
                  .set(x * spec.width, y - 0.57, z * spec.length)
                  .applyMatrix4(group.matrixWorld)
                  .project(camera)
                if (tagPoint.z <= 0 || tagPoint.z >= 1) continue
                const px = ((1 + tagPoint.x) * w) / 2,
                  py = ((1 - tagPoint.y) * h) / 2
                left = Math.min(left, px)
                right = Math.max(right, px)
                top = Math.min(top, py)
                bottom = Math.max(bottom, py)
              }
          tagPoint
            .set(0, spec.height - 0.57, 0)
            .applyMatrix4(group.matrixWorld)
            .project(camera)
          return { left, right, top, bottom, x: ((1 + tagPoint.x) * w) / 2, id: i }
        })
      },
      reset() {
        snap = true
        effects.reset()
      },
      showcase(t: number, moving = false) {
        if (moving) showcaseStart ??= t
        else showcaseStart = undefined
        const time = (t - (showcaseStart ?? t)) % 18
        const station = moving ? 540 + time * 8 : 568
        canvas.style.setProperty('--shot-fade', moving ? String(Math.min(1, time * 2, (18 - time) * 2)) : '1')
        const start = route.at(station)
        const heading = Math.atan2(start.fx, start.fz)
        const { fx, fz } = start
        car.position.set(start.x, start.y + 0.57, -start.z)
        car.rotation.set(Math.atan2(route.at(station + 2).y - start.y, 2), -heading, 0, 'YXZ')
        art.roll(moving ? station : 0)
        groundShadow(start.x, start.z, start.y + 0.57, heading, station)
        lighting(start.x, start.z, start.y)
        camera.fov = moving ? 49 : 43
        camera.updateProjectionMatrix()
        const forward = 3.8 + 0.4 * Math.sin(t / 7),
          side = -5.85
        camera.position.set(
          start.x + forward * fx + side * fz,
          start.y + 1.25 + 0.13 * Math.cos(t / 5),
          -start.z - forward * fz + side * fx
        )
        const dx = start.x - camera.position.x,
          dz = -start.z - camera.position.z,
          d = Math.hypot(dx, dz)
        camera.lookAt(start.x + (2.35 * dz) / d, start.y + 0.72, -start.z - (2.35 * dx) / d)
        look.update(station)
        coast.update(camera, station, t)
        renderer.draw(scene, camera)
      },
      render(r: Sprint, dt: number, alpha: number) {
        const finishTime = r.secondsAfterFinish
        if (finishSet && finishTime >= finishRollSeconds) {
          finishSet.pose(
            canvas.clientWidth,
            canvas.clientHeight,
            finishTime - finishRollSeconds,
            reduced.matches
          )
          renderer.draw(finishSet.scene, finishSet.camera)
          return
        }
        const { body } = r.vehicle
        const t = alpha
        car.position
          .set(body.previousPosition.x, body.previousPosition.y, body.previousPosition.z)
          .lerp(body.position, t)
        car.quaternion.copy(body.previousQuaternion).slerp(rotation.copy(body.quaternion), t)
        art.pose(r.vehicle, t)
        const braking = r.vehicle.controller.wheelInfos.some((w) => w.brake > 0)
        const boost = r.vehicle.boost * (reduced.matches ? 0.5 : 1)
        tailSpill.color.setRGB(1 - 0.69 * boost, 0.052 + 0.3 * boost, 0.018 + 0.982 * boost)
        tailSpill.intensity = (braking ? 3.5 : 0.65) + boost * 13
        coast.updateFixtures(r.vehicle.sections.fallen)
        harbour.update(r.progress, r.elapsed + finishTime)
        civilians?.render(r.traffic, car.position, t)
        if (startStage)
          startStage.children.forEach((o) => {
            if (o instanceof T.RectAreaLight)
              o.intensity = r.progress < 120 ? (o.color.b > o.color.r ? 7.8 : 11.5) : 0
          })
        exhaust?.update(r.elapsed, r.vehicle.boost, reduced.matches)
        if (works)
          works.root.children.forEach((g, i) => {
            g.visible = Math.abs(sites[i].start - r.progress) < 750
          })
        for (const { lamp, station, power } of siteLamps)
          lamp.intensity = Math.abs(station - r.progress) < 200 ? power : 0
        fittings.forEach((f, i) => {
          const b = r.sites.bodies[i]
          if (!b.world || (!b.mass && obstacles[i].asset !== 'arrow-board')) return
          f.quaternion.copy(b.quaternion)
          f.position
            .set(0, -obstacles[i].height / 2, 0)
            .applyQuaternion(f.quaternion)
            .add(b.position)
        })
        rivals.forEach(({ art, group, exhaust, shadow }, i) => {
          const v = r.drivers[i].race.vehicle,
            b = v.body
          group.visible = car.position.distanceToSquared(b.position) < 550 * 550
          shadow.visible = group.visible && car.position.distanceToSquared(b.position) < 110 * 110
          if (!group.visible) return
          group.position
            .set(b.previousPosition.x, b.previousPosition.y, b.previousPosition.z)
            .lerp(b.position, t)
          group.quaternion.copy(b.previousQuaternion).slerp(rotation.copy(b.quaternion), t)
          if (shadow.visible)
            groundShadow(group.position.x, -group.position.z, group.position.y, v.heading, v.progress, shadow)
          art.pose(v, t)
          exhaust.update(r.elapsed, v.boost, reduced.matches)
        })
        const aheadCar = r.drivers.some(
          ({ race: b }) =>
            b.progress > r.progress && b.progress - r.progress < 16 && Math.hypot(b.x - r.x, b.z - r.z) < 18
        )
        for (const lamp of headlamps)
          lamp.intensity =
            r.readyIn > 0 ? 11 : T.MathUtils.damp(lamp.intensity, aheadCar ? 345 : 940, 6, Math.min(dt, 0.1))
        const phase = r.readyIn > 0 ? Math.ceil(r.readyIn) : 0
        if (signal && phase !== lastSignal) {
          signal.emissive.set(phase ? 0xff1525 : 0x21ff9d)
          signal.emissiveIntensity = phase ? 2.4 - 0.35 * phase : 2.4
          lastSignal = phase
        }
        const x = car.position.x,
          z = -car.position.z
        lighting(x, z, car.position.y)
        direction.set(0, 0, -1).applyQuaternion(car.quaternion)
        look.headlight.origin.value.set(car.position.x, car.position.z)
        look.headlight.heading.value.set(direction.x, direction.z).normalize()
        look.headlight.gain.value = headlamps[0].visible ? Math.min(1, headlamps[0].intensity / 940) : 0
        const yaw = Math.atan2(direction.x, -direction.z)
        groundShadow(x, z, car.position.y, yaw, r.progress)
        const pathYaw = Math.atan2(body.velocity.x, -body.velocity.z)
        const wrapped = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
        const drift = T.MathUtils.smoothstep(Math.abs(r.vehicle.slipDegrees), 5, 25)
        const desired = yaw + (r.vehicle.signedSpeed > 5 ? (0.28 + 0.26 * drift) * wrapped(pathYaw - yaw) : 0)
        chaseYaw = snap ? desired : chaseYaw + wrapped(desired - chaseYaw) * (1 - Math.exp(-dt * 9))
        const intro = T.MathUtils.smoothstep(r.readyIn, 0.3, 3)
        const closing = reduced.matches ? 0 : 0.26 * (1 - Math.exp(-finishTime * 0.85))
        const cameraYaw = chaseYaw - intro * 0.3 + closing * 0.98
        const sx = Math.sin(cameraYaw),
          cz = Math.cos(cameraYaw)
        const speed = r.vehicle.speed
        const pace = T.MathUtils.smoothstep(speed, 0, 85)
        const acceleration = snap || dt <= 0 ? 0 : T.MathUtils.clamp((speed - previousSpeed) / dt, -13, 10)
        surge = snap ? 0 : T.MathUtils.damp(surge, acceleration * 0.036, 4, dt)
        if (!snap && !r.vehicle.engine.spec.continuous && previousGear !== r.vehicle.engine.gear)
          shiftKick = 0.065
        shiftKick = snap ? 0 : shiftKick * Math.exp(-dt * 9)
        previousGear = r.vehicle.engine.gear
        previousSpeed = speed
        const fov = 60 + 4 * r.vehicle.boost + 21 * pace + surge * 1.1 - 5 * intro - 5 * closing
        camera.fov = T.MathUtils.damp(camera.fov, fov, 3, Math.min(dt, 0.1))
        camera.updateProjectionMatrix()
        const impact = r.vehicle.impactMotion
        const distance = 5.15 + intro * 4 + pace * 1.05 + surge + shiftKick + impact.z * 0.28
        const desiredX = x - sx * distance,
          desiredZ = z - cz * distance
        const behind = route.locate(desiredX, desiredZ, car.position.y - 0.57, r.progress)
        let eyeX = desiredX,
          eyeZ = desiredZ
        if (behind.dist > behind.width / 2 + 0.5) {
          // Keep the eye on the roadway when the car stops against the rail.
          // Pulling the boom down to zero put the camera inside the rear glass.
          const center = route.at(behind.s)
          const inside = Math.min(1, (behind.width / 2 + 0.25) / Math.max(0.1, behind.dist))
          eyeX = center.x + (desiredX - center.x) * inside
          eyeZ = center.z + (desiredZ - center.z) * inside
        }
        const clearance = Math.hypot(x - eyeX, z - eyeZ)
        const compressed = 1 - T.MathUtils.smoothstep(clearance, 1.8, 4.0)
        boom = snap ? compressed : T.MathUtils.damp(boom, compressed, 9, dt)
        chaseHeight = snap ? car.position.y : T.MathUtils.damp(chaseHeight, car.position.y, 12, dt)
        eye.set(
          eyeX,
          chaseHeight + 1.58 + 0.29 * pace + 1.35 * intro - 0.6 * closing + boom * 2.7 - impact.y * 0.12,
          -eyeZ
        )
        const ahead = route.at(r.progress + 10 + pace * 6)
        const peek = (1 - intro) * (1 - closing) * T.MathUtils.clamp(r.vehicle.signedSpeed / 16, 0, 1) * 0.19
        const lookDistance = (7 + 2 * intro) * (1 - closing) * (1 - boom)
        target.set(
          T.MathUtils.lerp(x + sx * lookDistance, ahead.x, peek),
          T.MathUtils.lerp(car.position.y + 0.38, ahead.y + 1.0, peek),
          T.MathUtils.lerp(-z - cz * lookDistance, -ahead.z, peek)
        )
        camera.position.copy(eye)
        camera.lookAt(target)
        camera.rotateZ(-impact.x * 0.027)
        snap = false
        effects.update(r.vehicle, Math.min(dt, 0.08))
        look.update(r.progress)
        coast.update(camera, r.progress, r.elapsed + finishTime, { quality: settings.quality })
        renderer.draw(scene, camera, speed * (1 - closing))
      },
      dispose
    }
  } catch (error) {
    dispose()
    throw error
  }
}
