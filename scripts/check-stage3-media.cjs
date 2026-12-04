const { watchMaster, recordAudio } = require('./race-audio-capture.cjs')
const assert = require('node:assert/strict')
const path = require('node:path')
const { controls: pilot } = require('./city-driver.cjs')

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
  await click('Настройки')
  await screen('settings')
  const sliders = () => ev("[...document.querySelectorAll('.volume-row input')].map(e=>Number(e.value))")
  const readySliders = () => until(sliders, (a) => a.length === 3)
  const original = await readySliders()
  const set = (values) =>
    ev(
      '(' +
        ((values) =>
          document.querySelectorAll('.volume-row input').forEach((el, i) => {
            el.value = values[i]
            el.dispatchEvent(new Event('input', { bubbles: true }))
          })).toString() +
        ')(' +
        JSON.stringify(values) +
        ')'
    )
  await set([81, 24, 72])
  await ev("document.querySelector('.settings-grid .toggle input').click()")
  await socket('Page.reload')
  await screen('login')
  await click('Настройки')
  await screen('settings')
  assert.deepEqual(await readySliders(), [81, 24, 72])
  assert.equal(await ev("document.querySelector('.settings-grid .toggle input').checked"), true)
  await ev("document.querySelector('.settings-grid .toggle input').click()")
  await set(original)
  await socket('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape' })
  await socket('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' })
  await screen('login')
  await auth('Пилот записи', pw, true)
  await screen('menu')
  if (process.argv.includes('--vector')) {
    await click('Гараж')
    await screen('garage')
    await until(() => ev("document.querySelector('.backdrop')?.dataset.ready==='true'"))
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
  await watchMaster(ev)
  if (process.argv.includes('--draw-count'))
    await ev(`(()=>{
    window.__THREE_DEVTOOLS__=new EventTarget()
    window.draws={}
    __THREE_DEVTOOLS__.addEventListener('observe',({detail:r})=>{
      if(!r.isWebGLRenderer)return
      const draw=r.renderBufferDirect
      r.renderBufferDirect=function(camera,scene,geo,mat,o,...rest){
        let key='other',name=mat.name||mat.type
        for(let p=o;p;p=p.parent){
          if(p.name && /^(building|Storefront|Chunk|Terrain|Wheel|wheel|stage)/i.test(p.name)){key=p.name.replace(/_\\d+$/,'');break}
        }
        key=key+'/'+name
        window.draws[key]=(window.draws[key]||0)+1
        return draw.call(this,camera,scene,geo,mat,o,...rest)
      }
    })
  })()`)
  await click('На старт')
  await until(sample)
  await until(sample, (s) => s && !s.count && s.time !== '00:00.000')
  const audio = recordAudio(ev, fs, path.join(shots, 'drive-audio.webm'), 10500)
  const video = clipFrames(path.join(shots, 'film'), 10500)
  const trace = [],
    start = Date.now()
  await until(
    async () => {
      const s = await sample()
      if (!s) return false
      const keys = pilot(s, 270, 0)
      await controls(...keys)
      await ev(
        'window.dispatchEvent(new KeyboardEvent(' +
          JSON.stringify(s.progress > 34 && s.progress < 160 ? 'keydown' : 'keyup') +
          ",{code:'ShiftLeft',key:'Shift',bubbles:true}))"
      )
      trace.push({ s: s.progress, kmh: s.speed, gear: s.gear, rpm: s.rpm, t: s.time })
      return Date.now() - start > 10700
    },
    Boolean,
    20000
  )
  await controls()
  await video
  await audio
  if (process.argv.includes('--draw-count'))
    await fs.writeFile(path.join(shots, 'draws.json'), JSON.stringify(await ev('window.draws')))
  await shot('avenue')
  const scales = {}
  if (process.argv.includes('--quality')) {
    for (const mode of ['performance', 'high', 'balanced']) {
      await ev("document.querySelector('.pause-button').click()")
      await click('Настройки')
      await until(() => ev("!!document.querySelector('.pause-overlay .quality select')"))
      await ev(
        "(()=>{const e=document.querySelector('.pause-overlay .quality select');e.value=" +
          JSON.stringify(mode) +
          ";e.dispatchEvent(new Event('change',{bubbles:true}))})()"
      )
      await ev("window.dispatchEvent(new KeyboardEvent('keydown',{code:'Escape',key:'Escape'}))")
      await click('Продолжить')
      await sleep(300)
      scales[mode] = await ev("document.querySelector('.race-view canvas').width")
    }
    assert(scales.high > scales.balanced && scales.balanced > scales.performance)
  }
  await fs.writeFile(
    path.join(shots, 'drive.json'),
    JSON.stringify({ settingsRestored: original, mutePersisted: true, scales, trace }, null, 2)
  )
}
