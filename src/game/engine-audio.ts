import type {Body, Box, ContactEquation} from 'cannon-es'
import {metalSurfaces} from './coastal-collisions'
import type {Vehicle} from './vehicle'
import {metalContact,tireSlip} from './contact-effects'

type Layer={file:string;rpm:number;layer:'on'|'off';gain:number}
type Voice={source:AudioBufferSourceNode;gain:GainNode}
type EngineVoice=Omit<Layer,'gain'>&Voice&{volume:number}
const base=()=>new URL('assets/race-audio/',document.baseURI)
const decoded=new Map<string,Promise<AudioBuffer>>()
function sample(ctx:AudioContext,path:string){
  let pending=decoded.get(path)
  if(!pending){
    pending=fetch(new URL(path,base())).then(async r=>{
      if(!r.ok)throw Error(path+' '+r.status)
      return ctx.decodeAudioData(await r.arrayBuffer())
    }).catch(err=>{decoded.delete(path);throw err})
    decoded.set(path,pending)
  }
  return pending
}
const clamp=(n:number)=>Math.min(1,Math.max(0,n))
export function engineAudio(v:Vehicle){
  const ctx=new AudioContext(), master=ctx.createGain(),engine=v.engine
  const bank=engine.spec.cylinders===8?'765lt':'turbos'
  const groups:{on:EngineVoice[];off:EngineVoice[]}={on:[],off:[]}
  const bed=new Map<string,Voice>()
  let active=false,disposed=false,next=0,lastHit=-1,pendingImpact=0,metalHit=false
  const hits=new Map<string,AudioBuffer>()
  function onImpact(e:{body:Body;contact:ContactEquation}){
    if(!active || e.body.material?.name!=='rail')return
    const c=e.contact,speed=Math.abs(c.getImpactVelocityAlongNormal())
    if(speed<=pendingImpact)return
    pendingImpact=speed;metalHit=metalSurfaces.has((c.bi===v.body?c.sj:c.si) as Box)
  }
  v.body.addEventListener('collide',onImpact)
  master.gain.value=0;master.connect(ctx.destination)
  function voice(buffer:AudioBuffer,loop:boolean){
    const source=ctx.createBufferSource(),gain=ctx.createGain()
    gain.gain.value=0;source.buffer=buffer;source.loop=loop
    source.connect(gain);gain.connect(master);source.start()
    return {source,gain}
  }
  async function prepare(){
    const response=await fetch(new URL(bank+'/manifest.json',base()))
    if(!response.ok)throw Error(bank+' manifest '+response.status)
    const manifest=await response.json() as {loops:Layer[]}
    await Promise.all([
      ...manifest.loops.map(async l=>{
        const buf=await sample(ctx,bank+'/'+l.file)
        if(!disposed)groups[l.layer].push({...l,volume:l.gain,...voice(buf,true)})
      }),
      ...['wind.wav','skid.wav','scrape.wav','rolling.mp3','city.mp3','impact.wav','body.wav'].map(async file=>{
        const buf=await sample(ctx,'road/'+file)
        if(disposed)return
        const name=file.split('.')[0]
        if(name==='impact'||name==='body'){hits.set(name,buf);return}
        const b=voice(buf,true)
        if(name==='rolling'){b.source.loopStart=buf.duration*.35;b.source.loopEnd=buf.duration*.60}
        bed.set(name,b)
      })
    ])
    groups.on.sort((a,b)=>a.rpm-b.rpm);groups.off.sort((a,b)=>a.rpm-b.rpm)
  }
  function mix(group:EngineVoice[],level:number,now:number){
    for(let i=0;i<group.length;i++){
      const l=group[i],adjacent=engine.rpm<l.rpm?group[i-1]:group[i+1]
      const weight=adjacent?clamp(1-Math.abs((engine.rpm-l.rpm)/(adjacent.rpm-l.rpm))):1
      l.source.playbackRate.setTargetAtTime(Math.max(.24,Math.min(1.55,engine.rpm/l.rpm)),now,.028)
      l.gain.gain.setTargetAtTime(level*l.volume*Math.sqrt(weight),now,.035)
    }
  }
  function level(name:string,amount:number,now:number){
    bed.get(name)?.gain.gain.setTargetAtTime(amount,now,.08)
  }
  return {prepare,enable(){
    active=true
    if(ctx.state==='suspended')void ctx.resume().catch(()=>{})
  },quiet(){active=false;master.gain.setTargetAtTime(0,ctx.currentTime,.025)},update(finished:boolean){
    const now=ctx.currentTime
    if(!active || now<next)return
    next=now+.025
    master.gain.setTargetAtTime(finished?.12:.72,now,.09)
    mix(groups.on,.45*Math.sqrt(engine.load),now)
    mix(groups.off,.32*Math.sqrt(1-engine.load),now)
    const pace=clamp(v.speed/68),ground=v.controller.wheelInfos.some(w=>w.isInContact)
    level('rolling',ground?.16*Math.sqrt(pace):0,now)
    level('wind',.25*pace*pace,now)
    level('skid',.38*Math.max(...v.controller.wheelInfos.map((_,i)=>tireSlip(v,i))),now)
    const urban=v.progress<5100 || v.progress>8650
    level('city',(urban?.19:.05)*(1-.8*pace),now)
    const metal=metalContact(v)
    level('scrape',metal?.speed?Math.min(.24,metal.speed*.012):0,now)
    const impact=hits.get(metalHit?'impact':'body')
    if(impact && pendingImpact>1.5 && now-lastHit>.18){
      const hit=voice(impact,false)
      hit.gain.gain.value=clamp(pendingImpact/13)*.75
      hit.source.onended=()=>{hit.source.disconnect();hit.gain.disconnect()};lastHit=now
    }
    pendingImpact=0
  },dispose(){
    disposed=true;v.body.removeEventListener('collide',onImpact);master.disconnect();void ctx.close().catch(()=>{})
  }}
}
