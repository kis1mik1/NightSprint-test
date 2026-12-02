import * as T from 'three'
import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js'
import {RenderPass} from 'three/addons/postprocessing/RenderPass.js'
import {OutputPass} from 'three/addons/postprocessing/OutputPass.js'
import {UnrealBloomPass} from 'three/addons/postprocessing/UnrealBloomPass.js'

export function nightRenderer(canvas:HTMLCanvasElement){
  const gl=new T.WebGLRenderer({canvas,powerPreference:'high-performance'})
  gl.setPixelRatio(Math.min(window.devicePixelRatio,1.25))
  gl.shadowMap.enabled=true;gl.shadowMap.type=T.PCFShadowMap
  gl.toneMapping=T.ACESFilmicToneMapping;gl.toneMappingExposure=1.05
  const buffer=new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,samples:Math.min(2,gl.capabilities.maxSamples)})
  const composer=new EffectComposer(gl,buffer)
  const render=new RenderPass(new T.Scene(),new T.Camera())
  const bloom=new UnrealBloomPass(new T.Vector2(1,1),.14,.36,1.25)
  const output=new OutputPass()
  const blur={value:0}
  output.material.uniforms.speedBlur=blur
  output.material.fragmentShader=output.material.fragmentShader.replace('uniform sampler2D tDiffuse;',
    'uniform sampler2D tDiffuse; uniform float speedBlur;').replace('gl_FragColor = texture2D( tDiffuse, vUv );',`
    gl_FragColor=texture2D(tDiffuse,vUv);
    vec2 ray=vUv-vec2(.5,.53);
    float edge=smoothstep(.18,.50,abs(ray.x));
    if(edge*speedBlur>.001){
      // Combine samples in linear light before tone mapping; the central lane,
      // car and the separately drawn HUD retain their original resolution.
      vec2 offset=ray*(edge*speedBlur*.043);
      vec4 streak=gl_FragColor;
      for(int tap=1;tap<=6;tap++){
        float t=float(tap)/7.;
        streak+=texture2D(tDiffuse,vUv-offset*t)*(1.-.6*t);
      }
      gl_FragColor=streak/5.2;
    }`)
  composer.addPass(render);composer.addPass(bloom);composer.addPass(output)
  return {gl,resize(){
    const w=Math.max(1,canvas.clientWidth),h=Math.max(1,canvas.clientHeight)
    gl.setSize(w,h,false);composer.setSize(w,h);bloom.setSize(w*.65,h*.65)
    return w/h
  },draw(scene:T.Scene,camera:T.Camera,speed=0){blur.value=T.MathUtils.smoothstep(speed,24,85);render.scene=scene;render.camera=camera;composer.render()},
    dispose(){bloom.dispose();output.dispose();composer.dispose();gl.dispose();gl.forceContextLoss()}}
}
