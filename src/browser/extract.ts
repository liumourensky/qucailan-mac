import { biliPage, discover, provider, isGallery, type Discovery } from '../shared/sites'
import { Readability } from '@mozilla/readability'
import Turndown from 'turndown'
function absolute(s: string) {
  try {
    const u = new URL(s, document.baseURI)
    return /^https?:$/.test(u.protocol) ? u.href : ''
  } catch {
    return ''
  }
}
export function scan() {
  const found = new Map<string, { url: string; w: number; h: number; tag: string }>()
  function add(raw: string, tag: string, w = 0, h = 0) {
    if (!raw || found.size >= 600) return
    const url = absolute(raw)
    if (!url || found.has(url)) return
    found.set(url, { url, w, h, tag })
  }
  for (const el of document.querySelectorAll('img,video,audio,source,a[href]')) {
    if (el instanceof HTMLImageElement) {
      const w = el.naturalWidth || el.width,
        h = el.naturalHeight || el.height
      add(el.currentSrc, 'img', w, h)
      add(el.src, 'img', w, h)
      add(el.dataset.src || '', 'img', w, h)
    } else if (el instanceof HTMLMediaElement) {
      add(el.currentSrc || el.src, el.localName)
      if (el instanceof HTMLVideoElement) add(el.poster, 'img')
    } else if (el instanceof HTMLAnchorElement) add(el.href, 'link')
    else add(el.getAttribute('src') || '', el.parentElement?.localName || 'video')
    const set = el.getAttribute('srcset')
    if (set && !set.startsWith('data:'))
      for (const part of set.split(',')) {
        const [url, width] = part.trim().split(/\s+/)
        add(url, 'img', width?.endsWith('w') ? parseInt(width) || 0 : 0)
      }
  }
  for (const el of Array.from(document.querySelectorAll('body *')).slice(0, 4500)) {
    const css = getComputedStyle(el).backgroundImage
    for (const m of css.matchAll(/url\(["']?([^"')]+)["']?\)/g))
      add(m[1], 'bg', el.clientWidth, el.clientHeight)
  }
  return Array.from(found.values())
}
export function clip() {
  const result = new Readability(document.cloneNode(true) as Document).parse()
  const root = document.createElement('div')
  root.innerHTML =
    result?.content || document.querySelector('article,main')?.innerHTML || document.body.innerHTML
  root.querySelectorAll('script,iframe,form,noscript,style,nav,button,svg').forEach((n) => n.remove())
  const sources: string[] = []
  const token = crypto.getRandomValues(new Uint32Array(3)).join('')
  for (const image of root.querySelectorAll('img')) {
    const raw = image.getAttribute('data-src') || image.getAttribute('src') || ''
    const url = raw.startsWith('data:image/') ? raw : absolute(raw)
    if (!url || url.length > 5000000) throw Error('存在无法保存的插图')
    if (!sources.includes(url)) sources.push(url)
    image.setAttribute('src', 'QCX' + token + 'i' + sources.indexOf(url) + 'END')
  }
  for (const a of root.querySelectorAll('a')) {
    const u = absolute(a.getAttribute('href') || '')
    if (u) {
      const dest = new URL(u)
      a.href = dest.origin + dest.pathname
    } else a.replaceWith(...a.childNodes)
  }
  const td = new Turndown({ headingStyle: 'atx', codeBlockStyle: 'fenced' })
  td.addRule('lesson-table', {
    filter: 'table',
    replacement: (_, el) => {
      const rows = Array.from((el as HTMLTableElement).rows).map((row) =>
        Array.from(row.cells).map((cell) =>
          td.turndown(cell.innerHTML).replace(/\n/g, ' ').replace(/\|/g, '\\|'),
        ),
      )
      const count = Math.max(0, ...rows.map((x) => x.length))
      if (!count) return ''
      rows.splice(1, 0, Array(count).fill('---'))
      return (
        '\n\n' +
        rows
          .map((row) => '| ' + Array.from({ length: count }, (_, i) => row[i] || '').join(' | ') + ' |')
          .join('\n') +
        '\n\n'
      )
    },
  })
  const md = td.turndown(root)
  return {
    title: result?.title || document.title,
    author: result?.byline || '',
    date: result?.publishedTime || '',
    md,
    sources,
    token,
  }
}
export function specialised() {
  const page = location.href,
    site = provider(page),
    data = new Map<string, Discovery>()
  if (!site) return []
  const add = (x: Discovery) => {
    if (data.size < 350) data.set(x.url, x)
  }
  if (isGallery(site)) {
    for (const el of Array.from(
      document.querySelectorAll(
        '[m],[data-m],[data-objurl],[data-obj-url],[data-oripicurl],[data-picurl],[data-hoverurl]',
      ),
    ).slice(0, 400)) {
      const img = el.querySelector('img')
      const raw =
        el.getAttribute('m') ||
        el.getAttribute('data-m') ||
        JSON.stringify({
          objURL: el.getAttribute('data-objurl') || el.getAttribute('data-obj-url'),
          hoverURL: el.getAttribute('data-hoverurl'),
          oriPicUrl: el.getAttribute('data-oripicurl'),
          picUrl: el.getAttribute('data-picurl'),
          width: el.getAttribute('data-width'),
          height: el.getAttribute('data-height'),
        })
      for (const d of discover(page, raw)) {
        if (!d.preview && img && /^https?:/.test(img.currentSrc)) d.preview = img.currentSrc
        const scope = el.closest('.iuscp,.imgpt,li') || el
        const texts = [
          img?.getAttribute('data-dim') || '',
          ...Array.from(scope.querySelectorAll('.img_info,.img_meta,.res,.inflnk,span')).flatMap((n) =>
            Array.from(n.childNodes)
              .filter((c) => c.nodeType === 3)
              .map((c) => c.textContent || ''),
          ),
        ]
        const dims = texts
          .map((txt) => txt.match(/^\s*(\d{3,5})\s*[×x*]\s*(\d{3,5})\s*(?:px)?\s*$/i))
          .find(Boolean)
        if (dims && !d.w && !d.h && Math.abs(Math.log2(+dims[1] / +dims[2])) < 4) {
          d.w = +dims[1]
          d.h = +dims[2]
        }
        add(d)
      }
    }
  }
  if (site === 'bili' && biliPage(page)) {
    for (const link of document.querySelectorAll<HTMLAnchorElement>('a[href*="?p="],a[href*="&p="]')) {
      const u = biliPage(link.href)
      if (u && u.split('?')[0] === biliPage(page).split('?')[0])
        add({
          url: u,
          w: 0,
          h: 0,
          tag: 'part',
          label: 'P' + new URL(u).searchParams.get('p') + ' · ' + (link.title || link.innerText).slice(0, 90),
        })
    }
  }
  let budget = 6500000
  for (const el of document.scripts) {
    if (el.src) continue
    const text = el.textContent || ''
    if (
      text.length > budget ||
      !/murl|objURL|hoverURL|picUrl|"pages"|\.pdf|\.m3u8|\.mp4|\.pptx|\.docx/i.test(text)
    )
      continue
    budget -= text.length
    for (const d of discover(page, text)) add(d)
  }
  return Array.from(data.values())
}
