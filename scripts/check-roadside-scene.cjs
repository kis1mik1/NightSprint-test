const { watchMaster, recordAudio } = require('./race-audio-capture.cjs')
const path = require('node:path')
const chunks = require('../src/game/routes/coastal-colliders.json')

// Place a stationary observer and one impact car in an isolated Electron QA
// profile. Access the actual running race via a non-pausing debugger breakpoint.
module.exports = async ({
  ev,
  socket,
  until,
  click,
  auth,
  screen,
  pw,
  sample,
  shot,
  shots,
  sleep,
  fs,
  clipFrames,
  controls
}) => {
  const address = await ev("document.querySelector('script[type=module]').src")
  const source = await ev('fetch(' + JSON.stringify(address) + ').then(r=>r.text())')
  const match = /"data-hit-fixture":.{1,55}?\.get\((\w+)\.value\.vehicle\.body\)/.exec(source)
  if (!match) throw Error('HUD binding unavailable')
  const code = source.slice(0, match.index),
    lines = code.split('\n')
  await socket('Debugger.enable')
  await socket('Debugger.setBreakpointByUrl', {
    url: address,
    lineNumber: lines.length - 1,
    columnNumber: lines.at(-1).length,
    condition: '(window.sceneCheckRace=' + match[1] + '.value,false)'
  })
  const districts = process.argv.includes('--stage3-districts')
  if (districts)
    await ev(`window.__THREE_DEVTOOLS__=new EventTarget();window.qaScenes=[];
    __THREE_DEVTOOLS__.addEventListener('observe',({detail})=>{if(detail.isScene)qaScenes.push(detail)})`)
  const finishScene = process.argv.includes('--finish-scene')
  const filmEvent = process.argv.includes('--event-film') || finishScene
  const boostApproach = finishScene && process.argv.includes('--boost-approach')
  if (boostApproach)
    await ev(`(()=>{
    const start=AudioBufferSourceNode.prototype.start
    window.boostShots=[]
    const filters=[],create=BaseAudioContext.prototype.createBiquadFilter
    BaseAudioContext.prototype.createBiquadFilter=function(){const filter=create.call(this);filters.push(filter);return filter}
    window.boostLevels=[]
    function sampleBoost(){
      const r=window.sceneCheckRace,shelf=filters.find(f=>f.type==='lowshelf')
      if(r && shelf)window.boostLevels.push({t:shelf.context.currentTime,pressure:r.vehicle.boost,shelfDb:shelf.gain.value})
      if(!r?.finished)requestAnimationFrame(sampleBoost)
    }
    requestAnimationFrame(sampleBoost)
    AudioBufferSourceNode.prototype.start=function(...args){
      const seconds=this.buffer?.duration ?? 0
      const event=Math.abs(seconds-.34)<.0001?'open':Math.abs(seconds-.23)<.0001?'release':null
      if(event && !this.loop)window.boostShots.push({event,time:this.context.currentTime,pressure:window.sceneCheckRace?.vehicle.boost})
      return start.apply(this,args)
    }
  })()`)
  if (filmEvent) await watchMaster(ev)
  await auth('Проверка улицы', pw, true)
  await screen('menu')
  await click('К гонке')
  await click('На старт')
  await until(sample)
  await until(() => ev('!!window.sceneCheckRace'))
  await socket('Debugger.disable')
  await until(sample, (s) => s && s.time !== '00:00.000' && !s.count)
  if (finishScene) {
    const shift = (down) =>
      ev(
        'window.dispatchEvent(new KeyboardEvent(' +
          JSON.stringify(down ? 'keydown' : 'keyup') +
          ",{code:'ShiftLeft',key:'Shift',bubbles:true}))"
      )
    if (boostApproach) {
      await shift(true)
      await sleep(300)
      await shift(false)
      if (await ev('window.boostShots.length')) throw Error('Nitro sounded without throttle')
    }
    await ev(`(()=>{const r=sceneCheckRace,s=r.route.length-130,p=r.route.at(s),yaw=Math.atan2(p.fx,p.fz)
      r.progress=s;r.next=r.route.gates.length-1;r.x=p.x;r.z=p.z;r.vehicle.reset(p.x,p.z,yaw,p.y,s)
      r.vehicle.body.velocity.set(28*p.fx,0,-28*p.fz)})()`)
    await controls('w')
    const film = Promise.all([
      recordAudio(ev, fs, path.join(shots, 'finish-audio.webm'), 7400),
      clipFrames(path.join(shots, 'finish-film'), 7400)
    ])
    if (boostApproach) await shift(true)
    await shot('approach')
    if (boostApproach) {
      await until(() => ev('sceneCheckRace.progress>sceneCheckRace.route.length-55'), Boolean, 6000)
      await shift(false)
    }
    await until(() => ev("!!document.querySelector('.finish-callout')"), Boolean, 12000)
    await shot('line')
    await until(() => ev("!!document.querySelector('.finish-overlay .best b')"), Boolean, 12000)
    await sleep(900)
    await shot('presentation')
    await film
    await controls()
    if (boostApproach) {
      const bursts = await ev('window.boostShots')
      const levels = await ev('window.boostLevels')
      await fs.writeFile(path.join(shots, 'nitro-mix.json'), JSON.stringify({ bursts, levels }, null, 2))
      if (bursts.length || !levels.some((e) => e.shelfDb > 2.7) || levels.at(-1)?.shelfDb > 0.3)
        throw Error('Unexpected boost mix envelope')
    }
    return
  }
  if (districts) {
    const records = []
    for (const station of [577, 3460, 8170, 10355]) {
      await ev(
        '(' +
          ((station) => {
            const r = window.sceneCheckRace,
              p = r.route.at(station),
              yaw = Math.atan2(p.fx, p.fz)
            r.x = p.x
            r.z = p.z
            r.progress = station
            r.next = r.route.gates.findIndex((g) => g.s > station)
            r.vehicle.reset(p.x, p.z, yaw, p.y, station)
          }).toString() +
          ')(' +
          station +
          ')'
      )
      await sleep(900)
      await shot('coastal-' + station)
      if (station === 8170) {
        const lights = await ev(`(()=>{const scene=qaScenes.findLast(s=>s.getObjectByName('ApprovedRoad'));
          if(!scene)return 0;window.qaLamps=[];scene.traverse(o=>{if(o.isSpotLight && o.parent!==scene && o.position.z<0 && Math.abs(o.position.x)<1)qaLamps.push(o)});
          qaLamps.forEach(l=>l.visible=false);return qaLamps.length})()`)
        if (lights !== 2) throw Error('Expected two player headlamps, found ' + lights)
        await sleep(350)
        await shot('headlights-off')
        await ev('qaLamps.forEach(l=>l.visible=true)')
        await sleep(350)
        await shot('headlights-on')
        if (!process.argv.includes('--baseline-contact')) {
          await sleep(4200)
          await shot('sky-later')
        }
      }
      records.push(await sample())
    }
    await fs.writeFile(path.join(shots, 'districts.json'), JSON.stringify(records, null, 2))
    if (!process.argv.includes('--baseline-contact')) {
      const trials = []
      for (const effect of ['smoke', 'dust']) {
        await ev(
          '(' +
            ((effect) => {
              const r = window.sceneCheckRace,
                s = effect === 'dust' ? 8170 : 3460,
                p = r.route.at(s),
                offset = effect === 'dust' ? p.width * 0.5 + 0.35 : 0
              const yaw = Math.atan2(p.fx, p.fz),
                x = p.x + p.fz * offset,
                z = p.z - p.fx * offset
              r.x = x
              r.z = z
              r.progress = s
              r.next = r.route.gates.findIndex((g) => g.s > s)
              r.vehicle.reset(x, z, yaw, p.y, s)
              const scene = qaScenes.findLast((s) => s.getObjectByName('ApprovedRoad'))
              window.qaTires = { peakSlip: 0, particles: 0 }
              let stream
              scene.traverse((o) => {
                if (o.isPoints && o.geometry.getAttribute('spark')) stream = o.geometry
              })
              const end = performance.now() + 1400
              const read = () => {
                const life = stream.getAttribute('life').array,
                  kind = stream.getAttribute('spark').array
                let count = 0
                for (let i = 0; i < life.length; i++)
                  if (life[i] > 0 && kind[i] === (effect === 'dust' ? 0.5 : 0)) count++
                qaTires.particles = Math.max(count, qaTires.particles)
                qaTires.peakSlip = Math.max(Math.abs(r.vehicle.slipDegrees), qaTires.peakSlip)
                if (performance.now() < end) requestAnimationFrame(read)
              }
              r.vehicle.body.velocity.set(32 * p.fx, 0, -32 * p.fz)
              requestAnimationFrame(read)
            }).toString() +
            ')(' +
            JSON.stringify(effect) +
            ')'
        )
        await controls(...(effect === 'smoke' ? ['d', 'space'] : ['w']))
        await sleep(230)
        await shot(effect)
        await controls()
        await sleep(750)
        trials.push({ effect, ...(await ev('qaTires')) })
      }
      await fs.writeFile(path.join(shots, 'tire-effects.json'), JSON.stringify(trials, null, 2))
    }
    return
  }
  if (process.argv.includes('--start-contacts')) {
    await ev(
      "window.contactErrors=[];window.addEventListener('error',e=>window.contactErrors.push(e.error?.stack??e.message))"
    )
    const report = []
    for (const trial of ['arch', 'shelter']) {
      await ev('(' + placeStart.toString() + ')(' + JSON.stringify(trial) + ')')
      await sleep(350)
      await controls('w')
      const recording =
        filmEvent && trial === 'shelter'
          ? Promise.all([
              recordAudio(ev, fs, path.join(shots, 'contact-audio.webm'), 3200),
              clipFrames(path.join(shots, 'contact-film'), 3200)
            ])
          : null
      await ev('window.startLaunch()')
      await sleep(1450)
      const first = await sample()
      await sleep(1150)
      const second = await sample()
      await shot(trial)
      let reverse
      if (trial === 'shelter' && !process.argv.includes('--baseline-contact')) {
        await controls('s')
        reverse = await until(sample, (s) => s?.gear === 'R' && s.speed > 8, 7000)
      }
      await controls()
      await recording
      const details = await ev(
        '({elapsed:sceneCheckRace.elapsed,fallen:[...sceneCheckRace.vehicle.sections.fallen].map(f=>f.kind),errors:contactErrors})'
      )
      report.push({ trial, first, second, reverse, ...details })
    }
    await fs.writeFile(path.join(shots, 'start-contacts.json'), JSON.stringify(report, null, 2))
    if (
      !process.argv.includes('--baseline-contact') &&
      (report[0].second.progress < 8 ||
        report[1].errors.length ||
        report[1].first.time === report[1].second.time ||
        !['lamp', 'shelter'].every((k) => report[1].fallen.includes(k)))
    )
      throw Error('Start contact regression: ' + JSON.stringify(report))
    return
  }
  function placeStart(trial) {
    const r = window.sceneCheckRace,
      s = trial === 'arch' ? -9 : 16,
      p = r.route.at(s),
      offset = trial === 'arch' ? 7.78 : 11.42
    const yaw = Math.atan2(p.fx, p.fz)
    r.x = p.x + p.fz * offset
    r.z = p.z - p.fx * offset
    r.next = 0
    r.progress = s
    r.vehicle.reset(r.x, r.z, yaw, p.y, s)
    window.startLaunch = () => {
      const speed = trial === 'arch' ? 7 : 18
      r.vehicle.body.velocity.set(speed * Math.sin(yaw), 0, -speed * Math.cos(yaw))
    }
  }
  const results = []
  for (const kind of process.argv.includes('--handling-only')
    ? ['turn', 'wall']
    : ['shelter', 'lamp', 'sign', 'forest', 'skyline', 'turn', 'wall']) {
    const row = chunks[0],
      f = row.fixtures.find((o) => o.kind === kind)
    const result = await ev(
      '(' + place.toString() + ')(' + JSON.stringify({ kind, f, origin: row.origin }) + ')'
    )
    await sleep(900)
    await shot(kind + '-before')
    if (!['forest', 'skyline'].includes(kind)) {
      const clip = ['shelter', 'lamp', 'sign'].includes(kind)
        ? clipFrames(path.join(shots, kind + '-film'), 3400)
        : null
      if (clip) await sleep(350)
      await ev('window.sceneCheckLaunch()')
      await sleep(kind === 'wall' ? 2900 : 1550)
      await shot(kind + '-after')
      const actual = await ev('window.sceneCheckResult()')
      if (
        ['shelter', 'lamp', 'sign'].includes(kind) &&
        !actual.fixtureHit &&
        !process.argv.includes('--baseline-contact')
      )
        throw Error(kind + ' remained upright')
      if (clip) await clip
      results.push({ kind, ...actual })
    } else results.push({ kind, station: result })
  }
  await fs.writeFile(path.join(shots, 'scenes.json'), JSON.stringify(results, null, 2))

  function place({ kind, f, origin }) {
    const r = window.sceneCheckRace,
      d = r.drivers[0],
      striker = d.race,
      v = striker.vehicle
    const idle = { gas: false, brake: false, left: false, right: false }
    for (const bot of r.drivers) bot.decide = () => idle
    function put(racer, x, z, yaw, s) {
      const p = r.route.at(s)
      racer.x = x
      racer.z = z
      racer.progress = s
      racer.missed = false
      racer.next = r.route.gates.findIndex((g) => g.s > s)
      racer.vehicle.reset(x, z, yaw, p.y, s)
    }
    if (kind === 'turn' || kind === 'wall') {
      const s = kind === 'wall' ? 3450 : 5520,
        p = r.route.at(s),
        offset = kind === 'wall' ? 8 : 0
      const angle = Math.atan2(p.fx, p.fz) + (kind === 'wall' ? (Math.PI * 65) / 180 : 0)
      put(r, p.x + p.fz * offset, p.z - p.fx * offset, angle, s)
      const normalStep = r.sceneCheckNormalStep ?? r.step.bind(r)
      r.sceneCheckNormalStep = normalStep
      r.step = normalStep
      const car = r.vehicle,
        initial = car.railContacts
      let ticks = 0,
        hit = -1
      window.sceneCheckLaunch = () => {
        const speed = (kind === 'wall' ? 61.2 : 250) / 3.6
        car.body.velocity.set(speed * Math.sin(angle), 0, -speed * Math.cos(angle))
        r.step = () => {
          if (kind === 'wall' && hit < 0 && car.railContacts > initial) hit = ticks
          normalStep({
            ...idle,
            gas: ticks < (kind === 'turn' ? 65 : 420),
            right: kind === 'turn' && ticks < 65,
            left: kind === 'wall' && hit >= 0
          })
          ticks++
        }
      }
      window.sceneCheckResult = () => ({ ticks, hit, station: r.progress, returns: r.positionJumps })
      return s
    }
    if (kind === 'forest' || kind === 'skyline') {
      const s = kind === 'forest' ? 8660 : 560,
        p = r.route.at(s)
      put(r, p.x, p.z, Math.atan2(p.fx, p.fz), s)
      return s
    }
    let x, z, station, lane, yaw, signBody
    if (kind === 'sign') {
      station = 4792
      r.sites.update([station])
      signBody = r.sites.bodies[0]
      x = signBody.position.x
      z = -signBody.position.z
    } else {
      const a = f.pose
      x = origin[0] + a[0] + (1 - 2 * a[4] ** 2) * a[7] + 2 * a[4] * a[6] * a[9]
      z = -(origin[2] + a[2] - 2 * a[4] * a[6] * a[7] + (1 - 2 * a[4] ** 2) * a[9])
      station = r.route.locate(x, z).s
    }
    const p = r.route.at(station),
      dir = Math.atan2(p.fx, p.fz)
    lane = Math.sign((x - p.x) * p.fz - (z - p.z) * p.fx)
    yaw = dir + lane * (kind === 'sign' ? 0.06 : 1.04)
    const ox = x - p.fz * lane * 12 - p.fx * 7,
      oz = z + p.fx * lane * 12 - p.fz * 7
    put(r, ox, oz, Math.atan2(x - ox, z - oz), station)
    put(striker, x - 8 * Math.sin(yaw), z - 8 * Math.cos(yaw), yaw, station)
    const initial = signBody?.quaternion.clone(),
      initialSpeed = 62
    window.sceneCheckLaunch = () =>
      v.body.velocity.set((initialSpeed / 3.6) * Math.sin(yaw), 0, (-initialSpeed / 3.6) * Math.cos(yaw))
    window.sceneCheckResult = () => {
      const state = [...v.sections.fallen].find((o) => o.node === f?.node && o.index === f?.index)
      return {
        station,
        kind,
        fixtureHit: signBody
          ? Math.abs(signBody.quaternion.x) + Math.abs(signBody.quaternion.z) > 0.05
          : !!state,
        foldDegrees: state?.angle === undefined ? null : (state.angle * 180) / Math.PI,
        signTilt: signBody
          ? (Math.acos(
              Math.max(-1, Math.min(1, 1 - 2 * (signBody.quaternion.x ** 2 + signBody.quaternion.z ** 2)))
            ) *
              180) /
            Math.PI
          : null,
        signInitiallyUpright: initial ? Math.abs(initial.x) + Math.abs(initial.z) < 0.01 : undefined
      }
    }
    return station
  }
}
