const { writeFile } = require('node:fs/promises')
const { join } = require('node:path')
const { app, BrowserWindow } = require('electron')

const [origin, profile, evidence] = process.argv.slice(2)
if (new URL(origin).hostname !== '127.0.0.1' || !profile) throw Error('A disposable local review workspace is required.')
app.setPath('userData', profile)
app.commandLine.appendSwitch('remote-debugging-address','127.0.0.1')
app.commandLine.appendSwitch('remote-debugging-port','0')
let win
app.whenReady().then(async () => {
  win = new BrowserWindow({ width: 1280, height: 800, useContentSize: true, webPreferences: { backgroundThrottling: false } })
  // Review-only window, isolated fixture. Each journey checks its own durable save before the next route.
  win.webContents.on('will-prevent-unload', event => event.preventDefault())
  win.webContents.session.webRequest.onBeforeRequest((request, done) => {
    const url = new URL(request.url)
    done({ cancel: /^https?:$/.test(url.protocol) && url.origin !== new URL(origin).origin })
  })
  await win.loadURL(origin + '/#/today')
  process.on('message', async message => {
    if (message !== 'print') return
    try { await writeFile(join(evidence,'writing.pdf'), await win.webContents.printToPDF({ printBackground:true, preferCSSPageSize:true })); process.send({ printed:true }) }
    catch (error) { process.send({ error:error.message }) }
  })
})
