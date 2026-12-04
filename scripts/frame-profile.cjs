// Runs inside the isolated Electron test window. No hooks are shipped in the game.
function profileFrames() {
  const calls = { draw: 0, probe: 0, textures: 0, buffers: 0, programs: 0 }
  const sizes = new WeakMap()
  const proto = WebGL2RenderingContext.prototype
  for (const [name, counter] of Object.entries({
    drawElements: 'draw',
    drawArrays: 'draw',
    drawElementsInstanced: 'draw',
    drawArraysInstanced: 'draw',
    texImage2D: 'textures',
    texSubImage2D: 'textures',
    compressedTexImage2D: 'textures',
    bufferData: 'buffers',
    linkProgram: 'programs'
  })) {
    const original = proto[name]
    proto[name] = function (...args) {
      calls[counter]++
      if (counter === 'draw' && sizes.get(this)) calls.probe++
      return original.apply(this, args)
    }
  }
  const viewport = proto.viewport
  proto.viewport = function (x, y, w, h) {
    sizes.set(this, (w === 512 && h === 288) || (w === 384 && h === 216))
    return viewport.call(this, x, y, w, h)
  }
  window.frameProfile = []
  let before
  function frame(t) {
    const player = document.querySelector('#player')
    if (before && player && !document.querySelector('.countdown,.result')) {
      window.frameProfile.push([
        Math.round(t - before[0]),
        Math.round(+player.dataset.progress),
        ...before.slice(1)
      ])
    }
    before = [t, calls.draw, calls.probe, calls.textures, calls.buffers, calls.programs]
    for (const key in calls) calls[key] = 0
    if (!document.querySelector('.result')) requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
}
module.exports = profileFrames
