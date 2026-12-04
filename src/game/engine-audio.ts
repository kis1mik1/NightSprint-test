import type { Body, Box, ContactEquation } from 'cannon-es'
import { metalSurfaces, woodSurfaces } from './coastal-collisions'
import type { Vehicle } from './vehicle'
import { fixtureKinds } from './breakable-fixtures'
import { obstacles } from './worksites'
import type { Sprint } from './opponents'
import { volume } from '../settings'
import { metalContact, tireSlip } from './contact-effects'

type Layer = { file: string; rpm: number; layer: 'on' | 'off'; gain: number }
type Voice = { source: AudioBufferSourceNode; gain: GainNode }
type EngineVoice = Omit<Layer, 'gain'> & Voice & { volume: number }
const base = () => new URL('assets/race-audio/', document.baseURI)
const decoded = new Map<string, Promise<AudioBuffer>>()
function sample(ctx: AudioContext, path: string) {
  let pending = decoded.get(path)
  if (!pending) {
    pending = fetch(new URL(path, base()))
      .then(async (r) => {
        if (!r.ok) throw Error(path + ' ' + r.status)
        return ctx.decodeAudioData(await r.arrayBuffer())
      })
      .catch((err) => {
        decoded.delete(path)
        throw err
      })
    decoded.set(path, pending)
  }
  return pending
}
const clamp = (n: number) => Math.min(1, Math.max(0, n))
export function engineAudio(race: Sprint) {
  const v = race.vehicle
  const ctx = new AudioContext(),
    master = ctx.createGain(),
    engine = v.engine
  const bank = engine.spec.cylinders === 8 ? '765lt' : 'turbos'
  const groups: { on: EngineVoice[]; off: EngineVoice[] } = { on: [], off: [] }
  const bed = new Map<string, Voice>()
  let active = false,
    disposed = false,
    next = 0,
    lastHit = -1,
    pendingImpact = 0,
    hitMaterial = 'body'
  const passers: { voice: Voice; pan: StereoPannerNode; filter: BiquadFilterNode }[] = []
  let finishAt: number | undefined
  let boostVoice: Voice | undefined, boostFilter: BiquadFilterNode | undefined
  const engineBody = ctx.createBiquadFilter()
  engineBody.type = 'lowshelf'
  engineBody.frequency.value = 245
  engineBody.gain.value = 0
  engineBody.connect(master)
  const hits = new Map<string, AudioBuffer>()
  function onImpact(e: { body: Body; contact: ContactEquation }) {
    if (!active || !['rail', 'chassis', 'worksite', 'fixture'].includes(e.body.material?.name ?? '')) return
    const c = e.contact,
      speed = Math.abs(c.getImpactVelocityAlongNormal())
    if (speed <= pendingImpact) return
    pendingImpact = speed
    const fixture = fixtureKinds.get(e.body),
      asset = obstacles[race.sites.bodies.indexOf(e.body)]?.asset
    const heavy = speed > 8,
      shape = (c.bi === v.body ? c.sj : c.si) as Box
    if (fixture === 'shelter') hitMaterial = heavy ? 'glass_heavy_001' : 'glass_light_003'
    else if (fixture === 'lamp' || fixture === 'sign' || asset === 'road-roller' || metalSurfaces.has(shape))
      hitMaterial = heavy ? 'metal_heavy_001' : 'metal_light_001'
    else if (woodSurfaces.has(shape)) hitMaterial = heavy ? 'wood_heavy_002' : 'wood_medium_001'
    else hitMaterial = asset === 'traffic-cone' || asset === 'traffic-barrel' ? 'grit' : 'body'
  }
  v.body.addEventListener('collide', onImpact)
  master.gain.value = 0
  master.connect(ctx.destination)
  function voice(buffer: AudioBuffer, loop: boolean, destination: AudioNode = master) {
    const source = ctx.createBufferSource(),
      gain = ctx.createGain()
    gain.gain.value = 0
    source.buffer = buffer
    source.loop = loop
    source.connect(gain)
    gain.connect(destination)
    source.start()
    return { source, gain }
  }
  async function prepare() {
    const response = await fetch(new URL(bank + '/manifest.json', base()))
    if (!response.ok) throw Error(bank + ' manifest ' + response.status)
    const manifest = (await response.json()) as { loops: Layer[] }
    await Promise.all([
      ...[
        'glass_heavy_001.ogg',
        'glass_light_003.ogg',
        'metal_heavy_001.ogg',
        'metal_light_001.ogg',
        'wood_heavy_002.ogg',
        'wood_medium_001.ogg',
        'grit.wav'
      ].map(async (file) => {
        const buf = await sample(ctx, 'events/' + file)
        if (!disposed) hits.set(file.split('.')[0], buf)
      }),
      sample(ctx, 'events/nitro-flow.wav').then((buf) => {
        if (disposed) return
        boostFilter = ctx.createBiquadFilter()
        boostFilter.type = 'lowpass'
        boostFilter.Q.value = 0.75
        boostFilter.connect(master)
        boostVoice = voice(buf, true, boostFilter)
      }),
      ...manifest.loops.map(async (l) => {
        const buf = await sample(ctx, bank + '/' + l.file)
        if (!disposed) groups[l.layer].push({ ...l, volume: l.gain, ...voice(buf, true, engineBody) })
      }),
      ...['wind.wav', 'skid.wav', 'scrape.wav', 'rolling.mp3', 'city.mp3', 'impact.wav', 'body.wav'].map(
        async (file) => {
          const buf = await sample(ctx, 'road/' + file)
          if (disposed) return
          const name = file.split('.')[0]
          if (name === 'impact' || name === 'body') {
            hits.set(name, buf)
            return
          }
          const b = voice(buf, true)
          if (name === 'rolling') {
            b.source.loopStart = buf.duration * 0.35
            b.source.loopEnd = buf.duration * 0.6
          }
          bed.set(name, b)
        }
      )
    ])
    if (disposed) return
    // Two rival engines and one traffic pass. Position, pitch and load follow the same physics as the cars.
    const samples = await Promise.all(
      ['765lt/on_3000.wav', 'turbos/on_4000.wav', 'events/pass-engine-loop.wav'].map((file) =>
        sample(ctx, file)
      )
    )
    if (disposed) return
    for (const buffer of samples) {
      const pan = ctx.createStereoPanner(),
        filter = ctx.createBiquadFilter()
      filter.type = 'lowpass'
      filter.connect(pan)
      pan.connect(master)
      passers.push({ voice: voice(buffer, true, filter), filter, pan })
    }
    groups.on.sort((a, b) => a.rpm - b.rpm)
    groups.off.sort((a, b) => a.rpm - b.rpm)
  }
  function nitroSound(now: number, pace: number) {
    const pressure = v.boost
    // Keep the motor in phase across both pedal edges. Airflow follows the
    // simulated pressure; its slower decay carries the exhaust back into the engine.
    engineBody.gain.setTargetAtTime(3.2 * pressure, now, 0.095)
    boostVoice?.gain.gain.setTargetAtTime(0.26 * pressure * (0.65 + 0.35 * engine.load), now, 0.11)
    boostVoice?.source.playbackRate.setTargetAtTime(0.8 + 0.16 * pace + 0.12 * engine.load, now, 0.14)
    boostFilter?.frequency.setTargetAtTime(410 + 440 * pressure + 140 * pace, now, 0.12)
  }
  function spatial(now: number) {
    const others = race.drivers.map((d) => d.race.vehicle)
    const distance = (other: Vehicle) => v.body.position.distanceSquared(other.body.position)
    for (const [index, slot] of passers.entries()) {
      const candidates =
        index === 2
          ? race.traffic.active.flatMap((c) => (c.vehicle ? [c.vehicle] : []))
          : others.filter((other) => (other.engine.spec.cylinders === 8) === (index === 0))
      let nearest: Vehicle | undefined,
        best = 95 * 95
      for (const other of candidates) {
        const d = distance(other)
        if (d < best) {
          nearest = other
          best = d
        }
      }
      if (!nearest) {
        slot.voice.gain.gain.setTargetAtTime(0, now, 0.08)
        continue
      }
      const range = Math.max(1, Math.sqrt(best))
      const dx = (nearest.body.position.x - v.body.position.x) / range,
        dz = (nearest.body.position.z - v.body.position.z) / range
      const radial =
        dx * (nearest.body.velocity.x - v.body.velocity.x) +
        dz * (nearest.body.velocity.z - v.body.velocity.z)
      const pitch =
        index === 2 ? 0.65 + nearest.speed * 0.026 : nearest.engine.rpm / (index === 0 ? 3000 : 4000)
      const gain = ((index === 2 ? 0.26 : 0.18) * (0.48 + 0.52 * nearest.engine.load)) / (1 + best / 110)
      slot.voice.source.playbackRate.setTargetAtTime(
        Math.max(0.35, Math.min(2.4, (pitch * 343) / (343 + radial))),
        now,
        0.045
      )
      slot.voice.gain.gain.setTargetAtTime(gain * (1 - clamp(range / 95)), now, 0.055)
      slot.pan.pan.setTargetAtTime(
        Math.max(-1, Math.min(1, dx * Math.cos(v.heading) + dz * Math.sin(v.heading))),
        now,
        0.04
      )
      slot.filter.frequency.setTargetAtTime(1400 + 6500 / (1 + range * 0.055), now, 0.07)
    }
  }
  function mix(group: EngineVoice[], level: number, now: number) {
    for (let i = 0; i < group.length; i++) {
      const l = group[i],
        adjacent = engine.rpm < l.rpm ? group[i - 1] : group[i + 1]
      const weight = adjacent ? clamp(1 - Math.abs((engine.rpm - l.rpm) / (adjacent.rpm - l.rpm))) : 1
      l.source.playbackRate.setTargetAtTime(Math.max(0.24, Math.min(1.55, engine.rpm / l.rpm)), now, 0.028)
      l.gain.gain.setTargetAtTime(level * l.volume * Math.sqrt(weight), now, 0.035)
    }
  }
  function level(name: string, amount: number, now: number) {
    bed.get(name)?.gain.gain.setTargetAtTime(amount, now, 0.08)
  }
  return {
    prepare,
    enable() {
      active = true
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
    },
    quiet() {
      active = false
      pendingImpact = 0
      master.gain.setTargetAtTime(0, ctx.currentTime, 0.025)
    },
    update(finished: boolean) {
      const now = ctx.currentTime
      if (!active || now < next) return
      next = now + 0.025
      if (finished && finishAt === undefined) {
        finishAt = now
        for (const [delay, hz] of [
          [0, 349.23],
          [0.14, 523.25],
          [0.29, 698.46]
        ]) {
          const note = ctx.createOscillator(),
            gain = ctx.createGain(),
            start = now + delay
          note.type = 'sine'
          note.frequency.setValueAtTime(hz, start)
          gain.gain.setValueAtTime(0.0001, start)
          gain.gain.exponentialRampToValueAtTime(0.14, start + 0.018)
          gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.62)
          note.connect(gain)
          gain.connect(master)
          note.start(start)
          note.stop(start + 0.65)
          note.onended = () => {
            note.disconnect()
            gain.disconnect()
          }
        }
      }
      const levelAtFinish = finishAt === undefined ? 1 : Math.exp(-(now - finishAt) * 2.8)
      master.gain.setTargetAtTime((0.12 + 0.6 * levelAtFinish) * volume('effects'), now, 0.045)
      mix(groups.on, (0.45 + 0.045 * v.boost) * Math.sqrt(engine.load), now)
      mix(groups.off, 0.32 * Math.sqrt(1 - engine.load), now)
      const pace = clamp(v.speed / 68),
        ground = v.controller.wheelInfos.some((w) => w.isInContact)
      level('rolling', ground ? 0.16 * Math.sqrt(pace) : 0, now)
      spatial(now)
      level('wind', 0.23 * pace * pace, now)
      nitroSound(now, pace)
      level('skid', 0.38 * Math.max(...v.controller.wheelInfos.map((_, i) => tireSlip(v, i))), now)
      const urban = v.progress < 5100 || v.progress > 8650
      level('city', (urban ? 0.19 : 0.05) * (1 - 0.8 * pace), now)
      const metal = metalContact(v)
      level('scrape', metal?.speed ? Math.min(0.24, metal.speed * 0.012) : 0, now)
      const impact = hits.get(hitMaterial)
      if (impact && pendingImpact > 1.5 && now - lastHit > 0.18) {
        const hit = voice(impact, false)
        hit.gain.gain.value = clamp(pendingImpact / 13) * 0.75
        hit.source.onended = () => {
          hit.source.disconnect()
          hit.gain.disconnect()
        }
        lastHit = now
      }
      pendingImpact = 0
    },
    dispose() {
      disposed = true
      v.body.removeEventListener('collide', onImpact)
      master.disconnect()
      void ctx.close().catch(() => {})
    }
  }
}
