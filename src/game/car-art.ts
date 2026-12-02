import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {lookup,type Selection} from '../../electron/catalog'
export function radialLight() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 96
  const context = canvas.getContext('2d')!
  const falloff = context.createRadialGradient(48, 48, 0, 48, 48, 47)
  falloff.addColorStop(0, '#fff')
  falloff.addColorStop(.44, '#ffffff86')
  falloff.addColorStop(1, '#ffffff00')
  context.fillStyle = falloff
  context.fillRect(0, 0, 96, 96)
  return new T.CanvasTexture(canvas)
}

export function contactShadow(width: number, length: number) {
  const material = new T.MeshBasicMaterial({
    color: 0x020307, map: radialLight(), transparent: true, opacity: .8, depthWrite: false
  })
  const geometry = new T.PlaneGeometry(width, length).rotateX(-Math.PI / 2)
  const shadow = new T.Mesh(geometry, material)
  shadow.renderOrder = 1
  return shadow
}

function batchParts(owner: T.Object3D, skip: ReadonlySet<T.Object3D>) {
  owner.updateWorldMatrix(true, true)
  const inverse = new T.Matrix4().copy(owner.matrixWorld).invert()
  const batches = new Map<T.Material, Map<string, T.Mesh[]>>()
  function visit(node: T.Object3D) {
    if (node !== owner && skip.has(node)) return
    if (node instanceof T.Mesh && !Array.isArray(node.material) && !node.material.transparent) {
      const byLayout = batches.get(node.material) ?? new Map<string, T.Mesh[]>()
      const layout = (node.geometry.index ? 'i:' : 'n:') + Object.keys(node.geometry.attributes).sort()
        .map(key => {
          const attr = node.geometry.attributes[key]
          return key + attr.itemSize + attr.array.constructor.name + attr.normalized
        }).join(',')
      const parts = byLayout.get(layout) ?? []
      parts.push(node)
      byLayout.set(layout, parts)
      batches.set(node.material, byLayout)
    }
    node.children.forEach(visit)
  }
  visit(owner)
  for (const [material, layouts] of batches) for (const parts of layouts.values()) {
    if (parts.length < 2) continue
    const pieces = parts.map(part => part.geometry.clone().applyMatrix4(new T.Matrix4().multiplyMatrices(inverse, part.matrixWorld)))
    const merged = mergeGeometries(pieces)
    pieces.forEach(piece => piece.dispose())
    if (!merged) continue
    owner.add(new T.Mesh(merged, material))
    parts.forEach(part => { part.removeFromParent(); part.geometry.dispose() })
  }
}
function paintMap(color:string,motif:string){
  const canvas=document.createElement('canvas');canvas.width=1024;canvas.height=512
  const c=canvas.getContext('2d')!
  c.fillStyle=color;c.fillRect(0,0,1024,512)
  if(motif==='sakura'){
    c.strokeStyle='#50364a';c.lineWidth=7;c.lineCap='round'
    c.beginPath();c.moveTo(160,370);c.bezierCurveTo(450,360,540,170,890,154);c.stroke()
    for(let i=0;i<32;i++){
      const x=215+i*19, y=350-190*i/32+Math.sin(i*2.35)*30
      c.strokeStyle='#563246';c.lineWidth=2;c.beginPath();c.moveTo(x-16,y+18);c.lineTo(x,y);c.stroke()
      for(let j=0;j<5;j++){const a=j*Math.PI*2/5
        c.fillStyle=i%3?'#ed7398':'#ffb8cf';c.beginPath();c.ellipse(x+Math.cos(a)*7,y+Math.sin(a)*7,8,4.7,a,0,Math.PI*2);c.fill()}
      c.fillStyle='#ffdea2';c.beginPath();c.arc(x,y,3,0,Math.PI*2);c.fill()
    }
  }else{
    for(let i=0;i<6;i++){c.strokeStyle=i%2?'#96b5d4':'#e0e8f4';c.lineWidth=i===2?11:4
      c.beginPath();c.moveTo(60,350+i*7);c.bezierCurveTo(360,308+i*8,460,100+i*9,650,245+i*4);c.quadraticCurveTo(770,325+i*6,995,170+i*7);c.stroke()}
  }
  const tex=new T.CanvasTexture(canvas);tex.colorSpace=T.SRGBColorSpace;return tex
}
export function disposeArt(root:T.Object3D){
  const materials=new Set<T.Material>(),textures=new Set<T.Texture>(),geometry=new Set<T.BufferGeometry>()
  root.traverse(o=>{if(o instanceof T.Mesh){geometry.add(o.geometry);for(const m of ([] as T.Material[]).concat(o.material))materials.add(m)}})
  for(const m of materials){for(const v of Object.values(m))if(v instanceof T.Texture)textures.add(v);m.dispose()}
  for(const g of geometry)g.dispose()
  for(const t of textures){t.dispose();if(t.image instanceof ImageBitmap)t.image.close()}
}
export async function loadCar(selection:Selection){
  const {model,finish}=lookup(selection)
  const root=(await new GLTFLoader().loadAsync(new URL(model.file,document.baseURI).href)).scene
  root.rotation.y=model.yaw;root.scale.setScalar(model.scale);root.updateMatrixWorld(true)
  const bounds=new T.Box3().setFromObject(root),size=bounds.getSize(new T.Vector3())
  const map=model.paintMaterials.length ? paintMap(finish.color,model.motif) : null
  if(map)map.channel=1
  const finishes=new Map<T.Material,T.MeshPhysicalMaterial>()
  const rearLamps=new Set<T.MeshStandardMaterial>()
  const point=new T.Vector3()
  root.traverse(obj=>{
    if(!(obj instanceof T.Mesh))return
    obj.castShadow=true;obj.receiveShadow=true
    const mats:T.MeshStandardMaterial[]=[].concat(obj.material)
    for(const m of mats)if(m.name==='redlens'){m.emissive.set(0xfb1828);m.emissiveIntensity=.9;rearLamps.add(m)}
    for(const m of mats)if(/glass|windshield/i.test(m.name))m.roughness=Math.min(.18,Math.max(.085,m.roughness))
    if(!mats.some(m=>model.paintMaterials.includes(m.name)))return
    const pos=obj.geometry.attributes.position,uv=new Float32Array(pos.count*2)
    for(let i=0;i<pos.count;i++){
      point.fromBufferAttribute(pos,i).applyMatrix4(obj.matrixWorld)
      uv[2*i]=(point.z-bounds.min.z)/size.z
      uv[2*i+1]=(point.y-bounds.min.y)/size.y
    }
    obj.geometry.setAttribute('uv1',new T.BufferAttribute(uv,2))
    const assigned=mats.map(m=>{
      if(!model.paintMaterials.includes(m.name))return m
      let finish=finishes.get(m)
      if(!finish){
        finish=new T.MeshPhysicalMaterial()
        T.MeshStandardMaterial.prototype.copy.call(finish,m)
        finish.defines={STANDARD:'',PHYSICAL:''}
        finish.color.set(0xffffff);finish.map=map;finish.metalness=.53;finish.roughness=.32
        finish.clearcoat=.84;finish.clearcoatRoughness=.19
        finishes.set(m,finish)
      }
      return finish
    })
    obj.material=Array.isArray(obj.material)?assigned:assigned[0]
  })
  for(const old of finishes.keys())old.dispose()
  const wheels=model.wheels.map(n=>root.getObjectByName(n)!),steering=model.steering.map(n=>root.getObjectByName(n)!)
  if([...wheels,...steering].some(node=>!node)){disposeArt(root);throw Error('Не найдены узлы колёс')}
  if(model.batch){
    batchParts(root,new Set(wheels))
    for(const wheel of wheels)batchParts(wheel,new Set())
    root.traverse(obj=>{if(obj instanceof T.Mesh){obj.castShadow=true;obj.receiveShadow=true}})
  }
  const restY=wheels.map((wheel,i)=>(i<2?steering[i]:wheel).position.y)
  return {root,pose(vehicle:import('./vehicle').Vehicle,alpha:number){
    const controller=vehicle.controller
    const braking=controller.wheelInfos.some(w=>w.brake>0)
    rearLamps.forEach(m=>{m.emissiveIntensity=braking?3:.9})
    controller.wheelInfos.forEach((w,i)=>{
      const prev=vehicle.priorWheels[i]
      wheels[i].rotation.x=-T.MathUtils.lerp(prev.rotation,w.rotation,alpha)
      if(i<2)steering[i].rotation.y=T.MathUtils.lerp(prev.steer,w.steering,alpha)
      const mount=i<2?steering[i]:wheels[i]
      mount.position.y=restY[i]+(0.22336-T.MathUtils.lerp(prev.length,w.suspensionLength,alpha))/model.scale
    })
  }}
}
