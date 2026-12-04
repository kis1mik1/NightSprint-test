import { reactive, watch } from 'vue'

const key = 'nightsprint.settings.v1'
export const qualityOptions = {
  performance: 'Производительность',
  balanced: 'Баланс',
  high: 'Чёткость'
}
type Quality = keyof typeof qualityOptions

function load() {
  const defaults = {
    master: 100,
    music: 36,
    effects: 100,
    muted: false,
    quality: 'balanced' as Quality,
    speedBlur: true
  }
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? '{}')
    for (const field of ['master', 'music', 'effects'] as const) {
      if (Number.isFinite(saved?.[field]))
        defaults[field] = Math.min(100, Math.max(0, Math.round(saved[field])))
    }
    if (typeof saved?.muted === 'boolean') defaults.muted = saved.muted
    if (Object.hasOwn(qualityOptions, saved?.quality)) defaults.quality = saved.quality
    if (typeof saved?.speedBlur === 'boolean') defaults.speedBlur = saved.speedBlur
  } catch {}
  return defaults
}

export const settings = reactive(load())
watch(settings, () => localStorage.setItem(key, JSON.stringify(settings)), { flush: 'sync' })

export function volume(channel: 'music' | 'effects') {
  return settings.muted ? 0 : (settings.master * settings[channel]) / 10000
}
