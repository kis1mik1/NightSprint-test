import { damagedPole } from './pole-damage.mjs'
import { damagedShelter } from './shelter-damage.mjs'
import * as THREE from 'three'
import { batchSkyline } from './skyline-batches.mjs'
import { batchStreetFurniture } from './static-batches.mjs'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js'
import { Reflector } from 'three/addons/objects/Reflector.js'

export const reviewStations = [577, 3460, 8170, 10355]

function reflectionSurface(material, water, wetness, beam) {
  const probe = new Reflector(new THREE.PlaneGeometry(1, 1), {
    textureWidth: water ? 384 : 512,
    textureHeight: water ? 216 : 288,
    multisample: 0,
    clipBias: 0.001
  })
  const textureMatrix = { value: new THREE.Matrix4() },
    time = { value: 0 }
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      coastalMirror: { value: probe.getRenderTarget().texture },
      coastalProjection: textureMatrix,
      coastalTime: time
    })
    shader.vertexShader =
      'varying vec3 coastWorld;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        '#include <project_vertex>\ncoastWorld=(modelMatrix*vec4(transformed,1.)).xyz;'
      )
    if (wetness)
      Object.assign(shader.uniforms, {
        puddleMap: { value: wetness },
        beamOrigin: beam.origin,
        beamHeading: beam.heading,
        beamGain: beam.gain
      })
    if (!water)
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
      float dampPatch=${wetness ? '1.-smoothstep(.2,.8,texture2D(puddleMap,coastWorld.xz*.052).r)' : 'smoothstep(.22,.71,texture2D(roughnessMap,vRoughnessMapUv*.113+vec2(.29,.71)).g)'};
      roughnessFactor=clamp(roughnessFactor*mix(.48,1.12,dampPatch),.16,.94);`
      )
    shader.fragmentShader =
      (wetness
        ? 'uniform sampler2D puddleMap;uniform vec2 beamOrigin,beamHeading;uniform float beamGain;\n'
        : '') +
      'varying vec3 coastWorld; uniform sampler2D coastalMirror; uniform mat4 coastalProjection; uniform float coastalTime;\n' +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
      vec4 projected=coastalProjection*vec4(coastWorld,1.0);
      vec2 uvMirror=projected.xy/max(.001,projected.w);
      float fresnel=pow(1.0-clamp(normalize(cameraPosition-coastWorld).y,0.,1.),3.);
      ${
        water
          ? `float ripples=sin(coastWorld.x*.82+coastWorld.z*1.14+coastalTime)*.52+sin(coastWorld.x*2.7-coastWorld.z*1.65+coastalTime*1.6)*.3;
      uvMirror+=vec2(.0029*ripples,.012*ripples+.0032*sin(coastWorld.z*4.+coastalTime));
      vec3 reflection=texture2D(coastalMirror,clamp(uvMirror,.002,.998)).rgb;
      outgoingLight=mix(outgoingLight*.54,reflection,(.50+.32*fresnel)*step(.001,projected.w)*smoothstep(0.,.04,min(min(uvMirror.x,uvMirror.y),min(1.-uvMirror.x,1.-uvMirror.y))))+vec3(.002,.008,.012)*(1.+ripples*.42); `
          : `float relief=texture2D(normalMap,vNormalMapUv).g-.5;
      float patches=texture2D(roughnessMap,vRoughnessMapUv*.113+vec2(.29,.71)).g;
      float wet=clamp(.98-.52*roughnessFactor-.34*dampPatch,0.,1.);
      uvMirror+=vec2(relief*.008,relief*(.012+.019*dampPatch));
      vec2 spread=vec2(.002,.006)*(.5+roughnessFactor);
      vec2 uv=clamp(uvMirror,.015,.985);
      vec3 reflection=.36*texture2D(coastalMirror,uv).rgb
        +.16*(texture2D(coastalMirror,uv+spread).rgb+texture2D(coastalMirror,uv-spread).rgb
        +texture2D(coastalMirror,uv+vec2(spread.x,-spread.y)).rgb+texture2D(coastalMirror,uv+vec2(-spread.x,spread.y)).rgb);
      float micro=texture2D(roughnessMap,vRoughnessMapUv).g;
      outgoingLight*=.85+.22*patches;
      outgoingLight+=vec3(.007,.011,.016)*(.40+.84*micro);
      vec2 margin=min(uvMirror,1.-uvMirror);
      float valid=smoothstep(.002,.055,min(margin.x,margin.y))*step(.001,projected.w);
      outgoingLight=mix(outgoingLight,reflection,(.26+.27*(1.-dampPatch))*wet*fresnel*valid);
      ${
        wetness
          ? `vec2 delta=coastWorld.xz-beamOrigin;
        float ahead=dot(delta,beamHeading),side=dot(delta,vec2(-beamHeading.y,beamHeading.x));
        float width=1.1+.16*max(0.,ahead);
        vec2 lateral=(vec2(side)+vec2(-.8,.8))/width;
        vec2 pools=exp(-lateral*lateral);
        float reach=smoothstep(1.8,5.,ahead)*(1.-smoothstep(8.,56.,ahead));
        outgoingLight+=vec3(.13,.145,.145)*(pools.x+pools.y)*reach*(.28+.72*micro)*beamGain;`
          : ''
      }`
      }
      #include <opaque_fragment>`
      )
  }
  material.customProgramCacheKey = () => (water ? 'coastal-water-1' : 'coastal-road-1')
  return { probe, textureMatrix, time }
}

function shopLighting(material, window) {
  material.onBeforeCompile = (shader) => {
    // Sample the same street lighting palette on batched and instanced facades.
    shader.vertexShader =
      'attribute vec3 roomPosition; varying vec3 roomP; varying float blockTone;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        `#include <project_vertex>
    roomP=roomPosition;
    vec4 shop=vec4(transformed,1.);
    #ifdef USE_INSTANCING
      shop=instanceMatrix*shop;
    #endif
    vec2 street=(modelMatrix*shop).xz;
    blockTone=.5+.5*sin(dot(street,vec2(.021,.017))+1.4*sin(street.y*.026));`
      )
    shader.fragmentShader =
      'varying vec3 roomP; varying float blockTone;\n' +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        window
          ? `#include <emissivemap_fragment>
    float bay=floor((roomP.x+6.15)/2.46),floorN=floor((roomP.y-4.78)/2.85);
    float style=fract(sin(dot(vec2(bay,floorN),vec2(17.31,73.43)))*38591.38);
    vec2 uv=fract(vec2((roomP.x+6.15)/2.46,(roomP.y-4.78)/2.85));
    float stripe=uv.y*26.;
    float blinds=1.-.45*step(.5,style)*smoothstep(.42,.75,uv.y)*mix(smoothstep(.23,.66,fract(stripe)),.5,smoothstep(.12,.55,fwidth(stripe)));
    float curtain=.32+.68*smoothstep(.04,.31,uv.x)*(1.-smoothstep(.86,1.,uv.x));
    float shade=blinds*curtain*(.49+.51*smoothstep(.21,.82,uv.y))*(.84+.16*cos(uv.x*38.+style));
    float occupied=mix(.28,1.,smoothstep(.15,.55,style+blockTone*.32));
    totalEmissiveRadiance*=occupied*shade*mix(vec3(.63,.91,1.23),vec3(1.13,.91,.72),clamp(.65*style+.55*blockTone,0.,1.));`
          : `#include <emissivemap_fragment>
    float x=mod(roomP.x+1.6,3.3)-1.65;
    float bulb=exp(-abs(x)*(.64+.46*clamp(roomP.y,0.,3.)))*exp(-abs(roomP.y-2.9)*.74);
    totalEmissiveRadiance+=mix(vec3(.022,.20,.25),vec3(.37,.105,.023),smoothstep(.38,.76,blockTone))*bulb*(.36+.52*step(.45,roomP.z));`
      )
  }
  material.customProgramCacheKey = () => (window ? 'window-dressing' : 'shop-bounce')
}
function lightWindows(material) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'varying vec3 facadeP; varying vec3 facadeN;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nfacadeP=position; facadeN=normal;'
      )
    shader.fragmentShader =
      'varying vec3 facadeP; varying vec3 facadeN;\n' +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
    vec2 grid=vec2((abs(facadeN.x)>abs(facadeN.z)?facadeP.z:facadeP.x)/2.75,facadeP.y/3.1);
    vec2 f=fract(grid),cell=floor(grid);
    float random=fract(sin(dot(cell,vec2(13.71,79.43)))*12743.216);
    vec2 aa=max(fwidth(grid),vec2(.014));
    float glow=smoothstep(.15-aa.x,.15+aa.x,f.x)*(1.-smoothstep(.76-aa.x,.76+aa.x,f.x))*smoothstep(.26-aa.y,.26+aa.y,f.y)*(1.-smoothstep(.65-aa.y,.65+aa.y,f.y));
    totalEmissiveRadiance+=glow*step(.49,random)*step(abs(facadeN.y),.4)*mix(vec3(.25,.37,.45),vec3(.71,.43,.20),fract(random*14.));`
      )
  }
  material.customProgramCacheKey = () => 'coastal-windows-1'
}

export async function loadCoastal({ scene, renderer, baseURL, read, look }) {
  const load =
    read ??
    (async (name) => {
      const response = await fetch(new URL(name, baseURL))
      if (!response.ok) throw Error('Failed to load ' + name + ' (' + response.status + ')')
      return response.arrayBuffer()
    })
  const [binary, exr, routeJSON, lampJSON, trafficGLB] = await Promise.all(
    [
      'coastal.glb',
      'lighting/vignaioli_night_2k.exr',
      'route/survey.json',
      'lights.json',
      'port-commuter.glb'
    ].map(load)
  )
  const gltf = await new GLTFLoader().parseAsync(binary, '')
  const root = gltf.scene,
    route = JSON.parse(new TextDecoder().decode(routeJSON)),
    lamps = JSON.parse(new TextDecoder().decode(lampJSON))
  const hdr = new EXRLoader().setDataType(THREE.FloatType).createDataTexture(exr)
  hdr.mapping = THREE.EquirectangularReflectionMapping
  const before = {
    environment: scene.environment,
    environmentIntensity: scene.environmentIntensity,
    background: scene.background,
    fog: scene.fog
  }
  scene.environment = hdr
  scene.environmentIntensity = 0.016
  scene.background = new THREE.Color(0x243b57)
  scene.fog = new THREE.FogExp2(0x243546, 0.00185)
  const rig = new THREE.Group()
  scene.add(root, rig)
  const hemi = new THREE.HemisphereLight(0xa8c6e8, 0x232e3b, 0.21),
    moon = new THREE.DirectionalLight(0x98baf0, 0.17)
  moon.position.set(-56, 43, -38)
  rig.add(hemi, moon)
  // Lighting runs belong to a street or a pier. Both the visible luminaire and
  // its contribution on the road use one colour, including the distant lamps.
  const lampStyles = new Map(
    lamps.map((l) => {
      const station = l[0],
        kind = l[4],
        block = Math.floor(station / 185)
      const pair =
        station < 2248
          ? [
              [0xffb77d, 0x83d7ea],
              [0xffd5a5, 0xa6c8ff],
              [0xf09d88, 0x80cec7]
            ][block % 3]
          : station < 6232
            ? [0xa5c7e7, 0xf5c097]
            : station < 9300
              ? [0xffc387, 0xb7cfe0]
              : [
                  [0x73cdd9, 0xffa87d],
                  [0x9aaef1, 0xf6c289]
                ][block % 2]
      return [l, new THREE.Color(kind === 3 ? 0xffab68 : pair[kind % 2])]
    })
  )
  const lampPool = Array.from({ length: 8 }, () => {
    const p = new THREE.PointLight(0xffcc88, 0, 49, 2)
    rig.add(p)
    return p
  })
  const windTime = { value: 0 }
  // Distant haze follows the horizon. The photographed lower cloud layer drifts
  // with wind and shifts with the observer, proportionally to its elevation.
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(1950, 36, 20),
    new THREE.ShaderMaterial({
      uniforms: {
        seconds: windTime,
        cloudDeck: { value: look?.cloud },
        cloudShape: { value: look?.cloudShape }
      },
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader:
        'varying vec3 dir;void main(){dir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `varying vec3 dir;
      uniform float seconds;
      uniform sampler2D cloudDeck,cloudShape;
      void main(){
        vec3 viewRay=normalize(dir);
        float height=max(0.,viewRay.y);
        float azimuth=atan(viewRay.z,viewRay.x);
        vec2 farUV=vec2(azimuth/6.2831853+.5+seconds*.000035,.5+asin(height)/3.14159265);
        vec3 skyColour=mix(vec3(.027,.043,.068),vec3(.005,.011,.029),smoothstep(.0,.56,height));
        ${
          look
            ? `skyColour=mix(skyColour,texture2D(cloudDeck,farUV).rgb,.22);
        vec2 wind=seconds*vec2(5.5,1.3);
        vec3 cloudRay=normalize(vec3(viewRay.xz+(cameraPosition.xz/32000.+wind/5200.)*height,height));
        vec2 uv=vec2(atan(cloudRay.y,cloudRay.x)/6.2831853+.245,asin(cloudRay.z)/1.5707963);
        vec3 cloud=texture2D(cloudShape,uv).rgb;
        float coverage=cloud.r*smoothstep(.012,.145,height);
        float edge=clamp(.65*cloud.g+.35*cloud.b,0.,1.);
        vec3 cloudColour=mix(vec3(.006,.011,.022),vec3(.081,.102,.136),edge*edge);
        float cityGlow=exp(-height*7.)*(.45+.32*cos(azimuth-.28)+.18*cos(2.*azimuth+.5));
        cloudColour+=cityGlow*vec3(.052,.031,.017);
        skyColour=mix(skyColour,cloudColour,coverage);`
            : 'float coverage=0.;'
        }
        float moon=max(0.,dot(viewRay,normalize(vec3(.69,.26,-.67))));
        skyColour+=(1.-.94*coverage)*(vec3(.56,.64,.76)*smoothstep(.999976,.999995,moon)+vec3(.047,.06,.085)*pow(moon,320.));
        float haze=exp(-abs(viewRay.y-.015)*24.);
        skyColour=mix(skyColour,vec3(.048,.059,.075),.50*haze);
        float hills=.014+.009*sin(3.*azimuth)+.009*sin(8.*azimuth+.8)+.004*sin(21.*azimuth);
        skyColour=mix(vec3(.017,.026,.041),skyColour,smoothstep(hills-.004,hills+.003,viewRay.y));
        gl_FragColor=vec4(skyColour,1.);
        #include <colorspace_fragment>
      }`
    })
  )
  sky.renderOrder = 100
  rig.add(sky)
  const chunks = root.children.filter((ch) => ch.userData.station !== undefined)
  const facadeMaterials = new Set(),
    buildingParts = []
  for (const chunk of chunks)
    for (const part of chunk.children) {
      if (!/^building\d+_/.test(part.name)) continue
      buildingParts.push({ chunk, part })
      part.traverse((n) => {
        if (!n.isMesh) return
        n.userData.architecture = true
        facadeMaterials.add(n.material)
      })
    }
  // Key the practicals to the sign on each shop, so its reflection and local light have the same colour.
  const shopEmitters = [],
    shopMaterials = new Map(),
    instancePose = new THREE.Matrix4(),
    signPoint = new THREE.Vector3()
  const shopColours = [0x56d9cf, 0xffac71, 0x78b2ff, 0xfb8375, 0xb6d8a6]
  root.updateMatrixWorld(true)
  for (const chunk of chunks)
    for (const shop of chunk.children) {
      const type = /^Storefront(\d+)/.exec(shop.name)
      if (!type) continue
      const colour = shopColours[Number(type[1]) % shopColours.length]
      shop.traverse((n) => {
        if (!n.isInstancedMesh || n.material.name !== 'Sign_letters') return
        if (!shopMaterials.has(colour)) {
          const sign = n.material.clone()
          sign.emissive.setHex(colour)
          sign.emissiveIntensity = 2.3
          shopMaterials.set(colour, sign)
        }
        n.material = shopMaterials.get(colour)
        n.layers.enable(1)
        n.geometry.computeBoundingBox()
        for (let i = 0; i < n.count; i++) {
          n.getMatrixAt(i, instancePose)
          n.geometry.boundingBox.getCenter(signPoint)
          signPoint.z -= 0.8
          signPoint.applyMatrix4(instancePose).applyMatrix4(n.matrixWorld)
          shopEmitters.push({
            x: signPoint.x,
            y: signPoint.y,
            z: signPoint.z,
            colour,
            cell: chunk.userData.station
          })
        }
      })
    }
  const skins = new Set(),
    surfaceMeshes = [],
    mirrors = {}
  const mirrorMaterial =
    /body|glass|glaz|plaster|masonry|lit_window|practical|forest_floor|foliage|leaves|schist|container_|harbour_crane|concrete|banner|stone_wall/i
  root.traverse((n) => {
    if (!n.isMesh) return
    if (mirrorMaterial.test(n.material.name)) n.layers.enable(1)
    const m = n.material
    if (m.name === 'Wet_Asphalt' || m.name === 'Bay_water') surfaceMeshes.push(n)
    if (m.name.startsWith('Lit_window_') || m.name === 'Shop_plaster' || m.name === 'Oak')
      n.geometry.setAttribute('roomPosition', n.geometry.attributes.position)
    if (skins.has(m)) return
    skins.add(m)
    for (const t of ['map', 'normalMap', 'roughnessMap'])
      if (m[t]) m[t].anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
    if (m.name === 'Wet_Asphalt') {
      if (look) {
        for (const [key, map] of [
          ['map', look.albedo],
          ['normalMap', look.normal],
          ['roughnessMap', look.roughness]
        ]) {
          const old = m[key]
          if (old) {
            map.repeat.copy(old.repeat)
            map.offset.copy(old.offset)
            old.dispose()
          }
          m[key] = map
        }
        m.color.set(0xa6abb1)
      }
      m.envMap = hdr
      m.envMapIntensity = 0.01
      m.color.multiplyScalar(0.77)
      m.normalScale.set(0.43, 0.43)
      mirrors.road = reflectionSurface(m, false, look?.wetness, look?.headlight)
    }
    if (/leaves|grassleaf/i.test(m.name)) {
      // Displacement in world metres keeps separately scaled instances in the same gust.
      m.onBeforeCompile = (shader) => {
        shader.uniforms.seconds = windTime
        shader.vertexShader =
          'uniform float seconds;\n' +
          shader.vertexShader.replace(
            '#include <project_vertex>',
            `#include <project_vertex>
          vec4 bent=vec4(transformed,1.);
          #ifdef USE_INSTANCING
            bent=instanceMatrix*bent;
          #endif
          vec3 point=(modelMatrix*bent).xyz;
          float gust=sin(seconds*1.35+dot(point.xz,vec2(.16,.09)))+.35*sin(seconds*2.7+point.y*.94);
          mvPosition.xyz+=mat3(viewMatrix)*vec3(.042*gust,.006*gust,.018*gust);
          gl_Position=projectionMatrix*mvPosition;`
          )
      }
      m.customProgramCacheKey = () => 'coastal-leaf-wind'
    }
    if (m.name === 'Bay_water') {
      m.color.setRGB(0.012, 0.035, 0.051)
      m.metalness = 0.22
      mirrors.water = reflectionSurface(m, true)
    }
    if (/glass_block|block.*glass|hotel_glass|ap_glass|sky.*glass|skyevo|skyscrapperpoly/i.test(m.name))
      lightWindows(m)
    if (m.name.startsWith('Lit_window_')) shopLighting(m, true)
    if (m.name === 'Shop_plaster' || m.name === 'Oak') shopLighting(m, false)
    if (facadeMaterials.has(m) && !/window|glass|practical/i.test(m.name)) {
      m.color.multiplyScalar(0.49)
      m.emissiveIntensity *= 0.48
    }
    if (/^(Shop_plaster|Paving|Masonry_brick|Oak|Civil_concrete|Ivory_enamel|Dark_stone_trim)$/.test(m.name))
      m.color.multiplyScalar(0.49)
    if (m.name === 'Warm_practical' || m.name === 'Cool_practical') m.emissiveIntensity = 1.65
  })
  for (const m of skins) {
    if (
      m.transparent ||
      /Wet_Asphalt|Bay_water|Centreline|marking|Forest_floor|Gravel_shoulder|Paving|Civil_concrete|Fractured_schist/i.test(
        m.name
      )
    )
      continue
    const beforeCompile = m.onBeforeCompile.bind(m),
      cacheKey = m.customProgramCacheKey()
    const fade = facadeMaterials.has(m) ? '730.,940.' : '440.,555.'
    m.onBeforeCompile = (shader, context) => {
      beforeCompile(shader, context)
      shader.vertexShader =
        'varying float coastalDepth;\n' +
        shader.vertexShader.replace(
          '#include <project_vertex>',
          '#include <project_vertex>\ncoastalDepth=length(mvPosition.xyz);'
        )
      shader.fragmentShader =
        'varying float coastalDepth;\n' +
        shader.fragmentShader.replace(
          '#include <dithering_fragment>',
          'float coverage=1.-smoothstep(' +
            fade +
            ',coastalDepth); float threshold=fract(52.9829189*fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715)))); if(coverage<=threshold) discard;\n#include <dithering_fragment>'
        )
    }
    m.customProgramCacheKey = () => cacheKey + '-coastal-distance-' + fade
  }
  const fixtures = new Map(),
    moving = new Map(),
    dark = new Set()
  for (const chunk of chunks)
    for (const part of chunk.children) {
      if (!/^(BoulevardLamp|ExpressLamp|Yard_flood|busstop)_/.test(part.name)) continue
      const meshes = []
      part.traverse((n) => {
        if (n.isInstancedMesh) {
          n.userData.breakable = true
          meshes.push(n)
        }
      })
      fixtures.set(part.name, meshes)
    }
  const mat = new THREE.Matrix4(),
    motion = new THREE.Matrix4(),
    rotation = new THREE.Quaternion(),
    unit = new THREE.Vector3(1, 1, 1)
  function updateFixtures(fallen) {
    for (const f of fallen) {
      let items = moving.get(f)
      if (!items) {
        items = (fixtures.get(f.node) ?? []).map((mesh) => {
          mesh.getMatrixAt(f.index, mat)
          const local = mat.clone()
          const damage =
            f.kind === 'shelter'
              ? damagedShelter(mesh, local, f, root)
              : mesh.material.name === 'Warm_practical'
                ? undefined
                : damagedPole(mesh, local, f, root)
          return {
            mesh,
            local,
            parent: mesh.matrixWorld.clone(),
            inverse: mesh.matrixWorld.clone().invert(),
            damage
          }
        })
        moving.set(f, items)
        if (f.kind === 'lamp') {
          for (let i = 0; i < lamps.length; i++) {
            const l = lamps[i]
            if (Math.hypot(l[1] - f.rest.x, l[3] - f.rest.z) > 7 || Math.abs(l[2] - f.rest.y) > 12) continue
            dark.add(l)
            bulbs.attributes.color.setXYZ(i, 0, 0, 0)
            bulbs.attributes.color.needsUpdate = true
          }
        }
      }
      motion.compose(
        f.body.position,
        rotation.set(f.body.quaternion.x, f.body.quaternion.y, f.body.quaternion.z, f.body.quaternion.w),
        unit
      )
      mat
        .compose(
          f.rest,
          rotation.set(f.orientation.x, f.orientation.y, f.orientation.z, f.orientation.w),
          unit
        )
        .invert()
      motion.multiply(mat)
      for (const { mesh, local, parent, inverse, damage } of items) {
        mat.copy(inverse).multiply(motion).multiply(parent).multiply(local)
        if (damage) {
          damage.update()
          mat.makeScale(0, 0, 0)
        } else if (mesh.material.name === 'Warm_practical') mat.scale(zeroScale)
        mesh.setMatrixAt(f.index, mat)
        mesh.instanceMatrix.needsUpdate = true
      }
    }
  }
  const zeroScale = new THREE.Vector3(0, 0, 0)
  const retiredGeometry = batchStreetFurniture(root, chunks)
  // Distant models share their original vertex attributes and switch only the index buffer.
  const lowByGeometry = new Map(),
    swaps = []
  for (const chunk of chunks)
    chunk.traverse((n) => {
      const near = n.geometry,
        id = near?.userData.coastalLod
      if (id === undefined || /bark|trunk/i.test(n.material.name)) return
      // Keep silhouettes and glazing intact; the coarse city-kit indices omit facade polygons.
      if (n.userData.architecture) return
      if (!lowByGeometry.has(near)) {
        const withIndex = async (indexId) => {
          const index = await gltf.parser.getDependency('accessor', indexId)
          const mesh = new THREE.BufferGeometry()
          for (const [key, attr] of Object.entries(near.attributes)) mesh.setAttribute(key, attr)
          mesh.setIndex(index)
          mesh.boundingSphere = near.boundingSphere
          mesh.boundingBox = near.boundingBox
          return mesh
        }
        lowByGeometry.set(
          near,
          Promise.all([
            near.userData.coastalMid === undefined ? near : withIndex(near.userData.coastalMid),
            withIndex(id)
          ])
        )
      }
      swaps.push({ n, near, chunk })
    })
  const lods = new Map(await Promise.all([...lowByGeometry].map(async ([mesh, p]) => [mesh, await p])))
  root.updateMatrixWorld(true)
  for (const item of swaps) item.box = new THREE.Box3().setFromObject(item.n)
  const visibilityCells = chunks.map((node) => ({
    node,
    box: new THREE.Box3().setFromObject(node),
    details: swaps.filter((item) => item.chunk === node),
    distance: 0
  }))
  // Draw complementary, opaque pixel masks only inside a transition band.
  // Both meshes use the same instance and vertex attributes on the GPU.
  const blendMaterials = new Set()
  function coverageMaterial(source, incoming) {
    const material = source.clone()
    const cache = source.customProgramCacheKey()
    material.onBeforeCompile = (shader, context) => {
      source.onBeforeCompile(shader, context)
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <clipping_planes_fragment>',
        '#include <clipping_planes_fragment>\nfloat sampleLOD=fract(52.9829189*fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715)))); if(sampleLOD' +
          (incoming ? '>=' : '<') +
          'opacity) discard;'
      )
    }
    material.customProgramCacheKey = () => cache + '-lod-' + Number(incoming)
    blendMaterials.add(material)
    return material
  }
  for (const item of swaps) {
    const n = item.n,
      twin = n.clone(false)
    if (n.isInstancedMesh) {
      twin.instanceMatrix = n.instanceMatrix
      twin.instanceColor = n.instanceColor
    }
    item.base = n.material
    item.outgoing = coverageMaterial(n.material, false)
    twin.material = coverageMaterial(n.material, true)
    twin.castShadow = false
    twin.visible = false
    n.parent.add(twin)
    item.twin = twin
  }
  function updateDetail(item, distance) {
    const levels = lods.get(item.near)
    const inner = distance < 190
    const start = inner ? 96 : 232,
      end = inner ? 126 : 268
    const high = inner ? item.near : levels[0],
      low = inner ? levels[0] : levels[1]
    const blend = THREE.MathUtils.smoothstep(distance, start, end)
    const overlap = high !== low && blend > 0 && blend < 1
    item.n.geometry = blend === 1 ? low : high
    item.n.material = overlap ? item.outgoing : item.base
    item.twin.visible = overlap
    if (overlap) {
      item.twin.geometry = low
      item.outgoing.opacity = item.twin.material.opacity = blend
    }
  }
  const bulbs = new THREE.BufferGeometry(),
    bulbPositions = [],
    bulbColours = []
  for (const lamp of lamps) {
    const [, x, y, z] = lamp
    bulbPositions.push(x, y - 0.22, z)
    bulbColours.push(...lampStyles.get(lamp).toArray())
  }
  bulbs.setAttribute('position', new THREE.Float32BufferAttribute(bulbPositions, 3))
  bulbs.setAttribute('color', new THREE.Float32BufferAttribute(bulbColours, 3))
  const glow = new THREE.Points(
    bulbs,
    new THREE.ShaderMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader:
        'varying vec3 tint;void main(){tint=color;vec4 p=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*p;gl_PointSize=clamp(680./max(5.,-p.z),2.,24.);}',
      fragmentShader:
        'varying vec3 tint;void main(){float r=length(gl_PointCoord-.5)*2.;float a=exp(-r*8.)*.30+exp(-r*r*15.)*.12+exp(-r*r*175.)*.55;gl_FragColor=vec4(tint,a*(1.-smoothstep(.76,1.,r)));}'
    })
  )
  glow.frustumCulled = false
  rig.add(glow)
  const rows = route.rows
  function sample(m) {
    let lo = 0,
      hi = rows.length - 1
    while (lo + 1 < hi) {
      const j = (lo + hi) >> 1
      if (rows[j][0] <= m) lo = j
      else hi = j
    }
    const a = rows[lo],
      b = rows[hi],
      k = THREE.MathUtils.clamp((m - a[0]) / (b[0] - a[0]), 0, 1)
    return a.map((v, i) => v + (b[i] - v) * k)
  }
  function position(m, right = 0, height = 0) {
    const r = sample(m)
    return new THREE.Vector3(r[1] + Math.sin(r[4]) * right, r[2] + height, r[3] + Math.cos(r[4]) * right)
  }
  // Cross traffic travels only on the four independent bridge decks.
  const bridges = [2960, 3590, 4750, 5710].map((station) => {
    const row = sample(station)
    return { station, origin: new THREE.Vector3(...row.slice(1, 4)), angle: row[4] + Math.PI / 2 + 0.16 }
  })
  const commuter = (await new GLTFLoader().parseAsync(trafficGLB, '')).scene
  const traffic = [commuter, commuter.clone(true)]
  const trafficGeometry = new Set()
  for (const car of traffic) {
    car.traverse((n) => {
      if (n.isMesh) {
        skins.add(n.material)
        trafficGeometry.add(n.geometry)
      }
    })
    rig.add(car)
  }
  function updateTraffic(station, seconds) {
    const bridge = bridges.reduce((a, b) =>
      Math.abs(a.station - station) < Math.abs(b.station - station) ? a : b
    )
    for (const [i, car] of traffic.entries()) {
      car.visible = Math.abs(bridge.station - station) < 325
      if (!car.visible) continue
      const direction = i === 0 ? 1 : -1
      const x = direction * (((seconds * (i === 0 ? 12 : 9) + bridge.station * 0.19 + i * 135) % 288) - 144)
      const side = direction * 2.08
      const height = Math.abs(x) <= 59.5 ? 9.75 : 9.57 - (Math.abs(x) - 59.5) * 0.095
      car.position
        .set(
          x * Math.cos(bridge.angle) + side * Math.sin(bridge.angle),
          height,
          -x * Math.sin(bridge.angle) + side * Math.cos(bridge.angle)
        )
        .add(bridge.origin)
      car.rotation.order = 'YXZ'
      car.rotation.y = bridge.angle - (direction * Math.PI) / 2
      car.rotation.x = Math.abs(x) <= 59.5 ? 0 : -direction * Math.sign(x) * Math.atan(0.095)
      // The access ramps dip below the yard horizon at their ends.
      car.scale.setScalar(THREE.MathUtils.smoothstep(144 - Math.abs(x), 0, 13))
    }
  }
  const normal = new THREE.Vector3(),
    forward = new THREE.Vector3(),
    inverse = new THREE.Matrix4()
  root.updateMatrixWorld(true)
  // The skyline remains visible beyond the stream distance of small street props.
  const skyline = batchSkyline(root, buildingParts)
  root.traverse((n) => {
    n.matrixAutoUpdate = false
    n.matrixWorldAutoUpdate = false
  })
  rig.traverse((n) => n.layers.enable(1))
  // Work supplies an immutable, world-aligned environment. Dynamic lights, the
  // car and camera live outside this root. Avoid walking it for each mirror pass.
  root.updateMatrixWorld = () => {}
  let lastStation = Infinity,
    lastRoad = -Infinity,
    lastWater = -Infinity
  function update(
    camera,
    station,
    seconds = 0,
    { reflections = true, range = 540, quality = 'balanced' } = {}
  ) {
    const r = sample(station)
    windTime.value = seconds
    updateTraffic(station, seconds)
    const moved = Math.abs(station - lastStation)
    if (moved > 3) {
      lastStation = station
      for (const block of skyline) {
        block.distance = block.box.distanceToPoint(camera.position)
        block.node.visible = block.distance < 960
      }
      for (const cell of visibilityCells) {
        cell.distance = cell.box.distanceToPoint(camera.position)
        cell.node.visible = cell.distance < range + 25
        if (cell.node.visible)
          for (const item of cell.details) updateDetail(item, item.box.distanceToPoint(camera.position))
      }
      const distance = (l) => Math.hypot(l[1] - camera.position.x, l[3] - camera.position.z)
      const nearest = lamps
        .filter((l) => !dark.has(l) && Math.abs(l[0] - station) < 120)
        .sort((a, b) => distance(a) - distance(b))
      const distance2 = (s) => (s.x - camera.position.x) ** 2 + (s.z - camera.position.z) ** 2
      const storefronts = shopEmitters
        .filter((s) => Math.abs(s.cell - station) < 340 && distance2(s) < 44 * 44)
        .sort((a, b) => distance2(a) - distance2(b))
        .slice(0, 2)
      const streetSlots = lampPool.length - storefronts.length
      const radius = Math.min(48, nearest[streetSlots] ? distance(nearest[streetSlots]) : 48)
      lampPool.forEach((p, i) => {
        if (station > route.length - 225 && i < 2) {
          // Floodlights on the port apron reveal the sides of the containers.
          const end = rows.at(-1),
            a = end[4],
            z0 = 150 - Math.round((150 + station - route.length) / 39) * 39
          const z = THREE.MathUtils.clamp(z0 - i * 39, -162, 150),
            left = -21
          p.position.set(
            end[1] + Math.sin(a) * left - Math.cos(a) * z,
            end[2] + 5.4,
            end[3] + Math.cos(a) * left + Math.sin(a) * z
          )
          p.color.setHex(Math.round((150 - z) / 39) % 2 === 0 ? 0x72d2e6 : 0xffae76)
          p.intensity = 565 * THREE.MathUtils.smoothstep(station, route.length - 225, route.length - 182)
          return
        }
        if (i >= streetSlots) {
          const s = storefronts[i - streetSlots]
          p.position.set(s.x, s.y, s.z)
          p.color.setHex(s.colour)
          p.intensity = 110 * (1 - THREE.MathUtils.smoothstep(Math.sqrt(distance2(s)), 22, 44))
          return
        }
        const l = nearest[i]
        if (!l) {
          p.intensity = 0
          return
        }
        const fade = 1 - THREE.MathUtils.smoothstep(distance(l), radius * 0.62, radius)
        p.intensity = (l[4] === 2 ? 220 : l[4] === 3 ? 15 : l[4] === 4 ? 72 : 245) * fade
        p.position.set(l[1], l[2], l[3])
        p.color.copy(lampStyles.get(l))
      })
    }
    sky.position.copy(camera.position)
    camera.updateMatrixWorld()
    const now = performance.now()
    const roadHz = quality === 'high' ? 32 : quality === 'performance' ? 16 : 24
    const waterDue = station >= 9000 && now - lastWater >= 1000 / (roadHz * 0.67)
    const roadDue = now - lastRoad >= 1000 / roadHz
    if (reflections && (roadDue || waterDue)) {
      // Never render both full secondary views in the same display frame.
      const water = waterDue && (!roadDue || now - lastWater > 1.5 * (now - lastRoad))
      const name = water ? 'water' : 'road',
        ref = mirrors[name]
      if (!ref) return
      if (water) lastWater = now
      else lastRoad = now
      const visibility = surfaceMeshes.map((o) => o.visible)
      for (const o of surfaceMeshes) o.visible = false
      const distant = visibilityCells.filter(
        (cell) => cell.node.visible && cell.distance > (water ? 350 : 185)
      )
      // The low-resolution road reflection cannot resolve individual windows several blocks away.
      const farBuildings = skyline.filter(
        (block) => block.node.visible && block.distance > (water ? 420 : 190)
      )
      for (const block of farBuildings) block.node.visible = false
      for (const cell of distant) cell.node.visible = false
      try {
        ref.probe.getReflectionCamera(camera).layers.set(1)
        const p = ref.probe
        ref.time.value = seconds
        p.position.set(r[1], name === 'water' ? 1.1 : r[2], r[3])
        normal.set(0, 1, 0)
        if (name === 'road') {
          forward.subVectors(position(station + 2), position(station - 2))
          if (forward.lengthSq() > 0)
            normal.crossVectors(new THREE.Vector3(Math.sin(r[4]), 0, Math.cos(r[4])), forward).normalize()
        }
        p.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal)
        p.updateMatrixWorld()
        p.onBeforeRender(renderer, scene, camera)
        ref.textureMatrix.value
          .copy(p.material.uniforms.textureMatrix.value)
          .multiply(inverse.copy(p.matrixWorld).invert())
      } finally {
        for (const block of farBuildings) block.node.visible = true
        for (const cell of distant) cell.node.visible = true
        surfaceMeshes.forEach((n, i) => (n.visible = visibility[i]))
      }
    }
  }
  function dispose() {
    for (const items of moving.values()) for (const item of items) item.damage?.dispose?.()
    scene.remove(root, rig)
    Object.assign(scene, before)
    const textures = new Set(),
      geometries = new Set([...retiredGeometry, ...trafficGeometry])
    root.traverse((n) => {
      if (n.isMesh) {
        geometries.add(n.geometry)
        if (n.isInstancedMesh) n.dispose()
      }
    })
    for (const material of blendMaterials) material.dispose()
    for (const m of skins) {
      for (const v of Object.values(m)) if (v?.isTexture) textures.add(v)
      m.dispose()
    }
    for (const [hi, levels] of lods) {
      geometries.add(hi)
      for (const g of levels) geometries.add(g)
    }
    bulbs.dispose()
    glow.material.dispose()
    for (const t of textures) {
      t.dispose()
      t.source?.data?.close?.()
    }
    for (const g of geometries) g.dispose()
    for (const { probe } of Object.values(mirrors)) {
      probe.geometry.dispose()
      probe.dispose()
    }
    sky.geometry.dispose()
    sky.material.dispose()
    hdr.dispose()
  }
  async function warm(camera) {
    const target = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType })
    const oldTarget = renderer.getRenderTarget(),
      flags = [],
      ranges = new Map()
    const textures = new Set()
    for (const material of skins)
      for (const value of Object.values(material)) if (value?.isTexture) textures.add(value)
    function primeGeometry(g) {
      if (ranges.has(g)) return
      ranges.set(g, { ...g.drawRange })
      if (!g.boundingSphere) g.computeBoundingSphere()
      g.setDrawRange(g.drawRange.start, Math.min(3, g.drawRange.count))
    }
    try {
      for (const t of textures) renderer.initTexture(t)
      root.traverse((n) => {
        if (!n.isMesh) return
        flags.push([n, n.frustumCulled])
        n.frustumCulled = false
        if (n.isInstancedMesh && !n.boundingSphere) n.computeBoundingSphere()
        primeGeometry(n.geometry)
      })
      for (const levels of lods.values()) for (const g of levels) primeGeometry(g)
      // compileAsync prepares programs only. Bind every actual instance attribute,
      // both index buffers and each texture before starting the countdown.
      renderer.setRenderTarget(target)
      await renderer.compileAsync(scene, camera)
      renderer.render(scene, camera)
      for (const item of swaps) {
        item.twin.visible = true
        item.n.material = item.outgoing
      }
      for (const index of [0, 1]) {
        for (const item of swaps) item.n.geometry = lods.get(item.near)[index]
        renderer.render(scene, camera)
      }
    } finally {
      for (const [g, r] of ranges) g.setDrawRange(r.start, r.count)
      for (const [n, f] of flags) n.frustumCulled = f
      for (const item of swaps) {
        item.n.geometry = item.near
        item.n.material = item.base
        item.twin.visible = false
      }
      renderer.setRenderTarget(oldTarget)
      target.dispose()
    }
  }
  function addRoadApron(mesh) {
    root.add(mesh)
    // All recipients of the road reflection must be hidden during the probe pass.
    surfaceMeshes.push(mesh)
  }
  return { root, route, sample, position, update, updateFixtures, warm, addRoadApron, dispose }
}
