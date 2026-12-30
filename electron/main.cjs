const { app, BrowserWindow, session, shell } = require('electron')
const path = require('node:path')

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_wc, permission, allow) => allow(permission === 'media'))
  const open = () => {
    const win = new BrowserWindow({ width: 1200, height: 800, autoHideMenuBar: true, webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false } })
    win.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith('https://')) shell.openExternal(url); return { action: 'deny' } })
    win.loadFile(path.join(__dirname, '../dist/index.html'))
  }
  open()
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) open() })
})
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
