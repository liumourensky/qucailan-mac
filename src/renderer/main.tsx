import { Dish } from './Dish'
import { Studio } from './Studio'
import { Connections } from './Assistant'
import { presets, provider, searchURL, isGallery, type Shortcut } from '../shared/sites'
import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { DockviewReact, type DockviewApi, type IDockviewPanelHeaderProps } from 'dockview-react'
import 'dockview-react/dist/styles/dockview.css'
import {
  Plus,
  X,
  ArrowLeft,
  ArrowRight,
  RotateCw,
  Search,
  Globe2,
  ShieldCheck,
  Inbox,
  ShoppingBasket,
  Settings,
  Sun,
  Moon,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  BookOpen,
  GraduationCap,
  ArrowUp,
  ArrowDown,
  SlidersHorizontal,
  Images,
  Tv,
  Film,
  Camera as CameraAlt,
  MessageCircle,
  Star,
  Link2,
  Download,
  ScanLine,
  Radar,
  ScanText,
  Camera,
  Image as Photo,
  Video,
  Music,
  FileText,
  Radio,
  Trash2,
  Pause,
  Play,
  ExternalLink,
  Copy,
  FilePlus2,
  FolderPlus,
  EyeOff,
  Command,
  LoaderCircle,
  Shield,
  PanelRightClose,
  PanelRightOpen,
} from 'lucide-react'
import { Mark, Landscape, RadarArt } from './visual'
import type { Actions, Bridge, EventMsg, Group, Hit, Item, Kind, State, Tab, Engine } from '../shared/model'
import { bytes } from '../shared/rules'
import './style.css'

const bridge = window.qcx
const kinds = { image: Photo, video: Video, audio: Music, doc: FileText, stream: Radio }
const types = { image: '图片', video: '视频', audio: '音频', doc: '文档', stream: '流媒体' }
type Modal =
  | ''
  | 'studioMode'
  | 'assist'
  | 'connectionsMode'
  | 'settings'
  | 'sites'
  | 'channels'
  | 'basket'
  | 'dish'
  | 'bookmark'
  | 'group'
  | 'batch'
  | 'search'
  | 'capture'
  | 'crop'
  | 'preview'
  | 'import'
type UI = {
  s: State
  tab: Tab
  run: Bridge['call']
  show: (m: Modal) => void
  edit: (items: Item[], ai?: boolean) => void
  selected: Item[]
  peek: (item: Item) => void
  panel: (name: string) => void
  notify: (msg: string) => void
}
const Context = createContext<UI>(null!)
const useApp = () => useContext(Context)
function Icon({
  label,
  children,
  click,
  disabled,
  extra = '',
}: {
  label: string
  children: React.ReactNode
  click: () => void
  disabled?: boolean
  extra?: string
}) {
  return (
    <button
      type="button"
      className={'icon ' + extra}
      title={label}
      aria-label={label}
      onClick={click}
      disabled={disabled}
    >
      {children}
    </button>
  )
}

const siteIcons: Record<string, React.ElementType> = {
  bing: Images,
  sogou: CameraAlt,
  baidu: Photo,
  bili: Tv,
  smart: GraduationCap,
  zxxk: BookOpen,
  wx: MessageCircle,
}
function SiteList({ compact = false }: { compact?: boolean }) {
  const { s, tab, show, run } = useApp()
  return (
    <div className={compact ? 'pinned' : 'site-grid'}>
      {s.shortcuts.map((x) => {
        const I = siteIcons[x.key] || Globe2
        return (
          <button
            title={x.name}
            key={x.key}
            className={'site-link ' + (provider(tab.url) === x.key ? 'selected' : '')}
            onClick={() =>
              x.key === 'wx' ? show('channels') : run('site', { url: x.url, reuse: !!siteIcons[x.key] })
            }
          >
            <em className={'logo-' + x.key}>
              <I />
            </em>
            <span className="cut">{x.name}</span>
            {x.key === 'wx' && s.channels.enabled ? <span className="dot lit" /> : null}
          </button>
        )
      })}
      {!compact && (
        <button className="manage-site" onClick={() => show('sites')}>
          <SlidersHorizontal />
          管理入口
        </button>
      )}
    </div>
  )
}
function PictureBar() {
  const { tab, run } = useApp(),
    site = provider(tab.url)
  const [q, set] = useState(() => sessionStorage.getItem('imageSearch') || '')
  useEffect(() => {
    if (isGallery(site)) {
      const v = new URL(tab.url).searchParams
      const t = v.get('q') || v.get('query') || v.get('word')
      if (t) {
        set(t)
        sessionStorage.setItem('imageSearch', t)
      }
    }
  }, [tab.url])
  function search(key: string) {
    if (q.trim()) run('site', { url: searchURL(key, q), reuse: true })
    else run('site', { url: presets.find((x) => x.key === key)!.url, reuse: true })
  }
  return (
    <form
      className="picturebar"
      onSubmit={(e) => {
        e.preventDefault()
        search(isGallery(site) ? site : 'bing')
      }}
    >
      <Images />
      <input
        aria-label="三站搜图"
        placeholder="搜原图，如「光的折射实验」"
        value={q}
        onChange={(e) => {
          set(e.target.value)
          sessionStorage.setItem('imageSearch', e.target.value)
        }}
      />
      {presets.slice(0, 3).map((p) => (
        <button
          type="button"
          key={p.key}
          className={site === p.key ? 'chosen' : ''}
          onClick={() => search(p.key)}
        >
          {p.name.slice(0, 2)}
        </button>
      ))}
    </form>
  )
}
function ManageSites() {
  const { s, run, show } = useApp()
  const [list, change] = useState<Shortcut[]>(s.shortcuts),
    [name, set] = useState(''),
    [url, link] = useState('')
  function move(i: number, d: number) {
    const arr = list.slice()
    arr.splice(i + d, 0, ...arr.splice(i, 1))
    change(arr)
  }
  return (
    <>
      <div className="scroll">
        {list.map((x, i) => (
          <div key={x.key} className="entry">
            <b className="cut">{x.name}</b>
            <i />
            <Icon label="上移" disabled={!i} click={() => move(i, -1)}>
              <ArrowUp />
            </Icon>
            <Icon label="下移" disabled={i === list.length - 1} click={() => move(i, 1)}>
              <ArrowDown />
            </Icon>
            <Icon label="移除入口" click={() => change(list.filter((_, j) => j !== i))}>
              <Trash2 />
            </Icon>
          </div>
        ))}
      </div>
      <div className="newsite">
        <input className="field" placeholder="站点名称" value={name} onChange={(e) => set(e.target.value)} />
        <input className="field" placeholder="https://" value={url} onChange={(e) => link(e.target.value)} />
        <button
          disabled={!name.trim() || !/^https?:\/\//.test(url)}
          onClick={() => {
            change([...list, { name, url, key: crypto.randomUUID() }])
            set('')
            link('')
          }}
        >
          <Plus />
          加入
        </button>
      </div>
      <div className="dialogfoot">
        <button onClick={() => change(presets)}>恢复七个默认入口</button>
        <i />
        <button
          className="primary"
          onClick={async () => {
            if ((await run('settings', { shortcuts: list })) !== false) show('')
          }}
        >
          保存
        </button>
      </div>
    </>
  )
}
function Channels() {
  const { s, run, show } = useApp()
  const [consent, set] = useState(false)
  return (
    <>
      <div className="wxInfo">
        <MessageCircle />
        <div>
          <b>{s.channels.enabled ? '正在接收授权视频' : '本地捕获已关闭'}</b>
          <small>本次目录导入 {s.channels.count} 条</small>
        </div>
      </div>
      <p>
        先开启接收，再将本人或已获授权的视频导出到「视频号_授权导入」。程序会检查新增 MP4、MOV、M4V 和
        WebM，复制到菜篮子。也可从创作者后台使用官方下载。
      </p>
      <p>
        开启期间也会接收创作者后台播放的普通视频直链和官方下载。不会读取微信聊天、拦截客户端流量、解密受保护内容或修改系统代理。关闭软件后自动停止。
      </p>
      <div className="flex gap-2">
        <button
          className="outline"
          onClick={() => {
            run('site', { url: presets[6].url, reuse: true })
            show('')
          }}
        >
          <ExternalLink />
          创作者后台
        </button>
        <button className="outline" onClick={() => run('channels', 'folder')}>
          <FolderOpen />
          打开导入目录
        </button>
      </div>
      {!s.channels.enabled && (
        <label className="tick">
          <input type="checkbox" checked={consent} onChange={(e) => set(e.target.checked)} />
          我已获授权，同意接收后台播放、官方下载和目录新增视频
        </label>
      )}
      <div className="dialogfoot">
        <i />
        <button
          className="primary"
          disabled={!consent && !s.channels.enabled}
          onClick={() => run('channels', s.channels.enabled ? 'stop' : 'start')}
        >
          {s.channels.enabled ? '停止捕获' : '开启视频号捕获'}
        </button>
      </div>
    </>
  )
}
function MediaSettings() {
  const { s, run } = useApp()
  return (
    <div className="mediaopt">
      <b>B 站分 P 下载</b>
      <select
        aria-label="最高画质"
        value={s.media.quality}
        onChange={(e) => run('settings', { media: { ...s.media, quality: +e.target.value } })}
      >
        {[0, 2160, 1440, 1080, 720, 480, 360].map((q) => (
          <option key={q} value={q}>
            {q ? q + 'p 以内' : '最佳可用'}
          </option>
        ))}
      </select>
      {(['cover', 'subs'] as const).map((k) => (
        <label key={k} className="tick">
          <input
            type="checkbox"
            checked={s.media[k]}
            onChange={(e) => run('settings', { media: { ...s.media, [k]: e.target.checked } })}
          />
          {k === 'cover' ? '封面' : '可用字幕'}
        </label>
      ))}
    </div>
  )
}
function Unzip() {
  const { s, run } = useApp()
  return (
    <label className="tick unzip">
      <input
        type="checkbox"
        checked={s.unzip}
        onChange={(e) => run('settings', { unzip: e.target.checked })}
      />
      学科网 ZIP 自动提取教学文档
    </label>
  )
}
function Sidebar() {
  const { s, tab, run, show } = useApp(),
    [fold, setFold] = useState<number[]>([])
  const save = (groups: Group[]) => run('settings', { groups })
  return (
    <aside className="rail flex flex-col">
      <div className="brand">
        <Mark />
        <div>
          <b>取菜篮</b>
          <small>QUCAILAN</small>
        </div>
      </div>
      <div className="rail-actions">
        <button className="basket" onClick={() => show('basket')}>
          <ShoppingBasket />
          菜篮子 <strong key={s.items.length}>{s.items.length}</strong>
        </button>
        <button onClick={() => show('import')}>
          <FilePlus2 />
          导入本地素材
        </button>
      </div>
      <div className="rail-scroll">
        <div className="subhead">
          教学常用站
          <i />
          <Icon label="管理常用站" click={() => show('sites')}>
            <SlidersHorizontal />
          </Icon>
        </div>
        <SiteList compact />
        <div className="subhead">
          标签页 <small>{s.tabs.length}</small>
          <i />
          <Icon label="新建无痕标签" click={() => run('new', { private: true })}>
            <EyeOff />
          </Icon>
          <Icon label="新建标签 ⌘T" click={() => run('new', {})}>
            <Plus />
          </Icon>
        </div>
        <div className="tabs">
          {s.tabs.map((t) => (
            <div key={t.id} className={'row ' + (t.id === tab.id ? 'current' : '')}>
              <button
                title={t.title}
                aria-current={t.id === tab.id ? 'page' : undefined}
                onClick={() => run('focus', t.id)}
              >
                {t.loading ? <LoaderCircle className="spin" /> : t.private ? <EyeOff /> : <Globe2 />}
                <span className="cut">
                  {t.private ? '无痕 · ' : ''}
                  {t.title}
                </span>
              </button>
              <Icon label="关闭标签" click={() => run('close', t.id)}>
                <X />
              </Icon>
            </div>
          ))}
        </div>
        <button className="minor" onClick={() => run('new', {})}>
          <Plus />
          新建标签页 <kbd>Ctrl T</kbd>
        </button>
        <div className="subhead">
          教学书签
          <i />
          <Icon label="新建书签分组" click={() => show('group')}>
            <FolderPlus />
          </Icon>
        </div>
        {s.groups.map((g, i) => (
          <div className="bookmark" key={i}>
            <div className="row">
              <button
                aria-expanded={fold.includes(i)}
                onClick={() => setFold(fold.includes(i) ? fold.filter((v) => v !== i) : [...fold, i])}
              >
                <Folder />
                <span className="cut">{g.name}</span>
                {fold.includes(i) ? <ChevronUpSmall /> : <ChevronRight />}
              </button>
              <Icon
                extra="quiet"
                label="删除分组"
                click={() => {
                  if (!g.sites.length || confirm('删除此分组及其中的书签？'))
                    save(s.groups.filter((_, j) => i !== j))
                }}
              >
                <Trash2 />
              </Icon>
            </div>
            {fold.includes(i) &&
              (g.sites.length ? (
                g.sites.map((v, j) => (
                  <div className="row nested" key={j}>
                    <button onClick={() => run('new', { url: v.url })} title={v.url}>
                      <span className="cut">{v.name}</span>
                    </button>
                    <Icon
                      label="删除书签"
                      click={() =>
                        save(
                          s.groups.map((f, k) =>
                            k === i ? { ...f, sites: f.sites.filter((_, x) => x !== j) } : f,
                          ),
                        )
                      }
                    >
                      <X />
                    </Icon>
                  </div>
                ))
              ) : (
                <button className="muted nested" disabled={!tab.url} onClick={() => show('bookmark')}>
                  {tab.url ? '收藏当前页' : '暂无书签'}
                </button>
              ))}
          </div>
        ))}
      </div>
      <div className="foot">
        <button onClick={() => show('settings')}>
          <Settings />
          设置
        </button>
        <i />
        <Icon label={s.dark ? '浅色模式' : '深色模式'} click={() => run('settings', { dark: !s.dark })}>
          {s.dark ? <Sun /> : <Moon />}
        </Icon>
      </div>
    </aside>
  )
}
const ChevronUpSmall = ChevronDown
function Address({ hero = false }: { hero?: boolean }) {
  const { tab, run } = useApp()
  const [q, setQ] = useState('')
  useEffect(() => setQ(hero ? '' : tab.url), [tab.id, tab.url, hero])
  return (
    <form
      className={hero ? 'searchbox' : 'address'}
      onSubmit={(e) => {
        e.preventDefault()
        if (q.trim()) run('go', q)
      }}
    >
      {hero || !tab.url ? <Search /> : <ShieldCheck />}
      <input
        aria-label={hero ? '搜索教学资源' : '地址栏'}
        spellCheck={false}
        id={hero ? 'search' : 'address'}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={hero ? '搜索教学资源，或输入网址' : '输入网址或搜索关键词'}
        onFocus={(e) => e.target.select()}
      />
      {hero ? (
        <button className="primary" aria-label="搜索">
          <ArrowRight />
        </button>
      ) : (
        <kbd>Ctrl L</kbd>
      )}
    </form>
  )
}
function Home() {
  const { s, show, run, peek } = useApp()
  return (
    <div className="home">
      <div className="homebody">
        <div className="hero">
          <Landscape />
          <div className="slogan">
            <div>取菜篮 · 教学素材采集</div>
            <h1>今天想找什么素材？</h1>
          </div>
          <Address hero />
        </div>
        <div className="sect">
          <h2>教学常用站</h2>
          <i />
          <small className="guide">输入关键词，选图库搜原图</small>
        </div>
        <PictureBar />
        <SiteList />
        <div className="sect">
          <h2>最近入篮</h2>
          <i />
          <button className="muted" onClick={() => show('basket')}>
            查看菜篮子
            <ChevronRight />
          </button>
        </div>
        {s.items.length ? (
          <div className="recent">
            {s.items.slice(0, 4).map((it) => (
              <button key={it.id} onClick={() => peek(it)}>
                <Thumb item={it} />
                <span className="cut" title={it.name}>
                  {it.name}
                </span>
                <small>{bytes(it.bytes)}</small>
              </button>
            ))}
          </div>
        ) : (
          <button className="import-hint" onClick={() => show('import')}>
            <Inbox />
            <div>
              <b>将本地素材拖到这里</b>
              <small>支持图片、音视频、文档和文件夹</small>
            </div>
            <span>选择文件</span>
          </button>
        )}
      </div>
    </div>
  )
}
function Thumb({ item }: { item: Hit | Item }) {
  const { tab, run } = useApp()
  const Icon = kinds[item.kind]
  const [error, fail] = useState(false)
  const url = 'sha256' in item ? 'qcx://local/' + item.id : 'qcx://thumb/' + tab.id + '/' + item.id
  return (
    <em className={'thumb ' + item.kind}>
      {item.kind === 'image' && !error ? (
        <img
          loading="lazy"
          alt=""
          src={url}
          onLoad={(e) => {
            if (!('sha256' in item) && !item.preview && (!item.w || !item.h))
              run('dimensions', {
                id: item.id,
                w: e.currentTarget.naturalWidth,
                h: e.currentTarget.naturalHeight,
              })
          }}
          onError={() => fail(true)}
        />
      ) : (
        <Icon />
      )}
    </em>
  )
}
function RadarPanel() {
  const { s, tab, run, panel } = useApp()
  const [filter, select] = useState('all'),
    [ids, set] = useState<string[]>([]),
    [sort, order] = useState(false)
  useEffect(() => {
    set([])
    select('all')
  }, [tab.id, tab.url])
  const site = provider(tab.url)
  const original = s.hits.filter((h) => h.special === 'original').length,
    parts = s.hits.filter((h) => h.special === 'part').length
  const list = s.hits.filter(
    (h) => (filter === 'all' || h.kind === filter) && (!parts || filter !== 'all' || h.special === 'part'),
  )
  if (sort) list.sort((a, b) => b.w * b.h - a.w * a.h)
  const selected = s.hits.filter((h) => ids.includes(h.id)),
    all = list.every((h) => ids.includes(h.id))
  function send(rows: string[]) {
    run('download', rows)
    set([])
    panel('queue')
  }
  return (
    <div className="dockpane">
      <div className="docktop">
        <span className={'dot ' + (tab.url ? 'lit' : '')} />
        {original
          ? '原图 · ' + original
          : parts
            ? '分 P · ' + parts
            : site === 'smart'
              ? '课程资源'
              : tab.url
                ? '监听中'
                : '等待网页'}
        <i />
        <button className="outline" disabled={!tab.url} onClick={() => run('scan')}>
          <ScanLine />
          深度扫描
        </button>
      </div>
      {site === 'bili' && <MediaSettings />}
      {site === 'zxxk' && <Unzip />}
      <div className="filters">
        {['all', 'video', 'audio', 'image', 'doc', 'stream'].map((k) => (
          <button
            className={filter === k ? 'active' : ''}
            aria-pressed={filter === k}
            key={k}
            onClick={() => select(k)}
          >
            {k === 'all' ? '全部' : types[k as Kind]}
          </button>
        ))}
      </div>
      {list.length ? (
        <>
          <div className="selectline">
            <label>
              <input type="checkbox" checked={all} onChange={() => set(all ? [] : list.map((h) => h.id))} />
              全选 · {list.length}
            </label>
            <i />
            <button onClick={() => order(!sort)}>{sort ? '按尺寸' : '按大小'} ↓</button>
          </div>
          <div className={'results ' + (original ? 'originals' : filter === 'image' ? 'gallery' : '')}>
            {list.map((h) => (
              <label className="hit" key={h.id} title={h.name + '\n' + new URL(h.url).host + ' · ' + h.via}>
                <input
                  type="checkbox"
                  checked={ids.includes(h.id)}
                  onChange={() => set(ids.includes(h.id) ? ids.filter((i) => i !== h.id) : [...ids, h.id])}
                />
                <Thumb item={h} />
                <div className="min-w-0 flex-1">
                  <b className="cut">{h.name}</b>
                  <small className="cut">
                    {h.w && h.h ? h.w + '×' + h.h + ' · ' : h.special === 'original' ? '尺寸未知 · ' : ''}
                    {h.special === 'original'
                      ? '原图'
                      : h.special === 'part'
                        ? 'MP4'
                        : h.special === 'course'
                          ? '智慧教育'
                          : bytes(h.bytes)}{' '}
                    · {h.via}
                  </small>
                  {h.special === 'original' && (
                    <button
                      className="source-link"
                      type="button"
                      title={'点击复制原图链接 · ' + h.url}
                      onClick={(e) => {
                        e.preventDefault()
                        run('copy', h.url)
                      }}
                    >
                      <span className="cut">{h.url}</span>
                      <Copy />
                    </button>
                  )}
                </div>
                <Icon label="下载此资源" click={() => send([h.id])}>
                  <Download />
                </Icon>
              </label>
            ))}
          </div>
        </>
      ) : (
        <div className="empty">
          <RadarArt />
          <h3>{filter !== 'all' ? '暂无此类资源' : tab.url ? '正在等待资源' : '雷达已就绪'}</h3>
          <p>
            {tab.url
              ? '播放音视频或点击深度扫描，查找页面上的可用素材。'
              : '打开网页后，视频、音频、图片和文档会自动出现在这里。'}
          </p>
        </div>
      )}
      <div className="dockbottom">
        <button
          className="primary"
          disabled={!selected.length}
          onClick={() => send(selected.map((h) => h.id))}
        >
          <Download />
          收进菜篮{selected.length ? ' · ' + selected.length : ''}
        </button>
      </div>
    </div>
  )
}
function QueuePanel() {
  const { s, run, show } = useApp()
  return (
    <div className="dockpane">
      <div className="docktop">
        {s.jobs.filter((j) => j.state === '下载中').length} 项下载中
        <i />
        <button className="outline" onClick={() => show('batch')}>
          <Plus />
          批量下载
        </button>
      </div>
      {!s.jobs.length ? (
        <div className="empty">
          <Download />
          <h3>还没有下载任务</h3>
          <p>从雷达收取资源，或粘贴多条链接开始下载。</p>
        </div>
      ) : (
        <div className="results">
          {s.jobs.map((j) => {
            const control = (action: Actions['job']['action']) => run('job', { id: j.id, action })
            const busy = ['下载中', '等待'].includes(j.state)
            return (
              <div className="job" key={j.id}>
                <b className="cut">{j.name}</b>
                <div className="flex items-center gap-2">
                  <small>{j.engine === 'direct' ? '直连' : j.engine}</small>
                  <small className={j.state === '失败' ? 'red' : ''}>{j.state}</small>
                  <i />
                  {busy ? (
                    <Icon label="暂停" click={() => control('pause')}>
                      <Pause />
                    </Icon>
                  ) : ['暂停', '失败'].includes(j.state) ? (
                    <Icon label="继续或重试" click={() => control('retry')}>
                      <Play />
                    </Icon>
                  ) : null}
                  <Icon
                    label={busy || j.state === '暂停' ? '取消' : '清除记录'}
                    click={() => control(busy || j.state === '暂停' ? 'cancel' : 'clear')}
                  >
                    <X />
                  </Icon>
                </div>
                {busy && <progress max={j.total || 1} value={j.total ? j.done : undefined} />}
                {j.error && <p className="red">{j.error}</p>}
              </div>
            )
          })}
        </div>
      )}
      <div className="dockbottom">
        <button className="outline" onClick={() => show('basket')}>
          <ShoppingBasket />
          查看菜篮子 · {s.items.length}
        </button>
      </div>
    </div>
  )
}
const panels = { radar: RadarPanel, queue: QueuePanel }
function DockTab({ api }: IDockviewPanelHeaderProps) {
  const { s } = useApp()
  const radar = api.id === 'radar',
    n = radar ? s.hits.length : s.jobs.filter((j) => j.state === '下载中' || j.state === '等待').length
  return (
    <div
      className="docktitle"
      role="button"
      aria-label={radar ? '资源雷达' : '下载队列'}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          api.setActive()
        }
      }}
    >
      {radar ? <Radar /> : <Download />}
      {radar ? '资源雷达' : '下载队列'}
      {!!n && <strong>{n}</strong>}
    </div>
  )
}
function Basket({ sending, send }: { sending: boolean; send: (visible: boolean) => void }) {
  const { s, peek, run, show, edit } = useApp()
  const [q, query] = useState(''),
    [ids, set] = useState<string[]>([])
  if (sending) return <Dish items={s.items} initial={ids} back={() => send(false)} />
  const filtered = s.items.filter((f) =>
    (f.name + f.title + f.source).toLowerCase().includes(q.toLowerCase()),
  )
  return (
    <>
      <div className="filterbar">
        <input
          autoFocus
          className="field"
          placeholder="按名称或来源搜索"
          value={q}
          onChange={(e) => query(e.target.value)}
        />
        <button className="outline" onClick={() => show('import')}>
          <Plus />
          导入
        </button>
      </div>
      <div className="scroll">
        {filtered.map((it) => (
          <div key={it.id} className="entry">
            <input
              type="checkbox"
              aria-label={'选择 ' + it.name}
              checked={ids.includes(it.id)}
              onChange={() => set(ids.includes(it.id) ? ids.filter((id) => id !== it.id) : [...ids, it.id])}
            />
            <button
              className="item"
              onClick={() => peek(it)}
              onKeyDown={(e) => {
                if (e.code === 'Space') {
                  e.preventDefault()
                  peek(it)
                }
              }}
            >
              <Thumb item={it} />
              <div className="min-w-0">
                <b className="cut">{it.name}</b>
                <small className="cut">
                  {bytes(it.bytes)} · {it.source || '本地导入'}
                </small>
              </div>
            </button>
            {it.parent && <small>成品</small>}
            <button className="outline" onClick={() => edit([it])}>
              轻编辑
            </button>
            <Icon label="定位原件" click={() => run('reveal', it.id)}>
              <FolderOpen />
            </Icon>
          </div>
        ))}
        {!filtered.length && (
          <div className="empty">
            <ShoppingBasket />
            <h3>{q ? '没有匹配的素材' : '菜篮子还是空的'}</h3>
            <p>{q ? '换个关键词，或清空搜索查看全部素材。' : '在网页里剪藏正文、截图，或从本地导入文件。'}</p>
            {q && (
              <button className="outline" onClick={() => query('')}>
                清空搜索
              </button>
            )}
          </div>
        )}
      </div>
      <div className="dialogfoot">
        <button
          disabled={!filtered.length && !ids.length}
          onClick={() => set(ids.length ? [] : filtered.map((f) => f.id))}
        >
          {ids.length ? '取消选择' : '全选'}
        </button>
        <small>
          {q ? '匹配 ' + filtered.length + ' / ' + s.items.length : '共 ' + s.items.length + ' 项'}
          {ids.length > 0 && ' · 已选 ' + ids.length}
        </small>
        <i />
        <button
          className="outline"
          disabled={!ids.length}
          onClick={() =>
            edit(
              s.items.filter((x) => ids.includes(x.id)),
              true,
            )
          }
        >
          整理所选
        </button>
        <button className="outline" disabled={!ids.length} onClick={() => run('export', ids)}>
          另存所选 · {ids.length}
        </button>
        <button className="primary" onClick={() => send(true)}>
          一键送菜
        </button>
      </div>
    </>
  )
}
function Preview({ item }: { item: Item }) {
  const { run, show, edit } = useApp(),
    [body, text] = useState('')
  const src = 'qcx://local/' + item.id
  useEffect(() => {
    if (item.kind === 'doc') run('text', item.id).then((t) => text(t || ''))
  }, [item.id])
  return (
    <>
      <h3 className="cut" title={item.name}>
        {item.name}
      </h3>
      <div className="preview">
        {item.kind === 'image' ? (
          <img src={src} />
        ) : item.kind === 'video' ? (
          <video controls src={src} />
        ) : item.kind === 'audio' ? (
          <audio controls src={src} />
        ) : body ? (
          <article>
            {body.split(/(!\[[^\]]*\]\(images\/img-\d+\.[a-z]+\))/gi).map((section, i) => {
              const img = section.match(/^!\[[^\]]*\]\(images\/(img-\d+\.[a-z]+)\)$/i)
              return img ? <img key={i} src={src + '/' + img[1]} /> : <span key={i}>{section}</span>
            })}
          </article>
        ) : (
          <div className="empty">
            <FileText />
            <p>使用本机应用打开此文档</p>
          </div>
        )}
      </div>
      <small className="cut">
        {bytes(item.bytes)} · {item.source || '本地导入'}
      </small>
      <div className="dialogfoot">
        <button onClick={() => show('basket')}>
          <ShoppingBasket />
          菜篮子
        </button>
        <i />
        {body && (
          <Icon label="复制原文" click={() => run('copy', body)}>
            <Copy />
          </Icon>
        )}
        <button className="outline" onClick={() => edit([item])}>
          轻编辑
        </button>
        <button onClick={() => run('reveal', item.id)}>
          <Folder />
          定位
        </button>
        <button onClick={() => run('open', item.id)}>
          <ExternalLink />
          打开
        </button>
        <button className="primary" onClick={() => run('export', [item.id])}>
          另存为
        </button>
      </div>
    </>
  )
}
function Region({ image }: { image: string }) {
  const { run } = useApp()
  const [start, from] = useState<number[]>(),
    [box, rect] = useState<Actions['crop']>()
  const pos = (e: React.PointerEvent) => {
    const b = e.currentTarget.getBoundingClientRect()
    return [
      Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)),
      Math.min(1, Math.max(0, (e.clientY - b.top) / b.height)),
    ]
  }
  return (
    <>
      <div
        className="crop"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          from(pos(e))
          rect(undefined)
        }}
        onPointerMove={(e) => {
          if (start) {
            const [x, y] = pos(e)
            rect({
              x: Math.min(start[0], x),
              y: Math.min(start[1], y),
              width: Math.abs(start[0] - x),
              height: Math.abs(start[1] - y),
            })
          }
        }}
        onPointerUp={() => from(undefined)}
      >
        <img src={image} draggable={false} />
        {box && (
          <div
            style={{
              left: box.x * 100 + '%',
              top: box.y * 100 + '%',
              width: box.width * 100 + '%',
              height: box.height * 100 + '%',
            }}
          />
        )}
      </div>
      <div className="dialogfoot">
        <small>拖动鼠标框选需要保留的区域</small>
        <i />
        <button className="primary" disabled={!box || !!start} onClick={() => box && run('crop', box)}>
          保存选区
        </button>
      </div>
    </>
  )
}
const fair =
  '仅采集你有权使用的内容。请保留出处，遵守网站条款、著作权及个人信息保护要求。请勿绕过付费或数字版权保护。'
function Dialog({ mode, item, image, note }: { note: string; mode: Modal; item?: Item; image: string }) {
  const { s, tab, run, show, peek, panel, notify, edit, selected } = useApp()
  const [name, set] = useState(mode === 'bookmark' && tab.url ? tab.title : ''),
    [url, link] = useState(tab.url),
    [idx, pick] = useState(0),
    [route, choose] = useState<Engine | 'auto'>('auto')
  // Inert keeps the workbench out of the tab order. Wrap both directions in the active panel.
  const dialog = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const panel = dialog.current!
    if (!panel.contains(document.activeElement)) panel.focus({ preventScroll: true })
  }, [])
  function trap(e: React.KeyboardEvent<HTMLElement>) {
    if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return
    const panel = e.currentTarget
    const stops = Array.from(
      panel.querySelectorAll<HTMLElement>(
        'button, input, textarea, select, audio[controls], video[controls], [tabindex]',
      ),
    ).filter(
      (x) =>
        x.tabIndex >= 0 &&
        !x.matches(':disabled') &&
        !x.closest('[hidden],[inert]') &&
        x.checkVisibility({ visibilityProperty: true }),
    )
    const index = stops.indexOf(document.activeElement as HTMLElement)
    if (index < 0 || (e.shiftKey ? index === 0 : index === stops.length - 1)) {
      e.preventDefault()
      ;(e.shiftKey ? stops.at(-1) : stops[0])?.focus()
    }
  }
  const close = () => {
    if (mode === 'crop') run('discard')
    show('')
  }
  const [sending, send] = useState(false)
  const heads = {
    studioMode: '择菜台 · 轻编辑',
    assist: '教学整理',
    connectionsMode: 'AI 与 WorkBuddy',
    sites: '管理教学常用站',
    channels: '微信视频号采集',
    settings: '工作台设置',
    basket: sending ? '送菜工作台' : '菜篮子',
    dish: '送菜工作台',
    bookmark: '添加教学书签',
    group: '新建书签分组',
    batch: '批量下载',
    search: '搜索与命令',
    capture: '网页截图',
    preview: '素材预览',
    import: '导入素材',
    crop: '区域截图',
    '': '',
  }
  const save = async () => {
    if (mode === 'batch') {
      if (
        (await run('batch', {
          urls: name
            .split('\n')
            .map((v) => v.trim())
            .filter(Boolean),
          mode: route,
        })) !== false
      ) {
        panel('queue')
        close()
      }
    } else {
      const groups =
        mode === 'group'
          ? [...s.groups, { name, sites: [] }]
          : s.groups.map((g, i) => (i === idx ? { ...g, sites: [...g.sites, { name, url }] } : g))
      if ((await run('settings', { groups })) !== false) close()
    }
  }
  const commands: [string, Modal][] = [
    ['打开菜篮子', 'basket'],
    ['批量下载', 'batch'],
    ['导入本地素材', 'import'],
    ['工作台设置', 'settings'],
  ]
  return (
    <div
      className="shade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !['studioMode', 'assist'].includes(mode)) close()
      }}
    >
      <section
        ref={dialog}
        onKeyDown={trap}
        tabIndex={-1}
        role="dialog"
        aria-label={heads[mode]}
        aria-modal="true"
        className={'dialog ' + mode}
      >
        <div className="dialoghead">
          {mode === 'basket' ? (
            <ShoppingBasket />
          ) : mode === 'settings' ? (
            <Settings />
          ) : mode === 'connectionsMode' ? (
            <Shield />
          ) : mode === 'sites' ? (
            <SlidersHorizontal />
          ) : null}
          <h2>{heads[mode]}</h2>
          <i />
          {note && (
            <div className="dialogNotice" role="status">
              {note}
            </div>
          )}
          <Icon label="关闭弹窗" click={close}>
            <X />
          </Icon>
        </div>
        {mode === 'connectionsMode' && <Connections items={s.items} delivery={() => show('dish')} />}
        {(mode === 'studioMode' || mode === 'assist') && selected.length > 0 && (
          <Studio
            key={selected[0].id}
            items={s.items}
            selected={selected}
            mode={mode}
            back={() => show('basket')}
            notify={notify}
            open={(v) => edit([v])}
          />
        )}
        {mode === 'sites' && <ManageSites />}
        {mode === 'channels' && <Channels />}
        {mode === 'settings' && (
          <div className="scroll">
            <button className="setting" onClick={() => show('connectionsMode')}>
              <Shield />
              DeepSeek 与 WorkBuddy MCP
            </button>
            <button className="setting" onClick={() => run('settings', { dark: !s.dark })}>
              <Moon />
              深色模式
              <i />
              {s.dark ? '已开启' : '已关闭'}
            </button>
            <button className="setting" onClick={() => run('settings', { block: !s.block })}>
              <Shield />
              拦截常见广告和跟踪器
              <i />
              {s.block ? '已拦截 ' + s.block + ' 次' : '已关闭'}
            </button>
            <button
              className="setting"
              disabled={!tab.url}
              onClick={() => {
                run('clear')
                close()
              }}
            >
              <Trash2 />
              清除当前站点 Cookie
            </button>
            <button className="setting" onClick={() => run('basket')}>
              <FolderOpen />
              打开原件目录
            </button>
            <Unzip />
            <MediaSettings />
            <div className="info">
              <b>下载工具</b>
              <p>
                授权直链与明文 HLS · 内置
                <br />
                FFmpeg / FFprobe　{s.tools.external ? '已安装' : '工具不完整'}
              </p>
              <b>教学合理使用</b>
              <p>{fair}</p>
              <p>无痕标签单独隔离。主动保存的文件和来源将保留在本地菜篮子。</p>
            </div>
          </div>
        )}
        {mode === 'basket' && <Basket sending={sending} send={send} />}
        {mode === 'dish' && <Dish items={s.items} initial={[]} back={() => show('basket')} />}
        {mode === 'preview' && item && <Preview item={item} />}
        {mode === 'crop' && <Region image={image} />}
        {mode === 'capture' && (
          <>
            {(['view', 'area', 'full'] as const).map((v, i) => (
              <button
                key={v}
                className="setting"
                onClick={() => {
                  close()
                  run('capture', v)
                }}
              >
                <Camera />
                {['截取当前视口', '框选网页区域', '截取整页长图'][i]}
              </button>
            ))}
          </>
        )}
        {mode === 'import' && (
          <>
            {(['files', 'dir'] as const).map((v, i) => (
              <button
                key={v}
                className="setting"
                onClick={() => {
                  run('import', v)
                  close()
                }}
              >
                {i ? <FolderPlus /> : <FilePlus2 />}
                {i ? '选择整个文件夹' : '选择一个或多个文件'}
              </button>
            ))}
            <p>复制到独立的原件目录，源文件保持原样。单次最多处理 1000 个受支持的文件。</p>
          </>
        )}
        {mode === 'search' && (
          <>
            <input
              autoFocus
              className="field"
              placeholder="查找素材、网页或命令"
              value={name}
              onChange={(e) => set(e.target.value)}
            />
            <div className="scroll">
              {commands
                .filter(([t]) => t.includes(name))
                .map(([t, m]) => (
                  <button className="setting" key={m} onClick={() => show(m)}>
                    <Command />
                    {t}
                  </button>
                ))}
              {s.tabs
                .filter((t) => t.title.includes(name))
                .map((t) => (
                  <button
                    className="setting"
                    key={t.id}
                    onClick={() => {
                      run('focus', t.id)
                      close()
                    }}
                  >
                    <Globe2 />
                    <span className="cut">{t.title}</span>
                  </button>
                ))}
              {s.items
                .filter((t) => (t.name + t.source + t.title).toLowerCase().includes(name.toLowerCase()))
                .map((t) => (
                  <button className="setting" key={t.id} onClick={() => peek(t)}>
                    <Thumb item={t} />
                    <span className="cut">{t.name}</span>
                  </button>
                ))}
            </div>
          </>
        )}
        {mode === 'batch' && (
          <>
            <textarea
              className="field"
              autoFocus
              rows={6}
              value={name}
              onChange={(e) => set(e.target.value)}
              placeholder="每行粘贴一个 HTTP 或 HTTPS 链接"
            />
            <select className="field" value={route} onChange={(e) => choose(e.target.value as Engine)}>
              <option value="auto">自动识别下载方式</option>
              <option value="direct">文件直链</option>
              <option value="N_m3u8DL-RE">明文 HLS · M3U8</option>
            </select>
            <p>仅用于授权公开资源。登录下载会按网址读取对应站点的会话，仅供本次任务使用。</p>
          </>
        )}
        {(mode === 'group' || mode === 'bookmark') && (
          <>
            <input
              autoFocus
              className="field"
              placeholder="名称"
              value={name}
              onChange={(e) => set(e.target.value)}
            />
            {mode === 'bookmark' && (
              <>
                <input
                  className="field"
                  value={url}
                  placeholder="https://"
                  onChange={(e) => link(e.target.value)}
                />
                {s.groups.length ? (
                  <select className="field" value={idx} onChange={(e) => pick(+e.target.value)}>
                    {s.groups.map((g, i) => (
                      <option key={i} value={i}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <button onClick={() => show('group')}>先创建分组</button>
                )}
              </>
            )}
          </>
        )}
        {['batch', 'bookmark', 'group'].includes(mode) && (
          <div className="dialogfoot">
            <i />
            <button onClick={close}>取消</button>
            <button
              className="primary"
              disabled={!name.trim() || (mode === 'bookmark' && (!url || !s.groups.length))}
              onClick={save}
            >
              {mode === 'batch' ? '开始下载' : '保存'}
            </button>
          </div>
        )}
      </section>
    </div>
  )
}
function App() {
  const [selected, selectItems] = useState<Item[]>([])
  const edit = (items: Item[], ai = false) => {
    selectItems(items)
    show(ai ? 'assist' : 'studioMode')
  }
  const [s, state] = useState<State>(),
    [modal, show] = useState<Modal>(''),
    [item, pick] = useState<Item>(),
    [shot, save] = useState(''),
    [note, say] = useState(''),
    [right, open] = useState(true)
  const timer = useRef<number>(0),
    dock = useRef<DockviewApi | null>(null),
    view = useRef<HTMLDivElement>(null)
  function notify(msg: string) {
    say(msg)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => say(''), 3500)
  }
  const run: Bridge['call'] = async (key, ...args) => {
    try {
      const value = await bridge.call(key, ...args)
      if (value?.error) {
        notify(value.error)
        return false
      }
      return value
    } catch {
      notify('操作失败，请重试')
      return false
    }
  }
  const peek = (it: Item) => {
    pick(it)
    show('preview')
  }
  const panel = (name: string) => {
    open(true)
    dock.current?.getPanel(name)?.api.setActive()
  }
  const tab = s?.tabs.find((t) => t.id === s.active)
  const returnTo = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (!modal && returnTo.current) {
      const last = returnTo.current
      returnTo.current = null
      if (last.isConnected) last.focus({ preventScroll: true })
    }
  }, [modal])
  const hidden = !!modal || !tab?.url || !!tab?.error
  useLayoutEffect(() => {
    if (!s || !view.current) return
    const update = () => {
      if (!view.current) return
      const r = view.current.getBoundingClientRect()
      run('layout', {
        x: Math.round(r.x),
        y: Math.round(r.y),
        width: Math.round(r.width),
        height: Math.round(r.height),
        hidden,
      })
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(view.current)
    return () => ro.disconnect()
  }, [hidden, tab?.id, tab?.url, right, s?.accepted])
  useEffect(() => {
    const shortcut = (key: string) => {
      if (modal) {
        if (key === 'escape') {
          if (modal === 'crop') run('discard')
          show('')
        }
        return
      }
      if (key === 'k') show('search')
      if (key === 'l') document.querySelector<HTMLInputElement>('#address')?.focus()
      if (key === 't') run('new', {})
      if (key === 'w' && tab) run('close', tab.id)
      if (key === 'r' && tab?.url) run('reload')
    }
    const off = bridge.subscribe((msg: EventMsg) => {
      if (msg.type === 'state') state(msg.data)
      else if (msg.type === 'notice') notify(msg.data)
      else if (msg.type === 'capture') {
        save(msg.data)
        show('crop')
      } else if (msg.type === 'key') shortcut(msg.data)
      else if (msg.type === 'preview')
        run('init').then((data) => {
          state(data)
          const it = data.items?.find((f: Item) => f.id === msg.data)
          if (it) {
            peek(it)
          }
        })
    })
    function key(e: KeyboardEvent) {
      const k = e.key.toLowerCase()
      if (((e.metaKey || e.ctrlKey) && ['k', 'l', 't', 'r'].includes(k)) || k === 'escape') {
        e.preventDefault()
        shortcut(k)
      }
    }
    window.addEventListener('keydown', key)
    return () => {
      off()
      window.removeEventListener('keydown', key)
    }
  }, [tab?.id, tab?.url, modal])
  useEffect(() => {
    run('init').then(state)
  }, [])
  useEffect(() => {
    document.documentElement.dataset.theme = s?.dark ? 'dark' : 'light'
  }, [s?.dark])
  if (!s || !tab) return null
  return (
    <Context.Provider value={{ s, tab, run, show, peek, panel, notify, edit, selected }}>
      <main
        inert={!!modal}
        onFocusCapture={(e) => {
          returnTo.current = e.target
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          if (e.dataTransfer.files.length)
            bridge.drop(Array.from(e.dataTransfer.files)).then((v) => {
              if (v?.error) notify(v.error)
            })
        }}
      >
        <Sidebar />
        <div className="workspace">
          <header>
            <Icon label="后退" disabled={!tab.back} click={() => run('back')}>
              <ArrowLeft />
            </Icon>
            <Icon label="前进" disabled={!tab.forward} click={() => run('forward')}>
              <ArrowRight />
            </Icon>
            <Icon
              label={tab.loading ? '停止加载' : '刷新'}
              disabled={!tab.url}
              click={() => (tab.loading ? run('stop') : run('reload'))}
            >
              {tab.loading ? <X /> : <RotateCw />}
            </Icon>
            <Address />
            <Icon label="添加书签" disabled={!tab.url} click={() => show('bookmark')}>
              <Star />
            </Icon>
            <div className="rule" />
            <button onClick={() => show('search')} title="搜索与命令 ⌘K">
              <Search />
              <kbd>⌘ K</kbd>
            </button>
            <Icon label="切换右侧栏" click={() => open(!right)}>
              {right ? <PanelRightClose /> : <PanelRightOpen />}
            </Icon>
          </header>
          {!s.accepted && (
            <div className="fair">
              <ShieldCheck />
              <span>{fair}</span>
              <button onClick={() => run('settings', { accepted: true })}>知道了</button>
            </div>
          )}
          <div className="content">
            <section className="center">
              <div className="tools">
                <button disabled={!tab.url} onClick={() => run('clip')}>
                  <ScanText />
                  剪藏正文
                </button>
                <button disabled={!tab.url} onClick={() => show('capture')}>
                  <Camera />
                  网页截图
                  <ChevronDown />
                </button>
                <button onClick={() => show('batch')}>
                  <Link2 />
                  批量下载
                </button>
                <i />
                <button
                  disabled={!tab.url}
                  onClick={() => {
                    panel('radar')
                    run('scan')
                  }}
                >
                  <ScanLine />
                  扫描网页
                </button>
              </div>
              {isGallery(provider(tab.url)) && <PictureBar />}
              <div className="viewport" ref={view}>
                {!tab.url ? (
                  <Home />
                ) : tab.error ? (
                  <div className="empty">
                    <Globe2 />
                    <h3>网页暂时无法打开</h3>
                    <p>{tab.error}</p>
                    <button className="outline" onClick={() => run('reload')}>
                      重试
                    </button>
                  </div>
                ) : (
                  <div className="empty">{tab.loading ? '正在加载网页…' : tab.title}</div>
                )}
              </div>
            </section>
            <aside className="right" style={{ display: right ? 'flex' : 'none' }}>
              <DockviewReact
                className="dockview-theme-light"
                components={panels}
                defaultTabComponent={DockTab}
                onReady={(e) => {
                  dock.current = e.api
                  e.api.addPanel({ id: 'radar', component: 'radar', title: '资源雷达' })
                  e.api.addPanel({
                    id: 'queue',
                    component: 'queue',
                    title: '下载队列',
                    position: { referencePanel: 'radar', direction: 'within' },
                  })
                  e.api.getPanel('radar')?.api.setActive()
                }}
              />
            </aside>
          </div>
        </div>
      </main>
      {modal && <Dialog mode={modal} note={note} key={modal} image={shot} item={item} />}
      {!modal && note && (
        <div className="toast" role="status">
          {note}
        </div>
      )}
    </Context.Provider>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
