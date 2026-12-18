import { safeName } from './rules.ts'
export type Segment = { a: number; b: number }
export type Media = {
  mode: string
  regions: Segment[]
  volume: number
  rate: number
  fade: number
  fadeOut?: number
  curve?: string
  subtitle?: string
  tracks?: { id: string; offset: number; gain: number }[]
}
export function range(s: string, count: number) {
  const set = new Set<number>()
  for (const part of s.trim().split(/[,，\s]+/)) {
    const match = part.match(/^(\d+)(?:-(\d+))?$/)
    if (!match) throw Error('请用 1,3-5 格式填写页码')
    const a = Number(match[1]),
      b = Number(match[2] || a)
    if (a < 1 || b < a || b > count || count > 500) throw Error('所选页码超出当前列表')
    for (let n = a; n <= b; n++) set.add(n - 1)
  }
  return Array.from(set)
}
export function validMedia(m: Media, duration: number) {
  if (
    !m ||
    !Array.isArray(m.regions) ||
    !m.regions.length ||
    m.regions.length > 60 ||
    !['copy', 'mp4', 'mute', 'frame', 'mp3', 'split'].includes(m.mode)
  )
    return false
  if (
    ![duration, m.volume, m.rate, m.fade].every(Number.isFinite) ||
    m.volume < 0 ||
    m.volume > 3 ||
    m.rate < 0.5 ||
    m.rate > 2 ||
    m.fade < 0 ||
    m.fade > 10 ||
    (m.fadeOut !== undefined && (!Number.isFinite(m.fadeOut) || m.fadeOut < 0 || m.fadeOut > 10)) ||
    (m.curve !== undefined && !['tri', 'qsin', 'exp'].includes(m.curve))
  )
    return false
  return m.regions.every(
    (r) =>
      Number.isFinite(r.a) && Number.isFinite(r.b) && r.a >= 0 && r.b - r.a >= 0.03 && r.b <= duration + 0.01,
  )
}
export function filters(m: Media, r: Segment) {
  const length = (r.b - r.a) / m.rate,
    fade = Math.min(length / 2, m.fade),
    fadeOut = Math.min(length / 2, m.fadeOut ?? m.fade),
    curve = m.curve ? ':curve=' + m.curve : ''
  return [
    'atrim=duration=' + String(r.b - r.a),
    'asetpts=PTS-STARTPTS',
    'volume=' + m.volume,
    'atempo=' + m.rate,
    ...(fade ? ['afade=t=in:d=' + fade + curve] : []),
    ...(fadeOut ? ['afade=t=out:st=' + (length - fadeOut) + ':d=' + fadeOut + curve] : []),
  ].join(',')
}
export function history<T>(stack: T[], v: T) {
  return [...stack, v]
}
export function clean(s: string) {
  return String(s)
    .replace(
      /\b(?:authorization|api[-_ ]?key|token|cookie|password|secret|access_token|sessionid)\s*[:=]\s*[^\r\n]+/gi,
      '[已隐藏]',
    )
    .replace(/(?:s[k]-[\w-]{6,}|Bearer\s+\S+|eyJ[\w.-]{20,})/gi, '[已隐藏]')
    .replace(/(?:https?:\/\/|file:|[A-Z]:[\\/]|\\\\|\/(?:Users|home|root|mnt|var|tmp)\/)[^\n]*/gi, '[已隐藏]')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .trim()
}
export const prompts = {
  summary: '用中文概括主题、关键事实和课堂用途。',
  tags: '提炼核心知识点和检索标签。',
  proof: '校对 OCR 或听写错字，合并错误断行，保留公式。',
  names: '为素材建议简洁的教学文件名，保留扩展名。',
  group: '按课题或教学用途对素材分组。',
  list: '生成一份带课题、素材与课堂用途的送菜清单。',
}
export type Goal = keyof typeof prompts
export function local(goal: Goal, text: string) {
  const raw = clean(text),
    lines = raw
      .split(/\r?\n/)
      .map((v) => v.trim())
      .filter(Boolean)
  if (goal === 'proof')
    return raw
      .replace(/[\t ]+/g, ' ')
      .replace(/([\u4e00-\u9fa5])\s*\n\s*([\u4e00-\u9fa5])/g, '$1$2')
      .replace(/。。/g, '。')
  if (goal === 'names')
    return lines
      .map((s) => safeName(s.replace(/(?:副本|已下载|无标题|下载站|【广告】|\(\d+\))/g, '')))
      .join('\n')
  if (goal === 'group' || goal === 'list') {
    const groups = new Map<string, string[]>()
    for (const l of lines) {
      const type = /\.(mp3|wav|m4a|aac|flac)$/i.test(l)
        ? '听力与朗读'
        : /\.(mp4|mov|webm|mkv)$/i.test(l)
          ? '课堂演示'
          : /\.(png|jpg|jpeg|webp|gif)$/i.test(l)
            ? '课件插图'
            : '阅读与练习'
      groups.set(type, [...(groups.get(type) || []), l])
    }
    return (
      '# ' +
      (goal === 'list' ? '送菜清单' : '教学素材归类') +
      '\n\n' +
      Array.from(groups, ([k, v]) => '## ' + k + '\n' + v.map((n) => '- ' + n).join('\n')).join('\n\n')
    )
  }
  const sentences = raw.split(/(?<=[。？！!?])|\n+/).filter(Boolean)
  if (goal === 'tags') {
    const tokens = raw.match(/[\u4e00-\u9fa5]{2,7}|[A-Za-z]{3,}/g) || []
    const freq = new Map<string, number>()
    for (const k of tokens) freq.set(k, (freq.get(k) || 0) + 1)
    return (
      '## 知识点\n' +
      sentences
        .slice(0, 5)
        .map((s) => '- ' + s.slice(0, 90))
        .join('\n') +
      '\n\n' +
      [...freq]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 7)
        .map(([k]) => '#' + k)
        .join(' ')
    )
  }
  return '## 摘要摘录\n' + sentences.slice(0, 5).join('\n').slice(0, 650)
}
export const levels = ['off', 'read', 'draft', 'prepare'] as const
export type Level = (typeof levels)[number]
export const grants = [
  'basket_search',
  'preview_delivery',
  'material_summary',
  'prepare_topic',
  'export_delivery_bundle',
]
export function allowed(level: Level, rule?: unknown) {
  const keys = grants.slice(0, [0, 2, 3, 5][levels.indexOf(level)] ?? 0)
  if (rule === undefined) return keys
  const r = rule as any
  if (
    !r ||
    Object.keys(r).sort().join(',') !== 'tools,version' ||
    r.version !== 1 ||
    !Array.isArray(r.tools) ||
    r.tools.some((k: any) => !grants.includes(k)) ||
    new Set(r.tools).size !== r.tools.length
  )
    return []
  return keys.filter((k) => r.tools.includes(k))
}
export function validRule(r: any) {
  return !!r && Array.isArray(r.tools) && r.tools.length > 0 && allowed('prepare', r).length === r.tools.length
}
export function endpoint(raw: string) {
  if (
    typeof raw !== 'string' ||
    raw.length > 300 ||
    /(?:s[k]-|eyJ)[\w.-]{6,}|(?:token|secret|api[-_]?key)[./_-]/i.test(raw)
  )
    throw Error('请填写无参数的 HTTPS 服务地址')
  const url = new URL(raw)
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    /[?#\\\s]/.test(raw) ||
    !/^https:\/\/[a-z0-9.-]+(?::\d{1,5})?(?:\/[a-z0-9_./-]*)?$/i.test(raw)
  )
    throw Error('请填写无参数的 HTTPS 服务地址')
  return url.href.replace(/\/+$/, '').replace(/\/chat\/completions$/, '')
}
export type Config = { url: string; model: string; timeout: number; enabled: boolean }
export const defaults: Config = {
  url: 'https://api.deepseek.com',
  model: 'deepseek-flash',
  timeout: 25,
  enabled: false,
}
export function config(c: Config) {
  if (
    typeof c.model !== 'string' ||
    clean(c.model) !== c.model ||
    !/^[\w.-]{1,80}$/.test(c.model) ||
    !Number.isInteger(c.timeout) ||
    c.timeout < 2 ||
    c.timeout > 120
  )
    throw Error('请检查模型名称与超时秒数')
  return { url: endpoint(c.url), model: c.model, timeout: c.timeout, enabled: c.enabled === true }
}
