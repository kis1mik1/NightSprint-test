<script setup lang="ts">
import { lastFixtureHit } from './game/breakable-fixtures'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, triggerRef, shallowRef } from 'vue'
import { Sprint, opponents, levels, type Difficulty } from './game/opponents'
import { timeText, timeMillis, finishRollSeconds } from './game/race'
import { engineAudio } from './game/engine-audio'
import { physicsStep } from './game/vehicle'
import { createScene } from './game/scene'
import SettingsPanel from './SettingsPanel.vue'

import { mapBlocks } from './game/race-map'
import { districtAt, racingCourse } from './game/track'
import { cars, lookup, track, type Selection } from '../shared/catalog'
import type { FinishReceipt } from '../shared/desktop-api'
import { RaceTiming } from './game/race-timing'
import { drivingKeys, readControls } from './game/keyboard'
const props = defineProps<{
  online: boolean
  selection: Selection
  runId: string
  difficulty: Difficulty
  playerName: string
}>()
const emit = defineEmits<{ garage: []; repeat: []; ready: [] }>()
const record = ref<FinishReceipt>(),
  saveError = ref(''),
  saving = ref(false)
let finishSent = false,
  active = true
const showResults = ref(false)
const pause = ref<'menu' | 'settings' | 'leave'>()
const pausePanel = ref<HTMLElement>()
const canvas = ref<HTMLCanvasElement>()

const timing = props.online
  ? new RaceTiming((event) => {
      void window.sprint.timing(props.runId, event).catch(() => {})
    })
  : undefined
function syncPause() {
  timing?.pause(Boolean(document.hidden || pause.value), race.value)
}
function visibility() {
  clear()
  syncPause()
}
function pauseAt(view: 'menu' | 'settings' | 'leave' = 'menu') {
  if (!loaded.value || race.value.finished) return
  clear()
  pause.value = view
  syncPause()
  void nextTick(() => pausePanel.value?.querySelector('button')?.focus())
}
function resume() {
  pause.value = undefined
  syncPause()
  clear()
  sound.enable()
  canvas.value?.focus({ preventScroll: true })
}
let retryTimer: ReturnType<typeof setTimeout> | undefined
let retryDelay = 2500
async function save() {
  if (!active || saving.value || (record.value && !record.value.pending)) return
  clearTimeout(retryTimer)
  saving.value = true
  saveError.value = ''
  try {
    record.value = await window.sprint.finish(
      props.runId,
      Math.floor(race.value.elapsed * 1000),
      race.value.finished
    )
  } catch {
    saveError.value = 'Не удалось сохранить результат.'
  } finally {
    saving.value = false
    if (active && record.value?.pending) {
      retryTimer = setTimeout(save, retryDelay)
      retryDelay = Math.min(retryDelay * 2, 15000)
    }
  }
}
const race = shallowRef(new Sprint(lookup(props.selection).model.physics, props.difficulty, props.playerName))
const sound = engineAudio(race.value)
const error = ref(''),
  loaded = ref(false)
const keys = new Set<string>()
let scene: Awaited<ReturnType<typeof createScene>> | undefined
let frame = 0,
  previous = 0,
  accumulator = 0
const order = computed(() => race.value.standings())
const place = computed(() => order.value.findIndex((e) => e.id === 0) + 1)
const tags = computed(() => {
  const view = scene,
    w = canvas.value?.clientWidth ?? 1,
    h = canvas.value?.clientHeight ?? 1
  if (!view || race.value.readyIn > 0 || race.value.finished) return []
  const bounds = view.labelBounds()
  const player = race.value.vehicle.body.position
  const projected = order.value
    .flatMap((e, index) => {
      if (!e.id) return []
      const roof = bounds[e.id]
      if (roof.x < 45 || roof.x > w - 45 || roof.top < 0.16 * h || roof.top > 0.86 * h) return []
      const p = e.race.vehicle.body.position,
        distance = Math.hypot(p.x - player.x, p.z - player.z)
      if (distance > 75) return []
      return [
        {
          id: e.id,
          name: e.shortName,
          position: index + 1,
          color: e.color,
          x: roof.x,
          y: roof.top,
          opacity: Math.min(1, (75 - distance) / 18),
          distance,
          lift: 0
        }
      ]
    })
    .sort((a, b) => a.distance - b.distance)
  const visible: typeof projected = []
  for (const tag of projected) {
    const original = tag.y
    // Keep an empty band between the text and the roof. Nearby rivals take priority.
    tag.y -= 10
    for (let i = 0; i < 6; i++) {
      const body = bounds.find(
        (b) =>
          tag.x + 55 > b.left - 3 &&
          tag.x - 55 < b.right + 3 &&
          tag.y > b.top - 4 &&
          tag.y - 23 < b.bottom + 4
      )
      if (body) {
        tag.y = body.top - 5
        continue
      }
      const other = visible.find((v) => Math.abs(tag.x - v.x) < 113 && Math.abs(tag.y - v.y) < 25)
      if (!other) break
      tag.y = other.y - 26
    }
    tag.lift = original - 5 - tag.y
    if (tag.lift > 44 || tag.y < 85 || (tag.x < 200 && tag.y < 215) || (tag.x > w - 190 && tag.y < 105))
      continue
    visible.push(tag)
  }
  return visible
})
const percent = computed(() =>
  race.value.finished
    ? 100
    : Math.max(0, Math.min(99, Math.floor((race.value.progress / racingCourse.length) * 100)))
)
const countdown = computed(() =>
  race.value.readyIn > 0 ? String(Math.ceil(race.value.readyIn)) : race.value.elapsed < 0.65 ? 'Старт' : ''
)
const mapRadius = computed(() => 170 + Math.min(150, Math.max(0, race.value.speed - 22) * 2.1))
const mapCells = computed(() =>
  mapBlocks.filter((c) => Math.abs(c.station - race.value.progress) < mapRadius.value * 2 + 240)
)
const mapView = computed(() => {
  const r = race.value,
    radius = mapRadius.value
  return [r.x - radius, -r.z - radius * 1.35, 2 * radius, 2 * radius].join(' ')
})
const revFraction = computed(() =>
  Math.min(1, race.value.vehicle.engine.rpm / (race.value.vehicle.engine.spec.upshift + 250))
)
const upcomingLine = computed(() => {
  const from = Math.max(0, race.value.progress)
  const length = Math.min(racingCourse.length - from, mapRadius.value * 1.5)
  return Array.from({ length: 24 }, (_, i) => {
    const point = racingCourse.at(from + (length * i) / 23)
    return point.x + ',' + -point.z
  }).join(' ')
})
function key(e: KeyboardEvent) {
  if (e.type === 'keydown' && e.code === 'Escape' && !e.repeat && loaded.value && !race.value.finished) {
    e.preventDefault()
    if (pause.value === 'menu') resume()
    else pauseAt('menu')
    return
  }
  if (pause.value) return
  if (!drivingKeys.has(e.code)) return
  if (e.repeat && !keys.has(e.code)) return
  e.preventDefault()
  if (e.type === 'keydown') {
    keys.add(e.code)
    if (!e.repeat && loaded.value) sound.enable()
  } else keys.delete(e.code)
}
function clear() {
  sound.quiet()
  keys.clear()
  previous = 0
  accumulator = 0
}

let nextHud = 0
function animate(now: number) {
  const dt = previous ? (now - previous) / 1000 : 0
  previous = now
  const input = readControls(keys)
  if (!document.hidden && !pause.value) {
    accumulator += Math.min(dt, 0.25)
    while (accumulator >= physicsStep) {
      race.value.step(input)
      timing?.update(race.value)
      accumulator -= physicsStep
    }
    scene?.render(race.value, dt, accumulator / physicsStep)
    if (now >= nextHud) {
      triggerRef(race)
      nextHud = now + 32
    }
    sound.update(race.value.finished)
    if (race.value.finished && !finishSent) {
      finishSent = true
      void save()
    }
    if (!showResults.value && race.value.secondsAfterFinish >= finishRollSeconds) showResults.value = true
  }
  frame = requestAnimationFrame(animate)
}
onMounted(async () => {
  window.addEventListener('keydown', key)
  window.addEventListener('keyup', key)
  window.addEventListener('blur', clear)
  document.addEventListener('visibilitychange', visibility)

  try {
    const preparation = sound.prepare().catch((e) => console.warn('Race recordings unavailable', e))
    const v = await createScene(canvas.value!, props.selection, true)
    await preparation
    if (!active) {
      v.dispose()
      return
    }
    scene = v
    scene.render(race.value, 0, 1)
    loaded.value = true
    emit('ready')
  } catch {
    emit('ready')
    error.value = 'Не удалось загрузить модель или открыть 3D-сцену.'
    return
  }
  frame = requestAnimationFrame(animate)
})
onBeforeUnmount(() => {
  clearTimeout(retryTimer)
  active = false
  race.value.dispose()
  clear()
  sound.dispose()
  cancelAnimationFrame(frame)
  scene?.dispose()
  window.removeEventListener('keydown', key)
  window.removeEventListener('keyup', key)
  window.removeEventListener('blur', clear)
  document.removeEventListener('visibilitychange', visibility)
})
</script>
<template>
  <main class="race-view" :data-difficulty="difficulty" :data-run="props.runId" :data-car="selection.car" :data-paint="selection.paint">
    <canvas ref="canvas" class="view" tabindex="-1" aria-label="Ночная трасса, вид позади машины"></canvas>
    <div v-if="error" class="race-overlay" role="alert">
      <section class="panel race-panel"><h2>Ошибка загрузки</h2><p>{{error}}</p><button class="secondary" @click="emit('garage')">В гараж</button></section>
    </div>
    <div v-else-if="!loaded" class="race-overlay" role="status">Подготовка трассы…</div>
    <template v-else>
      <div v-show="!race.finished" class="race-hud" :inert="Boolean(pause)" :class="{dimmed:pause}">
        <header class="race-header">
          <div class="race-meta"><small>{{districtAt(race.progress)}}</small><strong class="route-progress" aria-label="Пройдено трассы">{{percent}}<span>%</span></strong><div class="progress-track"><i :style="{width:percent+'%'}"></i></div></div>
          <div class="clock"><small>Время</small><b>{{timeText(race.elapsed)}}</b></div>
          <button class="quiet pause-button" @click="pauseAt()">Пауза <kbd>Esc</kbd></button>
        </header>
        <div v-if="countdown" :key="countdown" class="countdown"><small>{{track.name}}</small><strong>{{countdown}}</strong></div>
        <TransitionGroup tag="ol" name="position" class="pack-order" aria-label="Позиции участников">
          <li key="place" class="rank-title"><strong>{{place}}</strong><span> / 6</span><small>Позиция</small></li>
          <li v-for="(e,i) in order" :key="e.id" :class="{self:!e.id}"><b>{{i+1}}</b><i :style="{background:e.color}"></i><span>{{e.shortName}}</span></li>
        </TransitionGroup>
        <div v-for="tag in tags" :key="tag.id" class="car-tag" :style="{left:tag.x+'px',top:tag.y+'px',opacity:tag.opacity,'--marker':tag.color,'--stem':tag.lift+'px'}">
          <b>{{tag.position}}</b><span>{{tag.name}}</span><i aria-hidden="true"></i>
        </div>
        <aside class="map" aria-label="Мини-карта">
          <svg :viewBox="mapView" aria-label="Карта трассы и положение машины">
            <g :transform="'rotate('+(-race.heading*180/Math.PI)+' '+race.x+' '+(-race.z)+')'">
            <path v-for="cell in mapCells" :key="cell.station" :d="cell.path" fill="#8498a2" fill-opacity=".52"/>
            <polyline v-for="cell in mapCells" :key="'edge'+cell.station" :points="cell.road" fill="none" stroke="#10171c" stroke-width="24" stroke-linecap="round"/>
            <polyline v-for="cell in mapCells" :key="'road'+cell.station" :points="cell.road" fill="none" stroke="#a2b9b9" stroke-width="15" stroke-linecap="round"/>
            <polyline :points="upcomingLine" fill="none" stroke="#ffc669" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>
            <circle v-for="c in race.traffic.active" :key="race.traffic.cars.indexOf(c)" :cx="c.x" :cy="-c.z" :r="mapRadius*.018" fill="#cedce3"/>
            <circle v-for="e in race.entries.slice(1)" :key="e.id" :cx="e.race.x" :cy="-e.race.z" :r="mapRadius*.032" :fill="e.color" stroke="#151b20" stroke-width="2"/>
            <path id="player" :data-hit-fixture="lastFixtureHit.get(race.vehicle.body)" :data-fallen="race.vehicle.sections.fallen.size" :data-traffic="race.traffic.active.length" :data-traffic-contacts="race.traffic.playerContacts" :data-car-contacts="race.vehicle.carContacts" :data-returns="race.positionJumps" :data-gates="race.next" :data-nitro="race.vehicle.nitro" :data-boost="race.vehicle.boost"
              :data-steer-right="-race.vehicle.controller.wheelInfos[0].steering * 180 / Math.PI"
              :data-gear="race.vehicle.engine.gear" :data-rpm="Math.round(race.vehicle.engine.rpm)" :data-progress="race.progress" :data-speed-ms="race.speed" :data-rail-contacts="race.vehicle.railContacts"
              :data-rear-limited="race.vehicle.controller.wheelInfos.slice(2).some(wheel => wheel.sliding)"
              :data-slip-degrees="race.vehicle.slipDegrees.toFixed(2)" :transform="'translate('+race.x+' '+(-race.z)+') rotate('+(race.heading*180/Math.PI)+') scale('+mapRadius/170+')'" d="M0 -14 L8 8 L0 4 L-8 8Z"/>
            </g>
          </svg>
          <div><small>Позиция</small><b>{{place}} / 6</b></div>
        </aside>
        <div class="speed" :class="{boosting:race.vehicle.boost>.12}" :style="{'--rev-color':revFraction>.9?'#ff785f':'#fff1c8'}">
          <svg class="tachometer" aria-hidden="true" viewBox="0 0 160 160" fill="none">
            <path d="M25 121 A69 69 0 1 1 135 121" stroke="#d4e0e579" stroke-width="2"/>
            <path d="M25 121 A69 69 0 1 1 135 121" pathLength="100" :stroke-dasharray="(revFraction*100)+' 100'" stroke="var(--rev-color)" stroke-width="4"/>
            <g><path v-for="i in 33" :key="i" :transform="'rotate('+(-126+(i-1)*7.875)+' 80 80)'"
              :d="(i-1)%4===0?'M80 13v6':'M80 14v3'" :stroke="i>28?'#eb8b75':(i-1)%4===0?'#edf2f2':'#91a1ab'" :stroke-width="(i-1)%4===0?1.5:.85"/></g>
            <path d="M80 9v14" stroke="var(--rev-color)" stroke-width="3" :transform="'rotate('+(-126+252*revFraction)+' 80 80)'"/>
            <path d="M20 124 A75 75 0 1 1 140 124" stroke="#92b9c13d" stroke-width="3"/>
            <path d="M20 124 A75 75 0 1 1 140 124" pathLength="100" :stroke-dasharray="race.vehicle.nitro*100+' 100'" stroke="#84e0ff" stroke-width="3"/>
          </svg>
          <span class="nitro-caption" role="meter" aria-label="Запас нитро" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="Math.round(race.vehicle.nitro*100)">НИТРО</span>
          <small>{{race.vehicle.engine.driveDisplay}}</small>
          <b>{{Math.round(Math.abs(race.speed)*3.6)}}</b><span>км/ч</span>
        </div>
      </div>
      <div v-if="pause" class="race-overlay pause-overlay">
        <section ref="pausePanel" role="dialog" aria-modal="true" aria-labelledby="pause-heading" class="panel race-panel" :class="{settings:pause==='settings'}">
          <small class="eyebrow">{{track.name}}</small>
          <h2 id="pause-heading">{{pause==='menu'?'Пауза':pause==='settings'?'Настройки':'Прервать заезд?'}}</h2>
          <SettingsPanel v-if="pause==='settings'"/>
          <p v-if="pause==='leave'" class="hint">Текущее время сохранится только после финиша.</p>
          <div v-if="pause==='menu'" class="pause-actions">
            <button class="primary" @click="resume">Продолжить <span aria-hidden="true">→</span></button>
            <button class="secondary" @click="pauseAt('settings')">Настройки</button>
            <button class="secondary" @click="pauseAt('leave')">В гараж</button>
          </div>
          <div v-else class="actions">
            <button class="secondary" @click="pauseAt('menu')">Назад <kbd>Esc</kbd></button>
            <button v-if="pause==='leave'" class="primary" @click="emit('garage')">В гараж</button>
          </div>
        </section>
      </div>
      <div v-if="race.finished && !showResults" class="finish-callout" role="status">
        <div><small>{{track.name}}</small><strong>Финиш</strong><span>{{place}}-е место · {{timeText(race.elapsed)}}</span></div>
      </div>
      <div v-if="showResults" class="race-overlay finish-overlay">
        <section class="race-panel" aria-label="Результаты заезда">
          <small class="eyebrow">{{track.name}} · {{levels[difficulty]}}</small>
          <h2><strong>{{place}}</strong><span>-е место</span></h2>
          <dl class="finish-times">
            <div><dt>Время заезда</dt><dd class="result">{{timeText(race.elapsed)}}</dd></div>
            <div v-if="record" class="best"><dt>Личный рекорд</dt><dd><b>{{timeMillis(record.best)}}</b></dd></div>
            <div v-if="record && !record.pending"><dt>{{record.online?'Место в общем рейтинге':'Место на устройстве'}}</dt><dd>№ {{record.place}}</dd></div>
          </dl>
          <ol class="finish-order"><li v-for="e in order" :key="e.id" :class="{self:!e.id}"><span>{{e.name}}<small>{{e.id?cars[opponents[e.id-1].model].name:lookup(selection).model.name}}</small></span><b>{{e.race.finished?timeText(e.race.elapsed):'На трассе'}}</b></li></ol>
          <p v-if="record?.pending" role="status" class="hint">Результат сохранён на устройстве. Ждём подтверждения сервера. <button class="quiet" :disabled="saving" @click="save">Отправить ещё раз</button></p>
          <p v-else-if="saving" role="status" class="hint">Сохранение результата…</p>
          <p v-if="saveError" role="alert" class="form-error">{{saveError}} <button class="quiet" @click="save">Сохранить</button></p>
          <div class="actions"><button class="primary" :disabled="!record" @click="emit('repeat')">Повторить <span aria-hidden="true">→</span></button><button class="secondary" :disabled="!record" @click="emit('garage')">В гараж</button></div>
        </section>
      </div>
    </template>
  </main>
</template>
