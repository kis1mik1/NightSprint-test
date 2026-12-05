<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  cars,
  carName,
  lookup,
  track,
  archivedTracks,
  type Profile,
  type Selection,
  rankStandings,
  type Standing
} from '../shared/catalog'
import type { ConnectionState } from '../shared/desktop-api'
import { centerline, mapView, road } from './game/track'
import { timeMillis } from './game/race'
import { levels, type Difficulty } from './game/opponents'
const offline = ref(false),
  connection = ref<ConnectionState | 'checking'>('checking'),
  online = ref(false),
  rankClass = ref('medium'),
  rankedRun = ref(false)
const difficulty = ref<Difficulty>('medium')
import RaceView from './RaceView.vue'
import Backdrop from './Backdrop.vue'
import SettingsPanel from './SettingsPanel.vue'
import { settings, volume } from './settings'

type Screen = 'login' | 'menu' | 'preview' | 'garage' | 'race' | 'ranking' | 'settings' | 'profile'
const screen = ref<Screen>('login'),
  profile = ref<Profile>(),
  register = ref(false)
const connectionLabel = computed(() => ({
  checking: 'Проверяем связь с сервером…',
  reachable: 'Общий сервер доступен',
  unreachable: 'Нет связи с общим сервером',
  unconfigured: 'Общий сервер не настроен'
})[connection.value])
let probing = false
async function refreshConnection() {
  if (probing || screen.value !== 'login' || document.hidden) return
  probing = true
  try {
    connection.value = await window.sprint.connection()
  } catch {
    connection.value = 'unreachable'
  } finally {
    probing = false
  }
}
let probeTimer: ReturnType<typeof setInterval>
onMounted(() => {
  void refreshConnection()
  probeTimer = setInterval(refreshConnection, 30000)
  window.addEventListener('focus', refreshConnection)
  window.addEventListener('online', refreshConnection)
  window.addEventListener('offline', refreshConnection)
})
onBeforeUnmount(() => {
  clearInterval(probeTimer)
  window.removeEventListener('focus', refreshConnection)
  window.removeEventListener('online', refreshConnection)
  window.removeEventListener('offline', refreshConnection)
})
watch(screen, refreshConnection)
const name = ref(''),
  password = ref(''),
  error = ref(''),
  busy = ref(false),
  runId = ref('')
const staging = ref(false),
  settingsReturn = ref<Screen>('login'),
  garageReturn = ref<Screen>('menu')
const rankingTrack = ref(track.id)
const rows = ref<(Standing & { place: number })[]>([])
const selection = computed<Selection>(() => ({
  car: profile.value?.car ?? cars[0].id,
  paint: profile.value?.paint ?? cars[0].paints[0].id
}))
const current = computed(() => lookup(selection.value))
const backstage = computed(() => (screen.value === 'settings' ? settingsReturn.value : screen.value))
const backdrop = ref<InstanceType<typeof Backdrop>>()
const music = ref<HTMLAudioElement>()
const musicPath = new URL('assets/music/after-hours.wav', document.baseURI).href
const hasMenuCover = import.meta.env.HAS_MENU_COVER
const harbor = new URL('assets/menu/harbor-night.png', document.baseURI).href
let audioUnlocked = false

function updateMusic() {
  if (!music.value) return
  music.value.volume = volume('music') * (screen.value === 'race' ? 0.56 : 1)
  if (document.hidden || !audioUnlocked || music.value.volume === 0) {
    music.value.pause()
  } else if (music.value.paused) {
    void music.value.play().catch(() => {
      audioUnlocked = false
    })
  }
}
function unlockAudio() {
  if (audioUnlocked) return
  audioUnlocked = true
  updateMusic()
}
watch([screen, () => volume('music')], updateMusic)
onMounted(() => {
  window.addEventListener('keydown', shortcut)
  window.addEventListener('keydown', unlockAudio)
  window.addEventListener('pointerdown', unlockAudio)
  document.addEventListener('visibilitychange', updateMusic)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', shortcut)
  window.removeEventListener('keydown', unlockAudio)
  window.removeEventListener('pointerdown', unlockAudio)
  document.removeEventListener('visibilitychange', updateMusic)
})
function go(next: Screen) {
  staging.value = false
  screen.value = next
  error.value = ''
}
function settingsScreen() {
  settingsReturn.value = screen.value
  go('settings')
}
function garage(from: Screen = 'menu') {
  garageReturn.value = from
  go('garage')
}
function back() {
  if (busy.value || staging.value) return
  if (screen.value === 'settings') go(settingsReturn.value)
  else if (screen.value === 'garage') go(garageReturn.value)
  else if (screen.value !== 'login' && screen.value !== 'race') go('menu')
}
function shortcut(e: KeyboardEvent) {
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return
  if (e.code === 'Escape') back()
  if (e.code === 'KeyM' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement))
    settings.muted = !settings.muted
}
async function act(fn: () => Promise<void>) {
  if (busy.value || staging.value) return
  busy.value = true
  error.value = ''
  try {
    await fn()
  } catch (e) {
    error.value =
      String(e instanceof Error ? e.message : e)
        .split('Error: ')
        .pop() ?? 'Ошибка'
  } finally {
    busy.value = false
  }
}
function auth() {
  void act(async () => {
    const account = await window.sprint.auth(register.value, name.value, password.value, offline.value)
    profile.value = account
    online.value = account.online
    password.value = ''
    go('menu')
  })
}
function logout() {
  void act(async () => {
    await window.sprint.logout()
    profile.value = undefined
    online.value = false
    offline.value = false
    register.value = false
    go('login')
  })
}
function select(car: (typeof cars)[number]) {
  if (car.id === selection.value.car) return
  void act(async () => {
    const next = { car: car.id, paint: car.paints[0].id }
    await window.sprint.select(next)
    Object.assign(profile.value!, next)
  })
}
function start(repeat = false) {
  if (screen.value === 'race' && !repeat) return
  void act(async () => {
    const run = await window.sprint.start(difficulty.value)
    runId.value = run.id
    rankedRun.value = run.online
    staging.value = screen.value !== 'race'
  })
}
function ranking(id = track.id, level: string = difficulty.value) {
  void act(async () => {
    rows.value = rankStandings(await window.sprint.standings(id, level))
    rankClass.value = level
    rankingTrack.value = id
    go('ranking')
  })
}
</script>
<template>
  <audio ref="music" :src="musicPath" loop preload="none"></audio>
  <RaceView v-if="staging || screen==='race'" :class="{staging}" @ready="go('race')" :key="runId" :run-id="runId" :online="rankedRun" :selection="selection" :difficulty="difficulty" :player-name="profile?.name ?? 'Вы'" @repeat="start(true)" @garage="garage()"/>
  <p v-if="screen==='race' && error" role="alert" class="notice">{{error}}</p>

  <main v-if="screen!=='race'" :inert="staging" class="shell" :data-screen="screen">
    <img v-if="backstage==='login' && hasMenuCover" :src="harbor" class="harbor-cover" alt="">
    <Backdrop v-else-if="backstage!=='login'" ref="backdrop" :paused="staging" :garage="backstage==='garage'" :moving="backstage==='menu'" :selection="selection" />
    <div class="shade" :class="{studio:backstage==='garage'}"></div>
    <div class="mast">
      <button v-if="profile" class="wordmark" aria-label="Главное меню" @click="go('menu')" :disabled="busy"><i aria-hidden="true"></i>NIGHT<span>SPRINT</span></button>
      <span v-else class="wordmark"><i aria-hidden="true"></i>NIGHT<span>SPRINT</span></span>
      <nav v-if="profile && screen!=='settings'" class="top-nav" aria-label="Главное меню">
        <button :aria-current="screen==='preview'?'page':undefined" @click="go('preview')" :disabled="busy">Гонка</button>
        <button :aria-current="screen==='garage'?'page':undefined" @click="garage()" :disabled="busy">Гараж</button>
        <button :aria-current="screen==='ranking'?'page':undefined" @click="ranking()" :disabled="busy">Рейтинг</button>
      </nav>
      <div class="tools">
        <button v-if="profile" class="quiet profile" @click="go('profile')" :disabled="busy">{{profile.name}} · {{online?'Сетевой профиль':'Локальный профиль'}}</button>
        <button class="quiet mute" :aria-pressed="settings.muted" :title="settings.muted?'Включить звук (M)':'Отключить звук (M)'" aria-label="Отключить звук" @click="settings.muted=!settings.muted">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
            <path d="M3 9h4l5-4v14l-5-4H3z"/>
            <path v-if="settings.muted" d="m16 9 6 6m0-6-6 6"/><path v-else d="M15 9a4 4 0 0 1 0 6m2-9a8 8 0 0 1 0 12"/>
          </svg>
        </button>
        <button v-if="screen!=='settings'" class="quiet" @click="settingsScreen" :disabled="busy">Настройки</button>
        <button v-else class="quiet" @click="back">Назад <kbd>Esc</kbd></button>
      </div>
    </div>

    <Transition name="fade" mode="out-in">
      <section v-if="screen==='login'" key="login" class="login front-section">
        <h1 class="display">Ночной<br><em>спринт</em></h1>
        <div class="auth-switch" aria-label="Действия с профилем">
          <button :aria-pressed="!register" :disabled="busy" @click="register=false;error=''">Вход</button>
          <button :aria-pressed="register" :disabled="busy" @click="register=true;error=''">Регистрация</button>
        </div>
        <p class="hint" role="status">{{connectionLabel}}</p>
        <label v-if="connection!=='unconfigured' && connection!=='checking'"><input type="checkbox" v-model="offline" :disabled="busy"> Локальная игра без общего рейтинга</label>
        <form @submit.prevent="auth">
          <label>Логин<input v-model="name" autocomplete="username" maxlength="40" required :disabled="busy"></label>
          <label>Пароль<input v-model="password" type="password" :autocomplete="register?'new-password':'current-password'" :minlength="register?8:1" maxlength="256" :placeholder="register?'От 8 символов':undefined" required :disabled="busy"></label>
          <p v-if="error" role="alert" class="form-error">{{error}}</p>
          <button class="primary" :disabled="busy">{{register?'Создать профиль':'Войти'}} <span aria-hidden="true">→</span></button>
        </form>
      </section>

      <section v-else-if="screen==='menu'" key="menu" class="hero front-section">
        <small class="eyebrow">Спринт на время</small>
        <h1 class="display">Береговой<br><em>спринт</em></h1>
        <p class="event-line"><b>Coastal</b><span>11,29 км</span><span>6 участников</span></p>
        <button class="primary launch" @click="go('preview')" :disabled="busy">К гонке <span aria-hidden="true">→</span></button>
        <button class="secondary menu-garage" @click="garage()" :disabled="busy">{{current.model.name}} <span>Гараж ↗</span></button>
      </section>

      <section v-else-if="screen==='preview'" key="preview" class="event panel screen-panel">
        <div class="event-copy">
          <small class="eyebrow">Гонка с соперниками</small>
          <h1 class="display">Береговой<br><em>спринт</em></h1>
          <dl class="facts"><div><dt>Дистанция</dt><dd>11,29 км</dd></div><div><dt>Участники</dt><dd>6</dd></div></dl>
          <div class="event-car"><small>Машина</small><strong>{{current.model.name}}</strong><button class="quiet" @click="garage('preview')" :disabled="busy">Выбрать ↗</button></div>
          <label class="difficulty">Сложность <select v-model="difficulty" :disabled="busy"><option v-for="(label,id) in levels" :value="id">{{label}}</option></select></label>
          <button class="primary" :disabled="busy" @click="start()">На старт <span aria-hidden="true">→</span></button>
        </div>
        <figure class="event-map">
          <svg :viewBox="mapView" aria-label="Схема трассы Coastal">
            <polyline :points="centerline" fill="none" class="route-shadow"/>
            <polyline :points="centerline" fill="none" class="route-line"/>
            <circle :cx="road[0].x" :cy="-road[0].z" r="95" class="map-start"/>
            <circle :cx="road.at(-1)!.x" :cy="-road.at(-1)!.z" r="95" class="map-finish"/>
          </svg>
          <figcaption><span>Старт</span><span>Финиш</span></figcaption>
        </figure>
      </section>

      <section v-else-if="screen==='garage'" key="garage" class="garage-controls">
        <div class="garage-title">
          <small class="eyebrow">Гараж</small>
          <h1 class="display">{{current.model.name}}</h1>
          <p class="hint">{{current.model.body}}</p>
          <dl class="facts">
            <div><dt>Масса</dt><dd>{{current.model.physics.mass.toLocaleString('ru-RU')}} кг</dd></div>
            <div><dt>Мощность</dt><dd>{{current.model.specs.power}} кВт</dd></div>
            <div><dt>Макс. скорость</dt><dd>{{current.model.specs.top}} км/ч</dd></div>
            <div><dt>Разгон 0–100 км/ч</dt><dd>{{current.model.specs.acceleration.toLocaleString('ru-RU')}} с</dd></div>
            <div><dt>Тормозной путь со 100 км/ч</dt><dd>{{current.model.specs.braking}} м</dd></div>
            <div><dt>Коробка передач</dt><dd>{{current.model.physics.transmission.continuous?'Плавный автомат':'Ступенчатая'}}</dd></div>
          </dl>
        </div>
        <div class="garage-orbit" aria-label="Осмотреть машину">
          <button class="quiet" aria-label="Повернуть камеру влево" @click="backdrop?.orbit(-1)">←</button>
          <button class="quiet" @click="backdrop?.orbit(0)">Камера</button>
          <button class="quiet" aria-label="Повернуть камеру вправо" @click="backdrop?.orbit(1)">→</button>
        </div>
        <div class="garage-bottom">
          <div class="choices" aria-label="Выбор автомобиля">
            <button v-for="c in cars" :key="c.id" :disabled="busy" :aria-pressed="selection.car===c.id" @click="select(c)">
              <strong>{{c.name}}</strong><span>{{c.body}}</span>
            </button>
          </div>
          <button class="primary" :disabled="busy" @click="go('preview')">К гонке <span aria-hidden="true">→</span></button>
        </div>
      </section>

      <section v-else-if="screen==='ranking'" key="ranking" class="panel screen-panel ranking">
        <small class="eyebrow">{{online && rankingTrack===track.id && rankClass!=='archive'?'Общий рейтинг':'Локальные результаты'}}</small>
        <h1>Рейтинг</h1>
        <div class="ranking-filter">
          <label v-if="rankingTrack===track.id">Сложность
            <select :value="rankClass" :disabled="busy" @change="ranking(rankingTrack,($event.target as HTMLSelectElement).value)">
              <option v-for="(label,id) in levels" :value="id">{{label}}</option>
              <option v-if="!online" value="archive">Архив без сложности</option>
            </select>
          </label>
          <label>Таблица
            <select id="ranking-track" :value="rankingTrack" :disabled="busy" @change="ranking(($event.target as HTMLSelectElement).value)">
              <option :value="track.id">{{track.name}}</option>
              <optgroup label="Архив результатов"><option v-for="entry in archivedTracks" :key="entry.id" :value="entry.id">{{entry.name}}</option></optgroup>
            </select>
          </label>
        </div>
        <p v-if="!rows.length" class="empty">В этой таблице пока нет результатов.</p>
        <div v-else class="rank-table"><table>
          <thead><tr><th>Место</th><th>Пилот</th><th>Машина</th><th>Время</th><th>Дата</th></tr></thead>
          <tbody><tr v-for="r in rows" :key="r.id" :class="{own:r.player===profile?.name}">
            <td>{{r.place}}</td><td>{{r.player}}</td><td>{{carName(r.car)}}</td><td>{{timeMillis(r.time)}}</td><td>{{new Date(r.date).toLocaleDateString('ru-RU')}}</td>
          </tr></tbody>
        </table></div>
      </section>

      <section v-else-if="screen==='settings'" key="settings" class="panel screen-panel settings">
        <h1>Настройки</h1>
        <SettingsPanel />
      </section>

      <section v-else-if="profile" key="profile" class="panel screen-panel player-panel">
        <small class="eyebrow">Профиль пилота</small>
        <h1>{{profile.name}}</h1>
        <dl class="facts"><div><dt>Выбранная машина</dt><dd>{{current.model.name}}</dd></div></dl>
        <div class="actions"><button class="secondary" :disabled="busy" @click="ranking()">Рейтинг</button><button class="quiet" :disabled="busy" @click="logout">Выйти из профиля</button></div>
      </section>
    </Transition>
    <div v-if="staging" class="pit-load" role="status">Подготовка трассы…</div>
    <p v-if="error && screen!=='login'" role="alert" class="notice">{{error}}</p>
  </main>
</template>
