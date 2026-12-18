import {
  creatorVideo,
  provider,
  discover,
  isGallery,
  biliPage,
  dimensions,
  smartResource,
  type Discovery,
} from '../shared/sites'
import {
  WebContentsView,
  BaseWindow,
  Menu,
  session,
  type Session,
  type WebContents,
  type NativeImage,
} from 'electron'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { Bounds, Tab, Hit, EventMsg, Kind } from '../shared/model'
import { identify, http, address, safeName } from '../shared/rules'
import type { Source, Article } from './downloads'
type RecordTab = {
  tab: Tab
  view: WebContentsView
  hits: Map<string, Hit>
  headers: Map<string, { ref: string; ua: string }>
}
const trackers =
  /(^|\.)(doubleclick\.net|googlesyndication\.com|google-analytics\.com|googletagmanager\.com|hm\.baidu\.com|adservice\.google\.com|pos\.baidu\.com|cnzz\.com|adnxs\.com|scorecardresearch\.com)$/i
const isolated = {
  nodeIntegration: false,
  contextIsolation: true,
  sandbox: true,
  webSecurity: true,
  allowRunningInsecureContent: false,
}
function allow(u: string) {
  try {
    http(u)
    return true
  } catch {
    return false
  }
}
function get(headers: any, name: string) {
  return String(Object.entries(headers || {}).find(([k]) => k.toLowerCase() === name)?.[1] || '')
}
export class LayoutBoundsController {
  box: Bounds = { x: 0, y: 0, width: 0, height: 0, hidden: true }
  constructor(private win: BaseWindow) {}
  apply(list: RecordTab[], current: string, box = this.box) {
    this.box = box
    const [w, h] = this.win.getContentSize()
    const { x, y, width, height, hidden } = box
    const valid =
      [x, y, width, height].every(Number.isInteger) &&
      x >= 0 &&
      y >= 0 &&
      width > 0 &&
      height > 0 &&
      x + width <= w + 1 &&
      y + height <= h + 1
    for (const { tab, view } of list) {
      const visible = !!(valid && !hidden && tab.id === current && tab.url && !tab.error)
      if (visible) view.setBounds({ x, y, width, height })
      view.setVisible(visible)
    }
  }
}
export class Browser {
  list: RecordTab[] = []
  active = ''
  blocked = 0
  block = true
  sessions = new WeakSet<Session>()
  layout: LayoutBoundsController
  private script = readFileSync(path.join(__dirname, 'extract.js'), 'utf8')
  constructor(
    private win: BaseWindow,
    private changed: () => void,
    private emit: (msg: EventMsg) => void,
    private collect: (src: Source, open: boolean) => void,
    private note: (text: string, src: Source) => void,
    private clip: () => void,
    private native: (item: Electron.DownloadItem, src: Source) => boolean,
    private creator: (src: Source) => boolean,
  ) {
    this.layout = new LayoutBoundsController(win)
  }
  get current() {
    const t = this.list.find((r) => r.tab.id === this.active)
    if (!t) throw Error('没有活动标签')
    return t
  }
  get wc() {
    return this.current.view.webContents
  }
  state() {
    const entries = Array.from(this.current.hits.values())
    const hasOriginal = entries.some((h) => h.special === 'original')
    const hits = entries
      .filter((h) => !(h.kind === 'image' && hasOriginal && !h.special))
      .filter(
        (h) =>
          h.kind !== 'image' ||
          (!h.w && !h.h ? h.bytes === 0 || h.bytes >= 3000 : (!h.w || h.w >= 150) && (!h.h || h.h >= 150)),
      )
    return {
      tabs: this.list.map((t) => t.tab),
      active: this.active,
      hits: hits.sort(
        (a, b) =>
          Number(!!b.special) - Number(!!a.special) ||
          Number(!!(b.w && b.h)) - Number(!!(a.w && a.h)) ||
          b.bytes - a.bytes ||
          b.w * b.h - a.w * a.h,
      ),
      blocked: this.blocked,
      block: this.block,
    }
  }
  private received = new WeakMap<RecordTab, Set<string>>()
  private onCreatorVideo(t: RecordTab, url: string, mime: string, status: number) {
    if (![200, 206].includes(status) || !creatorVideo(t.tab.url, url, mime)) return
    if (t.view.webContents.isDestroyed() || provider(t.view.webContents.getURL()) !== 'wx') return
    const seen = this.received.get(t) || new Set<string>()
    if (seen.size < 200 && !seen.has(url) && this.creator({ ...this.source(url, t, 'video'), creator: true })) {
      seen.add(url)
      this.received.set(t, seen)
    }
  }
  private setup(s: Session) {
    if (this.sessions.has(s)) return
    this.sessions.add(s)
    s.setPermissionRequestHandler((_w, _p, cb) => cb(false))
    s.setPermissionCheckHandler(() => false)
    const byId = (id?: number) => this.list.find((t) => t.view.webContents.id === id)
    s.webRequest.onBeforeRequest((d, cb) => {
      const cancel = this.block && /^https?:/i.test(d.url) && trackers.test(new URL(d.url).hostname)
      if (cancel) {
        this.blocked++
        this.changed()
      }
      cb({ cancel })
    })
    s.webRequest.onBeforeSendHeaders((d, cb) => {
      const t = byId(d.webContentsId)
      if (t && t.headers.size < 1800)
        t.headers.set(d.url, { ref: get(d.requestHeaders, 'referer'), ua: get(d.requestHeaders, 'user-agent') })
      cb({ requestHeaders: d.requestHeaders })
    })
    s.webRequest.onHeadersReceived((d, cb) => {
      cb({})
      const t = byId(d.webContentsId)
      if (t && d.statusCode >= 200 && d.statusCode < 400) {
        this.remember(t, d.url, d.responseHeaders, '网络')
        if (d.resourceType === 'media')
          this.onCreatorVideo(t, d.url, get(d.responseHeaders, 'content-type'), d.statusCode)
      }
    })
    s.on('will-download', (e, item, wc) => {
      const t = byId(wc?.id)
      if (
        t &&
        allow(wc?.getURL()) &&
        this.native(item, { ...this.source(wc.getURL(), t), title: wc.getTitle() || t.tab.title })
      )
        return
      const pendingURL = item.getURL(),
        pendingType = item.getMimeType(),
        pendingSize = item.getTotalBytes()
      e.preventDefault()
      if (t)
        this.remember(t, pendingURL, { 'content-type': pendingType, 'content-length': pendingSize }, '下载')
      this.emit({ type: 'notice', data: '已拦截网页下载，请从雷达确认收取' })
    })
  }
  private remember(
    t: RecordTab,
    url: string,
    headers: any,
    via: string,
    dom?: { w: number; h: number; tag: string },
  ) {
    if (!allow(url) || url.length > 8192) return
    const mime = get(headers, 'content-type').split(';')[0]
    const existing = t.hits.get(url)
    const file = identify(url, mime, get(headers, 'content-disposition'))
    if (!file && !existing && (!dom || dom.tag === 'link')) return
    if (!existing && t.hits.size >= 600) return
    const w = existing?.special === 'original' ? existing.w : dom?.w || existing?.w || 0,
      h = existing?.special === 'original' ? existing.h : dom?.h || existing?.h || 0
    const bytes =
      Number(get(headers, 'content-range').split('/')[1]) ||
      Number(get(headers, 'content-length')) ||
      existing?.bytes ||
      0
    const kind =
      file?.kind ||
      existing?.kind ||
      (dom?.tag === 'audio' ? 'audio' : dom?.tag === 'video' ? 'video' : 'image')
    const course = smartResource(t.tab.url, url, t.tab.title, mime, get(headers, 'content-disposition'))
    const name =
      course?.name ||
      (existing?.special && existing.name) ||
      file?.name ||
      existing?.name ||
      safeName('网页素材_' + (t.hits.size + 1))
    const sources = new Set([...(existing?.via.split('+') || []), via])
    t.hits.set(url, {
      special: course ? 'course' : existing?.special,
      preview: existing?.preview,
      id: existing?.id || randomUUID(),
      url,
      w,
      h,
      name,
      kind,
      bytes,
      mime: mime || existing?.mime || '',
      via: Array.from(sources).join('+'),
    })
    if (t.tab.id === this.active) this.changed()
  }
  private merge(t: RecordTab, d: Discovery, via: string) {
    if (!allow(d.url) || t.hits.size >= 1000) return
    const existing = t.hits.get(d.url)
    const info = identify(d.url)
    const course = smartResource(t.tab.url, d.url, t.tab.title)
    const kind = d.tag === 'part' ? 'video' : d.tag === 'original' ? 'image' : course?.kind
    if (!kind) return
    const label =
      d.tag === 'part'
        ? d.label + '.mp4'
        : d.tag === 'course'
          ? course!.name
          : d.label + '.' + (info?.kind === 'image' ? info.ext : 'jpg')
    t.hits.set(d.url, {
      url: d.url,
      name: safeName(label),
      id: existing?.id || randomUUID(),
      special: d.tag,
      preview: d.preview || existing?.preview,
      w: d.w || existing?.w || 0,
      h: d.h || existing?.h || 0,
      kind,
      bytes: existing?.bytes || 0,
      mime: existing?.mime || '',
      via: [...new Set([...(existing?.via.split('+') || []), via])].join('+'),
    })
    if (t.tab.id === this.active) this.changed()
  }
  private async inspect(t: RecordTab) {
    const page = t.tab.url,
      wc = t.view.webContents
    if (!provider(page) || wc.isDestroyed()) return
    const part = biliPage(page)
    if (part && !t.hits.get(part)?.special)
      this.merge(
        t,
        {
          url: part,
          label: 'P' + new URL(part).searchParams.get('p') + ' · ' + t.tab.title,
          tag: 'part',
          w: 0,
          h: 0,
        },
        'B站',
      )
    const data: Discovery[] = await wc.executeJavaScriptInIsolatedWorld(1004, [
      { code: this.script + '\n;QCXExtractor.specialised()' },
    ])
    if (page === t.tab.url && !wc.isDestroyed()) for (const item of data) this.merge(t, item, 'DOM')
  }
  private monitor(t: RecordTab) {
    const dbg = t.view.webContents.debugger
    try {
      dbg.attach('1.3')
      const bodies = new Map<string, string>()
      dbg.on('message', (_, method, data) => {
        if (method === 'Network.loadingFailed') bodies.delete(data.requestId)
        if (method === 'Network.loadingFinished' && bodies.has(data.requestId)) {
          const page = bodies.get(data.requestId)!
          bodies.delete(data.requestId)
          if (data.encodedDataLength < 5000000 && page === t.tab.url)
            void dbg
              .sendCommand('Network.getResponseBody', { requestId: data.requestId })
              .then((r) => {
                if (t.tab.url !== page || t.view.webContents.isDestroyed()) return
                const raw = r.base64Encoded ? Buffer.from(r.body, 'base64').toString('utf8') : r.body
                for (const item of discover(page, raw)) this.merge(t, item, '网络')
              })
              .catch(() => {})
        }
        if (
          method === 'Network.responseReceived' &&
          data.response.status >= 200 &&
          data.response.status < 400
        ) {
          const r = data.response
          const site = provider(t.tab.url)
          if (site === 'wx' && data.type === 'Media') this.onCreatorVideo(t, r.url, r.mimeType, r.status)
          if (
            (isGallery(site) || site === 'smart' || site === 'bili') &&
            bodies.size < 100 &&
            ['XHR', 'Fetch', 'Document'].includes(data.type) &&
            /json|html|text\/plain|javascript/i.test(r.mimeType) &&
            allow(r.url)
          )
            bodies.set(data.requestId, t.tab.url)
          this.remember(t, r.url, { ...r.headers, 'content-type': r.mimeType }, 'CDP')
        }
      })
      void dbg.sendCommand('Network.enable').catch(() => {})
    } catch {
      this.emit({ type: 'notice', data: 'CDP 不可用，仍可使用网络雷达和扫描' })
    }
  }
  add(raw = '', incognito = false) {
    if (this.list.length >= 32) throw Error('最多同时打开 32 个标签')
    const url = address(raw)
    const id = randomUUID(),
      s = session.fromPartition(incognito ? 'qc-private-' + id : 'persist:qucailan-browser')
    this.setup(s)
    const view = new WebContentsView({ webPreferences: { ...isolated, session: s, navigateOnDragDrop: false } })
    const tab: Tab = {
      id,
      url,
      title: '新标签页',
      private: incognito,
      loading: false,
      back: false,
      forward: false,
      error: '',
    }
    const t: RecordTab = { tab, view, hits: new Map(), headers: new Map() }
    this.list.push(t)
    this.win.contentView.addChildView(view)
    view.setVisible(false)
    const wc = view.webContents
    this.monitor(t)
    const sync = () => {
      if (wc.isDestroyed()) return
      if (allow(wc.getURL())) tab.url = wc.getURL()
      tab.back = wc.navigationHistory.canGoBack()
      tab.forward = wc.navigationHistory.canGoForward()
      tab.loading = wc.isLoading()
      tab.title = wc.getTitle() || (tab.url ? new URL(tab.url).hostname : '新标签页')
      if (provider(tab.url) === 'smart')
        for (const hit of t.hits.values())
          if (hit.special === 'course') {
            const course = smartResource(tab.url, hit.url, tab.title, hit.mime)
            if (course) hit.name = course.name
          }
      this.changed()
    }
    const guard = (e: Electron.Event, u: string) => {
      if (!allow(u)) e.preventDefault()
    }
    wc.on('will-navigate', guard)
    wc.on('will-redirect', guard)
    wc.on('did-start-navigation', (_e, u, inPlace, main) => {
      if (!main || inPlace || !allow(u)) return
      this.received.delete(t)
      t.hits.clear()
      t.headers.clear()
      tab.error = ''
      tab.url = u
      tab.loading = true
      this.changed()
    })
    wc.on('page-title-updated', sync)
    wc.on('did-stop-loading', sync)
    wc.on('did-navigate', sync)
    wc.on('did-navigate-in-page', () => {
      sync()
      void this.inspect(t).catch(() => {})
    })
    wc.on('did-finish-load', () => {
      sync()
      void this.inspect(t).catch(() => {})
    })
    wc.on('did-fail-load', (_e, code, detail, _url, main) => {
      if (main && code !== -3) {
        tab.error = detail
        this.changed()
      }
    })
    wc.on('render-process-gone', () => {
      tab.error = '页面已停止运行'
      this.changed()
    })
    wc.setWindowOpenHandler(({ url, disposition }) => {
      if (['foreground-tab', 'background-tab'].includes(disposition) && allow(url) && this.list.length < 32)
        this.add(url, incognito)
      else this.emit({ type: 'notice', data: '已阻止弹出窗口' })
      return { action: 'deny' }
    })
    wc.on('before-input-event', (e, i) => {
      if (i.type === 'keyDown' && (i.control || i.meta) && ['l', 't', 'r'].includes(i.key.toLowerCase())) {
        e.preventDefault()
        this.emit({ type: 'key', data: i.key.toLowerCase() })
      }
    })
    wc.on('context-menu', (_, p) => {
      const menu: Electron.MenuItemConstructorOptions[] = []
      if (allow(p.linkURL)) menu.push({ label: '在新标签页打开', click: () => this.add(p.linkURL, incognito) })
      if (allow(p.srcURL) && p.mediaType === 'image') {
        for (const open of [false, true])
          menu.push({
            label: open ? '收入并预览' : '收入菜篮',
            click: () => this.collect(this.source(p.srcURL, t, 'image'), open),
          })
      }
      if (p.selectionText)
        menu.push(
          { label: '摘录为素材卡', click: () => this.note(p.selectionText, this.source(tab.url, t)) },
          { role: 'copy', label: '复制' },
        )
      if (p.isEditable) menu.push({ role: 'paste', label: '粘贴' }, { role: 'selectAll', label: '全选' })
      menu.push(
        { label: '剪藏网页正文', click: () => this.clip() },
        { label: '重新加载', click: () => wc.reload() },
      )
      Menu.buildFromTemplate(menu).popup({ window: this.win })
    })
    this.focus(id)
    if (url) this.go(url)
  }
  source(url: string, t = this.current, kind?: Kind): Source {
    const wc = t.view.webContents,
      h = t.headers.get(url)
    const ref =
      h && allow(h.ref)
        ? h.ref
        : t.tab.url && new URL(t.tab.url).origin === new URL(url).origin
          ? t.tab.url
          : ''
    return {
      session: wc.session,
      url: http(url),
      title: t.hits.get(url)?.special === 'part' ? t.hits.get(url)!.name.replace(/\.mp4$/, '') : t.tab.title,
      special: t.hits.get(url)?.special,
      ref: t.hits.get(url)?.special === 'original' ? new URL(t.tab.url).origin + '/' : ref,
      ua: h?.ua || wc.getUserAgent(),
      kind: kind || t.hits.get(url)?.kind,
      name: t.hits.get(url)?.name,
    }
  }
  site(raw: string, reuse: boolean) {
    const url = http(raw),
      site = provider(url)
    const old = this.list.find(
      (t) =>
        !t.tab.private && t.tab.url && (t.tab.url === url || (reuse && site && provider(t.tab.url) === site)),
    )
    if (old) {
      this.focus(old.tab.id)
      if (old.tab.url !== url && new URL(url).search) this.go(url)
    } else if (!this.current.tab.url && !this.current.tab.private) this.go(url)
    else this.add(url)
  }
  go(raw: string) {
    const url = address(raw)
    if (!url) return
    const { tab, view } = this.current
    tab.url = url
    tab.error = ''
    tab.loading = true
    void view.webContents.loadURL(url).catch(() => {})
    this.changed()
  }
  focus(id: string) {
    if (!this.list.some((t) => t.tab.id === id)) return
    this.active = id
    this.layout.apply(this.list, id)
    this.changed()
  }
  destroy(t: RecordTab) {
    const wc = t.view.webContents
    this.win.contentView.removeChildView(t.view)
    if (wc.debugger.isAttached()) wc.debugger.detach()
    wc.close({ waitForBeforeUnload: false })
  }
  close(id: string) {
    const index = this.list.findIndex((t) => t.tab.id === id)
    if (index < 0) return
    const [t] = this.list.splice(index, 1)
    this.destroy(t)
    if (!this.list.length) this.add()
    else this.focus(this.active === id ? this.list[Math.min(index, this.list.length - 1)].tab.id : this.active)
  }
  async clear() {
    const url = new URL(http(this.current.tab.url)),
      s = this.wc.session
    const cookies = (await s.cookies.get({})).filter((c) => {
      const d = (c.domain || '').replace(/^\./, '')
      return d && (url.hostname === d || (!c.hostOnly && url.hostname.endsWith('.' + d)))
    })
    for (const c of cookies)
      await s.cookies.remove((c.secure ? 'https:' : url.protocol) + '//' + url.hostname + c.path, c.name)
    this.wc.reload()
  }
  private evaluate(expr: string) {
    return this.wc.executeJavaScriptInIsolatedWorld(1004, [
      { code: this.script + '\n;QCXExtractor.' + expr + '()' },
    ])
  }
  private async measure(t: RecordTab) {
    const wc = t.view.webContents,
      page = t.tab.url
    const missing = Array.from(t.hits.values())
      .filter((h) => h.special === 'original' && (!h.w || !h.h))
      .slice(0, 15)
    let i = 0
    const work = async () => {
      while (i < missing.length && page === t.tab.url && !wc.isDestroyed()) {
        const hit = missing[i++]
        try {
          const response = await wc.session.fetch(http(hit.url), {
            redirect: 'error',
            credentials: 'omit',
            signal: AbortSignal.timeout(4500),
            headers: { Range: 'bytes=0-65535' },
          })
          const reader = response.body?.getReader()
          if (!reader) continue
          try {
            if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) continue
            const bytes = new Uint8Array(65536)
            let pos = 0
            while (pos < bytes.length) {
              const { done, value } = await reader.read()
              if (done) break
              const use = value.subarray(0, bytes.length - pos)
              bytes.set(use, pos)
              pos += use.length
              const size = dimensions(bytes.subarray(0, pos))
              if (size) {
                const latest = t.hits.get(hit.url)
                if (page === t.tab.url && latest) {
                  latest.w = size.w
                  latest.h = size.h
                  this.changed()
                }
                break
              }
            }
          } finally {
            await reader.cancel().catch(() => {})
          }
        } catch {
          /* Missing metadata is left unknown, never substitute thumbnail dimensions. */
        }
      }
    }
    await Promise.all(Array.from({ length: 3 }, work))
  }
  async scan() {
    const t = this.current,
      u = t.tab.url
    await this.inspect(t)
    if (u !== t.tab.url || t !== this.current) return
    void this.measure(t).catch(() => {})
    const links = await this.evaluate('scan')
    if (u !== t.tab.url) return
    for (const link of links) this.remember(t, link.url, {}, 'DOM', link)
    this.changed()
  }
  async extract(): Promise<Article> {
    return this.evaluate('clip')
  }
  async capture(full: boolean): Promise<NativeImage> {
    if (!full) return this.wc.capturePage()
    const dbg = this.wc.debugger
    const { cssContentSize: s } = await dbg.sendCommand('Page.getLayoutMetrics')
    const width = Math.ceil(s.width),
      height = Math.ceil(s.height)
    if (width * height > 40000000 || height > 30000) throw Error('网页过长，请改用区域截图')
    const { data } = await dbg.sendCommand('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width, height, scale: 1 },
    })
    const { nativeImage } = require('electron')
    return nativeImage.createFromBuffer(Buffer.from(data, 'base64'))
  }
}
