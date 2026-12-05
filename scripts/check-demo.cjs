const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const assert = require('node:assert/strict')
const { randomBytes } = require('node:crypto')
const driver = require('./city-driver.cjs')
const app = path.resolve(process.argv[2] || 'release/mac-arm64/NightSprint.app')
const profileOut = process.argv.indexOf('--perf-out')
const shots = path.resolve(
  process.env.NIGHTSPRINT_SHOTS ||
    (process.argv.includes('--pack') ? 'docs/demo/stage-2' : 'docs/demo/stage-1')
)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const renderingErrors = new Set()
let socket, browser, profile, onFrame
async function until(get, test = Boolean, ms = 90000) {
  const end = Date.now() + ms
  let value
  do {
    try {
      value = await get()
      if (test(value)) return value
    } catch {}
    await sleep(60)
  } while (Date.now() < end)
  throw Error('Истекло время проверки: ' + get.toString() + ' ' + JSON.stringify(value))
}
async function connect(url) {
  const ws = new WebSocket(url),
    pending = new Map()
  let seq = 0
  await new Promise((ok, fail) => {
    ws.onopen = ok
    ws.onerror = fail
  })
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data)
    if (m.method === 'Log.entryAdded' && /GL_INVALID|shader error|context lost/i.test(m.params.entry.text))
      renderingErrors.add(m.params.entry.text)
    if (m.method === 'Page.screencastFrame' && onFrame) onFrame(m.params)
    if (pending.has(m.id)) {
      pending.get(m.id).resolve(m)
      pending.delete(m.id)
    }
  }
  ws.onclose = () => {
    for (const request of pending.values()) request.reject(Error('Соединение с Electron закрыто.'))
    pending.clear()
  }
  return async (method, params = {}) => {
    if (ws.readyState !== WebSocket.OPEN) throw Error('Соединение с Electron закрыто.')
    const id = ++seq,
      p = new Promise((resolve, reject) => pending.set(id, { resolve, reject }))
    ws.send(JSON.stringify({ id, method, params }))
    const r = await p
    if (r.error) throw Error(r.error.message)
    return r.result
  }
}
async function launch() {
  const args = [
    '--user-data-dir=' + profile,
    '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=0'
  ]
  if (process.platform === 'win32') {
    const env = { ...process.env, NIGHTSPRINT_API_URL: process.env.NIGHTSPRINT_API_URL ?? '' }
    delete env.ELECTRON_RUN_AS_NODE
    const child = require('node:child_process').spawn(app, args, { env, detached: true, stdio: 'ignore' })
    child.unref()
  } else
    execFileSync('/usr/bin/open', [
      ...(process.argv.includes('--roadside-scene') ? ['-g'] : []),
      '-n',
      '--env',
      'NIGHTSPRINT_API_URL=' + (process.env.NIGHTSPRINT_API_URL ?? ''),
      app,
      '--args',
      ...args
    ])
  const portFile = path.join(profile, 'DevToolsActivePort')
  const target = await until(async () => {
    const [port, route] = (await fs.readFile(portFile, 'utf8')).trim().split('\n')
    const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()
    const page = pages.find((p) => p.url.startsWith('sprint://game/'))
    return page && { page: page.webSocketDebuggerUrl, browser: 'ws://127.0.0.1:' + port + route }
  })
  socket = await connect(target.page)
  browser = await connect(target.browser)
  await socket('Log.enable')
  if (!process.argv.includes('--roadside-scene')) await socket('Page.bringToFront')
  await socket('Emulation.setFocusEmulationEnabled', { enabled: true })
  await screen('login')
}
const ev = async (expression) => {
  const r = await socket('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
  return r.result.value
}
const screen = (name) =>
  until(
    () => ev("document.querySelector('.shell')?.dataset.screen"),
    (x) => x === name
  )
const textOf = (s) => ev('document.querySelector(' + JSON.stringify(s) + ')?.innerText')
const ready = () => until(() => ev("document.querySelector('.backdrop')?.dataset.ready==='true'"))
async function click(label) {
  console.log('Кнопка', label)
  await until(() =>
    ev(
      '(()=>{const b=[...document.querySelectorAll("button")].find(b=>!b.disabled&&b.textContent.replace(/[→↗]/g,"").trim()===' +
        JSON.stringify(label) +
        ');if(!b)return false;b.click();return true})()'
    )
  )
}
async function auth(name, password, reg = false) {
  if (reg) await click('Регистрация')
  await until(() => ev("document.querySelectorAll('form input').length===2"))
  await ev(
    `(()=>{const [n,p]=document.querySelectorAll('form input');n.value=${JSON.stringify(name)};p.value=${JSON.stringify(password)};for(const e of [n,p])e.dispatchEvent(new Event('input',{bubbles:true}));n.form.requestSubmit()})()`
  )
}
const shot = async (n) => {
  if (profileOut >= 0) return
  await sleep(370)
  const r = await socket('Page.captureScreenshot', { format: 'png' })
  await fs.writeFile(path.join(shots, n + '.png'), Buffer.from(r.data, 'base64'))
}
const held = new Set()
async function controls(...next) {
  for (const k of [...held])
    if (!next.includes(k)) {
      await key(k, false)
      held.delete(k)
    }
  for (const k of next)
    if (!held.has(k)) {
      await key(k, true)
      held.add(k)
    }
}
const key = (k, down) =>
  socket('Input.dispatchKeyEvent', {
    type: down ? 'rawKeyDown' : 'keyUp',
    key: k === 'space' ? ' ' : k,
    code: k.startsWith('Arrow') ? k : k === 'space' ? 'Space' : 'Key' + k.toUpperCase()
  })
async function sample() {
  return ev(`(()=>{const q=s=>document.querySelector(s),p=q('#player');if(!p)return null;
    const pos=p.getAttribute('transform').match(/[-+]?[\\d.]+(?:e[-+]?\\d+)?/gi).map(Number);
    return {steer:+p.dataset.steerRight,slip:+p.dataset.slipDegrees,gear:q('.speed small')?.innerText,rpm:+p.dataset.rpm,progress:+p.dataset.progress,x:pos[0],z:-pos[1],a:pos[2]*Math.PI/180,n:+p.dataset.gates+' / 1',time:q('.clock b').innerText,
    fixture:p.dataset.hitFixture,fallen:+p.dataset.fallen,trafficContacts:+p.dataset.trafficContacts,returns:+p.dataset.returns,contacts:+p.dataset.railContacts,speed:+q('.speed b').innerText, actual:+p.dataset.speedMs, count:q('.countdown strong')?.innerText, miss:q('.guide.missed')?.innerText,
    finish:q('.result')?.innerText,best:q('.best b')?.innerText, run:q('.race-view').dataset.run,car:q('.race-view').dataset.car,paint:q('.race-view').dataset.paint}})()`)
}
async function takeWheel() {
  await controls('space')
  await until(sample, (s) => s && s.speed < 2, 15000)
  await controls()
  await ev(`(()=>{window.driverSamples=[];window.driverGates=new Set();function tick(){if(!window.driverSamples)return;
    const gates=document.querySelector('.map b');if(gates)window.driverGates.add(gates.innerText);
    const p=document.querySelector('#player');if(p)window.driverSamples.push([performance.now(),+p.dataset.slipDegrees,+p.dataset.railContacts,+p.dataset.speedMs]);
    requestAnimationFrame(tick)}tick()})()`)
  const input = require('node:readline').createInterface({ input: process.stdin, output: process.stdout })
  console.log('Руль передан, машина остановлена.', await sample())
  try {
    for await (const line of input) {
      if (line.trim() === 'go') break
      if (line.trim() === 'pic') {
        await shot('coastal-practice')
        continue
      }
      for (const part of line.split(',')) {
        const [buttons, duration] = part.trim().split(/\s+/)
        const codes = {
          w: 'w',
          a: 'a',
          s: 's',
          d: 'd',
          u: 'ArrowUp',
          l: 'ArrowLeft',
          b: 'ArrowDown',
          r: 'ArrowRight',
          _: 'space',
          x: 'r'
        }
        const keys = buttons === '-' ? [] : [...buttons].map((k) => codes[k])
        if (keys.some((k) => !k)) throw Error('Клавиша')
        await ev('window.driverSamples.length=0')
        await controls(...keys)
        await sleep(Math.max(0, Math.min(10000, Number(duration) || 0)))
        const s = await sample()
        const stats = await ev(
          'window.driverSamples.reduce((a,r)=>({peak:Math.max(a.peak,Math.abs(r[1])),maxKmh:Math.max(a.maxKmh,r[3]*3.6)}),{peak:0,maxKmh:0})'
        )
        console.log(
          part,
          JSON.stringify({
            peakSlip: stats.peak,
            maxKmh: stats.maxKmh,
            speed: s.speed,
            gear: s.gear,
            rpm: s.rpm,
            audio: await ev('window.sampleEngine?.()'),
            heading: s.a,
            slip: s.slip,
            contacts: s.contacts,
            progress: s.progress,
            x: s.x,
            z: s.z
          })
        )
      }
      await controls()
    }
  } finally {
    input.close()
    await controls()
    await ev('delete window.driverSamples')
  }
  return ev('[...window.driverGates]')
}
async function drive(target) {
  const views = new Set()
  let handoff = process.argv.includes('--hands-on')
  const stationFlag = process.argv.indexOf('--station')
  const practiceStation = stationFlag < 0 ? 3370 : Number(process.argv[stationFlag + 1])
  let s,
    curve = false,
    lastProgress = 0,
    logged = 0,
    peak = 0,
    stationarySince = 0,
    returns = 0
  const checkpoints = new Set()
  let deadline = Date.now() + 650000
  while (Date.now() < deadline) {
    s = await sample()
    if (!s) {
      await sleep(40)
      continue
    }
    if (Date.now() > logged + 6000) {
      console.log('Ход', s.progress, s.speed, s.n, s.contacts, s.miss)
      logged = Date.now()
    }
    const district = s.progress < 2270 ? 0 : s.progress < 6190 ? 1 : s.progress < 9300 ? 2 : 3
    if (!views.has(district) && s.progress > [500, 3400, 8100, 10200][district]) {
      views.add(district)
      void shot(s.car + '-sector-' + district)
    }
    checkpoints.add(s.n)
    peak = Math.max(peak, s.speed)
    if (s.finish && s.best) break
    assert.equal(s.speed, Math.round(s.actual * 3.6))
    if (!curve && s.progress > 140 && s.progress < 180) {
      assert(s.progress > lastProgress)
      curve = true
    }
    if (!s.count && s.speed < 3) {
      stationarySince ||= Date.now()
      if (Date.now() - stationarySince > 2300) {
        await controls('s')
        await sleep(1250)
        await controls()
        returns++
        console.log('Выезд задним ходом', s.progress)
        stationarySince = 0
      }
    } else stationarySince = 0
    if (handoff && s.progress >= practiceStation) {
      handoff = false
      const pause = Date.now()
      for (const gate of await takeWheel()) checkpoints.add(gate)
      deadline += Date.now() - pause
      continue
    }
    const hairpin = s.progress >= 3210 && s.progress < 3500
    const cruise = handoff && s.progress > practiceStation - 140 ? 55 : hairpin ? 78 : target
    await controls(...driver.controls(s, cruise))
    lastProgress = s.progress
    await sleep(29)
  }
  await controls()
  assert(s?.finish && s.best, JSON.stringify(s))
  assert.equal(s.n, '1 / 1')
  assert.equal(checkpoints.size, 2)
  assert(curve)
  console.log(
    'Финиш',
    s.car,
    s.paint,
    s.finish,
    'рекорд',
    s.best,
    'пик км/ч',
    peak,
    'контакты',
    s.contacts,
    'возвраты',
    returns
  )
  return s
}
async function cornerTrial() {
  const stop = Date.now() + 120000
  let start,
    entry,
    contacts,
    peak = 0,
    counter = false,
    settled = false,
    exit
  while (Date.now() < stop) {
    const s = await sample()
    if (!s) {
      await sleep(20)
      continue
    }
    const [minutes, seconds] = s.time.split(':').map(Number),
      t = minutes * 60 + seconds
    let keys = driver.controls(s, 125)
    if (s.progress >= 460 && start === undefined) {
      start = t
      entry = s.actual * 3.6
      contacts = s.contacts
    }
    if (start !== undefined) {
      const age = t - start
      if (age < 0.3) keys = ['d', 'space']
      else if (age < 0.83) {
        keys = s.slip < -6 ? ['a'] : []
        if (keys.length) counter = true
      } else if (!settled) {
        keys = []
        if (counter && Math.abs(s.slip) < 5) settled = true
      }
      if (!settled) peak = Math.max(peak, Math.abs(s.slip))
      if (age >= 2.6) {
        exit = s
        break
      }
    }
    await controls(...keys)
    await sleep(20)
  }
  await controls()
  console.log('ELECTRON SLIDE', entry, peak, exit?.slip, counter, settled, exit?.contacts - contacts)
  assert(exit && peak > 10 && settled && exit.contacts === contacts)
}
async function ranking(count) {
  await click('Рейтинг')
  await screen('ranking')
  const data = await until(
    () => ev("[...document.querySelectorAll('tbody tr')].map(tr=>[...tr.cells].map(td=>td.innerText))"),
    (r) => r?.length === count
  )
  assert.deepEqual(
    data.map((r) => r[3]),
    data.map((r) => r[3]).sort()
  )
  return data
}
// Seed a known pre-difficulty result in this QA profile. Check the filter,
// the rendered result, an empty archive, and restoration of the current table.
async function checkArchive(name, currentRows) {
  const { DatabaseSync } = require('node:sqlite')
  const db = new DatabaseSync(path.join(profile, 'sprint.sqlite'))
  const id = require('node:crypto').randomUUID()
  const archive = 'downtown-sprint-v1'
  const state = () =>
    ev(`(() => {
    const table = document.querySelector('.ranking')
    const select = table.querySelector('#ranking-track')
    return { track: select.value, title: select.selectedOptions[0].textContent,
      rows: [...table.querySelectorAll('tbody tr')].map(tr=>[...tr.cells].map(td=>td.innerText)),
      empty: !!table.querySelector('.empty'), local: table.querySelector('.eyebrow').innerText }
  })()`)
  async function choose(track) {
    await ev(`(() => {
      const select = document.querySelector('.ranking #ranking-track')
      if (select.labels[0]?.firstChild.textContent.trim() !== 'Таблица') throw Error('Expected track selector')
      select.value = ${JSON.stringify(track)}
      if (select.value !== ${JSON.stringify(track)}) throw Error('Track missing')
      select.dispatchEvent(new Event('change', {bubbles:true}))
    })()`)
  }
  try {
    const owner = db.prepare('SELECT id FROM profiles WHERE name=?').get(name)
    assert(owner)
    db.prepare('INSERT INTO results(id,player,car,track,time,date) VALUES(?,?,?,?,?,?)').run(
      id,
      owner.id,
      'vector-rs',
      archive,
      131456,
      '2026-01-15T12:00:00Z'
    )
    const current = await state()
    assert.equal(current.track, 'coastal-sprint-v4')
    await choose(archive)
    const saved = await until(
      state,
      (s) => s.track === archive && s.rows.some((row) => row[1] === name && row[3] === '02:11.456')
    )
    assert.equal(saved.title, 'Ночной квартал')
    assert.match(saved.local, /локальные результаты/i)
    assert.equal(saved.rows.find((row) => row[1] === name)[2].toLowerCase(), 'vector rs')
    await choose('night-test-v1')
    await until(
      state,
      (s) => s.track === 'night-test-v1' && s.title === 'Северная дуга' && !s.rows.length && s.empty
    )
    await choose(current.track)
    const restored = await until(
      state,
      (s) => s.track === current.track && s.rows.length === currentRows.length
    )
    assert.deepEqual(restored.rows, currentRows)
  } finally {
    db.prepare('DELETE FROM results WHERE id=?').run(id)
    db.close()
  }
}
async function clipFrames(folder, ms) {
  const frames = [],
    writes = []
  let last = 0
  await fs.mkdir(folder, { recursive: true })
  onFrame = (f) => {
    void socket('Page.screencastFrameAck', { sessionId: f.sessionId })
    const t = f.metadata.timestamp
    if (t - last < 1 / 24) return
    last = t
    const file = String(frames.length).padStart(6, '0') + '.jpg'
    frames.push({ file, t })
    writes.push(fs.writeFile(path.join(folder, file), Buffer.from(f.data, 'base64')))
  }
  await socket('Page.startScreencast', {
    format: 'jpeg',
    quality: 81,
    maxWidth: 1120,
    maxHeight: 750,
    everyNthFrame: 2
  })
  try {
    await sleep(ms)
  } finally {
    await socket('Page.stopScreencast')
    onFrame = undefined
  }
  await Promise.all(writes)
  await fs.writeFile(path.join(folder, 'frames.json'), JSON.stringify(frames))
}
async function quit() {
  if (browser) {
    const b = browser
    browser = undefined
    await Promise.race([b('Browser.close').catch(() => {}), sleep(900)])
    await sleep(600)
  }
}
async function main() {
  const shared = process.argv.indexOf('--qa-profile')
  profile =
    shared < 0
      ? await fs.mkdtemp(path.join(os.tmpdir(), 'night-sprint-demo-'))
      : path.resolve(process.argv[shared + 1])
  const entries = process.argv.includes('--second') ? 2 : 1
  await fs.mkdir(shots, { recursive: true })
  const pw = randomBytes(12).toString('hex')
  const film = process.argv.includes('--film'),
    supercar = process.argv.includes('--supercar') || (!film && !process.argv.includes('--coupe'))
  const name = process.env.NIGHTSPRINT_QA_NAME || (supercar ? 'Михаил' : 'Пилот')
  const setControl = async (selector, value) =>
    ev(
      `(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))})()`
    )
  if (process.argv.includes('--stage3-media')) {
    await launch()
    return require('./check-stage3-media.cjs')({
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
    })
  }
  if (process.argv.includes('--roadside-scene')) {
    await launch()
    return require('./check-roadside-scene.cjs')({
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
    })
  }
  if (process.argv.includes('--traffic-run')) {
    await launch()
    await auth('Пилот трафика', pw, true)
    await screen('menu')
    await click('К гонке')
    await click('На старт')
    await until(sample)
    let before,
      nearShot = false,
      clip,
      frames
    const contact = await until(
      async () => {
        const s = await sample()
        if (s.trafficContacts) return s
        if (s.progress > 150 && !frames)
          frames = ev(`new Promise(resolve=>{
        const times=[],end=performance.now()+4000;let previous=0;
        function frame(t){if(previous)times.push(t-previous);previous=t;if(t<end)return requestAnimationFrame(frame);
          const sorted=[...times].sort((a,b)=>a-b);
          resolve({frames:times.length,meanFps:1000*times.length/times.reduce((a,b)=>a+b,0),p99ms:sorted[Math.ceil(times.length*.99)-1]})}
        requestAnimationFrame(frame)})`)
        if (s.progress > 580 && !nearShot) {
          nearShot = true
          clip = clipFrames(path.join(shots, 'traffic-film'), 6300)
        }
        if (s.speed > 110) before = s
        // Catch the first city taxi in its own lane on the boulevard.
        await controls(...driver.controls(s, s.progress < 280 ? 150 : 225, s.progress < 180 ? 0 : 6.1))
        return false
      },
      Boolean,
      90000
    )
    await shot('taxi-contact')
    await controls('s')
    await sleep(900)
    await controls()
    if (clip) await clip
    assert(before && contact.trafficContacts > 0 && contact.returns === 0)
    await fs.writeFile(
      path.join(shots, 'taxi-contact.json'),
      JSON.stringify({ before, contact, frameSample: await frames }, null, 2)
    )
    return
  }
  if (process.argv.includes('--barrier-run')) {
    await launch()
    await auth('Пилот ограждения', pw, true)
    await screen('menu')
    await click('К гонке')
    await ev(`(()=>{const raf=requestAnimationFrame.bind(window),start=performance.now();
      window.requestAnimationFrame=cb=>raf(t=>cb(start+(t-start)*2))})()`)
    await click('На старт')
    await until(sample)
    const approach = await until(
      async () => {
        const s = await sample()
        if (s.progress >= 3330) return s
        await controls(...driver.controls(s, s.progress < 2800 ? 188 : 132, 1.3))
        return false
      },
      Boolean,
      150000
    )
    const impact = await until(
      async () => {
        const s = await sample()
        if (s.contacts > approach.contacts) return s
        await controls(...driver.controls(s, 130, 17))
        return false
      },
      Boolean,
      15000
    )
    await shot('guard-contact')
    await controls('w')
    await sleep(1650)
    await controls()
    const pressed = await sample()
    if (!process.argv.includes('--baseline-contact')) {
      assert.equal(pressed.returns, approach.returns, 'automatic reset at the guardrail')
      let reverse
      if (pressed.speed < 35) {
        await controls('s')
        reverse = await until(
          sample,
          (s) => s?.gear === 'R' && Math.hypot(s.x - pressed.x, s.z - pressed.z) > 6,
          10000
        )
        await controls()
      }
      const from = reverse ?? pressed
      const exit = await until(
        async () => {
          const s = await sample()
          const p = driver.at(s.progress),
            yaw = driver.yaw(s.progress)
          const offset = (s.x - p.x) * Math.cos(yaw) - (s.z - p.z) * Math.sin(yaw)
          if (s.speed > 40 && s.progress > from.progress + 12 && Math.abs(offset) < 10) return s
          const turning = Math.abs(Math.atan2(Math.sin(s.a - yaw), Math.cos(s.a - yaw))) > 0.5
          await controls(...driver.controls(s, turning ? 24 : 105, 1.5))
          return false
        },
        Boolean,
        26000
      )
      await controls()
      assert.equal(exit.returns, approach.returns)
      await shot('guard-exit')
      await fs.writeFile(
        path.join(shots, 'guard.json'),
        JSON.stringify({ approach, impact, pressed, reverse, exit }, null, 2)
      )
    } else
      await fs.writeFile(
        path.join(shots, 'guard-baseline.json'),
        JSON.stringify({ approach, impact, pressed }, null, 2)
      )
    return
  }
  if (process.argv.includes('--impact-run')) {
    await launch()
    await auth('Пилот контакта', pw, true)
    await screen('menu')
    await click('К гонке')
    await click('На старт')
    await until(sample)
    const chunk = require('../src/game/routes/coastal-colliders.json')[0]
    const pole = chunk.fixtures.filter((f) => f.kind === 'lamp')[3].pose
    const forward = driver.yaw(120),
      ref = driver.at(120)
    const lateral =
      (chunk.origin[0] + pole[0] - ref.x) * Math.cos(forward) -
      (-chunk.origin[2] - pole[2] - ref.z) * Math.sin(forward)
    let before, clip
    const contact = await until(
      async () => {
        const s = await sample()
        if (!clip && s.progress > 75) clip = clipFrames(path.join(profile, 'fixture-film'), 4800)
        if (s.fixture) return s
        before = s
        await controls(...driver.controls(s, 75, s.progress < 65 ? 0 : lateral))
        return false
      },
      Boolean,
      26000
    )
    await controls()
    await shot('fixture-impact')
    await sleep(600)
    const settled = await sample()
    await shot('fixture-settled')
    let moving = settled
    // A solid facade can be directly behind the breakable item. Back away
    // under normal throttle in reverse gear if the car has stopped against it.
    if (settled.speed < 18 || settled.contacts > before.contacts) {
      await controls('s')
      moving = await until(
        sample,
        (s) => s?.gear === 'R' && s.speed > 8 && Math.hypot(s.x - settled.x, s.z - settled.z) > 2,
        14000
      )
    } else {
      moving = await until(
        async () => {
          const s = await sample()
          if (Math.hypot(s.x - settled.x, s.z - settled.z) > 2) return s
          await controls(...driver.controls(s, 55, 0))
          return false
        },
        Boolean,
        8000
      )
    }
    await controls()
    assert.equal(moving.returns, 0)
    if (clip) {
      await clip
      await fs.cp(path.join(profile, 'fixture-film'), path.join(shots, 'fixture-film'), { recursive: true })
    }
    await fs.writeFile(
      path.join(shots, 'electron-contact.json'),
      JSON.stringify({ before, contact, settled, moving }, null, 2)
    )
    return
  }
  if (process.argv.includes('--pack')) {
    await launch()
    return require('./electron-pack.cjs')({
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
    })
  }
  await launch()
  await shot('login')
  await click('Настройки')
  await screen('settings')
  await until(() => ev("document.querySelector('.settings')?.isConnected"))
  await setControl('.settings input[type=range]', 72)
  await setControl('.settings .volume-row:nth-of-type(2) input', 52)
  await setControl('.settings .volume-row:nth-of-type(3) input', 68)
  await setControl('.settings select', 'high')
  await shot('settings')
  await click('Назад Esc')
  await screen('login')
  await click('Регистрация')
  await shot('registration')
  await auth(name, pw)
  await screen('menu')
  await ready()
  const folder = film ? await fs.mkdtemp(path.join(os.tmpdir(), 'night-sprint-film-')) : null
  const frames = [],
    writes = []
  let last = 0
  async function recordFrames(dir) {
    onFrame = (frame) => {
      void socket('Page.screencastFrameAck', { sessionId: frame.sessionId })
      const t = frame.metadata.timestamp
      if (t - last < 1 / 20) return
      last = t
      const file = String(frames.length).padStart(6, '0') + '.jpg'
      frames.push({ file, t })
      writes.push(fs.writeFile(path.join(dir, file), Buffer.from(frame.data, 'base64')))
    }
    await socket('Page.startScreencast', {
      format: 'jpeg',
      quality: 76,
      maxWidth: 1120,
      maxHeight: 750,
      everyNthFrame: 2
    })
  }
  if (folder) await recordFrames(folder)
  if (process.argv.includes('--keyboard'))
    await ev(`(()=>{
    const connect=AudioNode.prototype.connect
    AudioNode.prototype.connect=function(node,...args){
      if(!(node instanceof AudioDestinationNode))return connect.call(this,node,...args)
      const analyser=this.context.createAnalyser(), data=new Float32Array(512)
      analyser.fftSize=512
      connect.call(this,analyser);connect.call(analyser,node)
      window.sampleEngine=()=>{analyser.getFloatTimeDomainData(data);return {state:this.context.state,rms:Math.sqrt(data.reduce((s,n)=>s+n*n,0)/data.length).toFixed(4)}}
      return node
    }
  })()`)
  if (folder)
    await ev(`(()=>{
    const connect=AudioNode.prototype.connect;
    AudioNode.prototype.connect=function(node,...args){
      if(node instanceof AudioDestinationNode && !window.raceRecorder){
        const stream=this.context.createMediaStreamDestination();connect.call(this,stream);
        const recorder=new MediaRecorder(stream.stream,{mimeType:'audio/mp4;codecs=mp4a.40.2'});
        window.raceRecorder=recorder;const pieces=[];
        recorder.ondataavailable=e=>pieces.push(e.data);
        window.finishAudio=()=>new Promise(resolve=>{
          recorder.onstop=()=>{const file=new FileReader();file.onload=()=>resolve({data:file.result.split(',')[1],start:window.audioStarted});file.readAsDataURL(new Blob(pieces,{type:'audio/mp4'}))};recorder.stop()
        });
        const start=()=>{if(recorder.state==='inactive' && this.context.state==='running'){window.audioStarted=Date.now()/1000;recorder.start(1000)}};
        this.context.addEventListener('statechange',start);start()
      }
      return connect.call(this,node,...args)
    }
  })()`)
  await shot('menu')
  await click('Гараж')
  await screen('garage')
  await ready()
  if (!supercar)
    await ev(
      `[...document.querySelectorAll('.choices button')].find(button=>button.textContent.includes('Vector RS')).click()`
    )
  const car = supercar ? 'selva' : 'vector-rs'
  await until(() =>
    ev(
      `document.querySelector('.backdrop')?.dataset.car==='${car}' && document.querySelector('.backdrop').dataset.ready==='true'`
    )
  )
  await shot(car + '-garage')
  await ev('document.querySelector(\'[aria-label="Повернуть камеру влево"]\').click()')
  await sleep(900)
  await shot(car + '-orbit')
  const transition =
    !folder && process.argv.includes('--transition')
      ? await fs.mkdtemp(path.join(os.tmpdir(), 'night-sprint-transition-'))
      : null
  if (transition) await recordFrames(transition)
  await click('К гонке')
  await screen('preview')
  await shot('preview')
  await ev(`(()=>{
    const connect=AudioNode.prototype.connect
    AudioNode.prototype.connect=function(destination,...args){
      if(this instanceof GainNode && destination instanceof AudioDestinationNode)window.qaEngineMaster=this
      return connect.call(this,destination,...args)
    }
  })()`)
  await click('На старт')
  await until(sample)
  await shot(car + '-start')
  if (transition) {
    await socket('Page.stopScreencast')
    onFrame = undefined
    await Promise.all(writes)
    await fs.writeFile(path.join(transition, 'frames.json'), JSON.stringify(frames))
    console.log('Переход из гаража на старт', car, transition, frames.length)
  }
  const canvasScale = () =>
    ev(
      "document.querySelector('.race-view canvas').width / document.querySelector('.race-view canvas').clientWidth"
    )
  const highScale = await canvasScale()
  const keyEscape = (type) => socket('Input.dispatchKeyEvent', { type, code: 'Escape', key: 'Escape' })
  await keyEscape('rawKeyDown')
  await keyEscape('keyUp')
  const frozen = await sample()
  await shot(car + '-pause')
  await sleep(450)
  assert.equal((await sample()).time, frozen.time)
  assert.equal((await sample()).count, frozen.count)
  await click('Настройки')
  await until(() => ev("document.querySelector('.race-panel.settings')?.isConnected"))
  await setControl('.race-panel.settings select', 'balanced')
  await shot('settings-pause')
  await click('Назад Esc')
  await click('Продолжить')
  await until(canvasScale, (scale) => scale <= 1.26)
  if ((await ev('window.devicePixelRatio')) > 1.3) assert(highScale > 1.3)
  const audio = () =>
    ev(`(()=>{
    const music=document.querySelector('audio')
    return {gain:window.qaEngineMaster?.gain.value,music:music.volume,paused:music.paused,ready:music.readyState}
  })()`)
  const audible = await until(audio, (a) => a && a.gain > 0.33 && !a.paused)
  assert(Math.abs(audible.music - 0.72 * 0.52 * 0.56) < 0.002)
  await key('m', true)
  await key('m', false)
  const silent = await until(audio, (a) => a && a.gain < 0.003 && a.paused)
  await key('m', true)
  await key('m', false)
  await until(audio, (a) => a && a.gain > 0.33 && !a.paused)
  console.log(
    'Графика и звук',
    JSON.stringify({ highScale, balancedScale: await canvasScale(), audible, silent })
  )
  if (process.argv.includes('--capture') || process.argv.includes('--smoke')) {
    await until(sample, (s) => s && !s.count)
    await ev(`(()=>{
      const ticks=[]
      window.qaDriveTicks=ticks
      function sample(t){
        if(!window.qaDriveTicks)return
        const data=document.querySelector('#player')?.dataset
        if(data)ticks.push({time:t,gear:+data.gear,rpm:+data.rpm,kmh:+data.speedMs*3.6})
        requestAnimationFrame(sample)
      }
      requestAnimationFrame(sample)
      const node=window.qaEngineMaster
      const stream=node.context.createMediaStreamDestination()
      node.connect(stream)
      const recorder=new MediaRecorder(stream.stream)
      const chunks=[]
      recorder.ondataavailable=event=>chunks.push(event.data)
      recorder.start()
      window.qaAudioClip=()=>new Promise(resolve=>{
        recorder.onstop=()=>{
          node.disconnect(stream)
          const reader=new FileReader()
          reader.onload=()=>resolve(reader.result.split(',')[1])
          reader.readAsDataURL(new Blob(chunks,{type:recorder.mimeType}))
        }
        recorder.stop()
      })
    })()`)
    await controls('w')
    const captureSpeed = supercar || !process.argv.includes('--smoke') ? 115 : 55
    await until(sample, (s) => s && s.speed > captureSpeed)
    await shot(car + '-hud')
    const audioClip = await ev('window.qaAudioClip()')
    await fs.writeFile(path.join(shots, car + '-engine.webm'), Buffer.from(audioClip, 'base64'))
    const driveTicks = await ev(
      '(()=>{const ticks=window.qaDriveTicks;delete window.qaDriveTicks;return ticks})()'
    )
    const gears = [...new Set(driveTicks.map((tick) => tick.gear))]
    if (supercar) assert(gears.includes(1) && gears.includes(2))
    else {
      assert.deepEqual(gears, [1])
      assert.equal((await sample()).gear, 'D')
    }
    await fs.writeFile(path.join(shots, car + '-acceleration.json'), JSON.stringify(driveTicks))
    console.log('Режим трансмиссии', car, gears, 'индикация', (await sample()).gear)
    await controls()
    await keyEscape('rawKeyDown')
    await keyEscape('keyUp')
    const pausedAt = await sample()
    await sleep(350)
    assert.equal((await sample()).time, pausedAt.time)
    await click('Настройки')
    await until(() => ev("document.querySelector('.race-panel.settings')?.isConnected"))
    await setControl('.race-panel.settings select', 'performance')
    await click('Назад Esc')
    await click('Продолжить')
    await until(canvasScale, (scale) => scale < 0.86)
    await keyEscape('rawKeyDown')
    await keyEscape('keyUp')
    if (process.argv.includes('--smoke')) {
      await click('В гараж')
      await click('В гараж')
      await screen('garage')
      await ready()
      assert.equal(renderingErrors.size, 0)
      console.log('Гараж, старт, HUD, звук и возврат проверены', car)
      return
    }
    await click('Настройки')
    await until(() => ev("document.querySelector('.race-panel.settings')?.isConnected"))
    await setControl('.race-panel.settings select', 'balanced')
    await click('Назад Esc')
    await click('Продолжить')
    await until(canvasScale, (scale) => Math.abs(scale - 1) < 0.02)
    console.log('Игровая пауза и смена качества в движении проверены', car)
  }
  if (profileOut >= 0) await ev('(' + require('./frame-profile.cjs').toString() + ')()')
  await ev(
    `(()=>{window.raceFrames=[];window.districtTimes=[[],[],[],[]];let last=0;function frame(t){if(document.querySelector('.result'))return;const s=+document.querySelector("#player").dataset.progress;if(last){window.raceFrames.push(t-last);window.districtTimes[s<2270?0:s<6190?1:s<9300?2:3].push(t-last);}last=t;requestAnimationFrame(frame)}requestAnimationFrame(frame)})()`
  )
  const result = await drive(196)
  await sleep(1600)
  await shot(car + '-finish')
  assert.equal(result.car, car)
  if (profileOut >= 0)
    await fs.writeFile(process.argv[profileOut + 1], JSON.stringify(await ev('window.frameProfile')))
  const times = await ev('window.raceFrames')
  const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length
  console.log(
    'FPS',
    1000 / avg(times),
    '1% low',
    1000 / avg(times.sort((a, b) => b - a).slice(0, Math.ceil(times.length * 0.01)))
  )
  for (const [i, t] of (await ev('window.districtTimes')).entries()) {
    console.log(
      'DISTRICT FPS',
      i,
      (1000 / avg(t)).toFixed(1),
      (1000 / avg(t.sort((a, b) => b - a).slice(0, Math.ceil(t.length * 0.01)))).toFixed(1)
    )
  }
  if (folder) {
    await socket('Page.stopScreencast')
    onFrame = undefined
    await Promise.all(writes)
    const audio = await ev('window.finishAudio?.()')
    if (audio) {
      await fs.writeFile(path.join(folder, 'race.m4a'), Buffer.from(audio.data, 'base64'))
      await fs.writeFile(path.join(folder, 'audio-offset.json'), JSON.stringify(audio.start - frames[0].t))
    }
    await fs.writeFile(path.join(folder, 'frames.json'), JSON.stringify(frames))
    console.log('FILM', folder, frames.length)
  }
  await click('Повторить')
  const reset = await until(sample, (s) => s?.run !== result.run && s?.count === '3')
  assert.equal(reset.speed, 0)
  assert.equal(reset.n, '0 / 1')
  assert.equal(reset.time, '00:00.000')
  if (process.argv.includes('--keyboard')) {
    await until(sample, (s) => s && !s.count)
    await takeWheel()
  }
  let cornerFailure
  if (process.argv.includes('--handling'))
    try {
      await cornerTrial()
    } catch (error) {
      cornerFailure = error
    }
  await keyEscape('rawKeyDown')
  await keyEscape('keyUp')
  await click('В гараж')
  await click('В гараж')
  await ready()
  const before = await ranking(entries)
  await shot('ranking')
  await quit()
  await launch()
  const persisted = await ev("JSON.parse(localStorage.getItem('nightsprint.settings.v1'))")
  assert.equal(persisted.master, 72)
  assert.equal(persisted.music, 52)
  assert.equal(persisted.effects, 68)
  assert.equal(persisted.muted, false)
  assert.equal(persisted.quality, 'balanced')
  await auth(name, 'wrong-pass')
  await until(
    () => textOf('.form-error'),
    (text) => text?.includes('Неверный логин')
  )
  await auth(name, pw)
  await screen('menu')
  await click('Рейтинг')
  await screen('ranking')
  const after = await until(
    () => ev("[...document.querySelectorAll('tbody tr')].map(tr=>[...tr.cells].map(td=>td.innerText))"),
    (r) => r?.length === entries
  )
  assert.deepEqual(after, before)
  await checkArchive(name, after)
  const profileButton = await textOf('.tools button.profile')
  assert.equal(profileButton?.split(' · ')[0], name)
  await ev("document.querySelector('.tools button.profile').click()")
  await screen('profile')
  await shot('profile')
  await click('Выйти из профиля')
  await screen('login')
  const { DatabaseSync } = require('node:sqlite'),
    db = new DatabaseSync(path.join(profile, 'sprint.sqlite'), { readOnly: true })
  const attempts = db.prepare('SELECT track,car,time,date FROM results').all()
  db.close()
  assert.equal(attempts.length, entries)
  assert(attempts.every((r) => r.track === 'coastal-sprint-v4'))
  assert.equal(new Set(attempts.map((r) => r.car)).size, entries)
  console.log('SQLite', attempts)
  console.log('WebGL', [...renderingErrors])
  assert.equal(renderingErrors.size, 0)
  if (cornerFailure) throw cornerFailure
}
main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(quit)
