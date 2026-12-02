// Import the three files Work exports together, in metres with +Y up.
const fs=require('node:fs'),path=require('node:path')
const source=process.argv[2]
if(!source)throw Error('node scripts/import-city.cjs <каталог с route.json, road-collision.glb и city-sprint.glb>')
const read=name=>fs.readFileSync(path.join(source,name))
const route=JSON.parse(read('route.json')),city=read('city-sprint.glb'),collision=read('road-collision.glb')
if(route.units!=='m'||route.up!=='+Y'||route.checkpoints.length!==3||route.path.length<4)throw Error('Проверьте оси, маршрут и ворота')
function document(glb){
  if(glb.toString('ascii',0,4)!=='glTF'||glb.readUInt32LE(4)!==2||glb.readUInt32LE(8)!==glb.length)throw Error('Неполный GLB')
  const end=20+glb.readUInt32LE(12)
  return {json:JSON.parse(glb.toString('utf8',20,end)),raw:glb.subarray(end+8)}
}
const visual=document(city)
const {json,raw}=document(collision)
const node=json.nodes[json.scenes[json.scene??0].nodes[0]]
if(node.matrix||node.rotation||node.scale||node.translation)throw Error('Примените трансформации к RoadSurface')
const primitive=json.meshes[node.mesh].primitives[0]
function unpack(id,kind){
  const a=json.accessors[id],view=json.bufferViews[a.bufferView]
  const size=kind==='VEC3'?3:1,bytes=a.componentType===5123?2:4
  if(a.type!==kind||(size===3?a.componentType!==5126:![5123,5125].includes(a.componentType)))
    throw Error('Неподдерживаемый тип данных дорожной сетки')
  return Array.from({length:a.count*size},(_,i)=>{
    const offset=(view.byteOffset??0)+(a.byteOffset??0)+Math.floor(i/size)*(view.byteStride??size*bytes)+(i%size)*bytes
    return size===3?raw.readFloatLE(offset):bytes===2?raw.readUInt16LE(offset):raw.readUInt32LE(offset)
  })
}
const vertices=unpack(primitive.attributes.POSITION,'VEC3'),indices=unpack(primitive.indices,'SCALAR')
if(indices.some(i=>i>=vertices.length/3)||indices.length%3||vertices.some(v=>!Number.isFinite(v)))throw Error('Повреждённая дорожная сетка')
fs.writeFileSync('src/game/routes/surface.json',JSON.stringify({vertices,indices})+'\n')
fs.writeFileSync('src/game/routes/city.json',JSON.stringify(route,null,2)+'\n')
const curb=require('./city-clearance.cjs')(visual.json,visual.raw,route)
fs.writeFileSync('src/game/routes/curbs.json',JSON.stringify(curb)+'\n')
const description=Buffer.from(JSON.stringify(visual.json))
const chunk=Buffer.alloc(Math.ceil(description.length/4)*4,32);description.copy(chunk)
const header=Buffer.alloc(20);header.write('glTF');header.writeUInt32LE(2,4)
header.writeUInt32LE(28+chunk.length+visual.raw.length,8);header.writeUInt32LE(chunk.length,12);header.write('JSON',16)
const bin=Buffer.alloc(8);bin.writeUInt32LE(visual.raw.length);bin.write('BIN',4)
fs.writeFileSync('public/assets/track/city-sprint.glb',Buffer.concat([header,chunk,bin,visual.raw]))
console.log(route.lengthMeters,'м;',indices.length/3,'треугольников дорожной поверхности')
