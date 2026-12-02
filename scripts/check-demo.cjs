const fs=require('node:fs/promises')
const os=require('node:os')
const path=require('node:path')
const {execFileSync}=require('node:child_process')
const assert=require('node:assert/strict')
const {randomBytes}=require('node:crypto')
const driver=require('./city-driver.cjs')
const app=path.resolve(process.argv[2]||'release/mac-arm64/NightSprint.app')
const profileOut=process.argv.indexOf('--perf-out')
const shots=path.resolve(process.env.NIGHTSPRINT_SHOTS || 'docs/demo')
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const renderingErrors=new Set()
let socket,browser,profile,onFrame
async function until(get,test=Boolean,ms=90000){
  const end=Date.now()+ms;let value
  do {try{value=await get();if(test(value))return value}catch{} await sleep(60)}while(Date.now()<end)
  throw Error('Истекло время проверки: '+get.toString()+' '+JSON.stringify(value))
}
async function connect(url){
  const ws=new WebSocket(url),pending=new Map();let seq=0
  await new Promise((ok,fail)=>{ws.onopen=ok;ws.onerror=fail})
  ws.onmessage=e=>{const m=JSON.parse(e.data)
    if(m.method==='Log.entryAdded' && /GL_INVALID|shader error|context lost/i.test(m.params.entry.text))renderingErrors.add(m.params.entry.text)
    if(m.method==="Page.screencastFrame" && onFrame)onFrame(m.params);if(pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id)}}
  return async(method,params={})=>{
    const id=++seq,p=new Promise(ok=>pending.set(id,ok));ws.send(JSON.stringify({id,method,params}))
    const r=await p;if(r.error)throw Error(r.error.message);return r.result
  }
}
async function launch(){
  execFileSync('/usr/bin/open',['-n',app,'--args','--user-data-dir='+profile,'--remote-debugging-address=127.0.0.1','--remote-debugging-port=0'])
  const portFile=path.join(profile,'DevToolsActivePort')
  const target=await until(async()=>{
    const [port,route]=(await fs.readFile(portFile,'utf8')).trim().split('\n')
    const pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()
    const page=pages.find(p=>p.url.startsWith('sprint://game/'))
    return page&&{page:page.webSocketDebuggerUrl,browser:'ws://127.0.0.1:'+port+route}
  })
  socket=await connect(target.page);browser=await connect(target.browser)
  await socket('Log.enable');await socket('Page.bringToFront');await socket('Emulation.setFocusEmulationEnabled',{enabled:true})
  await screen('login')
}
const ev=async expression=>{
  const r=await socket('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})
  if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text)
  return r.result.value
}
const screen=name=>until(()=>ev("document.querySelector('.shell')?.dataset.screen"),x=>x===name)
const textOf=s=>ev('document.querySelector('+JSON.stringify(s)+')?.innerText')
const ready=()=>until(()=>ev("document.querySelector('.backdrop')?.dataset.ready==='true'"))
async function click(label){
  console.log('Кнопка',label)
  await until(()=>ev('(()=>{const b=[...document.querySelectorAll("button")].find(b=>!b.disabled&&b.textContent.trim()==='+JSON.stringify(label)+');if(!b)return false;b.click();return true})()'))
}
async function auth(name,password,reg=false){
  if(reg)await click('Создать первый профиль')
  await until(()=>ev("document.querySelectorAll('form input').length===2"))
  await ev(`(()=>{const [n,p]=document.querySelectorAll('input');n.value=${JSON.stringify(name)};p.value=${JSON.stringify(password)};for(const e of [n,p])e.dispatchEvent(new Event('input',{bubbles:true}));n.form.requestSubmit()})()`)
}
const shot=async n=>{if(profileOut>=0)return;await sleep(200);const r=await socket('Page.captureScreenshot',{format:'png'});await fs.writeFile(path.join(shots,n+'.png'),Buffer.from(r.data,'base64'))}
const held=new Set()
async function controls(...next){
  for(const k of [...held])if(!next.includes(k)){await key(k,false);held.delete(k)}
  for(const k of next)if(!held.has(k)){await key(k,true);held.add(k)}
}
const key=(k,down)=>socket('Input.dispatchKeyEvent',{type:down?'rawKeyDown':'keyUp',key:k==='space'?' ':k,code:k.startsWith('Arrow')?k:k==='space'?'Space':'Key'+k.toUpperCase()})
async function sample(){
  return ev(`(()=>{const q=s=>document.querySelector(s),p=q('#player');if(!p)return null;
    const pos=p.getAttribute('transform').match(/[-+]?[\\d.]+(?:e[-+]?\\d+)?/gi).map(Number);
    return {steer:+p.dataset.steerRight,slip:+p.dataset.slipDegrees,gear:q('.speed small')?.innerText,rpm:+p.dataset.rpm,progress:+p.dataset.progress,x:pos[0],z:-pos[1],a:pos[2]*Math.PI/180,n:q('.map b').innerText,time:q('.clock b').innerText,
    contacts:+p.dataset.railContacts,speed:+q('.speed b').innerText, actual:+p.dataset.speedMs, count:q('.countdown')?.innerText, miss:q('.guide.missed')?.innerText,
    finish:q('.result')?.innerText,best:q('.best b')?.innerText, run:q('.race-view').dataset.run,car:q('.race-view').dataset.car,paint:q('.race-view').dataset.paint}})()`)
}
async function takeWheel(){
  await controls('space')
  await until(sample,s=>s && s.speed<2,15000)
  await controls()
  await ev(`(()=>{window.driverSamples=[];window.driverGates=new Set();function tick(){if(!window.driverSamples)return;
    const gates=document.querySelector('.map b');if(gates)window.driverGates.add(gates.innerText);
    const p=document.querySelector('#player');if(p)window.driverSamples.push([performance.now(),+p.dataset.slipDegrees,+p.dataset.railContacts,+p.dataset.speedMs]);
    requestAnimationFrame(tick)}tick()})()`)
  const input=require('node:readline').createInterface({input:process.stdin,output:process.stdout})
  console.log('Руль передан, машина остановлена.',await sample())
  try{
    for await(const line of input){
      if(line.trim()==='go')break
      if(line.trim()==='pic'){await shot('coastal-practice');continue}
      for(const part of line.split(',')){
        const [buttons,duration]=part.trim().split(/\s+/)
        const codes={w:'w',a:'a',s:'s',d:'d',u:'ArrowUp',l:'ArrowLeft',b:'ArrowDown',r:'ArrowRight',_:'space',x:'r'}
        const keys=buttons==='-'?[]:[...buttons].map(k=>codes[k])
        if(keys.some(k=>!k))throw Error('Клавиша')
        await ev('window.driverSamples.length=0')
        await controls(...keys);await sleep(Math.max(0,Math.min(10000,Number(duration)||0)))
        const s=await sample()
        const stats=await ev('window.driverSamples.reduce((a,r)=>({peak:Math.max(a.peak,Math.abs(r[1])),maxKmh:Math.max(a.maxKmh,r[3]*3.6)}),{peak:0,maxKmh:0})')
        console.log(part,JSON.stringify({peakSlip:stats.peak,maxKmh:stats.maxKmh,speed:s.speed,gear:s.gear,rpm:s.rpm,audio:await ev('window.sampleEngine?.()'),heading:s.a,slip:s.slip,contacts:s.contacts,progress:s.progress,x:s.x,z:s.z}))
      }
      await controls()
    }
  }finally{input.close();await controls();await ev('delete window.driverSamples')}
  return ev('[...window.driverGates]')
}
async function drive(target){
  const views=new Set()
  let handoff=process.argv.includes('--hands-on')
  const stationFlag=process.argv.indexOf('--station')
  const practiceStation=stationFlag<0?3370:Number(process.argv[stationFlag+1])
  let s,curve=false,lastProgress=0,logged=0,peak=0,stationarySince=0,returns=0
  const checkpoints=new Set()
  let deadline=Date.now()+650000
  while(Date.now()<deadline){
    s=await sample();if(!s){await sleep(40);continue}
    if(Date.now()>logged+6000){console.log("Ход",s.progress,s.speed,s.n,s.contacts,s.miss);logged=Date.now()}
    const district=s.progress<2270?0:s.progress<6190?1:s.progress<9300?2:3
    if(!views.has(district) && s.progress>[500,3400,8100,10200][district]){views.add(district);void shot("coastal-sector-"+district)}
    checkpoints.add(s.n);peak=Math.max(peak,s.speed)
    if(s.finish && s.best)break
    assert.equal(s.speed,Math.round(s.actual*3.6))
    if(!curve && s.progress>140 && s.progress<180){
      assert(s.progress>lastProgress);curve=true

    }
    if(!s.count && s.speed<3){
      stationarySince ||= Date.now()
      if(Date.now()-stationarySince>2300){
        await controls();await key('r',true);await key('r',false)
        returns++;console.log('Возврат с ограждения',s.progress)
        stationarySince=0
      }
    }else stationarySince=0
    if(handoff && s.progress>=practiceStation){
      handoff=false
      const pause=Date.now()
      for(const gate of await takeWheel())checkpoints.add(gate)
      deadline+=Date.now()-pause
      continue
    }
    const cruise=handoff && s.progress>practiceStation-140?55:target
    await controls(...driver.controls(s,cruise));lastProgress=s.progress;await sleep(29)
  }
  await controls();assert(s?.finish&&s.best,JSON.stringify(s));assert.equal(s.n,'25 / 25');assert.equal(checkpoints.size,26);assert(curve)
  console.log('Финиш',s.car,s.paint,s.finish,'рекорд',s.best,'пик км/ч',peak,'контакты',s.contacts,'возвраты',returns);return s
}
async function cornerTrial(){
  const stop=Date.now()+120000
  let start,entry,contacts,peak=0,counter=false,settled=false,exit
  while(Date.now()<stop){
    const s=await sample()
    if(!s){await sleep(20);continue}
    const [minutes,seconds]=s.time.split(':').map(Number),t=minutes*60+seconds
    let keys=driver.controls(s,125)
    if(s.progress>=460 && start===undefined){
      start=t;entry=s.actual*3.6;contacts=s.contacts
    }
    if(start!==undefined){
      const age=t-start
      if(age<.30)keys=['d','space']
      else if(age<.83){
        keys=s.slip< -6?['a']:[]
        if(keys.length)counter=true
      }else if(!settled){
        keys=[]
        if(counter && Math.abs(s.slip)<5)settled=true
      }
      if(!settled)peak=Math.max(peak,Math.abs(s.slip))
      if(age>=2.6){exit=s;break}
    }
    await controls(...keys);await sleep(20)
  }
  await controls()
  console.log('ELECTRON SLIDE',entry,peak,exit?.slip,counter,settled,exit?.contacts-contacts)
  assert(exit && peak>10 && settled && exit.contacts===contacts)
}
async function ranking(count){
  await click('В меню');await click('Рейтинг');await screen('ranking')
  const data=await until(()=>ev("[...document.querySelectorAll('tbody tr')].map(tr=>[...tr.cells].map(td=>td.innerText))"),r=>r?.length===count)
  assert.deepEqual(data.map(r=>r[3]),data.map(r=>r[3]).sort());return data
}
async function quit(){if(browser){const b=browser;browser=undefined;await Promise.race([b('Browser.close').catch(()=>{}),sleep(900)]);await sleep(600)}}
async function main(){
  const shared=process.argv.indexOf('--qa-profile')
  profile=shared<0?await fs.mkdtemp(path.join(os.tmpdir(),'night-sprint-demo-')):path.resolve(process.argv[shared+1])
  const entries=process.argv.includes('--second')?2:1
  await fs.mkdir(shots,{recursive:true})
  const pw=randomBytes(12).toString('hex')
  const film=process.argv.includes('--film'),supercar=process.argv.includes('--supercar') || (!film && !process.argv.includes('--coupe'))
  const name=process.env.NIGHTSPRINT_QA_NAME || (supercar?'Михаил':'Пилот')
  await launch();await auth(name,pw,true);await screen('menu');await ready()
  const folder=film?await fs.mkdtemp(path.join(os.tmpdir(),'night-sprint-film-')):null
  const frames=[],writes=[];let last=0
  if(folder){
    onFrame=frame=>{
      void socket('Page.screencastFrameAck',{sessionId:frame.sessionId})
      const t=frame.metadata.timestamp
      if(t-last<1/25)return
      last=t
      const file=String(frames.length).padStart(6,'0')+'.jpg'
      frames.push({file,t});writes.push(fs.writeFile(path.join(folder,file),Buffer.from(frame.data,'base64')))
    }
    await socket('Page.startScreencast',{format:'jpeg',quality:76,maxWidth:1120,maxHeight:750,everyNthFrame:2})
  }
  if(process.argv.includes('--keyboard'))await ev(`(()=>{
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
  if(folder)await ev(`(()=>{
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
  await shot('coastal-menu');await sleep(1000)
  if(film || !supercar){
    await click('Гараж');await ready();await click('Купе 90-х');await ready()
    if(supercar){await sleep(650);await click('Среднемоторный суперкар');await ready();await click('Сакура · слива');await ready()}
    await sleep(900);await shot('coastal-garage');await click('На старт ↗')
  }else{await click('Гонка ↗');await click('Старт ↗')}
  await until(sample)
  if(profileOut>=0)await ev('('+require('./frame-profile.cjs').toString()+')()')
  await ev(`(()=>{window.raceFrames=[];window.districtTimes=[[],[],[],[]];let last=0;function frame(t){if(document.querySelector('.result'))return;const s=+document.querySelector("#player").dataset.progress;if(last){window.raceFrames.push(t-last);window.districtTimes[s<2270?0:s<6190?1:s<9300?2:3].push(t-last);}last=t;requestAnimationFrame(frame)}requestAnimationFrame(frame)})()`)
  const result=await drive(196);await sleep(1600);await shot('coastal-finish')
  assert.equal(result.car,supercar?'midengine':'coupe90')
  if(profileOut>=0)await fs.writeFile(process.argv[profileOut+1],JSON.stringify(await ev('window.frameProfile')))
  const times=await ev('window.raceFrames')
  const avg=a=>a.reduce((x,y)=>x+y,0)/a.length
  console.log('FPS',1000/avg(times),'1% low',1000/avg(times.sort((a,b)=>b-a).slice(0,Math.ceil(times.length*.01))))
  for(const [i,t] of (await ev('window.districtTimes')).entries()){console.log('DISTRICT FPS',i,(1000/avg(t)).toFixed(1),(1000/avg(t.sort((a,b)=>b-a).slice(0,Math.ceil(t.length*.01)))).toFixed(1))}
  if(folder){await socket('Page.stopScreencast');onFrame=undefined;await Promise.all(writes)
    const audio=await ev('window.finishAudio?.()')
    if(audio){await fs.writeFile(path.join(folder,'race.m4a'),Buffer.from(audio.data,'base64'));
      await fs.writeFile(path.join(folder,'audio-offset.json'),JSON.stringify(audio.start-frames[0].t))}
    await fs.writeFile(path.join(folder,'frames.json'),JSON.stringify(frames));console.log('FILM',folder,frames.length)}
  await click('Повторить');const reset=await until(sample,s=>s?.run!==result.run && s?.count==='3')
  assert.equal(reset.speed,0);assert.equal(reset.n,'0 / 25');assert.equal(reset.time,'00:00.000')
  if(process.argv.includes('--keyboard')){await until(sample,s=>s && !s.count);await takeWheel()}
  let cornerFailure
  if(process.argv.includes('--handling'))try{await cornerTrial()}catch(error){cornerFailure=error}
  await click('В гараж');await ready();const before=await ranking(entries)
  await quit();await launch();await auth(name,pw);await screen('menu');await click('Рейтинг');await screen('ranking')
  const after=await until(()=>ev("[...document.querySelectorAll('tbody tr')].map(tr=>[...tr.cells].map(td=>td.innerText))"),r=>r?.length===entries)
  assert.deepEqual(after,before);await click('Ночной квартал');await until(()=>textOf('.ranking'),t=>t?.includes('Пока нет финишей'))
  const {DatabaseSync}=require('node:sqlite'),db=new DatabaseSync(path.join(profile,'sprint.sqlite'),{readOnly:true})
  const attempts=db.prepare('SELECT track,car,time,date FROM results').all();db.close()
  assert.equal(attempts.length,entries);assert(attempts.every(r=>r.track==='coastal-sprint-v4'));assert.equal(new Set(attempts.map(r=>r.car)).size,entries);console.log('SQLite',attempts)
  console.log('WebGL',[...renderingErrors]);assert.equal(renderingErrors.size,0)
  if(cornerFailure)throw cornerFailure

}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(quit)
