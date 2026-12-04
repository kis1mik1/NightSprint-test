// Serialized into the isolated QA window before Vue starts. Inputs use the game's
// window key handlers. The only clock override is the timestamp supplied to RAF.
module.exports = function installDriver(mode, replay) {
  const request = window.requestAnimationFrame.bind(window)
  const dt = 1 / 60
  const road = (z) => 16 * (1 - Math.cos(z / 25)) - 0.045 * z
  const held = new Set()
  const tape = [],
    rows = [],
    images = []
  let tick = 0,
    start = -1,
    gas = -1,
    previousHeading = 0,
    previousTime = -1
  let lastZ = 0,
    correction = false,
    corrected = false,
    slipTicks = 0,
    catchTick = -1
  const label = { coast: '1   Накат', power: '2   Газ в повороте', catch: '3   Проверка коррекции' }[mode]
  function setKeys(keys) {
    for (const [k, code] of [
      ['w', 'KeyW'],
      ['a', 'KeyA'],
      ['d', 'KeyD']
    ]) {
      const down = keys.includes(k)
      if (down === held.has(k)) continue
      down ? held.add(k) : held.delete(k)
      window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { key: k, code, bubbles: true }))
    }
  }
  const screen = document.createElement('canvas')
  screen.width = 800
  screen.height = 544
  const ctx = screen.getContext('2d')
  function capture(s) {
    ctx.drawImage(document.querySelector('canvas.view'), 0, 0, 800, 544)
    ctx.fillStyle = '#142137'
    ctx.fillRect(0, 0, 800, 44)
    ctx.fillRect(0, 505, 800, 39)
    ctx.fillStyle = '#fff'
    ctx.font = 'bold 23px system-ui'
    ctx.fillText(label, 18, 30)
    ctx.textAlign = 'right'
    ctx.fillText(s.speed.toFixed(0) + ' км/ч', 782, 30)
    ctx.textAlign = 'left'
    ctx.font = '17px system-ui'
    ctx.fillText(
      'Клавиши  ' +
        (s.keys.toUpperCase() || '—') +
        '     ·     Руль  ' +
        s.steer.toFixed(1) +
        '°     ·     Скольжение  ' +
        s.slip.toFixed(1) +
        '°',
      18,
      531
    )
    images.push(screen.toDataURL('image/jpeg', 0.82))
  }
  function drive() {
    const p = document.querySelector('#player')
    if (!p) return
    const [x, negZ, angle] = p
      .getAttribute('transform')
      .match(/[-+]?\d*\.?\d+(?:e[-+]?\d+)?/gi)
      .map(Number)
    const z = -negZ,
      a = (angle * Math.PI) / 180,
      v = Number(p.dataset.speedMs)
    const slip = Number(p.dataset.slipDegrees),
      steer = Number(p.dataset.steerRight)
    const yaw = (a - previousHeading) / dt
    previousHeading = a
    const error = Math.atan2(road(z + 9) - x, 9) - a - 0.09 * yaw
    let wheel = error > 0.042 ? 'd' : error < -0.042 ? 'a' : ''
    if (start < 0 && z >= 134) start = tick
    const index = tick - start
    if (start >= 0 && replay) wheel = replay.tape[index] ?? ''
    if (start >= 0 && mode === 'coast') tape[index] = wheel
    // Pick a mid-corner sample with the front wheels already pointing right.
    if (gas < 0 && start >= 0 && (replay ? index === replay.gas : z >= 154 && (steer >= 2 || z >= 157)))
      gas = index
    const powered = mode !== 'coast' && gas >= 0
    const rearSlip =
      (Math.atan2(
        v * Math.sin((slip * Math.PI) / 180) - 1.22 * yaw,
        Math.max(0.5, v * Math.cos((slip * Math.PI) / 180))
      ) *
        180) /
      Math.PI
    const rearLimited = p.dataset.rearLimited === 'true'
    slipTicks = powered && rearLimited && Math.abs(rearSlip) > 5 ? slipTicks + 1 : 0
    if (mode === 'catch' && !corrected && slipTicks >= 6) {
      correction = true
      corrected = true
      catchTick = index
    }
    let throttle = start < 0 ? v * 3.6 < 76 : powered
    if (correction) {
      throttle = false
      wheel = rearSlip < 0 ? 'a' : 'd'
      if (Math.abs(rearSlip) < 2 || index - catchTick > 45) correction = false
    }
    if (corrected && !correction) {
      throttle = false
      wheel = error > 0.042 ? 'd' : error < -0.042 ? 'a' : ''
    }
    const keys = (throttle ? 'w' : '') + wheel
    setKeys(keys)
    const sample = {
      tick,
      index,
      x,
      z,
      heading: angle,
      speed: v * 3.6,
      steer,
      slip,
      rearSlip,
      rearLimited,
      keys
    }
    if (z > 131 && !window.trialResult) rows.push(sample)
    if (start >= 0 && lastZ < 178 && z >= 178) {
      window.trialResult = { rows, tape, gas, catchTick, images }
      setKeys('')
    }
    lastZ = z
    return sample
  }
  window.requestAnimationFrame = (callback) =>
    request((timestamp) => {
      // Multiple callbacks in one display frame share the same simulation time.
      if (timestamp !== previousTime) {
        previousTime = timestamp
        tick++
      }
      let sample
      if (!window.trialResult) sample = drive()
      callback(1000 + tick * (1000 / 60 + 1e-7))
      if (sample && sample.z >= 131 && sample.z <= 178 && tick % 2 === 0) capture(sample)
    })
}
