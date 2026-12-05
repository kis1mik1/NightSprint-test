const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')
const install = require('./throttle-driver.cjs')
const out = path.resolve('docs/throttle-test')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function connect(url) {
  const socket = new WebSocket(url),
    pending = new Map()
  await new Promise((ok, fail) => {
    socket.onopen = ok
    socket.onerror = fail
  })
  socket.onmessage = (event) => {
    const msg = JSON.parse(event.data),
      resolve = pending.get(msg.id)?.resolve
    if (resolve) {
      pending.delete(msg.id)
      resolve(msg)
    }
  }
  socket.onclose = () => {
    for (const wait of pending.values()) wait.reject(Error('Окно Electron закрыто'))
    pending.clear()
  }
  let id = 0
  return async (method, params = {}) => {
    const seq = ++id
    const reply = new Promise((resolve, reject) => pending.set(seq, { resolve, reject }))
    socket.send(JSON.stringify({ id: seq, method, params }))
    const msg = await reply
    if (msg.error) throw Error(JSON.stringify(msg.error))
    return msg.result
  }
}

// Compose a single review clip from actual chase-camera frames, preserving simulation time.
async function encode(frames) {
  const canvas = document.createElement('canvas')
  canvas.width = 800
  canvas.height = 544
  const ctx = canvas.getContext('2d')
  const bitmaps = await Promise.all(
    frames.map((data) => {
      const bytes = Uint8Array.from(atob(data.split(',')[1]), (ch) => ch.charCodeAt(0))
      return createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }))
    })
  )
  const stream = canvas.captureStream(0)
  const [track] = stream.getVideoTracks()
  const mimeType = ['video/mp4;codecs=avc1.42001E', 'video/webm;codecs=vp8'].find((t) =>
    MediaRecorder.isTypeSupported(t)
  )
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 2300000 })
  const parts = []
  recorder.ondataavailable = (e) => {
    if (e.data.size) parts.push(e.data)
  }
  const stopped = new Promise((ok, fail) => {
    recorder.onstop = ok
    recorder.onerror = fail
  })
  recorder.start()
  for (const bitmap of bitmaps) {
    ctx.drawImage(bitmap, 0, 0)
    bitmap.close()
    track.requestFrame()
    await new Promise((ok) => setTimeout(ok, 1000 / 30))
  }
  recorder.stop()
  await stopped
  track.stop()
  const blob = new Blob(parts, { type: mimeType })
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768))
  return { type: mimeType, base64: btoa(binary) }
}

async function main() {
  await fs.mkdir(out, { recursive: true })
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'sprint-throttle-'))
  const proc = spawn(
    require('electron'),
    ['.', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', '--user-data-dir=' + profile],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  )
  try {
    const url = await new Promise((ok, fail) => {
      proc.once('error', fail)
      proc.once('exit', () => fail(Error('Electron закрылся')))
      proc.stderr.on('data', (d) => {
        process.stderr.write(d)
        const m = d.toString().match(/ws:\/\/127\.0\.0\.1:[^\s]+/)
        if (m) ok(m[0])
      })
    })
    let page
    for (let i = 0; i < 100 && !page; i++) {
      const list = await (await fetch('http://127.0.0.1:' + new URL(url).port + '/json/list')).json()
      page = list.find((p) => p.type === 'page' && p.url.startsWith('sprint://game/'))
      if (!page) await sleep(100)
    }
    const send = await connect(page.webSocketDebuggerUrl)
    async function read(expression) {
      const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (response.exceptionDetails)
        throw Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text)
      return response.result.value
    }
    for (let i = 0; i < 100; i++) {
      if (await read("document.readyState==='complete' && !!document.querySelector('form')")) break
      await sleep(100)
    }
    await send('Page.enable')
    const clips = [],
      metrics = {}
    let replay
    const middle = (z) => 16 * (1 - Math.cos(z / 25)) - 0.045 * z
    for (const mode of ['coast', 'power', 'catch']) {
      const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', {
        source:
          '(' + install.toString() + ')(' + JSON.stringify(mode) + ',' + JSON.stringify(replay ?? null) + ')'
      })
      await send('Page.reload')
      await sleep(600)
      // Each trial starts from the same local pilot, through the normal game screens.
      async function waitFor(expression) {
        for (let i = 0; i < 200; i++) {
          if (await read(expression)) return
          await sleep(50)
        }
        throw Error('Экран не открылся: ' + expression)
      }
      await waitFor("!!document.querySelector('.login form')")
      if (mode === 'coast') await read("document.querySelector('.login .link').click()")
      await read(
        `(()=>{const [n,p]=document.querySelectorAll('form input');n.value='Тест руля';p.value='qa-throttle-local';for(const el of [n,p])el.dispatchEvent(new Event('input',{bubbles:true}));n.form.requestSubmit()})()`
      )
      await waitFor("!!document.querySelector('.menu-buttons button')")
      await read("document.querySelector('.menu-buttons button').click()")
      await waitFor("!!document.querySelector('.preview button')")
      await read("document.querySelector('.preview button').click()")
      for (let i = 0; i < 160 && !(await read('!!window.trialResult')); i++) {
        if (i % 40 === 10)
          console.log(
            mode,
            await read(
              "JSON.stringify([document.querySelector('.clock')?.innerText,document.querySelector('#player')?.getAttribute('transform'),String(window.requestAnimationFrame).slice(0,55),window.trialError])"
            )
          )
        await sleep(250)
      }
      const result = await read('window.trialResult')
      if (!result)
        throw Error(
          'Не пройдена линия выхода ' +
            mode +
            ' ' +
            (await read(
              "JSON.stringify([document.body.innerText, document.querySelector('#player')?.getAttribute('transform'),String(window.requestAnimationFrame).slice(0,200),window.trialError])"
            ))
        )
      const { rows, gas, catchTick, tape, images } = result
      if (!replay) replay = { gas, tape }
      const entry = rows.find((r) => r.index === 0 && r.z >= 134),
        apex = rows.find((r) => r.index === gas && r.z >= 134)
      const last = rows.at(-1),
        before = rows.at(-2)
      const exit = before.x + ((last.x - before.x) * (178 - before.z)) / (last.z - before.z) - middle(178)
      const section = rows.filter((r) => r.z >= 134)
      metrics[mode] = {
        entry,
        apex,
        exit,
        peakSlip: Math.max(...section.map((r) => Math.abs(r.slip))),
        peakRearAfterGas: Math.max(...section.filter((r) => r.index >= gas).map((r) => Math.abs(r.rearSlip))),
        catchTick,
        frames: images.length
      }
      console.log(mode, JSON.stringify(metrics[mode]))
      clips.push(...images)
      await fs.writeFile(path.join(out, mode + '.json'), JSON.stringify(rows))
      await send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
    }
    const base = metrics.coast
    for (const run of [metrics.power, metrics.catch]) {
      for (const field of ['speed', 'steer', 'x', 'z', 'heading']) {
        if (
          Math.abs(run.entry[field] - base.entry[field]) > 0.0001 ||
          Math.abs(run.apex[field] - base.apex[field]) > 0.0001
        )
          throw Error('Разный вход / момент газа: ' + field)
      }
    }
    await fs.writeFile(path.join(out, 'results.json'), JSON.stringify(metrics, null, 2))
    const video = await read('(' + encode.toString() + ')(' + JSON.stringify(clips) + ')')
    const filename = 'right-turn.' + (video.type.includes('mp4') ? 'mp4' : 'webm')
    await fs.writeFile(path.join(out, filename), Buffer.from(video.base64, 'base64'))
    console.log(filename, clips.length, 'кадров')
  } catch (error) {
    console.error('Ошибка проверки:', error)
    throw error
  } finally {
    if (proc.pid && proc.exitCode === null && !proc.signalCode) {
      const closed = new Promise((ok) => proc.once('close', ok))
      proc.kill()
      await Promise.race([closed, sleep(1500)])
    }
    await fs.rm(profile, { recursive: true, force: true })
  }
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
