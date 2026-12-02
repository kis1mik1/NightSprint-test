<script setup lang="ts">
import {computed,ref} from 'vue'
import {cars,carName,lookup,track,coastalV3,coastalV2,coastalV1,town04,downtown,testTrack,type Profile,type Selection,type Standing} from '../electron/catalog'
import {centerline,mapView,road} from './game/track'
import {timeMillis} from './game/race'
import RaceView from './RaceView.vue'
import Backdrop from './Backdrop.vue'

type Screen='login'|'menu'|'preview'|'garage'|'race'|'ranking'
const screen=ref<Screen>('login'),profile=ref<Profile>(),register=ref(false)
const name=ref(''),password=ref(''),error=ref(''),busy=ref(false),runId=ref('')
const staging=ref(false)
const rankingTrack=ref(track.id)
const rows=ref<Standing[]>([])
const selection=computed<Selection>(()=>({car:profile.value?.car??cars[0].id,paint:profile.value?.paint??'rose'}))
const current=computed(()=>lookup(selection.value))
function go(next:Screen){staging.value=false;screen.value=next;error.value=''}
async function act(fn:()=>Promise<void>){
  if(busy.value)return
  busy.value=true;error.value=''
  try{await fn()}catch(e){error.value=String(e instanceof Error?e.message:e).split('Error: ').pop()??'Ошибка'}
  finally{busy.value=false}
}
function auth(){void act(async()=>{profile.value=await window.sprint.auth(register.value,name.value,password.value);password.value='';go('menu')})}
function logout(){void act(async()=>{await window.sprint.logout();profile.value=undefined;register.value=false;go('login')})}
function select(car:string,paint:string){void act(async()=>{await window.sprint.select({car,paint});Object.assign(profile.value!,{car,paint})})}
function start(repeat=false){
  if(staging.value || (screen.value==='race' && !repeat))return
  void act(async()=>{runId.value=await window.sprint.start();staging.value=true})
}
function ranking(id=track.id){void act(async()=>{rows.value=await window.sprint.standings(id);rankingTrack.value=id;go('ranking')})}
</script>
<template>
  <RaceView v-if="staging || screen==='race'" :class="{staging}" @ready="go('race')" :key="runId" :run-id="runId" :selection="selection" @repeat="start(true)" @garage="go('garage')"/>
  <main v-if="screen!=='race'" :inert="staging" class="shell" :data-screen="screen">
    <Backdrop  :garage="screen==='garage'" :selection="selection"/>
    <div class="shade" :class="{studio:screen==='garage'}"></div>
    <nav class="mast"><span class="brand"><i></i>НОЧНОЙ СПРИНТ</span>
      <span class="profile" v-if="profile">{{profile.name}} <button class="link" v-if="screen==='menu'" @click="logout">Выйти</button><button v-else class="link" @click="go('menu')">В меню</button></span>
    </nav>
    <Transition name="fade" mode="out-in">
      <section v-if="screen==='login'" key="login" class="panel login">
        <small>Локальный профиль</small><h1>{{register?'Новый пилот':'Вход'}}</h1>
        <form @submit.prevent="auth"><label>Логин<input v-model="name" autocomplete="username" maxlength="40" required></label>
          <label>Пароль<input v-model="password" type="password" :autocomplete="register?'new-password':'current-password'" :minlength="register?8:1" maxlength="256" required></label>
          <span v-if="register" class="hint">От 8 символов</span>
          <button :disabled="busy">{{register?'Создать профиль':'Войти'}}</button></form>
        <button class="link" @click="register=!register;error=''">{{register?'У меня есть профиль':'Создать первый профиль'}}</button>
      </section>
      <section v-else-if="screen==='menu'" key="menu" class="hero">
        <small>Coastal / Ночной заезд</small><h1>Ночной<br><em>спринт</em></h1>
        <div class="menu-buttons"><button @click="go('preview')">Гонка <span>↗</span></button><button class="secondary" @click="go('garage')">Гараж</button><button class="secondary" @click="ranking()">Рейтинг</button></div>
      </section>
      <section v-else-if="screen==='garage'" key="garage" class="garage-controls">
        <div><small>NEYCER / Гараж</small><h1>{{current.model.name}}</h1><p class="hint">{{current.model.body}}</p></div>
        <div class="garage-bottom"><div><small>Машина</small><div class="choices"><button v-for="c in cars" :key="c.id" :aria-pressed="profile?.car===c.id" @click="select(c.id,c.id===selection.car?selection.paint:c.paints[0].id)">{{c.name}}</button></div></div>
        <div><small>Раскраска</small><div class="choices"><button v-for="p in current.model.paints" :key="p.id" :aria-pressed="selection.paint===p.id" @click="select(selection.car,p.id)"><i :style="{background:p.color}"></i>{{p.name}}</button></div></div>
        <button class="secondary" @click="go('preview')">Превью</button><button :disabled="busy" @click="start()">На старт ↗</button></div>
      </section>
      <section v-else-if="screen==='preview'" key="preview" class="panel preview">
        <small>Превью трассы</small><h1>{{track.name}}</h1>
        <svg :viewBox="mapView" aria-label="Схема городского спринта"><polyline :points="centerline" fill="none" stroke="#81e1cd" stroke-width="6"/><circle :cx="road[0].x" :cy="-road[0].z" r="10" fill="white"/><circle :cx="road.at(-1)!.x" :cy="-road.at(-1)!.z" r="10" fill="#ffb479"/></svg>
        <p>11,29 км · 25 контрольных точек · Заезд на время</p><div class="preview-car">{{current.model.name}} · {{current.finish.name}}</div><button :disabled="busy" @click="start()">Старт ↗</button>
      </section>
      <section v-else key="ranking" class="panel ranking"><h1>Рейтинг</h1><div class="choices"><button v-for="c in [track,coastalV3,coastalV2,coastalV1,town04,downtown,testTrack]" :key="c.id" :aria-pressed="c.id===rankingTrack" @click="ranking(c.id)">{{c.name}}</button></div>
        <p v-if="!rows.length">Пока нет финишей на этой трассе.</p>
        <table v-else><thead><tr><th>Место</th><th>Пилот</th><th>Машина</th><th>Время</th><th>Дата</th></tr></thead><tbody><tr v-for="(r,i) in rows" :key="r.id" :class="{own:r.player===profile?.name}"><td>{{rows.findIndex(s=>s.time===r.time)+1}}</td><td>{{r.player}}</td><td>{{carName(r.car)}}</td><td>{{timeMillis(r.time)}}</td><td>{{new Date(r.date).toLocaleDateString('ru-RU')}}</td></tr></tbody></table>
      </section>
    </Transition>
    <div v-if="staging" class="pit-load">Подготовка трассы…</div><p v-if="error" role="alert" class="notice">{{error}}</p>
  </main>
</template>
