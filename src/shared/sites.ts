import { extension, http, identify, safeName, ytArgs } from './rules.ts'
export type Shortcut = { key: string; name: string; url: string }
export const presets: Shortcut[] = [
  { key: 'bing', name: '必应图片', url: 'https://cn.bing.com/images' },
  { key: 'sogou', name: '搜狗图片', url: 'https://pic.sogou.com/' },
  { key: 'baidu', name: '百度图片', url: 'https://image.baidu.com/' },
  { key: 'bili', name: '哔哩哔哩 · B站', url: 'https://www.bilibili.com/' },
  { key: 'smart', name: '国家中小学智慧教育', url: 'https://basic.smartedu.cn/' },
  { key: 'zxxk', name: '学科网', url: 'https://www.zxxk.com/' },
  { key: 'wx', name: '微信视频号采集', url: 'https://channels.weixin.qq.com/platform' },
]
export function provider(page: string) {
  try {
    const h = new URL(http(page)).hostname.toLowerCase()
    const under = (d: string) => h === d || h.endsWith('.' + d)
    if (under('bing.com')) return 'bing'
    if (under('pic.sogou.com')) return 'sogou'
    if (under('image.baidu.com')) return 'baidu'
    if (under('bilibili.com') || h === 'b23.tv') return 'bili'
    if (under('smartedu.cn') || under('zxx.edu.cn')) return 'smart'
    if (under('zxxk.com')) return 'zxxk'
    if (under('channels.weixin.qq.com')) return 'wx'
  } catch {}
  return ''
}
export const isGallery = (site: string) => ['bing', 'sogou', 'baidu'].includes(site)
export function searchURL(site: string, q: string) {
  const stem: Record<string, string> = {
    bing: 'https://cn.bing.com/images/search?q=',
    sogou: 'https://pic.sogou.com/pics?query=',
    baidu: 'https://image.baidu.com/search/index?tn=baiduimage&word=',
  }
  if (!(site in stem) || !isGallery(site) || !q.trim()) throw Error('请输入搜图关键词')
  return stem[site] + encodeURIComponent(q.trim().slice(0, 150))
}
export function biliPage(page: string, p?: number) {
  if (provider(page) !== 'bili') return ''
  const u = new URL(page),
    id = u.pathname.match(/^\/video\/(BV[a-z0-9]{10}|av\d+)(?:\/|$)/i)?.[1]
  if (!id) return ''
  const part = p ?? Number(u.searchParams.get('p') || 1)
  return (
    'https://www.bilibili.com/video/' +
    id +
    '?p=' +
    (Number.isSafeInteger(part) && part > 0 && part <= 10000 ? part : 1)
  )
}
export type MediaOptions = { quality: number; cover: boolean; subs: boolean }
export function mediaArgs(
  url: string,
  cookie: string,
  ref: string,
  ua: string,
  ff: string,
  opts?: MediaOptions,
) {
  const bili = biliPage(url)
  const args = ytArgs(bili || url, cookie, bili || ref, ua)
  if (!ff) return args
  if (!bili && !opts && extension(new URL(url).pathname) !== 'mpd') {
    args.splice(args.indexOf('--'), 0, '--ffmpeg-location', ff)
    return args
  }
  const h = [360, 480, 720, 1080, 1440, 2160].includes(opts?.quality || 0) ? opts!.quality : 0
  const cap = h ? '[height<=' + h + ']' : ''
  args[args.indexOf('--format') + 1] =
    'bestvideo[ext=mp4]' +
    cap +
    '+bestaudio[ext=m4a]/best[ext=mp4]' +
    cap +
    '/bestvideo' +
    cap +
    '+bestaudio/best' +
    cap
  args.splice(
    args.indexOf('--'),
    0,
    '--ffmpeg-location',
    ff,
    '--merge-output-format',
    'mp4',
    '--remux-video',
    'mp4',
    ...(opts?.cover ? ['--write-thumbnail', '--convert-thumbnails', 'jpg'] : []),
    ...(opts?.subs
      ? [
          '--write-subs',
          '--sub-langs',
          'zh.*,en.*,ai-zh.*',
          '--sub-format',
          'srt/vtt/best',
          '--convert-subs',
          'srt',
        ]
      : []),
  )
  return args
}
export function nativeName(page: string, name: string) {
  if (
    provider(page) !== 'zxxk' ||
    !/\.(?:pdf|docx|pptx|zip)$/i.test(name) ||
    /[\\/:]|\.\.|[\x00-\x1f]/.test(name)
  )
    return ''
  return safeName(name)
}
export function courseName(title: string, ext: string) {
  const clean = title
    .replace(/[｜|_–—-]\s*(?:国家中小学智慧教育平台|智慧教育平台|国家智慧教育公共服务平台).*$/, '')
    .trim()
    .replace(/\.(pdf|pptx?|docx?|mp4|m3u8)$/i, '')
  return safeName((clean || '教学资源') + '.' + ext)
}
export function smartResource(page: string, url: string, title: string, mime = '', disposition = '') {
  if (provider(page) !== 'smart') return
  const type = identify(url, mime, disposition)
  if (!type || type.kind === 'image') return
  return { ...type, name: courseName(title, type.ext) }
}
export type Discovery = {
  url: string
  w: number
  h: number
  label: string
  tag: 'original' | 'part' | 'course'
  preview?: string
}
export function imageURL(value: unknown) {
  if (typeof value !== 'string') return ''
  let s = value
    .trim()
    .replace(/&amp;/g, '&')
    .replace(/\\u002f|\\\//gi, '/')
    .replace(/\\u0026/gi, '&')
  if (s.startsWith('//')) s = 'https:' + s
  try {
    const u = new URL(http(s))
    if (
      !u.hostname.includes('.') ||
      /^(?:127\.|0\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)|\.local$|\.localhost$/i.test(
        u.hostname,
      )
    )
      return ''
    return u.href
  } catch {
    return ''
  }
}
export function fromFields(site: string, o: Record<string, any>): Discovery | undefined {
  const fields: unknown[] =
    site === 'bing'
      ? [o.murl]
      : site === 'sogou'
        ? [o.oriPicUrl, o.picUrl, o.oriPicURL]
        : site === 'baidu'
          ? [
              o.objURL,
              o.objUrl,
              o.ObjURL,
              o.replaceUrl?.[0]?.ObjURL,
              o.replaceUrl?.[0]?.ObjUrl,
              o.hoverURL,
              o.hoverUrl,
            ]
          : []
  const url = fields.map(imageURL).find(Boolean)
  if (!url) return
  const num = (v: unknown) => Math.min(Math.max(parseInt(String(v)) || 0, 0), 60000)
  const w = num(o.oriWidth ?? o.oriPicWidth ?? o.width ?? o.w ?? o.imageWidth),
    h = num(o.oriHeight ?? o.oriPicHeight ?? o.height ?? o.h ?? o.imageHeight)
  if ((w && w < 150) || (h && h < 150)) return
  return {
    url,
    w,
    h,
    label: String(o.t || o.title || o.fromPageTitleEnc || o.picTitle || '高清原图')
      .replace(/<[^>]*>/g, '')
      .slice(0, 100),
    tag: 'original',
    preview: imageURL(o.turl || o.thumbURL || o.thumbUrl || o.thumbnail),
  }
}
export function discover(page: string, raw: string): Discovery[] {
  const site = provider(page),
    found = new Map<string, Discovery>()
  if (!site || !raw || raw.length > 6000000) return []
  const push = (d?: Discovery) => {
    if (d && found.size < 300 && !found.has(d.url)) found.set(d.url, d)
  }
  let budget = 35000
  function walk(o: any, depth = 0, key = '') {
    if (depth > 18 || --budget < 0 || found.size >= 300) return
    if (typeof o === 'string') {
      if (site === 'smart' && /url|href|path|src|location|access/i.test(key)) {
        const url = imageURL(o)
        if (url && smartResource(page, url, '')) push({ url, w: 0, h: 0, label: '课程资源', tag: 'course' })
      }
      return
    }
    if (!o || typeof o !== 'object') return
    if (!Array.isArray(o) && isGallery(site)) push(fromFields(site, o))
    if (site === 'bili' && biliPage(page) && Array.isArray(o.pages))
      for (const p of o.pages.slice(0, 300)) {
        if (p?.page && p.part && Number.isInteger(+p.page))
          push({
            url: biliPage(page, +p.page),
            w: 0,
            h: 0,
            label: 'P' + p.page + ' · ' + String(p.part).slice(0, 100),
            tag: 'part',
          })
      }
    for (const k of Object.keys(o)) {
      if (budget < 0) break
      walk(o[k], depth + 1, k)
    }
  }
  const text = raw.replace(/&quot;|&#34;/gi, '"').replace(/&amp;/gi, '&')
  try {
    walk(JSON.parse(text))
  } catch {
    // Bounded scalar records from SSR scripts or HTML attributes. Never evaluate the site's script.
    // RSS/SSR payloads can contain nested metadata. Balance only the arrays behind known fields.
    const re = /"(?:searchList|imageList|pics|imgs|pages|data)"\s*:\s*\[/g
    let anchor,
      count = 0
    while ((anchor = re.exec(text)) && ++count <= 50 && budget > 0) {
      const start = re.lastIndex - 1
      let n = 1,
        quoted = false
      for (let i = start + 1; i < text.length && i - start < 3000000; i++) {
        const c = text[i]
        if (quoted && c === '\\') {
          i++
          continue
        }
        if (c === '"') {
          quoted = !quoted
          continue
        }
        if (quoted) continue
        if (c === '[') n++
        if (c === ']' && --n === 0) {
          try {
            const arr = JSON.parse(text.slice(start, i + 1))
            walk(anchor[0].includes('"pages"') ? { pages: arr } : arr)
            re.lastIndex = i + 1
          } catch {}
          break
        }
      }
    }
    const plain = text.replace(/\\"/g, '"')
    const pattern = /\{[^{}]{1,12000}\}/g
    let m,
      k = 0
    while ((m = pattern.exec(plain)) && ++k < 4500) {
      if (!/murl|objURL|hoverURL|picUrl|"part"|\.pdf|\.m3u8|\.mp4|\.pptx|\.docx/i.test(m[0])) continue
      try {
        const fields = JSON.parse(m[0])
        if (site === 'bili' && fields.part) walk({ pages: [fields] })
        else walk(fields)
      } catch {}
    }
  }
  return Array.from(found.values())
}
export function dimensions(data: Uint8Array) {
  if (data.length < 24) return
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const hit = (w: number, h: number) => (w > 0 && h > 0 && w <= 100000 && h <= 100000 ? { w, h } : undefined)
  if (v.getUint32(0) === 0x89504e47 && v.getUint32(12) === 0x49484452)
    return hit(v.getUint32(16), v.getUint32(20))
  if (v.getUint16(0) === 0x4749 && data[2] === 70) return hit(v.getUint16(6, true), v.getUint16(8, true))
  if (v.getUint32(8) === 0x57454250 && data.length >= 30) {
    const tag = v.getUint32(12)
    if (tag === 0x56503858)
      return hit(1 + (v.getUint32(24, true) & 0xffffff), 1 + data[27] + (data[28] << 8) + (data[29] << 16))
    if (tag === 0x56503820) return hit(v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff)
  }
  if (v.getUint16(0) === 0xffd8) {
    for (let i = 2; i + 9 < data.length && data[i] === 255; ) {
      if (data[i + 1] === 255) {
        i++
        continue
      }
      const t = data[i + 1]
      if (t === 0xda || t === 0xd9) return
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(t))
        return hit(v.getUint16(i + 7), v.getUint16(i + 5))
      i += 2 + v.getUint16(i + 2)
    }
  }
}
export function creatorVideo(page: string, src: string, mime: string) {
  if (provider(page) !== 'wx' || !/^video\/(?:mp4|webm|quicktime)(?:\s*;|$)/i.test(mime)) return false
  try {
    const u = new URL(http(src))
    const host = u.hostname
    return (
      new URL(page).protocol === 'https:' &&
      u.protocol === 'https:' &&
      (provider(src) === 'wx' ||
        host === 'finder.video.qq.com' ||
        host.endsWith('.finder.video.qq.com') ||
        host.endsWith('.wxqcloud.qq.com') ||
        host.endsWith('.video.qq.com')) &&
      !/\.(?:m4s|ts|m3u8|mpd)$/i.test(u.pathname)
    )
  } catch {
    return false
  }
}
