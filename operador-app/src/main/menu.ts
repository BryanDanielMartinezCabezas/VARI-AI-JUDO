import { Menu, app, BrowserWindow } from 'electron'

export function buildMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: 'Archivo',
      submenu: [
        {
          label: 'Reiniciar',
          accelerator: 'CmdOrCtrl+Shift+R',
          click: (_item, win) => {
            if (win) win.webContents.reload()
          },
        },
        { type: 'separator' },
        {
          label: 'Salir',
          accelerator: 'Alt+F4',
          click: () => app.quit(),
        },
      ],
    },
    {
      label: 'Ver',
      submenu: [
        {
          label: 'Recargar renderer',
          accelerator: 'CmdOrCtrl+R',
          click: (_item, win) => { if (win) win.webContents.reload() },
        },
        { type: 'separator' },
        { role: 'toggleDevTools', label: 'Herramientas de desarrollo' },
        { role: 'togglefullscreen', label: 'Pantalla completa' },
      ],
    },
    {
      label: 'Ventana',
      submenu: [
        { role: 'minimize', label: 'Minimizar' },
        { role: 'zoom',     label: 'Maximizar' },
      ],
    },
  ]

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
