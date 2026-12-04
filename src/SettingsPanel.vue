<script setup lang="ts">
import { qualityOptions, settings } from './settings'

const channels = [
  ['master', 'Общая громкость'],
  ['music', 'Музыка'],
  ['effects', 'Игровые эффекты']
] as const
const controls = [
  ['Shift', 'Нитро'],
  ['W / ↑', 'Газ'],
  ['S / ↓', 'Тормоз и задний ход'],
  ['A D / ← →', 'Руль'],
  ['Пробел', 'Ручник'],
  ['Esc', 'Пауза'],
  ['M', 'Отключить звук']
]
</script>
<template>
  <div class="settings-grid">
    <fieldset>
      <legend>Звук</legend>
      <label v-for="[key,label] in channels" :key="key" class="volume-row">
        <span>{{label}} <output>{{settings[key]}}%</output></span>
        <input v-model.number="settings[key]" type="range" min="0" max="100">
      </label>
      <label class="toggle"><input v-model="settings.muted" type="checkbox"> Отключить звук</label>
    </fieldset>
    <div>
      <fieldset>
        <legend>Графика</legend>
        <label class="quality">Качество изображения
          <select v-model="settings.quality">
            <option v-for="(label,value) in qualityOptions" :key="value" :value="value">{{label}}</option>
          </select>
        </label>
        <label class="toggle"><input v-model="settings.speedBlur" type="checkbox"> Размытие по краям на скорости</label>
      </fieldset>
      <fieldset class="control-list">
        <legend>Управление</legend>
        <dl><div v-for="[keys,action] in controls" :key="action"><dt>{{action}}</dt><dd><kbd>{{keys}}</kbd></dd></div></dl>
      </fieldset>
    </div>
    <details class="credits">
      <summary>Авторы ресурсов</summary>
      <p>Selva — Max Hordin. Vector RS — Eric Chadwick и Darmstadt Graphics Group, исходная модель Unity Fan. Адаптации для NightSprint, CC BY 4.0.</p>
      <p>Окружение — Poly Haven, ambientCG и tevy, CC0.</p>
    </details>
  </div>
</template>
