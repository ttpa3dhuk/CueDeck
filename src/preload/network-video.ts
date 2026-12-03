import { ipcRenderer } from 'electron'

ipcRenderer.on('network-video:port', (event, settings) => {
  window.postMessage({ type: 'network-video:port', settings }, '*', event.ports)
})
