// Test-window tap at the actual Web Audio output. This module is never packaged with the game.
async function watchMaster(ev) {
  await ev(`(()=>{const connect=AudioNode.prototype.connect;
    AudioNode.prototype.connect=function(destination,...args){
      if(this instanceof GainNode && destination instanceof AudioDestinationNode)window.packAudioMaster=this;
      return connect.call(this,destination,...args)
    }
  })()`)
}
async function recordAudio(ev, fs, file, duration) {
  const audio = await ev(
    '(' +
      ((ms) =>
        new Promise((resolve) => {
          const master = window.packAudioMaster,
            output = master.context.createMediaStreamDestination()
          master.connect(output)
          const recorder = new MediaRecorder(output.stream),
            parts = []
          recorder.ondataavailable = (event) => parts.push(event.data)
          recorder.onstop = () => {
            const reader = new FileReader()
            reader.onload = () => resolve(reader.result.split(',')[1])
            reader.readAsDataURL(new Blob(parts, { type: recorder.mimeType }))
            master.disconnect(output)
            output.stream.getTracks().forEach((track) => track.stop())
          }
          recorder.start()
          setTimeout(() => recorder.stop(), ms)
        })).toString() +
      ')(' +
      duration +
      ')'
  )
  await fs.writeFile(file, Buffer.from(audio, 'base64'))
}
module.exports = { watchMaster, recordAudio }
