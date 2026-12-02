import * as T from 'three'
import {RectAreaLightUniformsLib} from 'three/addons/lights/RectAreaLightUniformsLib.js'
import {contactShadow,disposeArt,loadCar} from './car-art'
import type {Selection} from '../../electron/catalog'

import {worldArt,environment,importSet,instanceArt} from './world-art'
import layout from './routes/garage.json'
import {nightRenderer} from './night-render'

export async function createGarage(canvas:HTMLCanvasElement,p:Selection){
  let art=await loadCar(p)
  let revision=0
  const manifest=await worldArt(), renderer=nightRenderer(canvas)
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(layout.camera.verticalFov,1,.1,80)
  scene.fog=new T.FogExp2(0x151f33,.044)
  scene.background=new T.Color(0x151f33)
  let env:T.WebGLRenderTarget
  try {env=await environment(renderer.gl,scene,manifest.garageHDR ?? manifest.environmentHDR);const interior=await importSet(scene,manifest.garage)
    if(interior)scene.add(instanceArt(interior))
    const strip=await importSet(scene,{file:manifest.fixture,scale:1,yaw:0,position:[0,0,0]})
    if(strip){
      strip.traverse(o=>{if(o instanceof T.Mesh && o.material.name.includes('glass')){o.material.emissive.set(0xa6cfff);o.material.emissiveIntensity=1.7}})
      const poses=layout.ceilingPlacements.map(([x,y,z])=>{
        const light=new T.SpotLight(0xb4dcff,36,9,1.05,.75,2)
        light.position.set(x,y-.1,z);light.target.position.set(x,0,z);scene.add(light,light.target)
        return new T.Matrix4().makeTranslation(x,y,z)
      })
      scene.add(instanceArt(strip,poses))
    }}
  catch(e){disposeArt(art.root);disposeArt(scene);renderer.dispose();throw e}
  scene.environmentIntensity=layout.environmentIntensity
  renderer.gl.toneMappingExposure=1.01
  RectAreaLightUniformsLib.init()
  function softbox(hex:number,power:number,w:number,h:number,position:number[],target:number[]){
    const lamp=new T.RectAreaLight(hex,power,w,h)
    lamp.position.fromArray(position);lamp.lookAt(new T.Vector3().fromArray(target));scene.add(lamp)
  }
  softbox(0xe3edff,3.8,4.6,.6,[-2.8,3.55,-1.7],[0,.4,0])
  softbox(0xffcf98,2.4,3.2,.35,[2.8,2.1,2.4],[0,.65,0])
  softbox(0x88cfea,5,3,.4,[3.5,2,-1.7],[0,.6,.1])
  art.root.position.fromArray(layout.car.position);scene.add(art.root)
  const shadow=contactShadow(3.2,5.25);shadow.position.y=.018;scene.add(shadow)
  if(!manifest.garage){
  const floor=new T.Mesh(new T.PlaneGeometry(90,90),new T.MeshStandardMaterial({color:0x283544,roughness:.48,metalness:.28}))
  floor.rotation.x=-Math.PI/2;floor.position.y=-.015;floor.receiveShadow=true;scene.add(floor)
  const platform=new T.Mesh(new T.CylinderGeometry(3.2,3.25,.1,80),new T.MeshStandardMaterial({color:0x4c5865,metalness:.5,roughness:.38}))
  platform.receiveShadow=true;platform.position.y=-.044;scene.add(platform)
  const ring=new T.Mesh(new T.TorusGeometry(3.1,.013,8,128),new T.MeshBasicMaterial({color:0x92dbd8}))
  ring.rotation.x=Math.PI/2;ring.position.y=.008;scene.add(ring)
  for(let i=0;i<9;i++){
    const bar=new T.Mesh(new T.BoxGeometry(.045,5.8,.07),new T.MeshBasicMaterial({color:i%3===0?0xc1acb8:0x647c90}))
    bar.position.set(i*1.7-7.5,2.7,-6);scene.add(bar)
  }
  }
  scene.add(new T.HemisphereLight(0xb9c9de,0x24212c,.36))
  const key=new T.DirectionalLight(0xffe6d5,.88);key.castShadow=true;key.shadow.mapSize.set(1024,1024);key.shadow.normalBias=.012;key.position.set(2,5,-4);scene.add(key)
  const rim=new T.DirectionalLight(0x95d9ff,.62);rim.position.set(-4,3,4);scene.add(rim)
  const up=new T.Vector3(0,1,0)
  const target=new T.Vector3().fromArray(layout.camera.target)
  function resize(){camera.aspect=renderer.resize();camera.updateProjectionMatrix()}
  const observer=new ResizeObserver(resize);observer.observe(canvas);resize()
  return {async select(selection:Selection){
      const token=++revision
      const next=await loadCar(selection)
      if(token!==revision){disposeArt(next.root);return}
      next.root.position.fromArray(layout.car.position)
      scene.add(next.root);scene.remove(art.root);disposeArt(art.root);art=next
    },showcase(t:number){camera.position.fromArray(layout.camera.position);camera.position.applyAxisAngle(up,.22*Math.sin(t/7));camera.position.y+=.13*Math.sin(t/5);camera.lookAt(target);renderer.draw(scene,camera)},
    dispose(){revision++;observer.disconnect();scene.traverse(o=>{if(o instanceof T.InstancedMesh)o.dispose()});disposeArt(scene);env.dispose();key.shadow.dispose();renderer.dispose()}}
}
