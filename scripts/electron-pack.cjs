const { watchMaster, recordAudio } = require('./race-audio-capture.cjs')
const assert = require('node:assert/strict')
const path = require('node:path')
const { rows } = require('../public/assets/coastal-sprint/route/survey.json')
const { controls } = require('./city-driver.cjs')

// Exercise the shipped renderer through its keyboard and normal navigation in an isolated profile.
function pilot(rows, steer, scale, fastFilm) {
  const native = window.requestAnimationFrame.bind(window),
    start = performance.now()
  window.requestAnimationFrame = (cb) => native((t) => cb(start + (t - start) * scale))
  const path = rows.map(([s, x, , z]) => ({ s, x, z: -z }))
  function at(s) {
    let l = 1,
      r = path.length - 1
    while (l < r) {
      const m = (l + r) >>> 1
      if (path[m].s < s) l = m + 1
      else r = m
    }
    const a = path[l - 1],
      b = path[l],
      t = (s - a.s) / (b.s - a.s)
    return { x: a.x + t * (b.x - a.x), z: a.z + t * (b.z - a.z) }
  }
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a))
  const yaw = (s) => {
    const a = at(s - 2),
      b = at(s + 2)
    return Math.atan2(b.x - a.x, b.z - a.z)
  }
  const driver = STEER_POLICY
  const held = new Set(),
    periods = [],
    record = { slowest: [], changes: 0, minCharge: 1, recharged: false, ticks: 0 }
  const audit = (window.roadAudit = { passes: {}, portFrames: [], roll: [], obstructions: [] })
  const seen = new Set()
  let prev = 0,
    lastOrder = '',
    low = 1,
    lastS = 0,
    stuck = 0,
    reverseUntil = 0
  function press(key, down) {
    const code = key === 'shift' ? 'ShiftLeft' : 'Key' + key.toUpperCase()
    window.dispatchEvent(
      new KeyboardEvent(down ? 'keydown' : 'keyup', { key, code, bubbles: true, cancelable: true })
    )
  }
  function frame(t) {
    const p = document.querySelector('#player')
    if (!p) {
      native(frame)
      return
    }
    const d = p.dataset,
      s = +d.progress,
      v = +d.speedMs * 3.6
    const elapsed = document.querySelector('.clock b')?.textContent
    const race = window.packRace
    if (race && window.measureRoad) {
      if (prev && s > 10450 && s < 10850) audit.portFrames.push(t - prev)
      if (s > 3579 && s < 6703 && record.ticks % 10 === 0) {
        for (const car of race.traffic.active) {
          const id = race.traffic.cars.indexOf(car)
          if (Math.abs(car.progress - s) < 50 && !seen.has(id)) {
            seen.add(id)
            audit.passes[id] = {
              station: s,
              type: car.type,
              direction: car.direction,
              speedKmh: Math.round(Math.abs(car.speed) * 3.6)
            }
          }
        }
      }
      if (s > race.route.length - 85 && !race.finished && record.ticks % 20 === 0) {
        const p = race.route.at(race.route.length)
        for (const car of [...race.drivers.map((d) => d.race), ...race.traffic.active]) {
          const x = car.x - p.x,
            z = car.z - p.z,
            forward = x * p.fx + z * p.fz,
            lane = x * p.fz - z * p.fx
          if (forward > -25 && forward < 100 && Math.abs(lane) < 3.5)
            audit.obstructions.push({ forward, lane })
        }
      }
      if (race.finished) {
        const results = Boolean(document.querySelector('.result'))
        const last = audit.roll.at(-1)
        if (!last || race.secondsAfterFinish - last.time > 0.13 || results) {
          audit.roll.push({
            time: race.secondsAfterFinish,
            metres: race.progress - race.route.length,
            kmh: race.speed * 3.6,
            elapsed: race.elapsed,
            results
          })
        }
        if (!results) {
          held.forEach((k) => press(k, false))
          held.clear()
          prev = t
          native(frame)
          return
        }
      }
    }
    if (document.querySelector('.result,.finish-callout')) {
      held.forEach((k) => press(k, false))
      window.packDone = { ...record, periods }
      return
    }
    const match = p
      .getAttribute('transform')
      .match(/[-+]?[\d.]+(?:e[-+]?\d+)?/gi)
      .map(Number)
    const next = new Set(
      driver(
        {
          progress: s,
          speed: v,
          x: match[0],
          z: -match[1],
          a: (match[2] * Math.PI) / 180,
          steer: +d.steerRight
        },
        fastFilm && s > 3000 && s < 4650 ? 326 : s < 260 ? 152 : 188,
        0
      )
    )
    if (((s > 16 && s < 100) || (s > 1050 && s % 420 < 85)) && next.has('w')) next.add('shift')

    if (prev && v < 2 && s > 0 && Math.abs(lastS - s) < 0.2) stuck += (t - prev) * scale
    else stuck = 0
    if (stuck > 2400) {
      reverseUntil = t + 1500 / scale
      stuck = 0
    }
    if (t < reverseUntil) {
      next.clear()
      next.add('s')
    }
    for (const k of held)
      if (!next.has(k)) {
        press(k, false)
        held.delete(k)
      }
    for (const k of next)
      if (!held.has(k)) {
        press(k, true)
        held.add(k)
      }
    if (prev && elapsed !== '00:00.000') {
      const ms = t - prev
      periods.push(ms)
      if (record.slowest.length < 6 || ms > record.slowest.at(-1).ms) {
        record.slowest.push({ ms, station: Math.round(s), kmh: Math.round(v) })
        record.slowest.sort((a, b) => b.ms - a.ms)
        record.slowest.length = Math.min(6, record.slowest.length)
      }
    }
    const order = [...document.querySelectorAll('.pack-order li:not(.rank-title)')]
      .map((e) => e.textContent)
      .join('/')
    if (lastOrder && order !== lastOrder) record.changes++
    lastOrder = order
    low = Math.min(low, +d.nitro)
    if (+d.nitro > low + 0.18) record.recharged = true
    record.minCharge = low
    record.ticks++
    lastS = s
    prev = t
    native(frame)
  }
  native(frame)
}
module.exports = async ({
  ev,
  click,
  auth,
  screen,
  ready,
  shot,
  until,
  sleep,
  shots,
  profile,
  renderingErrors,
  socket,
  randomBytes,
  fs,
  clipFrames
}) => {
  const [model = 'selva', level = 'medium', speedup = '1'] = process.argv.slice(
    process.argv.indexOf('--pack') + 1
  )
  const tag = model + '-' + level + (process.argv.includes('--clean') ? '-perf' : '')
  const capture = process.argv.includes('--clean') ? async () => {} : shot
  await auth('Пилот ' + randomBytes(3).toString('hex'), 'packtest123', true)
  await screen('menu')
  await click('Гараж')
  await screen('garage')
  await ready()
  if (model === 'vector-rs') {
    await ev(
      "[...document.querySelectorAll('.choices button')].find(e=>e.textContent.includes('Vector RS')).click()"
    )
    await until(() =>
      ev(
        "document.querySelector('.backdrop')?.dataset.car==='vector-rs' && document.querySelector('.backdrop').dataset.ready==='true'"
      )
    )
  }
  await click('К гонке')
  await screen('preview')
  await until(() => ev("Boolean(document.querySelector('.difficulty select'))"))
  await ev(
    "(()=>{const e=document.querySelector('.difficulty select');e.value=" +
      JSON.stringify(level) +
      ";e.dispatchEvent(new Event('change',{bubbles:true}))})()"
  )
  const fastFilm = process.argv.includes('--fast-film')
  const roadAudit = process.argv.includes('--audit-road')
  if (roadAudit) await ev('window.measureRoad=true')
  if (fastFilm || roadAudit) {
    const url = await ev("document.querySelector('script[type=module]').src")
    const source = await ev('fetch(' + JSON.stringify(url) + ').then(r=>r.text())')
    const binding = /"data-hit-fixture":.{1,55}?\.get\((\w+)\.value\.vehicle\.body\)/.exec(source)
    if (!binding) throw Error('Missing race HUD binding')
    const lines = source.slice(0, binding.index).split('\n')
    await socket('Debugger.enable')
    await socket('Debugger.setBreakpointByUrl', {
      url,
      lineNumber: lines.length - 1,
      columnNumber: lines.at(-1).length,
      condition: '(window.packRace=' + binding[1] + '.value,false)'
    })
  }
  const code = pilot.toString().replace('STEER_POLICY', '(' + controls.toString() + ')')
  await ev(
    '(' +
      code +
      ')(' +
      JSON.stringify(rows.map((r) => r.slice(0, 4))) +
      ',null,' +
      Number(speedup) +
      ',' +
      fastFilm +
      ')'
  )
  if (fastFilm || process.argv.includes('--hud-film')) await watchMaster(ev)
  await click('На старт')
  await until(() => ev("document.querySelectorAll('.pack-order li:not(.rank-title)').length===6"))
  const data = await ev("({...document.querySelector('.race-view').dataset})")
  assert.equal(data.car, model)
  assert.equal(data.difficulty, level)
  if (fastFilm || roadAudit) {
    await until(() => ev('!!window.packRace'))
    await socket('Debugger.disable')
  }
  await capture(tag + '-grid')
  if (process.argv.includes('--profile-start')) {
    await ev('(' + require('./frame-profile.cjs').toString() + ')()')
    await socket('Profiler.enable')
    await socket('Profiler.start')
    await until(() => ev("Number(document.querySelector('#player')?.dataset.progress)>640"), Boolean, 75000)
    const cpu = await socket('Profiler.stop')
    await fs.writeFile(path.join(shots, 'start-cpu.json'), JSON.stringify(cpu.profile))
    await fs.writeFile(path.join(shots, 'start-frames.json'), JSON.stringify(await ev('window.frameProfile')))
    return
  }
  const film = process.argv.includes('--clip')
  if (film) {
    await ev(
      `(()=>{const c=document.querySelector('.race-view canvas'),stream=c.captureStream(24),rec=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8',videoBitsPerSecond:3200000}),pieces=[];rec.ondataavailable=e=>pieces.push(e.data);window.packClip=new Promise(ok=>{rec.onstop=()=>{const f=new FileReader();f.onload=()=>ok(f.result.split(',')[1]);f.readAsDataURL(new Blob(pieces,{type:'video/webm'}));stream.getTracks().forEach(x=>x.stop())}});rec.start();setTimeout(()=>rec.stop(),7000)})()`
    )
  }
  if (process.argv.includes('--hud-film'))
    await ev(`(()=>{
    const gain=window.packAudioMaster,stream=gain.context.createMediaStreamDestination()
    gain.connect(stream)
    const rec=new MediaRecorder(stream.stream),parts=[]
    rec.ondataavailable=e=>parts.push(e.data)
    window.packAudio=new Promise(ok=>{rec.onstop=()=>{const f=new FileReader()
      f.onload=()=>ok(f.result.split(',')[1]);f.readAsDataURL(new Blob(parts,{type:rec.mimeType}))
      gain.disconnect(stream);stream.stream.getTracks().forEach(x=>x.stop())}})
    rec.start();setTimeout(()=>rec.stop(),8200)
  })()`)
  const clips = []
  const liveFilm = process.argv.includes('--hud-film')
  if (liveFilm) clips.push(clipFrames(path.join(profile, 'grid-film'), 8200))
  let fastClip,
    finishClip,
    runout,
    fastKmh = 0
  let labelsAtStart
  let milestone = 0
  await until(
    async () => {
      const s = await ev("Number(document.querySelector('#player')?.dataset.progress)")
      if (roadAudit && !finishClip && s > 11244) finishClip = clipFrames(path.join(shots, 'roll-film'), 4600)
      if (
        roadAudit &&
        !fastClip &&
        s > 4070 &&
        s < 4600 &&
        (await ev(
          'packRace.traffic.active.some(c=>c.progress>packRace.progress+26 && c.progress<packRace.progress+116)'
        ))
      ) {
        fastClip = shot('motorway')
      }
      if (fastFilm && !finishClip && s > 11218) {
        runout = await ev(`(()=>{const r=packRace,p=r.route.at(r.route.length);return r.drivers.map(d=>{
        const c=d.race;return {finished:c.finished,beyondLineM:Math.round((c.x-p.x)*p.fx+(c.z-p.z)*p.fz),
          lateralM:Number(((c.x-p.x)*p.fz-(c.z-p.z)*p.fx).toFixed(1))}
      })})()`)
        finishClip = Promise.all([
          recordAudio(ev, fs, path.join(shots, 'finish-audio.webm'), 5900),
          clipFrames(path.join(shots, 'finish-film'), 5900)
        ])
      }
      if (fastFilm && !fastClip && s > 3000 && s < 4650) {
        const kmh = await ev("Number(document.querySelector('.speed b')?.textContent)")
        if (kmh >= 280) {
          fastKmh = kmh
          const audio = recordAudio(ev, fs, path.join(shots, 'fast-audio.webm'), 5100)
          fastClip = Promise.all([audio, clipFrames(path.join(shots, 'fast-film'), 5100)])
        }
      }
      if (s > [50, 5065, 9192][milestone]) {
        const label = ['pack', 'roadworks', 'second-site'][milestone++]
        if (liveFilm && label === 'roadworks') clips.push(clipFrames(path.join(profile, 'works-film'), 4200))
        await capture(tag + '-' + label)
        if (label === 'pack') {
          labelsAtStart = await ev(`(()=>{const labels=[...document.querySelectorAll('.car-tag')].map(e=>{
          const {x,y,right,bottom}=e.getBoundingClientRect();return {text:e.textContent,x,y,right,bottom}
        });return {labels,overlap:labels.some((a,i)=>labels.slice(i+1).some(b=>a.x<b.right&&a.right>b.x&&a.y<b.bottom&&a.bottom>b.y))}})()`)
          assert(!labelsAtStart.overlap, 'Overlapping opponent labels')
        }
        console.log(tag, label, Math.round(s))
      }
      return ev("Boolean(window.packDone && document.querySelector('.best b'))")
    },
    Boolean,
    650000
  )
  if (film)
    await fs.writeFile(
      path.join(shots, tag + '-drive.webm'),
      Buffer.from(await ev('window.packClip'), 'base64')
    )
  if (fastFilm) {
    assert(fastClip && finishClip, 'Race recordings did not start')
    await Promise.all([fastClip, finishClip])
  }
  if (roadAudit) {
    await Promise.all([fastClip, finishClip])
    const audit = await ev('window.roadAudit')
    await fs.writeFile(path.join(shots, 'road-audit.json'), JSON.stringify(audit, null, 2))
    assert(audit.roll.at(-1).results && audit.roll.at(-1).metres > 5)
    assert(audit.roll.every((row) => row.elapsed === audit.roll[0].elapsed))
    assert(Object.keys(audit.passes).some((id) => Number(id) >= 20))
  }
  await Promise.all(clips)
  if (liveFilm) {
    console.log('FILM', profile)
    await fs.writeFile(
      path.join(shots, tag + '-launch-audio.webm'),
      Buffer.from(await ev('window.packAudio'), 'base64')
    )
  }
  if (process.argv.includes('--check-finish-recovery')) {
    await until(() =>
      ev("document.querySelector('.finish-overlay [role=status]')?.innerText.includes('Ждём подтверждения')")
    )
    await shot(tag + '-pending')
    await until(
      () => ev("document.querySelector('.finish-times')?.innerText.includes('Место в общем рейтинге')"),
      Boolean,
      75000
    )
    await shot(tag + '-confirmed')
  }
  const results = await ev(
    "({rows:[...document.querySelectorAll('.finish-order li')].map(x=>x.innerText),place:document.querySelector('.finish-overlay h2').innerText,time:document.querySelector('.result').innerText,best:document.querySelector('.best b').innerText,gates:+document.querySelector('#player').dataset.gates})"
  )
  const roster = require('../src/game/race-objects/grid.json').filter((e) => e.id !== 'player')
  const visibleOrder = await ev(
    "[...document.querySelectorAll('.pack-order li:not(.rank-title) span')].map(e=>e.textContent)"
  )
  assert(roster.every((e) => visibleOrder.includes(e.name)))
  assert(
    roster.every((e) =>
      results.rows.some((row) => row.toLocaleUpperCase().includes(e.fullName.toLocaleUpperCase()))
    )
  )
  assert.equal(results.rows.length, 6)
  assert.equal(results.gates, 1)
  assert.equal(results.time, results.best)
  const r = await ev('window.packDone'),
    times = r.periods.sort((a, b) => b - a)
  const avg = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length
  const metrics = {
    mean: 1000 / avg(times),
    low1: 1000 / avg(times.slice(0, Math.ceil(times.length * 0.01))),
    worstMs: times[0],
    over33: times.filter((x) => x > 33.4).length
  }
  delete r.periods
  assert(r.minCharge < 0.96 && r.recharged)
  if (process.env.NIGHTSPRINT_API_URL)
    assert(await ev("document.querySelector('.finish-times').innerText.includes('Место в общем рейтинге')"))
  await capture(tag + '-finish')
  let updatedFinish
  if (level === 'easy' && results.rows.some((x) => x.includes('На трассе'))) {
    updatedFinish = await until(
      () =>
        ev(
          "({rows:[...document.querySelectorAll('.finish-order li')].map(e=>e.innerText),time:document.querySelector('.result').innerText})"
        ),
      (a) => a && a.rows.every((x) => !x.includes('На трассе')),
      145000
    )
    assert.equal(updatedFinish.time, results.time)
  }
  await click('Повторить')
  await until(() =>
    ev(
      "document.querySelector('.race-view')?.dataset.run!==" +
        JSON.stringify(data.run) +
        " && !!document.querySelector('.countdown')"
    )
  )
  assert.equal(await ev("document.querySelector('.race-view').dataset.difficulty"), level)
  const online = Boolean(process.env.NIGHTSPRINT_API_URL)
  const file = online
    ? (await fs.readdir(profile)).find((f) => /^online-.*\.sqlite$/.test(f))
    : 'sprint.sqlite'
  assert(file)
  const { DatabaseSync } = require('node:sqlite'),
    db = new DatabaseSync(path.join(profile, file), { readOnly: true })
  const saved = db.prepare('SELECT car,track,time FROM results').all()
  db.close()
  assert.equal(saved.length, 1)
  assert.equal(saved[0].car, model)
  assert.equal(renderingErrors.size, 0)
  const log = {
    model,
    level,
    fastKmh: fastKmh || undefined,
    runout,
    speedup: Number(speedup),
    results,
    metrics,
    run: r,
    labelsAtStart,
    updatedFinish,
    saved,
    errors: [...renderingErrors]
  }
  await fs.writeFile(path.join(shots, tag + '.json'), JSON.stringify(log, null, 2))
  console.log(JSON.stringify(log))
}
