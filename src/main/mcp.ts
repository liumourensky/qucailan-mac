import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { allowed, clean, local, validRule, type Level } from '../shared/studio.ts'
const dbPath = path.join(
  process.env.QCX_HOME || path.join(os.homedir(), 'Library', 'Application Support', 'Qucailan'),
  'basket.sqlite',
)
const names = [
  'basket_search',
  'material_summary',
  'prepare_topic',
  'preview_delivery',
  'export_delivery_bundle',
]
const id = { type: 'string', pattern: '^[0-9a-f-]{36}$' }
const subject = { type: 'string', maxLength: 64 }
const defs = [
  {
    name: names[0],
    description: '查询老师已授权的菜篮子素材，可选关键词',
    inputSchema: { type: 'object', properties: { keyword: subject }, additionalProperties: false },
  },
  {
    name: names[1],
    description: '根据授权素材的名称和可用文字生成本地摘要',
    inputSchema: { type: 'object', properties: { id }, required: ['id'], additionalProperties: false },
  },
  {
    name: names[2],
    description: '在取菜篮的待确认区起草课题归集清单，须老师在桌面端另行确认',
    inputSchema: {
      type: 'object',
      properties: { topic: subject, ids: { type: 'array', items: id, minItems: 1, maxItems: 30 } },
      required: ['topic', 'ids'],
      additionalProperties: false,
    },
  },
]
for (const name of names.slice(3))
  defs.push({
    ...defs[2],
    name,
    description:
      name === 'preview_delivery'
        ? '只读预检已授权素材的总字节、同内容和重名，目标检查由桌面完成'
        : '申请导出离线送菜包，须桌面预检并再次确认',
  })
let init = false
function request(req: any) {
  const method = req.method,
    args = req.params || {}
  if (method === 'initialize') {
    init = true
    return {
      protocolVersion: ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'].includes(args.protocolVersion)
        ? args.protocolVersion
        : '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'qucailan', version: '1.0.0-mac' },
    }
  }
  if (method === 'ping') return {}
  if (!init || !['tools/list', 'tools/call'].includes(method)) throw Error()
  const denied = { isError: true, content: [{ type: 'text', text: '未授权、规则无效或参数不符合要求' }] }
  if (!fs.existsSync(dbPath) || fs.lstatSync(dbPath).isSymbolicLink())
    return method === 'tools/list' ? { tools: [] } : denied
  const db = new DatabaseSync(dbPath)
  try {
    db.exec('PRAGMA busy_timeout=600;BEGIN IMMEDIATE')
    const get = (k: string, fallback: any) => {
      const row = db.prepare('SELECT v FROM prefs WHERE k=?').get(k)
      return row ? JSON.parse(String(row.v)) : fallback
    }
    const set = (k: string, v: any) =>
      db.prepare('INSERT OR REPLACE INTO prefs VALUES (?,?)').run(k, JSON.stringify(v))
    let rule: any
    const file = path.join(path.dirname(dbPath), 'workbuddy.rules.json')
    try {
      if (fs.existsSync(file)) {
        const s = fs.lstatSync(file)
        if (!s.isFile() || s.isSymbolicLink() || s.size > 4096) throw Error()
        rule = JSON.parse(fs.readFileSync(file, 'utf8'))
        if (!validRule(rule)) throw Error()
      }
    } catch {
      rule = null
    }
    const list = allowed(get('level', 'off') as Level, rule)
    if (method === 'tools/list') return { tools: defs.filter((x) => list.includes(x.name)) }
    const tool = args.name,
      a = args.arguments ?? {}
    const audit = (ok: boolean) =>
      set(
        'audit',
        [{ time: Date.now(), tool: names.includes(tool) ? tool : 'denied', ok }, ...get('audit', [])].slice(
          0,
          100,
        ),
      )
    const reject = () => {
      audit(false)
      return denied
    }
    if (
      !list.includes(tool) ||
      typeof a !== 'object' ||
      Array.isArray(a) ||
      Object.keys(a).some((k) => !Object.hasOwn(defs[names.indexOf(tool)].inputSchema.properties, k))
    )
      return reject()
    const visible = get('granted', []) as string[]
    const items = visible
      .slice(0, 100)
      .map((id) => db.prepare('SELECT id,name,kind,bytes,sha256 FROM items WHERE id=?').get(id))
      .filter(Boolean)
      .map((x: any) => ({ ...x, name: clean(x.name) }))
    const find = (s: string) =>
      typeof s === 'string' && /^[a-f0-9-]{36}$/.test(s) && items.find((x) => x.id === s)
    const phrase = (s: unknown) =>
      typeof s === 'string' && s.length <= 64 && !/[\\/:<>\x00-\x1f]|\.{2}/.test(s) && s === clean(s)
    let result
    if (tool === names[0]) {
      if (!phrase(a.keyword ?? '')) return reject()
      result = items.filter((x) => !a.keyword || x.name.includes(a.keyword)).map(({ sha256, ...v }) => v)
    } else if (tool === names[1]) {
      const x = find(a.id)
      if (!x) return reject()
      result = local('summary', get('extract:' + x.id, '') || x.name)
    } else {
      if (
        !phrase(a.topic) ||
        !a.topic.trim() ||
        !Array.isArray(a.ids) ||
        !a.ids.length ||
        a.ids.length > 30 ||
        !a.ids.every(find) ||
        get('pending', []).length >= 20
      )
        return reject()
      if (tool === 'preview_delivery') {
        const chosen = [...new Set<string>(a.ids)].map(find)
        const sums = new Set(),
          namesSeen = new Set()
        const rows = chosen.map((x) => {
          const action = sums.has(x.sha256)
            ? '同内容跳过'
            : namesSeen.has(x.name.toLowerCase())
              ? '自动编号'
              : '新增'
          sums.add(x.sha256)
          namesSeen.add(x.name.toLowerCase())
          return { name: x.name, bytes: x.bytes, action }
        })
        result = {
          topic: a.topic,
          files: rows,
          bytes: rows.reduce((t, x) => t + (x.action === '同内容跳过' ? 0 : x.bytes), 0),
          disk: '请在桌面完成目标盘预检',
        }
      } else {
        if (tool === 'export_delivery_bundle' && a.ids.some((x: string) => !get('parent:' + x, '')))
          return reject()
        const ticket = crypto.randomUUID()
        set('pending', [{ ticket, tool, topic: a.topic, ids: [...new Set(a.ids)] }, ...get('pending', [])])
        result = '已提交桌面端，等待老师核对'
      }
    }
    audit(true)
    return { content: [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result) }] }
  } finally {
    try {
      db.exec('COMMIT')
    } finally {
      db.close()
    }
  }
}
function send(line: string) {
  let id = null
  try {
    const req = JSON.parse(line)
    if (req.jsonrpc !== '2.0' || typeof req.method !== 'string') throw Error()
    if (!Object.hasOwn(req, 'id')) return
    if (typeof req.id !== 'number' && typeof req.id !== 'string') throw Error()
    id = req.id
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: request(req) }) + '\n')
  } catch {
    process.stdout.write(
      JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32600, message: '请求无效或工具不可用' } }) + '\n',
    )
  }
}
let buffer = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk: string) => {
  buffer += chunk
  while (buffer.includes('\n')) {
    const i = buffer.indexOf('\n')
    if (i < 32768) send(buffer.slice(0, i))
    buffer = buffer.slice(i + 1)
  }
  if (buffer.length > 32768) process.exit(1)
})
process.stdin.on('end', () => (process.exitCode = 0))
