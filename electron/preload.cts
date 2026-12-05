import { contextBridge, ipcRenderer } from 'electron'
import type { DesktopAPI } from '../shared/desktop-api.js'

const desktop: DesktopAPI = {
  auth: (...args) => ipcRenderer.invoke('auth', ...args),
  logout: () => ipcRenderer.invoke('logout'),
  select: (selection) => ipcRenderer.invoke('select', selection),
  connection: () => ipcRenderer.invoke('connection'),
  timing: (...args) => ipcRenderer.invoke('timing', ...args),
  start: (difficulty) => ipcRenderer.invoke('start', difficulty),
  finish: (...args) => ipcRenderer.invoke('finish', ...args),
  standings: (...args) => ipcRenderer.invoke('standings', ...args)
}

contextBridge.exposeInMainWorld('sprint', desktop)
