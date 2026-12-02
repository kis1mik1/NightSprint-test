<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref, shallowReactive, shallowRef} from 'vue'
import {Race, gates, timeText,timeMillis} from './game/race'
import {engineAudio} from './game/engine-audio'
import {physicsStep} from './game/vehicle'
import {createScene} from './game/scene'

import {centerline,districtAt,racingCourse} from './game/track'
import {sprint} from './api'
import {lookup,track,type Selection} from '../electron/catalog'
const props=defineProps<{selection:Selection;runId:string}>()
const emit=defineEmits<{garage:[];repeat:[];ready:[]}>()
const record=ref<{best:number;place:number}>(),saveError=ref(''),saving=ref(false)
let finishSent=false, active=true
async function save(){
  if(saving.value || record.value)return
  saving.value=true;saveError.value=''
  try{record.value=await sprint.finish(props.runId,Math.floor(race.value.elapsed*1000),race.value.next-1)}
  catch{saveError.value='Не удалось сохранить результат.'}
  finally{saving.value=false}
}
const canvas=ref<HTMLCanvasElement>()
const race=shallowRef(shallowReactive(new Race(undefined,lookup(props.selection).model.physics)))
const sound=engineAudio(race.value.vehicle)
const error=ref(''),loaded=ref(false)
const keys=new Set<string>()
let scene:Awaited<ReturnType<typeof createScene>>|undefined
let frame=0, previous=0, accumulator=0
const remaining=computed(()=>gates[race.value.next])
const count=computed(()=>Math.min(track.checkpoints,race.value.next))
const targetLabel=computed(()=>race.value.next===track.checkpoints?'Финиш':'Ворота '+(race.value.next+1))
const mapView=computed(()=>[race.value.x-170,-race.value.z-170,340,340].join(" "))
const bearing=computed(()=>{
  const r=race.value, g=remaining.value
  const p=g && !r.missed?racingCourse.at(Math.min(g.s,r.progress+70)):g
  return p?(Math.atan2(p.x-r.x,p.z-r.z)-r.heading)*180/Math.PI:0
})
const bindings=new Set(['KeyW','KeyS','KeyA','KeyD','Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'])
function key(e:KeyboardEvent){
  if(e.code==='KeyR' && e.type==='keydown' && !e.repeat){race.value.recover();scene?.reset();return}
  if(!bindings.has(e.code))return
  if(e.repeat && !keys.has(e.code))return
  e.preventDefault()
  if(e.type==='keydown'){keys.add(e.code);if(!e.repeat && loaded.value)sound.enable()}else keys.delete(e.code)
}
function clear(){sound.quiet();keys.clear();previous=0;accumulator=0}

function animate(now:number){
  const dt=previous?(now-previous)/1000:0
  previous=now
  const held=(a:string,b:string)=>keys.has(a)||keys.has(b)
  const input={gas:held('KeyW','ArrowUp'),brake:held('KeyS','ArrowDown'),left:held('KeyA','ArrowLeft'),right:held('KeyD','ArrowRight'),handbrake:keys.has('Space')}
  if(!document.hidden){
    accumulator += Math.min(dt, 0.25)
    while (accumulator >= physicsStep) {
      race.value.step(input)
      accumulator -= physicsStep
    }
    scene?.render(race.value,dt,accumulator/physicsStep)
    sound.update(race.value.finished)
    if(race.value.finished && !finishSent){finishSent=true;void save()}
  }
  frame=requestAnimationFrame(animate)
}
onMounted(async()=>{
  window.addEventListener('keydown',key);window.addEventListener('keyup',key);window.addEventListener('blur',clear)
  document.addEventListener('visibilitychange',clear)

  try{
    const preparation=sound.prepare().catch(e=>console.warn('Race recordings unavailable',e))
    const v=await createScene(canvas.value!,props.selection)
    await preparation
    if(!active){v.dispose();return}
    scene=v;scene.render(race.value,0,1);loaded.value=true;emit('ready')
  }catch{emit('ready');error.value='Не удалось загрузить модель или открыть 3D-сцену.';return}
  frame=requestAnimationFrame(animate)
})
onBeforeUnmount(()=>{
  active=false;race.value.vehicle.sections.dispose();clear();sound.dispose();cancelAnimationFrame(frame);scene?.dispose()
  window.removeEventListener('keydown',key);window.removeEventListener('keyup',key);window.removeEventListener('blur',clear);document.removeEventListener('visibilitychange',clear)
})
</script>
<template>
  <main class="race-view" :data-run="props.runId" :data-car="selection.car" :data-paint="selection.paint">
    <canvas ref="canvas" class="view" aria-label="Ночная трасса, вид позади машины"></canvas>
    <div v-if="error" class="overlay" role="alert">{{error}}</div>
    <div v-else-if="!loaded" class="overlay">Подготовка трассы…</div>
    <template v-else>
      <header>
        <div><small>{{districtAt(race.progress)}}</small><h1>{{track.name}}</h1></div>
        <div class="clock"><small>Время</small><b>{{timeText(race.elapsed)}}</b></div>
      </header>
      <div v-if="!race.finished && (race.readyIn>0 || race.elapsed<0.7)" class="countdown">{{race.readyIn>0?Math.ceil(race.readyIn):'Старт'}}</div>
      <div v-if="!race.finished && remaining" class="guide" :class="{missed:race.missed}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path :transform="'rotate('+bearing+' 12 12)'" d="M12 2 L20 19 L12 15 L4 19Z"/></svg>
        <span>{{race.missed?'Вернитесь к воротам со стороны старта':targetLabel}}<strong v-if="race.missed"> · {{race.next+1}}</strong></span>
        <b>{{Math.round(Math.hypot(remaining.x-race.x,remaining.z-race.z))}} м</b>
      </div>
      <aside class="map"><small>Маршрут</small>
        <svg :viewBox="mapView" aria-label="Карта трассы и положение машины">
          <polyline :points="centerline" fill="none" stroke="#799097" stroke-width="6"/>
          <circle v-for="(g,i) in gates" :key="i" :cx="g.x" :cy="-g.z" :r="i===race.next?13:5" :fill="i===race.next?'#ffbf77':'#77c3bc'"/>
          <path id="player"
            :data-steer-right="-race.vehicle.controller.wheelInfos[0].steering * 180 / Math.PI"
            :data-rpm="Math.round(race.vehicle.engine.rpm)" :data-progress="race.progress" :data-speed-ms="race.speed" :data-rail-contacts="race.vehicle.railContacts"
            :data-rear-limited="race.vehicle.controller.wheelInfos.slice(2).some(wheel => wheel.sliding)"
            :data-slip-degrees="race.vehicle.slipDegrees.toFixed(2)" :transform="'translate('+race.x+' '+(-race.z)+') rotate('+(race.heading*180/Math.PI)+')'" d="M0 -26 L15 14 L0 8 L-15 14Z" fill="#fff" stroke="#1b3640" stroke-width="3"/>
        </svg><div>Ворота <b>{{count}} / {{track.checkpoints}}</b></div>
      </aside>
      <button v-if="!race.finished" class="leave secondary" @click="emit('garage')">В гараж</button><footer><span><b>WASD / ↑↓←→</b> Газ, тормоз, руль · Пробел — ручник · R — на дорогу</span><div class="speed" :style="{'--dial': Math.min(1,race.speed*3.6/360)*250+'deg'}"><small>{{race.vehicle.engine.gear<0?'R':race.vehicle.engine.gear}}</small> <b>{{Math.round(Math.abs(race.speed)*3.6)}}</b> км/ч</div></footer>
      <div v-if="race.finished" class="overlay"><section role="status"><small>Coastal / 11,29 км</small><h2>Финиш</h2><p>Время заезда</p><strong class="result">{{timeText(race.elapsed)}}</strong><p class="best" v-if="record">Личный рекорд <b>{{timeMillis(record.best)}}</b> · Место по рекорду {{record.place}}</p>
      <p v-if="saveError" role="alert">{{saveError}} <button @click="save">Сохранить</button></p>
      <div class="actions"><button :disabled="!record" @click="emit('repeat')">Повторить</button><button class="secondary" :disabled="!record" @click="emit('garage')">В гараж</button></div></section></div>
    </template>
    <button v-if="error" class="leave secondary" @click="emit('garage')">В гараж</button>
  </main>
</template>
