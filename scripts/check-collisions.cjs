const assert=require('node:assert/strict')
const fs=require('node:fs')
const ts=require('typescript')
require.extensions['.ts']=(mod,file)=>{
  const source=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}})
  mod._compile(source.outputText,file)
}
const {Race}=require('../src/game/race.ts')
const {racingCourse}=require('../src/game/track.ts')
const idle={gas:false,brake:false,left:false,right:false}
function place(r,s){
  const p=r.route.at(s)
  r.vehicle.reset(p.x,p.z,Math.atan2(p.fx,p.fz),p.y,s);r.x=p.x;r.z=p.z;r.progress=s
}
for(const model of require('../electron/catalog.ts').cars){
  const packed=fs.readFileSync('public/'+model.file)
  const gltf=JSON.parse(packed.toString('utf8',20,20+packed.readUInt32LE(12)))
  const car=new Race(racingCourse,model.physics).vehicle
  car.controller.wheelInfos.forEach((wheel,i)=>{
    const node=gltf.nodes.find(n=>n.name===(i<2?model.steering[i]:model.wheels[i]))
    const [x,y,z]=node.translation, mount=wheel.chassisConnectionPointLocal
    assert(Math.abs(mount.x-x)<.001 && Math.abs(mount.z-z)<.001 && Math.abs(wheel.radius-y)<.001)
  })
  console.log(model.id,'4 центра колёс сверены с GLB, масса',car.body.mass)
}
const {Vec3,RaycastResult}=require('cannon-es')
for(const model of require('../electron/catalog.ts').cars){
 const r=new Race(racingCourse,model.physics),v=r.vehicle
 while(r.readyIn>0)r.step(idle)
 for(const s of [-4.5,1600,3450,8150,10500,11295]){
  place(r,s)
  const p=r.route.at(s),hit=new RaycastResult()
  v.world.raycastClosest(new Vec3(p.x,p.y+1,-p.z),new Vec3(p.x,p.y-1,-p.z),{collisionFilterMask:2},hit)
  assert(hit.hasHit && Math.abs(hit.hitPointWorld.y-p.y)<.06)
 }
 for(const kmh of [54,108,155]){
  place(r,500);const p=r.route.at(500);v.body.velocity.set(p.fx*kmh/3.6,0,-p.fz*kmh/3.6)
  const heading=v.heading
  for(let i=0;i<42;i++)v.step({...idle,right:true})
  const yaw=Math.abs(v.heading-heading)*180/Math.PI
  assert(yaw>1)
  console.log('TURN',model.id,kmh,'km/h, 350ms heading change',yaw.toFixed(2))
 }
 place(r,470);const p=r.route.at(470);v.body.velocity.set(p.fx*16,0,-p.fz*16)
 let peak=0
 for(let i=0;i<200;i++){
  const angle=v.slipDegrees
  v.step({...idle,right:i<36,handbrake:i<36,left:i>=36&&i<97&&angle< -5})
  peak=Math.max(peak,Math.abs(v.slipDegrees))
 }
 console.log('DRIFT',model.id,peak.toFixed(1),'exit',v.slipDegrees.toFixed(1));assert(peak>10 && Math.abs(v.slipDegrees)<7)
 // Approach the raised boulevard paving with the right tires. The road edge
 // is 14 cm high here. It should compress one side without a barrier impact.
 const curb=r.route.at(400),angle=Math.atan2(curb.fx,curb.fz)+.17,offset=curb.width/2-2.7
 v.reset(curb.x+curb.fz*offset,curb.z-curb.fx*offset,angle,curb.y,400)
 for(let tick=0;tick<120;tick++)v.step(idle)
 v.body.velocity.set(18*Math.sin(angle),0,-18*Math.cos(angle))
 const contactsBefore=v.railContacts
 let curbSignal=0,flatSignal=0
 for(let tick=0;tick<125;tick++){
   v.step(idle)
   const pos=r.route.locate(v.body.position.x,-v.body.position.z,v.body.position.y-.57,v.progress)
   v.progress=pos.s
   curbSignal=Math.max(curbSignal,v.impactMotion.y)
   if(pos.dist<curb.width/2-1.6)flatSignal=Math.max(flatSignal,v.impactMotion.y)
 }
 assert(curbSignal>.3 && flatSignal<.01 && contactsBefore===v.railContacts)
 assert(v.speed*3.6>50)
 console.log('CURB',model.id,'64.8 km/h approach, exit', (v.speed*3.6).toFixed(1), 'km/h')
 place(r,3450);const h=r.route.at(3450)
 v.reset(h.x+h.fz*9.5,h.z-h.fx*9.5,Math.atan2(h.fx,h.fz)+.35,h.y,3450)
 v.body.velocity.set(h.fx*32+h.fz*12,0,-h.fz*32+h.fx*12)
 let impactSpeed=0,exitSpeed=0,normal=0
 for(let i=0;i<190;i++){const prev=v.speed;v.step(idle);if(!impactSpeed && v.railContacts){impactSpeed=prev*3.6;exitSpeed=v.speed*3.6}if(impactSpeed)normal=Math.min(normal,v.body.velocity.x*h.fz+v.body.velocity.z*h.fx)}
 console.log('GUARD',model.id,'entry/exit',impactSpeed.toFixed(1),exitSpeed.toFixed(1),'inward speed',normal.toFixed(1))
 assert(impactSpeed-exitSpeed>5 && impactSpeed-exitSpeed<17 && normal> -2)
 v.reset(h.x+h.fz*9.5,h.z-h.fx*9.5,Math.atan2(h.fx,h.fz)+Math.PI/2,h.y,3450)
 v.body.velocity.set(h.fz*12,0,h.fx*12)
 const previousContacts=v.railContacts
 for(let i=0;i<100 && v.railContacts===previousContacts;i++)v.step(idle)
 assert(v.railContacts>previousContacts)
 for(let i=0;i<48;i++)v.step(idle)
 const atRest=v.body.position.clone()
 for(let i=0;i<120;i++)v.step({...idle,brake:true})
 const clearance=atRest.vsub(v.body.position).dot(new Vec3(h.fz,0,h.fx))
 console.log('REVERSE',model.id,'1s after impact',(-v.signedSpeed*3.6).toFixed(1),'km/h,',clearance.toFixed(2),'m')
 assert(clearance>3 && v.signedSpeed< -5)
 // Use the port straight to isolate the gearbox from corner entry.
 place(r,5650)
 const shifts=[]
 let prevGear=1
 for(let tick=0;tick<1850;tick++){
   v.progress=r.route.locate(v.body.position.x,-v.body.position.z,v.body.position.y-.57,v.progress).s
   v.step({...idle,gas:true})
   if(v.engine.gear!==prevGear){
     assert.equal(v.engine.gear,prevGear+1)
     shifts.push(Math.round(v.speed*3.6))
     prevGear=v.engine.gear
   }
 }
 assert(shifts.length>=3 && shifts.every((v,i)=>!i || v>shifts[i-1]+10))
 console.log('UPSHIFTS',model.id,shifts,'km/h')
 place(r,3450)
 assert.equal(v.engine.gear,1);assert.equal(v.engine.rpm,900)
 const g=r.route.gates[0];place(r,g.s+9);r.step(idle);assert(r.missed && r.next===0);r.recover();assert(r.progress<g.s)
 r.vehicle.sections.dispose()
}

// The accelerated octree query must agree with Cannon's original ray test on both verges.
const r=new Race(racingCourse),v=r.vehicle,rayFrom=new Vec3(),rayTo=new Vec3()
let compared=0,oldCandidates=0,newCandidates=0
for(let station=0;station<r.route.length;station+=75){
 place(r,station)
 const p=r.route.at(station),trees=v.world.bodies.flatMap(b=>b.shapes.filter(m=>m.tree).map(m=>m.tree))
 const own=trees.map(tree=>tree.aabbQuery)
 for(const offset of [0,p.width/2-.2,p.width/2+1,-p.width/2-2]){
   rayFrom.set(p.x+p.fz*offset,p.y+2,-p.z+p.fx*offset)
   rayTo.set(rayFrom.x+.15,p.y-4,rayFrom.z-.07)
   const hit=[]
   for(const original of [true,false]){
     trees.forEach((tree,i)=>{const query=original?Object.getPrototypeOf(tree).aabbQuery:own[i];tree.aabbQuery=function(box,out){
       const n=out.length;query.call(this,box,out)
       if(original)oldCandidates+=out.length-n;else newCandidates+=out.length-n;return out}})
     const result=new RaycastResult()
     v.world.raycastClosest(rayFrom,rayTo,{collisionFilterMask:2,skipBackfaces:true},result)
     hit.push(result.hasHit?result.distance:-1)
   }
   assert(Math.abs(hit[0]-hit[1])<.00001)
   compared++
 }
 trees.forEach((tree,i)=>tree.aabbQuery=own[i])
}
console.log('ROAD QUERIES',compared,'equal, candidates',oldCandidates,'->',newCandidates)
v.sections.dispose()
