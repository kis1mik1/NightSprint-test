import * as T from 'three'
import {metalContact,tireSlip} from './contact-effects'
import type {Vehicle} from './vehicle'

// World-space ribbon segments survive camera turns. All buffers are bounded.
export function tireEffects(scene:T.Scene){
  const count=768, vertices=new Float32Array(count*18)
  const trail=new T.BufferGeometry(),positions=new T.BufferAttribute(vertices,3).setUsage(T.DynamicDrawUsage)
  trail.setAttribute('position',positions);trail.setDrawRange(0,0)
  const rubber=new T.Mesh(trail,new T.MeshBasicMaterial({color:0x151220,transparent:true,opacity:.46,
    side:T.DoubleSide,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2}))
  rubber.frustumCulled=false;scene.add(rubber)
  const last=[new T.Vector3(),new T.Vector3()],continuing=[false,false]
  let head=0,used=0,clock=0,emitAt=0,sparkAt=0
  const max=96, xyz=new Float32Array(max*3),life=new Float32Array(max),kind=new Float32Array(max)
  const velocity=new Float32Array(max*3),lifetime=new Float32Array(max)
  const geo=new T.BufferGeometry()
  const attrs=[new T.BufferAttribute(xyz,3),new T.BufferAttribute(life,1),new T.BufferAttribute(kind,1)]
  for(const [i,n] of ['position','life','spark'].entries())geo.setAttribute(n,attrs[i].setUsage(T.DynamicDrawUsage))
  const mat=new T.ShaderMaterial({transparent:true,depthWrite:false,uniforms:{height:{value:700}},
    vertexShader:`attribute float life,spark;uniform float height;varying float fade,metal;
    void main(){vec4 p=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*p;
      fade=life;metal=spark;float size=mix(.28+1.05*(1.-life),.07,spark);
      gl_PointSize=clamp(height*projectionMatrix[1][1]*size/max(1.,-2.*p.z),1.,96.);}`,
    fragmentShader:`varying float fade,metal;void main(){float r=length(gl_PointCoord-.5)*2.;
      float opacity=(1.-smoothstep(.06,1.,r))*fade*mix(.24,1.,metal);if(opacity<.003)discard;
      gl_FragColor=vec4(mix(vec3(.24,.25,.29),vec3(3.8,1.3,.28),metal),opacity);}`})
  const particles=new T.Points(geo,mat);particles.frustumCulled=false;scene.add(particles)
  let particle=0,alive=false
  const here=new T.Vector3()
  function emit(x:number,y:number,z:number,metal:boolean){
    const i=particle++%max,o=i*3,scatter=metal?4:.35
    xyz.set([x,y+.05,z],o)
    velocity.set([(Math.random()-.5)*scatter,metal?1+Math.random()*1.8:.65,(Math.random()-.5)*scatter],o)
    life[i]=1;kind[i]=Number(metal);lifetime[i]=metal?.17+Math.random()*.16:.64+Math.random()*.3
    alive=true
  }
  function mark(a:T.Vector3,b:T.Vector3){
    const length=Math.hypot(b.x-a.x,b.z-a.z)
    if(length<.12 || length>6)return
    const dx=(b.z-a.z)*.092/length,dz=(a.x-b.x)*.092/length
    const p=(n:T.Vector3,side:number)=>[n.x+side*dx,n.y+.025,n.z+side*dz]
    const o=head*18
    vertices.set([...p(a,1),...p(a,-1),...p(b,-1),...p(a,1),...p(b,-1),...p(b,1)],o)
    positions.addUpdateRange(o,18);positions.needsUpdate=true
    head=(head+1)%count;used=Math.min(used+1,count);trail.setDrawRange(0,used*6)
  }
  function reset(){continuing.fill(false);life.fill(0);alive=false;particles.visible=false;used=head=0;trail.setDrawRange(0,0)}
  reset()
  return {reset,resize(height:number){mat.uniforms.height.value=height},
    update(v:Vehicle,dt:number){
      clock+=dt
      if(clock>=emitAt){
        emitAt=clock+.035
        for(let i=0;i<2;i++){
          const w=v.controller.wheelInfos[i+2],slip=tireSlip(v,i+2)
          if(slip<.16){continuing[i]=false;continue}
          const p=w.raycastResult.hitPointWorld
          here.set(p.x,p.y,p.z)
          if(continuing[i])mark(last[i],here)
          last[i].copy(here);continuing[i]=true
          if(slip>.37)emit(p.x,p.y,p.z,false)
        }
        const c=metalContact(v)
        if(c && c.speed>6 && clock>=sparkAt && (c.impact>1 || c.speed>14)){
          sparkAt=clock+.065
          for(let i=0;i<4;i++)emit(c.x,c.y,c.z,true)
        }
      }
      particles.visible=alive
      if(!alive)return
      alive=false
      for(let i=0;i<max;i++){
        if(life[i]<=0)continue
        life[i]=Math.max(0,life[i]-dt/lifetime[i]);alive ||= life[i]>0
        const o=i*3;if(kind[i])velocity[o+1]-=9.8*dt
        for(let k=0;k<3;k++)xyz[o+k]+=velocity[o+k]*dt
      }
      for(const attr of attrs)attr.needsUpdate=true
    },dispose(){particles.removeFromParent();rubber.removeFromParent();geo.dispose();trail.dispose();mat.dispose();rubber.material.dispose()}}
}
