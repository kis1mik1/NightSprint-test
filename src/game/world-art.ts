import * as T from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {EXRLoader} from 'three/addons/loaders/EXRLoader.js'
import {HDRLoader} from 'three/addons/loaders/HDRLoader.js'
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js'
import {track} from '../../electron/catalog'

export type Placement = {file:string; scale:number; yaw:number; position:[number,number,number]}
type WorldArt = {
  trackId:string; fixture:string; neon:string; barrier:string; gantry:string; asphaltAO:string|null; road:Placement|null; city:Placement|null; garage:Placement|null
  garageHDR:string|null; environmentHDR:string|null; asphaltColor:string|null; asphaltNormal:string|null; asphaltRoughness:string|null
}
function asset(file:string) {
  const base = new URL('assets/',document.baseURI)
  const url = new URL(file,base)
  if (!url.href.startsWith(base.href)) throw Error('Файл должен находиться в assets')
  return url.href
}
let cached:Promise<WorldArt>|undefined
export function worldArt(){
  return cached ??= fetch(asset('world.json')).then(async response=>{
    if (!response.ok) throw Error('Манифест окружения недоступен')
    const manifest:WorldArt=await response.json()
    if(manifest.trackId!==track.id) throw Error('Идентификаторы геометрии и трассы различаются')
    return manifest
  }).catch(error=>{cached=undefined;throw error})
}
export async function importSet(scene:T.Scene, descriptor:Placement|null){
  if(!descriptor)return
  const root=(await new GLTFLoader().loadAsync(asset(descriptor.file))).scene
  root.scale.multiplyScalar(descriptor.scale);root.rotation.y+=descriptor.yaw
  root.position.fromArray(descriptor.position)
  root.traverse(obj=>{if(obj instanceof T.Mesh){obj.castShadow=true;obj.receiveShadow=true}})
  scene.add(root)
  return root
}
export async function environment(renderer:T.WebGLRenderer,scene:T.Scene,file:string|null){
  const pmrem=new T.PMREMGenerator(renderer)
  try {
    if(file){
      const loader=file.toLowerCase().endsWith('.exr')?new EXRLoader():new HDRLoader()
      const texture=await loader.loadAsync(asset(file))
      try {const target=pmrem.fromEquirectangular(texture);scene.environment=target.texture;return target}
      finally {texture.dispose()}
    }
    const studio=new RoomEnvironment()
    try {const target=pmrem.fromScene(studio,.04);scene.environment=target.texture;return target}
    finally {studio.dispose()}
  } finally {pmrem.dispose()}
}
export async function asphalt(manifest:WorldArt){
  // Green encodes roughness, red also supplies the fine aggregate height.
  const size=256, data=new Uint8Array(size*size*4)
  let seed=197
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0
    const grit=seed/4294967296, t=2*Math.PI/size
    const wet=Math.sin(t*x+1.6*Math.cos(t*y))+0.55*Math.cos(t*(2*y+x))
    const i=4*(y*size+x)
    data[i]=grit*255;data[i+1]=Math.min(244,100+wet*44+grit*45);data[i+2]=0;data[i+3]=255
  }
  const grain=new T.DataTexture(data,size,size)
  grain.generateMipmaps=true;grain.minFilter=T.LinearMipmapLinearFilter;grain.magFilter=T.LinearFilter
  grain.wrapS=grain.wrapT=T.RepeatWrapping;grain.needsUpdate=true
  async function map(name:string|null,color=false){
    if(!name)return null
    const tex=await new T.TextureLoader().loadAsync(asset(name))
    tex.flipY=false;tex.anisotropy=8;tex.wrapS=tex.wrapT=T.RepeatWrapping
    tex.repeat.setScalar(1.7)
    if(color)tex.colorSpace=T.SRGBColorSpace
    return tex
  }
  const [color,normal,rough,ao]=await Promise.all([map(manifest.asphaltColor,true),map(manifest.asphaltNormal),map(manifest.asphaltRoughness),map(manifest.asphaltAO)])
  const material=new T.MeshPhysicalMaterial({color:color?0xffffff:0x303743,map:color,normalMap:normal,
    bumpMap:normal?null:grain,bumpScale:.011,aoMap:ao,roughness:rough?.50:.91,roughnessMap:rough??grain,
    clearcoat:.52,clearcoatRoughness:.22,metalness:.035,envMapIntensity:.35})
  return {material,dispose(){material.dispose();new Set([grain,color,normal,rough,ao]).forEach(tex=>tex?.dispose())}}
}

// Flatten static GLB nodes only. Shared meshes remain instanced and authored UVs stay intact.
export function instanceArt(root:T.Object3D, placements=[new T.Matrix4()]){
  root.updateMatrixWorld(true)
  const batches=new Map<T.BufferGeometry,Map<T.Material|T.Material[],T.Matrix4[]>>()
  root.traverse(obj=>{
    if(!(obj instanceof T.Mesh))return
    const mats=batches.get(obj.geometry)??new Map()
    const matrices=mats.get(obj.material)??[]
    for(const pose of placements){
      const world=new T.Matrix4().multiplyMatrices(pose,obj.matrixWorld)
      if(obj instanceof T.InstancedMesh){
        const local=new T.Matrix4()
        for(let i=0;i<obj.count;i++){obj.getMatrixAt(i,local);matrices.push(world.clone().multiply(local))}
        obj.dispose()
      }else matrices.push(world)
    }
    mats.set(obj.material,matrices);batches.set(obj.geometry,mats)
  })
  const group=new T.Group()
  for(const [geo,mats] of batches)for(const [mat,matrices] of mats){
    const mesh=new T.InstancedMesh(geo,mat,matrices.length)
    matrices.forEach((m,i)=>mesh.setMatrixAt(i,m))
    mesh.receiveShadow=true;mesh.castShadow=true;group.add(mesh)
  }
  root.removeFromParent()
  return group
}
