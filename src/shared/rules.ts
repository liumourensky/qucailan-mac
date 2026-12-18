import type { Engine, Kind } from './model.ts'
const types: Record<Kind, string> = {
  image: 'jpg jpeg png webp gif avif tif tiff bmp',
  video: 'mp4 webm mov m4v mkv ts',
  audio: 'mp3 m4a wav ogg flac aac opus',
  doc: 'zip pdf pptx docx xlsx doc ppt xls rtf wps md txt srt vtt ass',
  stream: 'm3u8 mpd',
}
const mime: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'image/tiff': 'tif',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'application/pdf': 'pdf',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/flac': 'flac',
  'audio/aac': 'aac',
  'application/dash+xml': 'mpd',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/msword': 'doc',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.ms-excel': 'xls',
}
export function http(raw: string) {
  if (typeof raw !== 'string' || raw.length > 16384 || /[\x00-\x1f\\]/.test(raw) || !/^https?:\/\//i.test(raw))
    throw Error('只允许 HTTP 或 HTTPS 链接')
  const u = new URL(raw)
  if (u.username || u.password) throw Error('网址中不能包含账号信息')
  return u.href
}
export function address(raw: string) {
  const s = raw.trim()
  if (!s) return ''
  if (/^https?:/i.test(s)) return http(s)
  if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(s)) return http('http://' + s)
  if (/^[^\/\s:]+\.[^\s/]+(?:\/|$)/.test(s)) return http('https://' + s)
  if (/^[a-z]+:/i.test(s)) throw Error('仅支持网页地址')
  return 'https://cn.bing.com/search?q=' + encodeURIComponent(s)
}
export function originInfo(url: string) {
  try {
    const u = new URL(http(url))
    return u.origin + u.pathname.replace(/\/[^/]{60,}/g, '/…')
  } catch {
    return ''
  }
}
export function basename(url: string) {
  const p = new URL(http(url)).pathname.split('/').pop() || ''
  try {
    return decodeURIComponent(p)
  } catch {
    return p
  }
}
export function extension(name: string) {
  return name.match(/\.([a-z0-9]{1,16})$/i)?.[1]?.toLowerCase() || ''
}
export function kindOf(ext: string) {
  return (Object.keys(types) as Kind[]).find((k) => types[k].split(' ').includes(ext))
}
export function identify(url: string, header = '', disposition = '') {
  const content = header.split(';')[0].trim().toLowerCase()
  if (/text\/html|application\/(json|javascript)|image\/svg|video\/mp2t/.test(content)) return
  let n = basename(url)
  const att = disposition.match(/filename\*?=(?:UTF-8''|")?([^";]+)/i)
  if (att)
    try {
      n = decodeURIComponent(att[1])
    } catch {}
  const ext = /mpegurl/.test(content) ? 'm3u8' : mime[content] || extension(n)
  const kind = kindOf(ext)
  if (!kind || ext === 'ts') return
  if (extension(n) !== ext) n = (n.replace(/\.[a-zA-Z0-9]{1,8}$/, '') || '素材') + '.' + ext
  return { name: safeName(n), kind, ext }
}
export function engine(url: string, mode: Engine | 'auto' = 'auto', kind?: Kind): Engine {
  http(url)
  if (mode !== 'auto') {
    if (!['direct', 'yt-dlp', 'N_m3u8DL-RE'].includes(mode)) throw Error('未知下载方式')
    return mode
  }
  const type = kind || identify(url)?.kind
  return type === 'stream' ? 'N_m3u8DL-RE' : type ? 'direct' : 'yt-dlp'
}
const reserved = /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³])(?:\.|$)/i
export function safeName(raw: string, seq = 1) {
  let s = raw
    .normalize('NFC')
    .replace(/[\s_·<>:"/\\|?*\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]+/gu, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/^[ ._]+|[ ._]+$/g, '')
    .replace(/_+/g, '_')
  const ext = extension(s),
    tail = ext ? '.' + ext : ''
  s = (tail ? s.slice(0, -tail.length) : s).replace(/[. ]+$/g, '') || 'untitled'
  if (reserved.test(s)) s = '_' + s
  const suffix = (seq === 1 ? '' : '_' + seq) + tail
  return (
    (Array.from(s)
      .slice(0, 64 - suffix.length)
      .filter((_,i,a) => new TextEncoder().encode(a.slice(0,i+1).join('') + suffix).length <= 255)
      .join('')
      .replace(/[. ]+$/, '') || 'untitled') + suffix
  )
}
export function strictLeaf(n: string) {
  if (
    !n ||
    /[\\/:\x00-\x1f]|\.{2}|%(?:2e|2f|5c|25)|[ .]$/i.test(n) ||
    reserved.test(n) ||
    Array.from(n).length > 64
  )
    throw Error('不安全的文件名')
  return n
}
export function bytes(n: number) {
  if (!n) return '大小未知'
  return n < 1024
    ? n + ' B'
    : n < 1048576
      ? Math.ceil(n / 1024) + ' KB'
      : n < 1073741824
        ? (n / 1048576).toFixed(1) + ' MB'
        : (n / 1073741824).toFixed(2) + ' GB'
}
export function ytArgs(url: string, cookies: string, ref: string, ua: string) {
  return [
    '--ignore-config',
    '--no-plugin-dirs',
    '--no-cache-dir',
    '--no-playlist',
    '--no-progress',
    '--no-warnings',
    '--no-js-runtimes',
    '--no-remote-components',
    '--no-write-info-json',
    '--fixup',
    'never',
    '--format',
    'best[ext=mp4]/best',
    '--output',
    'item.%(ext)s',
    '--cookies',
    cookies,
    '--user-agent',
    ua,
    ...(ref ? ['--referer', http(ref)] : []),
    '--',
    http(url),
  ]
}
