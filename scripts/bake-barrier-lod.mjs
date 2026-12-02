// Retain the supplied material and vertices. Only the index buffer changes with distance.
import fs from 'node:fs'
import {MeshoptSimplifier} from 'three/addons/libs/meshopt_simplifier.module.js'
await MeshoptSimplifier.ready
const b=fs.readFileSync('public/assets/track-props/jersey-barrier.glb'),n=b.readUInt32LE(12)
const doc=JSON.parse(b.toString('utf8',20,20+n)),raw=b.subarray(28+n)
function read(id){
 const a=doc.accessors[id],v=doc.bufferViews[a.bufferView],offset=(v.byteOffset??0)+(a.byteOffset??0)
 const ArrayType={5126:Float32Array,5123:Uint16Array,5125:Uint32Array}[a.componentType]
 if(v.byteStride)throw Error('Expected contiguous barrier data')
 return new ArrayType(raw.buffer,raw.byteOffset+offset,a.count*(a.type==='VEC3'?3:1))
}
const part=doc.meshes[0].primitives[0],pos=read(part.attributes.POSITION),index=new Uint32Array(read(part.indices))
const [out]=MeshoptSimplifier.simplify(index,pos,3,Math.floor(index.length*.18/3)*3,.015)
fs.writeFileSync('public/assets/track-props/barrier-lod.idx',Buffer.from(new Uint16Array(out).buffer))
console.log('Barrier LOD triangles',index.length/3,out.length/3)
