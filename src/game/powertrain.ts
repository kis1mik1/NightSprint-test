export type TransmissionSpec = {
  ratios: number[]; finalDrive: number; torque: number; launchTorque?: number; upshift: number; cylinders: number
}

// Wheel-speed coupling, separate shift thresholds and timed clutch engagement follow
// Jolt VehicleTransmission/VehicleEngine. Cannon still resolves each tire impulse.
export class Powertrain {
  gear = 1
  rpm = 900
  load = 0
  private shiftTime = 0
  private lockout = 0
  private releaseRPM = 900
  private downshift = false

  constructor(readonly spec: TransmissionSpec, private radius: number) {}

  reset() {
    this.gear=1
    this.rpm=900
    this.releaseRPM=900
    this.downshift=false
    this.load=this.shiftTime=this.lockout=0
  }

  force(speed:number, reverse:boolean, throttle:boolean, grounded:boolean, dt:number) {
    const {ratios,finalDrive,torque,upshift}=this.spec
    const wheelRPM=Math.abs(speed)*60/(2*Math.PI*this.radius)
    if(reverse || this.gear<0){
      this.gear=reverse?-1:1
      this.shiftTime=this.lockout=0
    }
    const ratio=()=>this.gear<0?3.15:ratios[this.gear-1]
    this.lockout=Math.max(0,this.lockout-dt)
    const coupled=wheelRPM*ratio()*finalDrive
    if(this.gear>0 && this.lockout===0 && grounded){
      const previous=this.gear
      if(throttle && coupled>=upshift && this.gear<ratios.length)this.gear++
      else if(this.gear>1 && coupled<(throttle?upshift*.49:upshift*.33)
        && wheelRPM*ratios[this.gear-2]*finalDrive<upshift*.89)this.gear--
      if(previous!==this.gear){
        this.releaseRPM=this.rpm
        this.downshift=this.gear<previous
        this.shiftTime=.19
        this.lockout=.44
      }
    }
    this.shiftTime=Math.max(0,this.shiftTime-dt)
    const clutch=Math.max(0,1-this.shiftTime/.145)
    const engagement=clutch*clutch*(3-2*clutch)
    const requested=Number(throttle)*engagement
    this.load+=(requested-this.load)*(1-Math.exp(-dt*(requested>this.load?14:32)))
    const target=Math.min(upshift+300,Math.max(900+this.load*1850,wheelRPM*ratio()*finalDrive))
    // Shaft speed changes at the mesh; the crank travels to the new RPM
    // while the clutch reconnects. A downshift blips towards the lower gear.
    const unloaded=this.downshift?target:this.releaseRPM*(1-.09*(1-this.shiftTime/.19))
    const crankTarget=unloaded+(target-unloaded)*engagement
    this.rpm+=(crankTarget-this.rpm)*(1-Math.exp(-dt*(this.downshift?29:22)))
    const normalized=this.rpm/upshift
    const torqueFactor=normalized<.55?.72+.28*normalized/.55:1-.23*((normalized-.55)/.45)**2
    const limiter=Math.max(0,Math.min(1,(upshift+220-this.rpm)/220))
    // Blend in the high-speed torque reserve continuously across shifts.
    const highSpeed=Math.max(0,Math.min(1,(speed-44)/18))
    const boost=1+.64*highSpeed*highSpeed*(3-2*highSpeed)
    const launchTorque=this.spec.launchTorque??torque
    const ramp=Math.max(0,Math.min(1,(speed-16)/23))
    const availableTorque=launchTorque+(torque-launchTorque)*ramp*ramp*(3-2*ramp)
    const wheelTorque=availableTorque*ratio()*finalDrive*.93
    const compression=grounded && speed>2 && !reverse ? .065*(1-this.load)*normalized : 0
    return (reverse?-1:1)*wheelTorque/this.radius*(this.load*engagement*torqueFactor*limiter*boost-compression)
  }
}
