import {Body, Box, Material, Quaternion, Vec3, World} from 'cannon-es'
import {addCoastalRoad,staticSurface} from './road-surface.mjs'
import {survey} from './track'
import chunks from './routes/coastal-colliders.json'

export const roadLayer=2
export const metalSurfaces=new WeakSet<Box>()
const bytes=(s:string)=>Uint8Array.from(atob(s),c=>c.charCodeAt(0)).buffer
export function coastalColliders(world:World,rail:Material){
  const road=addCoastalRoad(world,survey,{collisionFilterGroup:roadLayer})
  const sections=chunks.map(c=>{
    const origin=new Vec3(...c.origin)
    const obstacles=new Body({mass:0,material:rail,position:origin})
    for(const a of c.boxes){
      const q=new Quaternion(a[3],a[4],a[5],a[6])
      const offset=q.vmult(new Vec3(a[7],a[8],a[9])).vadd(new Vec3(a[0],a[1],a[2]))
      const shape=new Box(new Vec3(a[10],a[11],a[12]))
      if(a[13]===1)metalSurfaces.add(shape)
      obstacles.addShape(shape,offset,q)
    }
    const mesh=staticSurface(Array.from(new Float32Array(bytes(c.xyz))),Array.from(new Uint16Array(bytes(c.triangles))))
    mesh.collisionFilterGroup=roadLayer
    const shoulder=new Body({mass:0,shape:mesh,position:origin,collisionFilterGroup:roadLayer})
    return {s:c.station,bodies:[shoulder,obstacles]}
  })
  let lastStation=Infinity
  return {update(s:number,force=false){
    if(!force && Math.abs(lastStation-s)<12)return
    road.update(s)
    for(const {s:start,bodies} of sections){
      const needed=s>=start-100 && s<start+340
      for(const b of bodies){
        if(needed&&!b.world)world.addBody(b)
        if(!needed&&b.world)world.removeBody(b)
      }
    }
    lastStation=s
  },dispose(){road.dispose();for(const section of sections)for(const b of section.bodies)if(b.world)world.removeBody(b)}}
}
