import {validateImport} from './validate'
import { drain } from './processes'
import { service } from './service'
import { integration } from './integration'
import { ChannelInbox } from './channels'
import { ffprobe } from './downloads'
import { nativeName, presets, provider, type MediaOptions } from '../shared/sites'
import {
  app,
  BaseWindow,
  WebContentsView,
  Menu,
  protocol,
  ipcMain,
  shell,
  dialog,
  net,
  clipboard,
  type NativeImage,
} from 'electron'
import fs, { promises as io } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { Store, directory } from './storage'
import { Browser } from './browser'
import { Queue, type Source } from './downloads'
import { http, safeName, extension } from '../shared/rules'
import type { Command, EventMsg, Group, State } from '../shared/model'

const root = directory(
  path.resolve(
    process.env.QCX_HOME ||
      path.join(app.getPath('appData'), 'Qucailan'),
  ),
)
app.setPath('userData', directory(path.join(root, 'profile')))
app.setPath('sessionData', directory(path.join(root, 'chromium')))
app.setName('取菜篮')
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('disable-component-update')
protocol.registerSchemesAsPrivileged([
  { scheme: 'qcx', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } },
])
let win: BaseWindow
let shutting = false
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })
  app.whenReady().then(start)
}
function start() {
  app.userAgentFallback = app.userAgentFallback
    .replace(/\s+[^\s]+\/[\d.]+(?=\s+Chrome\/)/, '')
    .replace(/\sElectron\/[\d.]+/, '')
    .replace(/[^\x20-\x7E]/g, '')
  const store = new Store(root)
  store.verify=(file,name)=>validateImport(file,name,ffprobe)
  win = new BaseWindow({
    title: '取菜篮',
    width: 1340,
    height: 820,
    minWidth: 1020,
    minHeight: 640,
    backgroundColor: store.pref('dark', false) ? '#151f21' : '#eaf4ef',
    show: false,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 11 },
  })
  const ui = new WebContentsView({
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  })
  const wc = ui.webContents
  win.contentView.addChildView(ui)
  const fit = () => {
    const [width, height] = win.getContentSize()
    ui.setBounds({ x: 0, y: 0, width, height })
  }
  fit()
  win.on('resize', fit)
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  wc.on('will-navigate', (e) => e.preventDefault())
  const emit = (msg: EventMsg) => {
    if (!shutting && !wc.isDestroyed()) wc.send('event', msg)
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    { label: '文件', submenu: [
      { label: '搜索与命令', accelerator: 'CmdOrCtrl+K', click: () => emit({ type: 'key', data: 'k' }) },
      { label: '保存网页图文', accelerator: 'CmdOrCtrl+S', click: () => { if (browser.current.tab.url) track(clip()).catch(() => tell('无法剪藏当前页面')); else tell('打开网页后再保存图文') } },
      { role: 'close', accelerator: 'CmdOrCtrl+W' },
    ] },
    { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
    { role: 'help', submenu: [{label:'关于取菜篮', click: () => app.showAboutPanel()}] }
  ]))
  const tell = (data: string) => emit({ type: 'notice', data })
  const preview = (data: string) => emit({ type: 'preview', data })
  let timer: NodeJS.Timeout | undefined
  let items = store.rows()
  let region: { image: NativeImage; src: Source } | undefined
  const events = new Set<Promise<any>>()
  function track<T>(p: Promise<T>) {
    events.add(p)
    const done = () => events.delete(p)
    p.then(done, done)
    return p
  }
  let groups = store.pref<Group[]>(
    'groups',
    ['教材与课件', '科普视频', '高清图库', '真题与文献'].map((name) => ({ name, sites: [] })),
  )
  let shortcuts = store.pref('shortcuts', presets),
    unzip = store.pref('unzip', false),
    media = store.pref<MediaOptions>('media', { quality: 1080, cover: false, subs: false })
  let dark = store.pref('dark', false),
    accepted = store.pref('accepted', false)
  const snapshot = (): State => ({
    ...browser.state(),
    items,
    shortcuts,
    media,
    unzip,
    channels: { enabled: channels.enabled, count: channels.count },
    jobs: queue.list(),
    groups,
    dark,
    accepted,
    tools: queue.tools,
  })
  const change = () => {
    if (!timer && !shutting)
      timer = setTimeout(() => {
        timer = undefined
        if (!shutting) emit({ type: 'state', data: snapshot() })
      }, 55)
  }
  const refresh = () => {
    items = store.rows()
    change()
  }
  const studio = integration(store, refresh)
  const delivery = service(store, studio.state, win, ffprobe)
  const channels = new ChannelInbox(store, ffprobe, refresh, tell)
  const pendingOpen = new Set<string>()
  const queue = new Queue(store, change, (id) => {
    refresh()
    if (pendingOpen.delete(store.item(id).source)) preview(id)
    else tell('已收入菜篮 · ' + store.item(id).name)
  })
  const collect = (src: Source, open = false) => {
    if (open) pendingOpen.add(new URL(src.url).origin + new URL(src.url).pathname)
    queue.add(src)
    tell('已加入下载队列')
  }
  async function save(data: Buffer | string, name: string, src: Source) {
    const dir = store.scratch()
    try {
      const file = path.join(dir, 'item')
      await io.writeFile(file, data, { flag: 'wx' })
      const id = await store.commit(file, safeName(name), src.url, src.title)
      refresh()
      return id
    } finally {
      await io.rm(dir, { force: true, recursive: true })
    }
  }
  const note = (text: string, src: Source) => {
    track(save(text, src.title + '_摘录.txt', src)).then(
      () => tell('摘录已收入菜篮'),
      () => tell('摘录失败'),
    )
  }
  async function clip() {
    const src = browser.source(browser.current.tab.url)
    const result = await browser.extract()
    if (browser.current.tab.url !== src.url) throw Error('网页已切换，请重试')
    queue.add(src, 'direct', result)
    tell('正在保存正文与插图')
  }
  const browser = new Browser(
    win,
    change,
    emit,
    collect,
    note,
    () => {
      track(clip()).catch(() => tell('无法剪藏当前页面'))
    },
    (item, src) => {
      const name = nativeName(src.url, item.getFilename())
      const authorized =
        channels.enabled && provider(src.url) === 'wx' && /\.(mp4|webm|mov|m4v)$/i.test(item.getFilename())
      if (!name && !authorized) return false
      src.creator = authorized
      const accepted = queue.adopt(src, item, name || safeName(item.getFilename()), !!name && unzip)
      if (accepted) tell('已接管下载 · ' + (name || '视频号'))
      return accepted
    },
    (src) => {
      if (!channels.enabled) return false
      queue.add(src, 'direct')
      return true
    },
  )
  browser.block = store.pref('block', true)
  browser.add()
  protocol.handle('qcx', async (request) => {
    try {
      const u = new URL(request.url)
      const [id, asset] = u.pathname.slice(1).split('/')
      if (u.hostname === 'local') {
        const it = store.item(id)
        if (!asset && !['audio', 'video', 'image'].includes(it.kind)) throw Error()
        return await net.fetch(pathToFileURL(store.file(id, asset)).href, { headers: request.headers })
      }
      if (u.hostname === 'thumb') {
        const tab = browser.list.find((t) => t.tab.id === id)
        const hit = tab && Array.from(tab.hits.values()).find((h) => h.id === asset && h.kind === 'image')
        if (!hit || !tab || (!hit.preview && hit.bytes > 10 * 1024 * 1024)) throw Error()
        const res = await tab.view.webContents.session.fetch(http(hit.preview || hit.url), {
          signal: AbortSignal.timeout(8500),
          credentials: hit.special === 'original' ? 'omit' : 'include',
          referrer: tab.tab.url,
        })
        const type = res.headers.get('content-type') || ''
        if (!res.ok || !/^image\/(png|jpeg|avif|gif|webp|bmp)/.test(type)) throw Error()
        return new Response(res.body, {
          headers: { 'Content-Type': type, 'Cache-Control': 'private,max-age=180' },
        })
      }
    } catch {}
    if (request.url.startsWith('qcx://thumb/'))
      return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
    return new Response('', { status: 404 })
  })
  async function action(key: Command, a: any) {
    switch (key) {
      case 'delivery':
        return delivery.call(a)
      case 'studio':
        return studio.call(a)
      case 'init':
        return snapshot()
      case 'layout':
        browser.layout.apply(browser.list, browser.active, a)
        return
      case 'new':
        browser.add(a.url, a.private)
        break
      case 'go':
        browser.go(a)
        break
      case 'focus':
        browser.focus(a)
        break
      case 'close':
        browser.close(a)
        break
      case 'back':
        browser.wc.navigationHistory.goBack()
        break
      case 'forward':
        browser.wc.navigationHistory.goForward()
        break
      case 'reload':
        browser.current.tab.error = ''
        browser.wc.reload()
        break
      case 'stop':
        browser.wc.stop()
        break
      case 'clear':
        await browser.clear()
        tell('本站 Cookie 已清除')
        break
      case 'scan':
        await browser.scan()
        tell('已扫描页面元素，结果已合并到雷达')
        break
      case 'clip':
        await clip()
        break
      case 'capture': {
        const src = browser.source(browser.current.tab.url)
        const image = await browser.capture(a === 'full')
        if (image.isEmpty()) throw Error('当前页面无法截图')
        if (a === 'area') {
          region = { src, image }
          emit({ type: 'capture', data: image.toDataURL() })
        } else
          preview(await save(image.toPNG(), src.title + (a === 'full' ? '_长图' : '_截图') + '.png', src))
        break
      }
      case 'crop': {
        if (!region) throw Error('请重新截取页面')
        const { image, src } = region
        region = undefined
        const { width: w, height: h } = image.getSize()
        const x = Math.max(0, Math.floor(a.x * w)),
          y = Math.max(0, Math.floor(a.y * h))
        const width = Math.min(w - x, Math.round(a.width * w)),
          height = Math.min(h - y, Math.round(a.height * h))
        if (width < 2 || height < 2) throw Error('请框选更大区域')
        preview(await save(image.crop({ x, y, width, height }).toPNG(), src.title + '_选区.png', src))
        break
      }
      case 'discard':
        region = undefined
        break
      case 'download': {
        const selected = browser.state().hits.filter((h) => a.includes(h.id))
        if (!selected.length) throw Error('请选择当前标签页的资源')
        for (const hit of selected) queue.add({ ...browser.source(hit.url), options: media })
        tell('已提交 ' + selected.length + ' 项，重复任务将自动跳过')
        break
      }
      case 'batch': {
        if (!Array.isArray(a.urls) || a.urls.length < 1 || a.urls.length > 80)
          throw Error('一次请输入 1 至 80 条链接')
        const urls: string[] = Array.from(new Set(a.urls.map((s: string) => http(s.trim()))))
        for (const url of urls) queue.add({ ...browser.source(url), options: media }, a.mode)
        tell('已提交 ' + urls.length + ' 条链接')
        break
      }
      case 'job':
        await queue.control(a.id, a.action)
        break
      case 'site':
        browser.site(a.url, !!a.reuse)
        break
      case 'dimensions': {
        const hit = Array.from(browser.current.hits.values()).find((h) => h.id === a.id)
        if (hit && !hit.preview && a.w && a.h) {
          hit.w = a.w
          hit.h = a.h
        }
        break
      }
      case 'channels': {
        if (a === 'start') {
          if (!queue.tools.external) throw Error('FFprobe 校验失败')
          await channels.start()
          tell('已开启授权导入')
        } else if (a === 'stop') {
          await channels.stop()
          await Promise.all(
            [...queue.tasks.values()]
              .filter((t) => t.src.creator && ['等待', '暂停', '下载中'].includes(t.job.state))
              .map((t) => queue.control(t.job.id, 'cancel')),
          )
          tell('已停止授权导入')
        } else if (a === 'folder') await shell.openPath(channels.folder())
        break
      }
      case 'settings':
        if (a.shortcuts) {
          if (!Array.isArray(a.shortcuts) || a.shortcuts.length > 40) throw Error('常用站上限 40 个')
          shortcuts = a.shortcuts.map((x: any) => ({
            key: String(x.key).slice(0, 64),
            url: http(x.url),
            name: String(x.name).trim().slice(0, 42),
          }))
          store.set('shortcuts', shortcuts)
        }
        if (a.media) {
          media = { quality: Number(a.media.quality) || 0, cover: !!a.media.cover, subs: !!a.media.subs }
          store.set('media', media)
        }
        if (typeof a.unzip === 'boolean') {
          unzip = a.unzip
          store.set('unzip', unzip)
        }
        if (a.groups) {
          if (!Array.isArray(a.groups) || a.groups.length > 100) throw Error('分组过多')
          const updated = a.groups.map((g: Group) => ({
            name: g.name.trim().slice(0, 48),
            sites: g.sites.map((s) => ({ name: s.name.trim().slice(0, 100), url: http(s.url) })),
          }))
          groups = updated
          store.set('groups', groups)
        }
        if (typeof a.block === 'boolean') {
          browser.block = a.block
          store.set('block', a.block)
        }
        if (typeof a.dark === 'boolean') {
          dark = a.dark
          store.set('dark', dark)
        }
        if (a.accepted === true) {
          accepted = true
          store.set('accepted', true)
        }
        break
      case 'import':
      case 'drop': {
        const paths =
          key === 'drop'
            ? a
            : (
                await dialog.showOpenDialog(win, {
                  properties: [a === 'dir' ? 'openDirectory' : 'openFile', 'multiSelections'],
                  title: '导入本地素材',
                })
              ).filePaths
        if (paths.length) {
          tell(await store.import(paths))
          refresh()
        }
        break
      }
      case 'copy':
        clipboard.writeText(String(a))
        tell('已复制')
        break
      case 'text': {
        const item = store.item(a)
        if (!['txt', 'md', 'srt', 'vtt'].includes(extension(item.name)) || item.bytes > 8 * 1024 * 1024)
          return ''
        return io.readFile(store.file(a), 'utf8')
      }
      case 'reveal':
        shell.showItemInFolder(store.file(a))
        break
      case 'basket':
        await shell.openPath(store.orig)
        break
      case 'open': {
        const file = store.file(a)
        if (
          ![
            'jpg',
            'jpeg',
            'webp',
            'bmp',
            'png',
            'gif',
            'pdf',
            'txt',
            'mp3',
            'wav',
            'm4a',
            'mp4',
            'webm',
            'md',
            'docx',
            'pptx',
            'xlsx',
          ].includes(extension(file))
        )
          throw Error('请在文件夹中核实格式后打开')
        const err = await shell.openPath(file)
        if (err) throw Error('请先安装关联的查看程序')
        break
      }
      case 'export': {
        const choice = await dialog.showOpenDialog(win, {
          properties: ['openDirectory', 'createDirectory'],
          title: '选择另存目录',
          defaultPath: store.pref('lastDir', app.getPath('downloads')),
        })
        if (!choice.canceled) {
          const folder = directory(choice.filePaths[0])
          store.set('lastDir', folder)
          const file = await store.export(a, folder)
          if (file) {
            tell('已另存 ' + a.length + ' 项')
            shell.showItemInFolder(file)
          }
        }
        break
      }
      default:
        throw Error('未知操作')
    }
    change()
  }
  ipcMain.handle('qc', (event, key, a) => {
    if (event.sender !== wc || event.senderFrame !== wc.mainFrame || shutting) throw Error('无权限')
    return track(action(key, a)).catch((e) => ({
      error: e.message?.replace(/(?:[A-Z]:[\\/]).*/gi, '[本地文件]') || '操作未完成',
    }))
  })
  let done = false
  const quit = () => { if (!done && !shutting) shutdown() }
  app.on('before-quit', e => { if (!done) { e.preventDefault(); quit() } })
  app.on('window-all-closed', quit)
  process.on('SIGTERM', quit)
  process.on('SIGINT', quit)
  win.on('close', e => { if (!done) { e.preventDefault(); quit() } })
  function shutdown() {
    if (shutting) return
    shutting = true
    clearTimeout(timer)
    void (async () => {
      try {
        await Promise.allSettled([delivery.stop(), studio.stop(), channels.stop(), queue.close(), drain()])
        await Promise.allSettled([...events])
        for (const t of browser.list) {
          await t.view.webContents.session.cookies.flushStore().catch(() => {})
          browser.destroy(t)
        }
        store.close()
      } finally {
        ipcMain.removeHandler('qc')
        protocol.unhandle('qcx')
        done = true
        if (!wc.isDestroyed()) wc.close({ waitForBeforeUnload: false })
        if (!win.isDestroyed()) win.destroy()
        app.releaseSingleInstanceLock()
        app.quit()
      }
    })()
  }
  void wc
    .loadFile(path.join(__dirname, 'ui/index.html'))
    .then(() => {
      if (!shutting) win.show()
    })
    .catch(() => {
      if (shutting) return
      dialog.showErrorBox(
        '取菜篮无法启动',
        '界面资源缺失或无法读取。请重新安装取菜篮，保留原数据目录。',
      )
      win.close()
    })
}
