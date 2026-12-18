import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Bridge, EventMsg } from '../shared/model'
const api: Bridge = {
  call: (key, ...args) => ipcRenderer.invoke('qc', key, args[0]),
  subscribe(fn) {
    const handler = (_: unknown, msg: EventMsg) => fn(msg)
    ipcRenderer.on('event', handler)
    return () => {
      ipcRenderer.off('event', handler)
    }
  },
  drop(files) {
    return ipcRenderer.invoke('qc', 'drop', files.map((f) => webUtils.getPathForFile(f)).filter(Boolean))
  },
}
contextBridge.exposeInMainWorld('qcx', api)
