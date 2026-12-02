const T=require('three')

// Work exports static, unskinned city tiles. Keep the original kit untouched.
module.exports=function prepareCity(json,raw,route){
  function accessor(id){
    const a=json.accessors[id],view=json.bufferViews[a.bufferView]
    const dim={SCALAR:1,VEC2:2,VEC3:3,VEC4:4}[a.type]
    const bytes={5123:2,5125:4,5126:4}[a.componentType]
    if(!dim||!bytes||a.normalized)throw Error('Неподдерживаемые координаты городского комплекта')
    const start=(view.byteOffset??0)+(a.byteOffset??0),stride=view.byteStride??dim*bytes
    return Array.from({length:a.count},(_,i)=>Array.from({length:dim},(_,k)=>{
      const p=start+i*stride+k*bytes
      return a.componentType===5126?raw.readFloatLE(p):bytes===2?raw.readUInt16LE(p):raw.readUInt32LE(p)
    }))
  }
  const meshBounds=json.meshes.map(mesh=>{
    const box=new T.Box3()
    for(const primitive of mesh.primitives){
      const a=json.accessors[primitive.attributes.POSITION]
      box.union(new T.Box3(new T.Vector3(...a.min),new T.Vector3(...a.max)))
    }
    return box
  })
  const objects=[]
  function visit(index,parent){
    const n=json.nodes[index]
    const trs=(t=[0,0,0],r=[0,0,0,1],s=[1,1,1])=>new T.Matrix4().compose(new T.Vector3(...t),new T.Quaternion(...r),new T.Vector3(...s))
    const matrix=parent.clone().multiply(n.matrix?new T.Matrix4().fromArray(n.matrix):trs(n.translation,n.rotation,n.scale))
    if(n.mesh!=null){
      const attrs=n.extensions?.EXT_mesh_gpu_instancing?.attributes
      const poses=attrs?Object.fromEntries(Object.entries(attrs).map(([k,v])=>[k,accessor(v)])):{}
      const count=attrs?Object.values(poses)[0].length:1
      for(let i=0;i<count;i++){
        const world=matrix.clone().multiply(trs(poses.TRANSLATION?.[i],poses.ROTATION?.[i],poses.SCALE?.[i]))
        objects.push({index,mesh:n.mesh,name:json.meshes[n.mesh].name,world,box:meshBounds[n.mesh].clone().applyMatrix4(world)})
      }
    }
    for(const child of n.children??[])visit(child,matrix)
  }
  for(const root of json.scenes[json.scene??0].nodes)visit(root,new T.Matrix4())
  const buildings=objects.filter(o=>o.name.startsWith('bldg_'))
  const treeSlots=new Map(),placed=[],trees=objects.filter(o=>o.name==='prop_tree')
  const asphaltTiles=objects.filter(o=>/^road_(straight|crossroads|crosswalk)$/.test(o.name)).flatMap(o=>
    json.meshes[o.mesh].primitives.filter(p=>json.materials[p.material].name==='mat_asphalt').map(p=>{
      const a=json.accessors[p.attributes.POSITION]
      return new T.Box3(new T.Vector3(...a.min),new T.Vector3(...a.max)).applyMatrix4(o.world)
    }))
  function containsXZ(box,x,z,margin=0){
    return x>=box.min.x-margin && x<=box.max.x+margin && z>=box.min.z-margin && z<=box.max.z+margin
  }
  const offsets=[]
  for(let dx=-14;dx<=14;dx++)for(let dz=-14;dz<=14;dz++)if(Math.hypot(dx,dz)<=14)offsets.push([dx,dz])
  offsets.sort((a,b)=>Math.hypot(...a)-Math.hypot(...b))
  const originalOverlap=trees.filter(t=>buildings.some(b=>t.box.intersectsBox(b.box))).length
  let moved=0,omitted=0
  for(const tree of trees){
    const slots=treeSlots.get(tree.index)??[];treeSlots.set(tree.index,slots)
    let placement
    for(const [x,z] of offsets){
      const box=tree.box.clone().translate(new T.Vector3(x,0,z)).expandByScalar(.25)
      if(buildings.some(b=>box.intersectsBox(b.box))||placed.some(b=>box.intersectsBox(b)))continue
      const position=new T.Vector3().setFromMatrixPosition(tree.world).add(new T.Vector3(x,0,z))
      // Keep trunks on sidewalks and clear of all the kit's drivable street tiles.
      if(asphaltTiles.some(b=>containsXZ(b,position.x,position.z,.65)))continue
      if(!objects.some(o=>o.name.startsWith('road_') && containsXZ(o.box,position.x,position.z)))continue
      if((x||z) && objects.some(o=>o.name.startsWith('prop_') && o.name!=='prop_tree' &&
        Math.hypot(position.x-o.box.getCenter(new T.Vector3()).x,position.z-o.box.getCenter(new T.Vector3()).z)<1.9))continue
      if(route.path.some(p=>Math.hypot(p[0]-position.x,p[2]-position.z)<route.widthMeters/2+1.5))continue
      placement=tree.world.clone().setPosition(position);placed.push(box)
      if(x||z)moved++
      break
    }
    if(!placement){omitted++;continue}
    slots.push({mesh:tree.mesh,matrix:placement.toArray()})
  }
  for(const [i,nodes] of treeSlots){
    json.nodes[i]={name:'TreeGroup_'+i,children:nodes.map(n=>json.nodes.push(n)-1)}
  }
  // Extract the raised tops of the actual curb and sidewalk tiles for suspension rays.
  const vertices=[],indices=[],weld=new Map(),cache=new Map()
  function triangles(mesh){
    if(cache.has(mesh))return cache.get(mesh)
    const result=[]
    for(const p of json.meshes[mesh].primitives){
      if(!['mat_pavement','mat_concrete'].includes(json.materials[p.material].name))continue
      const points=accessor(p.attributes.POSITION),order=accessor(p.indices).flat()
      for(let i=0;i<order.length;i+=3){
        const tri=order.slice(i,i+3).map(j=>points[j])
        if(tri.every(v=>v[1]>.10))result.push(tri)
      }
    }
    cache.set(mesh,result);return result
  }
  for(const o of objects.filter(o=>o.name.startsWith('road_'))){
    for(const tri of triangles(o.mesh))for(const point of tri){
      const p=new T.Vector3(...point).applyMatrix4(o.world).toArray().map(n=>Math.round(n*10000)/10000)
      const key=p.join(',')
      if(!weld.has(key)){weld.set(key,vertices.length/3);vertices.push(...p)}
      indices.push(weld.get(key))
    }
  }
  if(!placed.length||!indices.length)throw Error('Проверьте деревья и дорожные материалы после импорта')
  console.log('Деревья',trees.length,'исходных пересечений',originalOverlap,'перемещено',moved,'убрано',omitted,'на сцене',placed.length,'пересечений с расширенными границами фасадов',placed.filter(b=>buildings.some(o=>b.intersectsBox(o.box))).length)
  console.log('Бордюры и тротуары',indices.length/3,'треугольников')
  return {vertices,indices}
}
