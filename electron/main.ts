import {app,BrowserWindow,ipcMain,net,protocol} from 'electron'
import {join,resolve,sep} from 'node:path'
import {pathToFileURL} from 'node:url'
import {Store} from './store.js'

protocol.registerSchemesAsPrivileged([{scheme:'sprint',privileges:{standard:true,secure:true,supportFetchAPI:true}}])
const profilePath=app.commandLine.getSwitchValue('user-data-dir')
if(profilePath)app.setPath('userData',profilePath)
let store:Store
async function openWindow(){
  const win=new BrowserWindow({width:1180,height:770,minWidth:820,minHeight:600,backgroundColor:'#101624',
    webPreferences:{preload:join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}})
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  win.webContents.on('will-navigate',e=>e.preventDefault())
  win.on('closed',()=>store.logout())
  await win.loadURL('sprint://game/index.html')
}
app.whenReady().then(async()=>{
  const root=join(app.getAppPath(),'dist')
  protocol.handle('sprint',async req=>{
    const url=new URL(req.url)
    const file=resolve(root,'.'+decodeURIComponent(url.pathname))
    if(url.hostname!=='game'||!file.startsWith(root+sep))return new Response(null,{status:404})
    return net.fetch(pathToFileURL(file).href)
  })
  store=new Store(join(app.getPath('userData'),'sprint.sqlite'))
  for(const name of ['auth','logout','select','start','finish','standings'] as const){
    ipcMain.handle(name,(e,...args)=>{
      if(e.senderFrame!==e.sender.mainFrame || !e.senderFrame.url.startsWith('sprint://game/'))throw Error('Недоступно.')
      return Reflect.apply(store[name],store,args)
    })
  }
  await openWindow()
  app.on('activate',()=>{if(!BrowserWindow.getAllWindows().length)void openWindow()})
}).catch(error=>{console.error(error);app.exit(1)})
app.on('window-all-closed',()=>app.quit())
