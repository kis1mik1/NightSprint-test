import {contextBridge, ipcRenderer} from 'electron'
contextBridge.exposeInMainWorld('sprint', {
  auth:(...args:unknown[])=>ipcRenderer.invoke('auth',...args),
  logout:()=>ipcRenderer.invoke('logout'),
  select:(selection:unknown)=>ipcRenderer.invoke('select',selection),
  start:()=>ipcRenderer.invoke('start'),
  finish:(...args:unknown[])=>ipcRenderer.invoke('finish',...args),
  standings:(track?:string)=>ipcRenderer.invoke('standings',track)
})
