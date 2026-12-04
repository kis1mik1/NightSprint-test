import * as T from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { settings } from '../settings'

// All local lights stay in the race shader to avoid recompiling as a lamp
// enters view. Skip their BRDF when Three has found zero incident radiance.
const lightChunk = T.ShaderChunk.lights_fragment_begin
T.ShaderChunk.lights_fragment_begin = lightChunk
  .replaceAll('RE_Direct( directLight,', 'if (directLight.visible) RE_Direct( directLight,')
  .replace(
    'RE_Direct_RectArea( rectAreaLight,',
    'if (any(greaterThan(rectAreaLight.color, vec3(0.0)))) RE_Direct_RectArea( rectAreaLight,'
  )

export function nightRenderer(canvas: HTMLCanvasElement) {
  const gl = new T.WebGLRenderer({ canvas, powerPreference: 'high-performance' })
  gl.shadowMap.enabled = true
  gl.shadowMap.type = T.PCFShadowMap
  gl.toneMapping = T.ACESFilmicToneMapping
  gl.toneMappingExposure = 1.05
  const buffer = new T.WebGLRenderTarget(1, 1, {
    type: T.HalfFloatType,
    samples: Math.min(2, gl.capabilities.maxSamples)
  })
  const composer = new EffectComposer(gl, buffer)
  const render = new RenderPass(new T.Scene(), new T.Camera())
  const bloom = new UnrealBloomPass(new T.Vector2(1, 1), 0.135, 0.32, 1.38)
  // A road lamp close to a reflective fitting can produce a very hot HDR pixel.
  // Limit its contribution to the blurred halo while retaining the source highlight.
  const highPass = bloom.materialHighPassFilter
  highPass.fragmentShader = highPass.fragmentShader.replace(
    'float alpha = smoothstep(',
    'texel.rgb *= min(1.0, 6.0 / max(v, 0.001));\nfloat alpha = smoothstep('
  )
  const output = new OutputPass()
  const blur = { value: 0 }
  output.material.uniforms.speedBlur = blur
  output.material.fragmentShader = output.material.fragmentShader
    .replace('uniform sampler2D tDiffuse;', 'uniform sampler2D tDiffuse; uniform float speedBlur;')
    .replace(
      'gl_FragColor = texture2D( tDiffuse, vUv );',
      `
    gl_FragColor=texture2D(tDiffuse,vUv);
    vec2 ray=vUv-vec2(.5,.53);
    float edge=smoothstep(.18,.50,abs(ray.x));
    if(edge*speedBlur>.001){
      // Combine samples in linear light before tone mapping; the central lane,
      // car and the separately drawn HUD retain their original resolution.
      vec2 offset=ray*(edge*speedBlur*.030);
      vec4 streak=gl_FragColor;
      for(int tap=1;tap<=6;tap++){
        float t=float(tap)/7.;
        streak+=texture2D(tDiffuse,vUv-offset*t)*(1.-.6*t);
      }
      gl_FragColor=streak/5.2;
    }
    float luma=dot(gl_FragColor.rgb,vec3(.2126,.7152,.0722));
    float chroma=1.+.135*(1.-smoothstep(.75,2.,luma));
    gl_FragColor.rgb=max(vec3(0.),mix(vec3(luma),gl_FragColor.rgb,chroma));
    float shade=1.-smoothstep(.01,.22,luma);
    gl_FragColor.rgb*=mix(vec3(1.),vec3(.87,.94,1.025),shade);`
    )
  composer.addPass(render)
  composer.addPass(bloom)
  composer.addPass(output)
  let quality: typeof settings.quality | undefined
  const pixelRatio = { performance: 0.85, balanced: 1, high: 1.8 }
  let lastShadow = -Infinity
  function resize() {
    quality = settings.quality
    const ratio = Math.min(
      quality === 'high' ? Math.max(1.5, window.devicePixelRatio) : window.devicePixelRatio,
      pixelRatio[quality]
    )
    const w = Math.max(1, canvas.clientWidth),
      h = Math.max(1, canvas.clientHeight)
    gl.setPixelRatio(ratio)
    gl.setSize(w, h, false)
    composer.setPixelRatio(ratio)
    composer.setSize(w, h)
    bloom.enabled = quality !== 'performance'
    bloom.setSize(w * 0.65, h * 0.65)
    return w / h
  }
  return {
    gl,
    resize,
    draw(scene: T.Scene, camera: T.Camera, speed = 0) {
      if (quality !== settings.quality) resize()
      // At night the contact shadows follow every physics frame. The distant
      // moon can reuse its previous depth map between updates.
      const now = performance.now()
      gl.shadowMap.autoUpdate = false
      if (now - lastShadow >= 1000 / (quality === 'high' ? 60 : quality === 'balanced' ? 32 : 24)) {
        gl.shadowMap.needsUpdate = true
        lastShadow = now
      }
      blur.value = settings.speedBlur ? T.MathUtils.smoothstep(speed, 24, 85) : 0
      render.scene = scene
      render.camera = camera
      composer.render()
    },
    dispose() {
      bloom.dispose()
      output.dispose()
      composer.dispose()
      gl.dispose()
      gl.forceContextLoss()
    }
  }
}
