/**
 * arbitroWs — conexión WebSocket del proceso main al backend.
 * Reenvía notificaciones de árbitros al renderer via IPC.
 */
import { BrowserWindow, ipcMain, Notification } from 'electron'

let ws: WebSocket | null = null
let reconnectTimer: ReturnType<typeof setTimeout> | null = null

function getMainWindow(): BrowserWindow | null {
  return BrowserWindow.getAllWindows()[0] ?? null
}

function connect(serverIp: string) {
  if (ws) { ws.removeAllListeners(); ws.terminate(); ws = null }
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null }

  ws = new WebSocket(`ws://${serverIp}:8000/ws/arbitro/Operador`)

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString()) as Record<string, unknown>
      if (msg.tipo === 'solicitar_revision') {
        const nombre = (msg.nombre as string) ?? 'Árbitro'
        const desc   = (msg.descripcion as string) ?? ''
        const hora   = new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
        const texto  = desc ? `${nombre} — "${desc}" · ${hora}` : `${nombre} · ${hora}`

        // Notificación nativa del sistema
        new Notification({ title: 'Revisión solicitada', body: texto }).show()

        // Enviar al renderer para mostrar banner en la UI
        getMainWindow()?.webContents.send('arbitro:solicitud', { nombre, descripcion: desc, hora })
      }
    } catch { /* ignorar mensajes no JSON */ }
  })

  ws.on('close', () => {
    ws = null
    reconnectTimer = setTimeout(() => connect(serverIp), 5000)
  })

  ws.on('error', () => { /* silencioso — se reintenta en close */ })
}

function disconnect() {
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null }
  if (ws) { ws.removeAllListeners(); ws.terminate(); ws = null }
}

// El renderer llama esto al arrancar la sesión Vivo
ipcMain.handle('arbitroWs:connect', (_e, serverIp: string) => connect(serverIp))
ipcMain.handle('arbitroWs:disconnect', () => disconnect())
