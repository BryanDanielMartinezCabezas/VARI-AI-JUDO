import { app } from 'electron'
import { createWindow } from './window'
import { buildMenu } from './menu'

// Registrar todos los canales IPC (side-effect imports)
import './ipc/dialog'
import './ipc/ffmpeg'
import './ipc/inferencia'
import './ipc/resultWindow'
import './ipc/arbitroWs'
import './ipc/intro'

app.whenReady().then(() => {
  buildMenu()
  createWindow()
  app.on('activate', () => {
    const { BrowserWindow } = require('electron')
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
