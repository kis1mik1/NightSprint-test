import { Body, Box, Sphere, RaycastResult, ContactMaterial, ContactEquation, Material, SAPBroadphase, RaycastVehicle, Vec3, World } from 'cannon-es'
import {racingCourse} from './track'
import {coastalColliders,roadLayer} from './coastal-collisions'
import {Powertrain} from './powertrain'
import {cars} from '../../electron/catalog'
import type { Controls } from './race'

export const physicsStep = 1 / 120
const wheelRadius = 0.35
const restLength = 0.30
const forwardAxis = new Vec3(0, 0, -1)
const rightAxis = new Vec3(1, 0, 0)
const idleHeight = wheelRadius + restLength - 9.81 / (4 * 32)

// RaycastVehicle calls World.rayTest for suspension. Roadside geometry receives chassis impacts.
class DrivingWorld extends World {
  override rayTest(from:Vec3,to:Vec3,result:Parameters<World['rayTest']>[2]){
    if(result instanceof RaycastResult)this.raycastClosest(from,to,{skipBackfaces:true,collisionFilterMask:roadLayer},result)
    else super.rayTest(from,to,result)
  }
}

export class Vehicle {
  readonly world = new DrivingWorld({ gravity: new Vec3(0, -9.81, 0) })
  readonly body = new Body({
    mass: 1250,
    position: new Vec3(0, idleHeight, 0),
    angularDamping: 0.24,
    linearDamping: 0.014
  })
  readonly controller = new RaycastVehicle({
    chassisBody: this.body, indexRightAxis: 0, indexUpAxis: 1, indexForwardAxis: 2
  })
  private readonly forward = new Vec3()
  private readonly lateral = new Vec3()
  private readonly hub = new Vec3()
  readonly engine:Powertrain
  private drifting=false
  private brakePedal=0
  // Local chassis acceleration from solid contact, sampled by the chase camera.
  readonly impactMotion=new Vec3()
  private impactStrength=0
  private steering = 0
  private reverse = false
  private readonly impactNormal = new Vec3()
  private readonly impactImpulse = new Vec3()
  private impactTicks = 0
  private rearGrip = 1
  signedSpeed = 0
  readonly priorWheels=Array.from({length:4},()=>({rotation:0,steer:0,length:restLength,misses:3,point:new Vec3(),normal:new Vec3()}))

  speed = 0
  heading = 0
  slipDegrees = 0
  railContacts = 0

  readonly sections:ReturnType<typeof coastalColliders>
  progress=0
  constructor(private readonly route=racingCourse,private readonly spec=cars[0].physics) {
    this.engine=new Powertrain(spec.transmission,spec.rearRadius)
    const broadphase = new SAPBroadphase(this.world)
    broadphase.axisIndex = 2
    broadphase.useBoundingBoxes=true
    this.world.broadphase = broadphase
    const chassis = new Material('chassis'), rail = new Material('rail')
    this.body.material = chassis
    this.body.addEventListener('collide', (event:{body:Body;contact:ContactEquation})=>{
      if(event.body.material!==rail)return
      this.railContacts++
      const contact=event.contact
      const sign=contact.bi===this.body?-1:1
      const normal=contact.ni
      const approach=-sign*this.body.velocity.dot(normal)
      if(approach>2 && Math.abs(normal.y)<.45 && !this.impactTicks){
        this.impactNormal.set(sign*normal.x,0,sign*normal.z)
        this.impactNormal.normalize()
        this.impactStrength=Math.min(1,approach/12)
        this.impactTicks=12
        this.impactMotion.x=this.impactStrength*this.impactNormal.dot(this.lateral)
        this.impactMotion.z=this.impactStrength*this.impactNormal.dot(this.forward)
        // Sliding friction can consume only a fraction of the incoming normal
        // momentum. Apply it at the contact patch so the struck corner can rotate.
        const arm=contact.bi===this.body?contact.ri:contact.rj
        const tangent=this.impactImpulse.set(this.impactNormal.z,0,-this.impactNormal.x)
        const along=this.body.velocity.dot(tangent)+this.body.angularVelocity.y*(arm.z*tangent.x-arm.x*tangent.z)
        const loss=Math.min(Math.abs(along)*.35,approach*.14)
        tangent.scale(-Math.sign(along)*loss*this.body.mass,tangent)
        this.body.applyImpulse(tangent,arm)
      }
    })
    this.world.addContactMaterial(new ContactMaterial(chassis, rail, {friction:.035,restitution:0,contactEquationStiffness:5e6,contactEquationRelaxation:7}))
    this.sections=coastalColliders(this.world,rail)
    this.body.mass=spec.mass
    this.body.addShape(new Box(new Vec3(spec.width*.48,.24,spec.length*.49)),new Vec3(0,-.08,0))
    this.body.addShape(new Box(new Vec3(spec.width*.36,(spec.height-.74)/2,spec.length*.23)),new Vec3(0,(spec.height+.74)/2-idleHeight,0))
    // Cannon supports sphere–Trimesh contacts. These pads are inside the bodywork and
    // support the underside and roof when the four suspension rays lose the ground.
    for(const roof of [false,true])for(const x of [-1,1])for(const z of [-1,1]){
      const pad=new Sphere(roof?.15:.14)
      pad.collisionFilterMask=roadLayer
      this.body.addShape(pad,new Vec3(x*spec.width*(roof?.26:.38),
        roof?spec.height-idleHeight-.15:-.18,z*spec.length*(roof?.16:.36)))
    }
    this.body.updateMassProperties()
    for (const z of [spec.frontZ,spec.rearZ]) {
      const radius=z<0?spec.frontRadius:spec.rearRadius
      const halfTrack=z<0?spec.frontX:spec.rearX
      for (const x of [-halfTrack,halfTrack]) {
        this.controller.addWheel({
          chassisConnectionPointLocal: new Vec3(x,radius-wheelRadius,z),
          directionLocal: new Vec3(0, -1, 0),
          axleLocal: new Vec3(1, 0, 0),
          radius,
          suspensionRestLength: restLength,
          suspensionStiffness: 32,
          dampingCompression: z<0?4.25:4.0,
          dampingRelaxation: z<0?5.0:5.25,
          maxSuspensionTravel: 0.18,
          rollInfluence: spec.mass>1400?.18:.15,
          frictionSlip: 1.35,
          isFrontWheel: z < 0
        })
      }
    }
    this.controller.addToWorld(this.world)
    this.updatePose()
  }

  reset(x:number, z:number, heading:number,groundY=0,progress=0) {
    this.progress=progress;this.sections.update(progress,true)
    this.body.position.set(x,idleHeight+groundY,-z)
    this.body.quaternion.setFromEuler(0,-heading,0)
    this.body.previousPosition.copy(this.body.position)
    this.body.interpolatedPosition.copy(this.body.position)
    this.body.previousQuaternion.copy(this.body.quaternion)
    this.body.interpolatedQuaternion.copy(this.body.quaternion)
    this.body.velocity.setZero(); this.body.angularVelocity.setZero()
    this.body.force.setZero(); this.body.torque.setZero()
    this.body.aabbNeedsUpdate = true
    this.body.wakeUp()
    this.engine.reset();this.drifting=false;this.brakePedal=0
    this.steering = 0;this.rearGrip=1;this.reverse=false;this.impactTicks=0;this.impactMotion.setZero()
    for(const w of this.priorWheels){w.rotation=w.steer=0;w.length=restLength;w.misses=3}
    for (const wheel of this.controller.wheelInfos) {
      wheel.rotation = wheel.deltaRotation = wheel.steering = wheel.engineForce = wheel.brake = 0
      wheel.suspensionLength = restLength
    }
    this.updatePose()
  }

  private updatePose() {
    this.body.vectorToWorldFrame(forwardAxis, this.forward)
    this.body.vectorToWorldFrame(rightAxis, this.lateral)
    const longitudinal = this.body.velocity.dot(this.forward)
    this.signedSpeed=longitudinal
    this.heading = Math.atan2(this.forward.x, -this.forward.z)
    this.speed = Math.hypot(this.body.velocity.x, this.body.velocity.z)
    this.slipDegrees = Math.atan2(this.body.velocity.dot(this.lateral), Math.max(0.5, Math.abs(longitudinal))) * 180 / Math.PI
  }

  step(input: Controls) {
    this.sections.update(this.progress)
    const v = this.body.velocity.dot(this.forward)
    const parkingLimit=0.65/(1+Math.abs(v)*.035)
    const wheelbase=this.spec.rearZ-this.spec.frontZ
    // At speed a saturated front tire needs only a small steering angle.
    const fastTurn=Math.max(0,Math.min(1,(v-19)/22))
    const gripLimit=.095+.034*fastTurn+Math.atan(wheelbase*this.spec.grip*9.81/Math.max(1,v*v))
    const steerLimit=input.handbrake || this.drifting ? parkingLimit : Math.min(parkingLimit,gripLimit)
    const target = (Number(input.left) - Number(input.right)) * steerLimit
    const catching=this.slipDegrees*target<0 && Math.abs(this.slipDegrees)>7
    const delta = physicsStep*(catching?5.6:target===0?3.9:3.65)/(1+Math.abs(v)*.011)
    this.steering += Math.max(-delta, Math.min(delta, target - this.steering))

    // One pedal brakes to a walking pace, then engages the opposite gear.
    // Latch the gear so contact solver jitter cannot repeatedly reapply the brakes.
    if(Math.hypot(this.body.velocity.x,this.body.velocity.z)<.85){
      if(input.brake)this.reverse=true
      else if(input.gas)this.reverse=false
    }
    const braking=input.brake?!this.reverse:input.gas && this.reverse
    const grounded=this.controller.wheelInfos[2].isInContact || this.controller.wheelInfos[3].isInContact
    let drive=this.engine.force(v,this.reverse,!braking && (this.reverse?input.brake:input.gas),grounded,physicsStep)
    if(this.reverse)drive*=Math.max(0,1-Math.max(0,-v)/16)
    this.brakePedal+=Math.max(-physicsStep*15,Math.min(physicsStep*12,Number(braking)-this.brakePedal))
    const handbrake=Boolean(input.handbrake)
    const demand=Math.min(1,Math.abs(this.steering)/.23)
    const slip=Math.abs(this.slipDegrees)
    const driftEntry=handbrake && v>7 && demand>.28 && grounded
    if(driftEntry)this.drifting=true
    else if(!grounded || v<3 || (!handbrake && slip<4))this.drifting=false

    // The throttle by itself must leave lateral grip available. A handbrake
    // entry transfers grip progressively back to the rear axle as sideslip grows.
    const holding=this.drifting && (handbrake || input.gas) && !catching
    const stretch=Math.max(0, Math.min(1,(slip-12)/17))
    // Reduce rear grip only as the steering builds. Once the requested slip
    // is reached, grow the tire envelope again even with the key held.
    const unwinding=target*this.slipDegrees<0 && slip>2
    const cornering=grounded && !unwinding && target*this.steering>0
      ? Math.min(1,Math.abs(this.steering)/steerLimit)*fastTurn : 0
    const desiredSlip=cornering*(braking?12:input.gas?3.5:0)
    const gripReturn=desiredSlip>0?Math.min(1,slip/desiredSlip):1
    // At high speed a loaded rear axle can retain full grip even at steering lock.
    // Briefly reduce the reserve on power, releasing it as soon as slip develops.
    const transmission=this.engine.spec
    const nearLimiter=this.engine.gear===transmission.ratios.length
      ? Math.max(0,Math.min(1,(this.engine.rpm/transmission.upshift-.92)/.08)) : 0
    const highGear=this.engine.gear>=transmission.ratios.length-1
    const highSpeed=highGear ? Math.min(1,Math.max(0,(v-45)/17)) : 0
    const initialReserve=highSpeed*.16*Math.max(0,1-slip/2.5)
    const gripReduction=braking?.70:.26+Math.max(initialReserve,.035*nearLimiter)*this.engine.load
    const cornerGrip=1-cornering*gripReduction*(1-gripReturn*gripReturn)
    const targetGrip=holding ? (handbrake?.27:.62)+(handbrake?.73:.38)*stretch : cornerGrip
    const response=targetGrip<this.rearGrip?18:unwinding?12:highSpeed>.5?10:4
    this.rearGrip+=(targetGrip-this.rearGrip)*(1-Math.exp(-response*physicsStep))
    if(handbrake)drive*=.16
    const rearBrake=handbrake? (this.drifting?10200*(1-.7*stretch):11200):0

    for (const [i, wheel] of this.controller.wheelInfos.entries()) {
      // Classify each tyre independently when the car straddles the verge.
      const point = this.body.pointToWorldFrame(wheel.chassisConnectionPointLocal, this.hub)
      const surface=this.route.locate(point.x,-point.z,point.y-.55,this.progress)
      const asphalt=surface.dist<=surface.width/2
      const previous=this.priorWheels[i]
      previous.rotation=wheel.rotation;previous.steer=wheel.steering;previous.length=wheel.suspensionLength
      if(wheel.isInContact && wheel.raycastResult.hasHit){
        previous.misses=0
        previous.point.copy(wheel.raycastResult.hitPointWorld)
        previous.normal.copy(wheel.raycastResult.hitNormalWorld)
      }else previous.misses=Math.min(3,previous.misses+1)
      wheel.frictionSlip = (asphalt ? this.spec.grip*1.16 : .73)*(i>=2?(1.16+.30*fastTurn)*this.rearGrip:1.07+.20*fastTurn)
      this.controller.setSteeringValue(i < 2 ? this.steering : 0, i)
      const rollingResistance = (asphalt ? 24 : 460) * Math.max(-1, Math.min(1, v))
      this.controller.applyEngineForce((i >= 2 ? drive / 2 : 0) - rollingResistance, i)
      // cannon-es expects brake impulse per step, engine force in newtons.
      const brakeForce = (this.brakePedal * (i < 2 ? 4400 : 2470))+(i>=2 ? rearBrake : 0)
      this.controller.setBrake(brakeForce * this.spec.brakes * physicsStep, i)
    }
    // Vehicle +Y yaw and signed lateral slip grow in the same direction.
    // Bound the requested yaw rate by the lateral acceleration available at
    // the current speed. Countersteer and neutral steering aim for low slip.
    const releasing=highSpeed>.5 && (target===0 || unwinding) && !holding
    const freeSlip=releasing?1:3
    if(grounded && v>4 && slip>freeSlip){
      const drifting=this.drifting && holding
      const allowance=drifting ? 17*demand : Math.max(freeSlip,desiredSlip)
      const excess=Math.max(0,slip-allowance)
      const yawLimit=(this.spec.grip*9.81)/Math.max(8,v)
      const bicycle=v*Math.tan(releasing?target:this.steering)/(this.spec.rearZ-this.spec.frontZ)
      const requested=Math.max(-yawLimit,Math.min(yawLimit,bicycle))
      const signed=Math.sign(this.slipDegrees)
      const error=signed*(this.body.angularVelocity.y-requested)+excess*Math.PI/180*3.4
      if(error>0 && (!drifting || slip>10)){
        const support=this.controller.wheelInfos.reduce((sum,w)=>sum+(w.isInContact?w.suspensionForce:0),0)
        const moment=Math.min(support*(this.spec.rearZ-this.spec.frontZ)*.65,
          error*this.body.inertia.y*9)
        this.body.torque.y-=signed*moment*Math.min(1,(slip-freeSlip)/(releasing?2:5))
      }
    }
    // Aerodynamic load acts through the chassis and the existing tire solver.
    if(v>12 && this.controller.wheelInfos.some(w=>w.isInContact)){
      this.body.force.y-=this.spec.mass*Math.min(7,.0021*v*v)
    }
    const drag=.43*this.speed
    this.body.force.x-=drag*this.body.velocity.x
    this.body.force.z-=drag*this.body.velocity.z
    this.impactMotion.scale(Math.exp(-physicsStep*10),this.impactMotion)
    this.world.step(physicsStep)
    // An abrupt compression at a raised pavement edge is distinct from the
    // gradual travel on a bank or a grade. Keep the existing suspension solver.
    if(v>3)for(const [i,wheel] of this.controller.wheelInfos.entries()){
      const before=this.priorWheels[i]
      const travel=before.length-wheel.suspensionLength
      if(!wheel.isInContact || before.misses>2 || travel<=.045)continue
      const hit=wheel.raycastResult.hitPointWorld
      const rise=(hit.x-before.point.x)*before.normal.x+(hit.y-before.point.y)*before.normal.y+(hit.z-before.point.z)*before.normal.z
      if(rise>.035){
        const bump=Math.min(1,(travel-.045)/.11)
        this.impactMotion.y=Math.max(this.impactMotion.y,bump)
        this.impactMotion.x=Math.max(-1,Math.min(1,this.impactMotion.x+Math.sign(wheel.chassisConnectionPointLocal.x)*bump*.35))
      }
    }
    if(this.impactTicks>0){
      this.impactTicks--
      // Dissipate compression energy at the barrier, preserving tangential travel.
      // Release immediately when the driver powers away from the contact.
      const powerAway=drive*this.forward.dot(this.impactNormal)>0
      if(powerAway)this.impactTicks=0
      else{
        const rebound=this.body.velocity.dot(this.impactNormal)
        if(rebound>.45){
          this.impactNormal.scale((.45-rebound)*this.body.mass,this.impactImpulse)
          this.body.applyImpulse(this.impactImpulse)
        }
        this.body.angularVelocity.y*=1-.12*this.impactStrength
      }
    }
    this.updatePose()
  }
}
