import {cars} from '../../electron/catalog'
import { Vehicle, physicsStep } from './vehicle'

import {racingCourse} from './track'
export {gates,road} from './track'

export type Controls = { gas: boolean; brake: boolean; left: boolean; right: boolean; handbrake?:boolean }
export class Race {
  x = 0
  z = 0
  heading = 0
  speed = 0
  readyIn = 3
  elapsed = 0
  next = 0
  finished = false
  missed = false

  readonly vehicle:Vehicle
  progress = 0
  constructor(readonly route=racingCourse,spec=cars[0].physics) {
    this.vehicle=new Vehicle(route,spec)
    this.progress=-4.5;this.safeProgress=-4.5
    const p=route.at(this.progress)
    this.x=p.x;this.z=p.z;this.vehicle.reset(p.x,p.z,Math.atan2(p.fx,p.fz),p.y,this.progress);this.heading=this.vehicle.heading
  }
  private countdownTicks = 360

  private safeProgress = 0
  private tippedTime = 0
  recover() {
    if (this.finished || this.countdownTicks > 0) return
    this.progress=Math.max(-8,Math.min(this.safeProgress,this.progress,this.route.gates[this.next].s-5))
    const p=this.route.at(this.progress)
    this.vehicle.reset(p.x,p.z,Math.atan2(p.fx,p.fz),p.y,this.progress)
    this.x=p.x;this.z=p.z;this.speed=0;this.heading=this.vehicle.heading
    this.tippedTime = 0; this.missed = false
  }

  step(input: Controls) {
    if(this.finished){
      if(this.vehicle.speed>.18){
        this.vehicle.step({gas:false,brake:this.vehicle.signedSpeed>.9,left:false,right:false,handbrake:true})
        this.x=this.vehicle.body.position.x;this.z=-this.vehicle.body.position.z
        this.progress=this.vehicle.progress=this.route.locate(this.x,this.z,this.vehicle.body.position.y-.57,this.progress).s
        this.heading=this.vehicle.heading;this.speed=this.vehicle.speed
      }else this.speed=0
      return
    }
    if (this.countdownTicks > 0) {
      this.readyIn = --this.countdownTicks * physicsStep
      return
    }
    this.vehicle.step(input)
    const dx = this.vehicle.body.position.x - this.x
    const dz = -this.vehicle.body.position.z - this.z
    this.speed = this.vehicle.speed
    this.heading = this.vehicle.heading
    const gate = this.route.gates[this.next]
    const body = this.vehicle.body
    const up = 1-2*(body.quaternion.x**2+body.quaternion.z**2)
    this.tippedTime = up < 0.48 ? this.tippedTime + physicsStep : 0
    const z = -body.position.z
    const pos=this.route.locate(body.position.x,z,body.position.y-.57,this.progress)
    if (pos.s < -14 || body.position.y < pos.y-.5 || body.position.y > pos.y+3.4 || this.tippedTime > 0.55 ||
        pos.dist > pos.width/2+8) {
      this.recover(); this.elapsed += physicsStep
      return
    }
    const grounded = this.vehicle.controller.wheelInfos.filter(w=>w.isInContact).length >= 2
    this.progress=this.vehicle.progress=pos.s
    if(grounded && up>.85 && pos.dist<pos.width/3 && pos.s<gate.s-5)this.safeProgress=pos.s
    const before=(this.x-gate.x)*gate.fx+(this.z-gate.z)*gate.fz
    const travel=dx*gate.fx+dz*gate.fz
    if(Math.abs(pos.s-gate.s)<10 && Math.abs(body.position.y-.57-gate.y)<1.25 && up>.6 && grounded && before<0 && before+travel>=0 && Math.hypot(dx,dz)<1) {
      const fraction=-before/travel
      const lateral=(this.x+dx*fraction-gate.x)*gate.fz-(this.z+dz*fraction-gate.z)*gate.fx
      if(lateral>=-gate.negative && lateral<=gate.positive) {
        this.next++
        this.missed = false
        if (this.next === this.route.gates.length) {
          this.x += dx * fraction
          this.z += dz * fraction
          this.elapsed += physicsStep * fraction
          this.speed = 0
          this.finished = true
          return
        }
      }
    }
    this.x += dx
    this.z += dz
    this.elapsed += physicsStep
    if (this.progress > this.route.gates[this.next].s + 1) this.missed = true
  }
}
export function timeText(seconds: number) {
  return timeMillis(Math.floor(seconds * 1000))
}
export function timeMillis(ms:number) {
  return [Math.floor(ms / 60000), Math.floor(ms / 1000) % 60].map(n => String(n).padStart(2, '0')).join(':')
    + '.' + String(ms % 1000).padStart(3, '0')
}
