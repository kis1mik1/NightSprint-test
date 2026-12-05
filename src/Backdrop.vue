<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { createGarage } from './game/garage'
import { createScene } from './game/scene'
import type { Selection } from '../shared/catalog'
const props = defineProps<{ selection: Selection; garage: boolean; moving: boolean; paused: boolean }>()
const host = ref<HTMLDivElement>(),
  ready = ref(false),
  error = ref('')
let current:
  | {
      select?(p: Selection): Promise<void>
      orbit?(step: number): void
      showcase(t: number, moving?: boolean): void
      dispose(): void
    }
  | undefined
let pending: AbortController | undefined
let visible: HTMLCanvasElement | undefined,
  generation = 0,
  frame = 0
defineExpose({ orbit: (step: number) => current?.orbit?.(step) })
async function switchScene() {
  if (!host.value || props.paused) return
  pending?.abort()
  const controller = new AbortController()
  pending = controller
  const token = ++generation
  if (props.garage && current?.select) {
    ready.value = false
    error.value = ''
    try {
      await current.select(props.selection)
      if (token === generation) ready.value = true
    } catch {
      if (token === generation) error.value = 'Машина не загрузилась'
    }
    return
  }
  const canvas = document.createElement('canvas')
  canvas.style.opacity = '0'
  host.value.append(canvas)
  ready.value = false
  error.value = ''
  try {
    const next = props.garage
      ? await createGarage(canvas, props.selection)
      : await createScene(canvas, props.selection, false, controller.signal)
    if (controller.signal.aborted || token !== generation) {
      next.dispose()
      canvas.remove()
      return
    }
    const old = current,
      previous = visible
    current = next
    visible = canvas
    next.showcase(performance.now() / 1000, props.moving)
    canvas.style.opacity = '1'
    ready.value = true
    setTimeout(() => {
      old?.dispose()
      previous?.remove()
    }, 260)
  } catch {
    canvas.remove()
    if (!controller.signal.aborted && token === generation) error.value = 'Сцена не загрузилась'
  }
}
watch(() => props.paused, (paused) => {
  if (paused) pending?.abort()
  else if (!ready.value) void switchScene()
})
watch(() => [props.garage, props.selection.car, props.selection.paint], switchScene)
onMounted(() => {
  void switchScene()
  function draw(t: number) {
    if (!props.paused) current?.showcase(t / 1000, props.moving)
    frame = requestAnimationFrame(draw)
  }
  frame = requestAnimationFrame(draw)
})
onBeforeUnmount(() => {
  generation++
  pending?.abort()
  cancelAnimationFrame(frame)
  current?.dispose()
})
</script>
<template><div ref="host" class="backdrop" :data-ready="ready" :data-car="selection.car" :data-paint="selection.paint"><p v-if="error" role="alert">{{error}}</p></div></template>
