import * as T from 'three'
import {type Race} from './race'
import {racingCourse as route, survey} from './track'
import {loadCoastal} from './coastal.mjs'
import {loadCar,disposeArt,contactShadow} from './car-art'
import {worldArt,importSet,instanceArt} from './world-art'
import {tireEffects} from './tire-effects'
import {nightRenderer} from './night-render'
import type {Selection} from '../../electron/catalog'

export async function createScene(canvas:HTMLCanvasElement,selection:Selection) {
  const manifest=await worldArt(), renderer=nightRenderer(canvas)
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(61,1,.12,2400)
  const start=route.at(0),coast=await loadCoastal({scene,renderer:renderer.gl,baseURL:new URL('assets/coastal-sprint/',document.baseURI)})
  renderer.gl.toneMappingExposure=.91
  const roadObject=coast.root.getObjectByName('ApprovedRoad') as T.Mesh
  // Extend only outside the survey. The finish stays at the final surveyed station.
  for(const [a,b] of [[survey.rows[0],survey.rows[1]],[survey.rows.at(-2)!,survey.rows.at(-1)!]]){
    const geometry=new T.BufferGeometry()
    geometry.setAttribute('position',new T.Float32BufferAttribute([...a.slice(6,12),...b.slice(6,12)],3))
    geometry.setAttribute('uv',new T.Float32BufferAttribute([0,a[0]/6,a[5]/6,a[0]/6,0,b[0]/6,b[5]/6,b[0]/6],2))
    geometry.setIndex([0,3,2,0,1,3]);geometry.computeVertexNormals()
    const apron=new T.Mesh(geometry,roadObject.material);apron.receiveShadow=true;coast.addRoadApron(apron)
  }
  let art:Awaited<ReturnType<typeof loadCar>>,signal:T.MeshStandardMaterial|undefined
  try{
    const identity={scale:1,yaw:0,position:[0,0,0] as [number,number,number]}
    const gantries=[start,route.at(route.length)].map(p=>({position:[p.x,p.y,-p.z],yawRadians:-Math.atan2(p.fx,p.fz),width:p.width}))
    const gantry=await importSet(scene,{...identity,file:manifest.gantry})
    if(gantry){
      gantry.traverse(o=>{if(o instanceof T.Mesh && o.material.name==='StartLensRed')signal=o.material})
      const matrices=gantries.map(p=>{
        const pose=new T.Object3D();pose.position.fromArray(p.position);pose.rotation.y=p.yawRadians
        pose.scale.x=(p.width+2)/new T.Box3().setFromObject(gantry).getSize(new T.Vector3()).x;pose.updateMatrix();return pose.matrix
      })
      scene.add(instanceArt(gantry,matrices))
    }
    art=await loadCar(selection)
  } catch(error){coast.dispose();disposeArt(scene);renderer.dispose();throw error}

  const car=new T.Group();car.add(art.root);art.root.position.y=-.57;scene.add(car)
  const underbody=contactShadow(2.45,4.85)
  scene.add(underbody)
  const shadowUp=new T.Vector3(),worldUp=new T.Vector3(0,1,0),shadowYaw=new T.Quaternion()
  function groundShadow(x:number,z:number,y:number,heading:number,s:number){
    const road=route.at(s),ahead=route.at(s+1)
    const rise=(ahead.y-road.y)/Math.max(.001,Math.hypot(ahead.x-road.x,ahead.z-road.z))
    shadowUp.set(-road.fx*rise,1,road.fz*rise).normalize()
    underbody.position.set(x,road.y+.044,-z)
    underbody.quaternion.setFromUnitVectors(worldUp,shadowUp).multiply(shadowYaw.setFromAxisAngle(worldUp,-heading))
    underbody.material.opacity=.58*(1-T.MathUtils.smoothstep(y-road.y,.65,1.35))
  }
  for(const side of [-1,1]){
    // A broad low beam keeps facade details visible at bumper distance.
    // The intensity/decay pair preserves illuminance at 25 m on the road.
    const lamp=new T.SpotLight(0xfff0d7,172,94,.34,.72,1.33)
    lamp.position.set(side*.68,.10,-1.7);lamp.target.position.set(side*2.0,-.72,-31)
    car.add(lamp,lamp.target)
  }
  // Gate light strips have no solid uprights inside the playable lane.
  const markers=route.gates.map((p,i)=>{
    const mat=new T.MeshBasicMaterial({color:new T.Color(i===route.gates.length-1?0xff9951:0x42dbc9).multiplyScalar(2.6)})
    const group=new T.Group();group.position.set(p.x,p.y+.065,-p.z);group.rotation.y=-Math.atan2(p.fx,p.fz)
    const width=p.positive+p.negative
    const strip=new T.Mesh(new T.BoxGeometry(width,.025,.18),mat);strip.position.x=(p.positive-p.negative)/2;group.add(strip)
    for(const side of [-1,1]){
      const edge=new T.Mesh(new T.BoxGeometry(.14,.035,1.4),mat)
      edge.position.set((side<0?-p.negative:p.positive),.006,.56);group.add(edge)
    }
    scene.add(group);return mat
  })
  const moon=new T.DirectionalLight(0xb5c9e8,.64)
  moon.castShadow=true;moon.shadow.mapSize.set(1024,1024);moon.shadow.normalBias=.035
  Object.assign(moon.shadow.camera,{left:-14,right:14,top:14,bottom:-14,near:1,far:65})
  moon.shadow.camera.updateProjectionMatrix();scene.add(moon,moon.target)
  roadObject.receiveShadow=true
  const sunOffset=new T.Vector3(-14,26,13)
  const lightRight=new T.Vector3(sunOffset.z,0,-sunOffset.x).normalize()
  const lightUp=new T.Vector3().crossVectors(sunOffset,lightRight).normalize()
  const texel=28/moon.shadow.mapSize.x
  function lighting(x:number,z:number,y:number){
    const anchor=moon.target.position.set(x,y,-z)
    for(const axis of [lightRight,lightUp]){
      const offset=anchor.dot(axis)
      anchor.addScaledVector(axis,Math.round(offset/texel)*texel-offset)
    }
    moon.position.copy(anchor).add(sunOffset)
  }
  // Compile the district materials during loading, before the race clock starts.
  scene.traverse(o=>{if(o instanceof T.Light || o===car)o.layers.enable(1)})
  car.traverse(o=>o.layers.enable(1))
  const effects=tireEffects(scene)
  await coast.warm(camera)
  let snap=true,lastGate=-1,lastSignal=-1
  const rotation=new T.Quaternion(),direction=new T.Vector3()
  let chaseYaw=0, finishTime=0,boom=0,chaseHeight=0
  let previousSpeed=0,previousGear=1,surge=0,shiftKick=0
  const eye=new T.Vector3(),target=new T.Vector3()
  function resize(){camera.aspect=renderer.resize();effects.resize(canvas.height);camera.updateProjectionMatrix()}
  const observer=new ResizeObserver(resize);observer.observe(canvas);resize()
  return {
    reset(){snap=true;effects.reset()},
    showcase(t:number){
      const start=route.at(568)
      car.position.set(start.x,start.y+.57,-start.z);car.rotation.y=-Math.atan2(start.fx,start.fz)
      groundShadow(start.x,start.z,start.y+.57,Math.atan2(start.fx,start.fz),568)
      lighting(start.x,start.z,start.y)
      camera.fov=43;camera.updateProjectionMatrix()
      const forward=3.25+.48*Math.sin(t/7),side=-5.15
      camera.position.set(start.x+forward*start.fx+side*start.fz,start.y+1.25+.13*Math.cos(t/5),-start.z-forward*start.fz+side*start.fx)
      const dx=start.x-camera.position.x,dz=-start.z-camera.position.z,d=Math.hypot(dx,dz)
      camera.lookAt(start.x+1.65*dz/d,start.y+.76,-start.z-1.65*dx/d);coast.update(camera,568,t);renderer.draw(scene,camera)
    },
    render(r:Race,dt:number,alpha:number){
      const {body}=r.vehicle
      const t=r.finished?1:alpha
      car.position.set(body.previousPosition.x,body.previousPosition.y,body.previousPosition.z).lerp(body.position,t)
      car.quaternion.copy(body.previousQuaternion).slerp(rotation.copy(body.quaternion),t)
      art.pose(r.vehicle,t)
      if(r.next!==lastGate){markers.forEach((m,i)=>m.color.set(i<r.next?0x567475:i===route.gates.length-1?0xff9659:0x42dbc9).multiplyScalar(i===r.next?3:1));lastGate=r.next}
      const phase=r.readyIn>0?Math.ceil(r.readyIn):0
      if(signal && phase!==lastSignal){
        signal.emissive.set(phase?0xff1525:0x21ff9d);signal.emissiveIntensity=phase?2.4-.35*phase:2.4
        lastSignal=phase
      }
      const x=car.position.x,z=-car.position.z
      lighting(x,z,car.position.y)
      direction.set(0,0,-1).applyQuaternion(car.quaternion)
      const yaw=Math.atan2(direction.x,-direction.z)
      groundShadow(x,z,car.position.y,yaw,r.progress)
      const pathYaw=Math.atan2(body.velocity.x,-body.velocity.z)
      const wrapped=(a:number)=>Math.atan2(Math.sin(a),Math.cos(a))
      const drift=T.MathUtils.smoothstep(Math.abs(r.vehicle.slipDegrees),5,25)
      const desired=yaw+(r.vehicle.signedSpeed>5?(.28+.26*drift)*wrapped(pathYaw-yaw):0)
      chaseYaw=snap?desired:chaseYaw+wrapped(desired-chaseYaw)*(1-Math.exp(-dt*9))
      finishTime=r.finished?finishTime+Math.min(dt,.1):0
      const intro=T.MathUtils.smoothstep(r.readyIn,.3,3)
      const closing=1-Math.exp(-finishTime*1.3)
      const cameraYaw=chaseYaw-intro*.95+closing*.98
      const sx=Math.sin(cameraYaw),cz=Math.cos(cameraYaw)
      const speed=r.vehicle.speed
      const pace=T.MathUtils.smoothstep(speed,0,85)
      const acceleration=snap||dt<=0?0:T.MathUtils.clamp((speed-previousSpeed)/dt,-13,10)
      surge=snap?0:T.MathUtils.damp(surge,acceleration*.036,4,dt)
      if(!snap && previousGear!==r.vehicle.engine.gear)shiftKick=.065
      shiftKick=snap?0:shiftKick*Math.exp(-dt*9)
      previousGear=r.vehicle.engine.gear;previousSpeed=speed
      const fov=60+23*pace+surge*1.1-5*intro-5*closing
      camera.fov=T.MathUtils.damp(camera.fov,fov,3,Math.min(dt,.1));camera.updateProjectionMatrix()
      const impact=r.vehicle.impactMotion
      const distance=5.15+pace*1.05+surge+shiftKick+impact.z*.28
      const desiredX=x-sx*distance,desiredZ=z-cz*distance
      const behind=route.locate(desiredX,desiredZ,car.position.y-.57,r.progress)
      let eyeX=desiredX,eyeZ=desiredZ
      if(behind.dist>behind.width/2+.5){
        // Keep the eye on the roadway when the car stops against the rail.
        // Pulling the boom down to zero put the camera inside the rear glass.
        const center=route.at(behind.s)
        const inside=Math.min(1,(behind.width/2+.25)/Math.max(.1,behind.dist))
        eyeX=center.x+(desiredX-center.x)*inside
        eyeZ=center.z+(desiredZ-center.z)*inside
      }
      const clearance=Math.hypot(x-eyeX,z-eyeZ)
      const compressed=1-T.MathUtils.smoothstep(clearance,1.8,4.0)
      boom=snap?compressed:T.MathUtils.damp(boom,compressed,9,dt)
      chaseHeight=snap?car.position.y:T.MathUtils.damp(chaseHeight,car.position.y,12,dt)
      eye.set(eyeX,chaseHeight+1.58+.29*pace-.8*intro-.6*closing+boom*2.7-impact.y*.12,-eyeZ)
      const ahead=route.at(Math.min(route.length,r.progress+10+pace*6))
      const peek=(1-intro)*(1-closing)*T.MathUtils.clamp(r.vehicle.signedSpeed/16,0,1)*.19
      const look=7*(1-intro)*(1-closing)*(1-boom)
      target.set(T.MathUtils.lerp(x+sx*look,ahead.x,peek),T.MathUtils.lerp(car.position.y+.38,ahead.y+1.0,peek),T.MathUtils.lerp(-z-cz*look,-ahead.z,peek))
      camera.position.copy(eye);camera.lookAt(target)
      camera.rotateZ(-impact.x*.027);snap=false
      effects.update(r.vehicle,Math.min(dt,.08))
      coast.update(camera,r.progress,r.elapsed);renderer.draw(scene,camera,speed*(1-closing))
    },
    dispose(){
      observer.disconnect();effects.dispose();moon.shadow.dispose();coast.dispose()
      scene.traverse(o=>{if(o instanceof T.InstancedMesh)o.dispose()})
      disposeArt(scene)
      renderer.dispose()
    }
  }
}
