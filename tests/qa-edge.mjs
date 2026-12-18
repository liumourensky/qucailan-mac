import { launchPortable } from './portable.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { randomUUID, createHash } from 'node:crypto'
import { zipSync, strToU8, unzipSync } from 'fflate'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { DatabaseSync } from 'node:sqlite'
const root = process.env.QA_ROOT
const exe = process.env.QCX_EXE,
  home = path.join(root, '数据' + randomUUID().slice(0, 4)),
  tmp = fs.mkdtempSync(path.join(root, '边界-')),
  out = process.env.QCX_SHOTS
process.env.QUANKE_HOME = path.join(tmp, '模拟离线')
process.env.QUANKE_RUNTIME_FILE = path.join(tmp, 'runtime.json')
process.env.LOCALAPPDATA = tmp
const f = (n) => path.join(tmp, n),
  reports = [],
  trace = (z, id, name, ok, detail = '') => {
    const row = { z, id, name, pass: !!ok, detail }
    reports.push(row)
    console.log(ok ? 'PASS' : 'FAIL', id, name, JSON.stringify(detail).slice(0, 250))
    fs.writeFileSync(path.join(out, 'edge.json'), JSON.stringify(reports, null, 2))
  }
const h = (p) => createHash('sha256').update(fs.readFileSync(p)).digest('hex')
let app, ui, call, delivery, save, api, base, seed, id, blocker
const shot = async (n) => ui.screenshot({ path: path.join(out, n + '.png'), scale: 'css' })
const open = async () => {
  app = await launchPortable(exe, home)
  for (let j = 0; j < 100; j++) {
    ui = app
      .context()
      .pages()
      .find((x) => x.url().endsWith('index.html'))
    if (ui) break
    await wait(90)
  }
  ui.setDefaultTimeout(6500)
  await ui.locator('.hero').waitFor()
  call = (k, v) => ui.evaluate(([k, v]) => window.qcx.call(k, v), [k, v])
  await call('settings', { accepted: true })
  delivery = (op, x = {}) => call('delivery', { op, ...x })
  api = (op, x = {}) => call('studio', { op, job: randomUUID(), ...x })
  save = async (name, data) => (await api('save', { id: seed, name, data, type: 'md' }))[0]
}
const choose = async (op, file) => {
  await app
    .evaluate(({ dialog }) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [process.env.QA_CHOICE] })
    })
    .catch(() => {})
  await app.evaluate(
    Function(
      'electron',
      'electron.dialog.showOpenDialog=async()=>({canceled:false,filePaths:[' +
        JSON.stringify(file) +
        ']});return true',
    ),
  )
  return delivery(op)
}
const items = async () => (await call('init')).items
const press = (t) => ui.getByText(t, { exact: true }).first().click()
const plan = async (extra = {}) =>
  delivery('preview', {
    request: {
      ids: [id],
      topic: '物理',
      policy: 'rename',
      originals: false,
      note: '',
      channel: 'folder',
      ...extra,
    },
  })
const submit = (p, confirm = false) => delivery('submit', { id: p.id, confirm })
const names = (dir) => fs.readdirSync(dir).filter((n) => n.startsWith('.'))
const uiCheck = () =>
  ui.evaluate(() => {
    const el = document.querySelector('.dialog') || document.documentElement
    const style = getComputedStyle(el)
    return {
      w: innerWidth,
      h: innerHeight,
      pageOverflow: document.documentElement.scrollWidth - innerWidth,
      dialogOverflow: el.scrollWidth - el.clientWidth,
      blur: [...document.querySelectorAll('*')].filter(
        (a) => a.offsetWidth && getComputedStyle(a).backdropFilter !== 'none',
      ).length,
      bg: style.backgroundColor,
    }
  })
try {
  await open()
  fs.writeFileSync(f('教材.txt'), '光的折射')
  await call('drop', [f('教材.txt')])
  seed = (await items())[0].id
  id = await save('物理', '第一课')
  await delivery('start')
  for (const [num, v, expect] of [
    ['01', 'CON', '_CON'],
    ['02', 'NUL', '_NUL'],
    ['03', 'PRN', '_PRN'],
    ['04', 'LPT1', '_LPT1'],
    ['05', '文<理>:课"|?*', '文_理_课'],
    ['06', 'e\u0301试卷', 'é试卷'],
    ['07', '光📚🧪', '光📚🧪'],
    ['08', '学'.repeat(420), '学'.repeat(64)],
    ['09', '   ', null],
    ['10', '..\\上级/课题', '上级_课题'],
  ]) {
    const p = await plan({ topic: v })
    trace(
      1,
      'I' + num,
      '课题清洗 ' + (num === '08' ? '超长中文' : num === '09' ? '纯空格' : v),
      expect ? p.topic === expect : !!p.error,
      p.topic || p.error,
    )
  }
  const raw = '<b data-qc-inert>标注</b>'
  const escaped = await save(raw, '普通文本')
  await ui.locator('button.basket').click()
  await press('全选')
  await press('一键送菜')
  const topic = ui.getByLabel('课题名称')
  await topic.fill(raw)
  await ui.getByLabel('送菜说明').fill('<script type="text/plain">标记</script>')
  await press('生成预检单')
  await ui.locator('.dplan').waitFor()
  trace(
    1,
    'I11',
    'HTML 与惰性脚本标记保持文本',
    !(await ui.locator('[data-qc-inert],script[type="text/plain"]').count()) &&
      !!escaped &&
      !(await ui.locator('.dplan').innerText()).includes('<b'),
  )
  await app.evaluate(({ BaseWindow }) => {
    BaseWindow.getAllWindows()[0].setSize(1020, 640)
  })
  await wait(450)
  let view = await uiCheck()
  trace(6, 'U01', '最小窗口预检无横溢', view.pageOverflow <= 0 && view.dialogOverflow <= 0, view)
  trace(6, 'U02', '送菜弹层实心且无模糊', !view.blur && view.bg.startsWith('rgb('), view)
  trace(6, 'U03', '弹层主操作唯一', (await ui.locator('.dialog .primary:visible').count()) <= 1)
  await shot('narrow')
  await ui.keyboard.press('Escape')
  await wait(320)
  trace(6, 'U04', 'Esc 关闭送菜工作台', !(await ui.locator('.dishBox').count()))
  await app.evaluate(({ BaseWindow }) => {
    BaseWindow.getAllWindows()[0].setSize(1340, 820)
  })
  const empty = f('空白.txt'),
    fake = f('错误格式.mp4'),
    pdf = f('坏文档.pdf'),
    badzip = f('坏文件.zip')
  fs.writeFileSync(empty, '')
  fs.writeFileSync(fake, 'plain text')
  fs.writeFileSync(pdf, '%PDF-1.7\ntruncated')
  fs.writeFileSync(badzip, 'bad archive')
  await call('drop', [empty, fake, pdf, badzip])
  const rows = await items(),
    find = (p) => rows.find((a) => a.name === path.basename(p))
  trace(2, 'B01', '零字节文件不入篮', !find(empty))
  const media = find(fake)
  const probed = media ? await api('probe', { id: media.id }) : {}
  trace(2, 'B02', '伪 MP4 在导入或探测时被阻断', !media || !!probed.error, {
    imported: !!media,
    blocked: !!probed.error,
  })
  const fraud = media ? await plan({ ids: [media.id], originals: true, channel: 'zip', topic: '媒体检验' }) : {}
  const fraudResult = fraud.id ? await submit(fraud) : {}
  trace(2, 'B03', '伪 MP4 不应作为有效素材交付', !fraudResult.result?.hash, {
    receipt: fraudResult.result?.result || '无',
  })
  if (find(pdf)) {
    await ui.locator('button.basket').click()
    await ui.locator('.entry').filter({ hasText: '坏文档.pdf' }).first().getByText('轻编辑').click()
    await wait(1300)
    const msg = (await ui.locator('body').innerText())
      .split('\n')
      .filter((x) => /失败|不支持|错误|损坏|无效|无法|未能|格式异常|解析|invalid/i.test(x))
      .map((x) => x.slice(0, 90))
      .slice(-3)
    trace(2, 'B04', '损坏 PDF 明确报错且程序响应', msg.length > 0 && (await items()).length === rows.length, msg)
    await shot('badpdf')
    await ui.keyboard.press('Escape')
    await wait(300)
  } else trace(2, 'B04', '损坏 PDF 在入篮阶段被阻断', true)
  const example = fs.readFileSync(path.join(out, 'example.skdish.zip'))
  const tampered = Buffer.from(example)
  const ex = unzipSync(example),
    first = Object.keys(ex).find((n) => n.startsWith('payload/'))
  const pos = tampered.lastIndexOf(ex[first])
  if (pos < 0) throw Error('no payload')
  tampered[pos] ^= 1
  fs.writeFileSync(f('篡改.skdish.zip'), tampered)
  fs.writeFileSync(
    f('穿越.skdish.zip'),
    zipSync({ '../QA-only.txt': strToU8('only'), b: strToU8('B'), c: strToU8('C') }, { level: 0 }),
  )
  fs.writeFileSync(f('截断.skdish.zip'), example.subarray(0, 256))
  for (const [num, name] of [
    ['05', '坏文件.zip'],
    ['06', '篡改.skdish.zip'],
    ['07', '穿越.skdish.zip'],
    ['08', '截断.skdish.zip'],
  ]) {
    await delivery('start')
    const rejected = await choose('input', f(name))
    trace(
      2,
      'B' + num,
      name + ' 验包拦截',
      !!rejected.error && !fs.existsSync(path.join(root, 'QA-only.txt')) && !fs.existsSync(f('QA-only.txt')),
      rejected.error || 'accepted',
    )
  }
  const ok = await choose('input', path.join(out, 'example.skdish.zip'))
  trace(2, 'B09', '完好包被验收', !!ok.input && ok.request?.ids?.length === 0)
  base = f('收件')
  fs.mkdirSync(base)
  await choose('choose', base)
  const good = await plan({ ...ok.request, topic: '已接收' })
  const delivered = await submit(good)
  trace(
    2,
    'B10',
    '完好包解出四份并逐件对齐字节',
    delivered.result?.count === 4 &&
      Object.keys(ex)
        .filter((k) => k.startsWith('payload/'))
        .every((k) => fs.readFileSync(path.join(base, '已接收', k.slice(8))).equals(ex[k])),
  )
  await delivery('start')
  const collision = await save('物理', '第二课')
  let loops = 0,
    skips = 0
  for (let k = 0; k < 25; k++) {
    const p = await plan({ ids: [id, collision], topic: '压测' + k })
    if ((await submit(p)).result?.count === 2) loops++
    const q = await plan({ ids: [id, collision], topic: '压测' + k })
    if ((await submit(q)).result?.count === 0) skips++
  }
  trace(
    3,
    'C01',
    '25 批真实送达与同名编号',
    loops === 25 && fs.readFileSync(path.join(base, '压测24/docs/物理_2.md'), 'utf8') === '第二课',
    loops,
  )
  trace(3, 'C02', '25 批幂等重投无新增', skips === 25 && !names(base).length, skips)
  const p0 = await plan({ topic: '单次提交' })
  const twice = await Promise.all([submit(p0), submit(p0)])
  trace(
    3,
    'C03',
    '并发双击同一预检单仅写一次',
    twice.filter((x) => x.result?.count).length === 1 && twice.filter((x) => x.error).length === 1,
  )
  const issue = async (extra = {}) => submit(await plan({ topic: '覆盖测试', ...extra }))
  await issue()
  const a = await issue({ ids: [collision], policy: 'skip' })
  const p1 = await plan({ ids: [collision], topic: '覆盖测试', policy: 'overwrite' })
  const blocked = await submit(p1)
  const fin = await submit(await plan({ ids: [collision], topic: '覆盖测试', policy: 'overwrite' }), true)
  trace(3, 'C04', '跳过与覆盖二次确认', a.result?.count === 0 && !!blocked.error && fin.result?.count === 1)
  const inputFile = path.join(home, '_ready', id, '物理.md')
  const original = fs.readFileSync(inputFile)
  const pre = await plan({ topic: '复核' })
  fs.appendFileSync(inputFile, '变动')
  const err = await submit(pre)
  fs.writeFileSync(inputFile, original)
  trace(
    4,
    'F01',
    '预检后源件改变拒绝写入',
    !!err.error && !fs.existsSync(path.join(base, '复核')) && !names(base).length,
  )
  const lock = path.join(base, '.skdish-lock')
  const lockplan = await plan({ topic: '并发' })
  blocker = spawn(
    process.execPath,
    [
      '-e',
      "const fs=require('fs');fs.writeFileSync(process.argv[1],JSON.stringify({pid:process.pid,id:'holder'}),{flag:'wx'});console.log('ready');setInterval(()=>{},2000)",
      lock,
    ],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
  )
  await once(blocker.stdout, 'data')
  const held = await submit(lockplan)
  trace(
    4,
    'F02',
    '另一活动进程持锁时不覆写锁',
    !!held.error && JSON.parse(fs.readFileSync(lock)).pid === blocker.pid,
  )
  const end = once(blocker, 'exit')
  blocker.kill()
  await end
  blocker = null
  const stale = await submit(await plan({ topic: '并发' }))
  trace(4, 'F03', '锁持有者退出后有可执行的恢复路径', !!stale.result || !!(await delivery('info')).blocked, {
    rejected: !!stale.error,
    lockPresent: fs.existsSync(lock),
    recoverButton: (await delivery('info')).blocked,
  })
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 1 })
  })
  const handled = await delivery('recover')
  const kept = fs.readdirSync(base).find((n) => n.startsWith('.skdish-review-'))
  if (handled.blocked || !kept || JSON.parse(fs.readFileSync(path.join(base, kept))).id !== 'holder')
    throw Error('未隔离旧锁')
  fs.unlinkSync(path.join(base, kept))
  const retry = await delivery('retry', { id: lockplan.id })
  const rr = await submit(await plan(retry.request))
  trace(4, 'F04', '锁释放后历史台账重投', rr.result?.count === 1 && !names(base).length)
  await app.evaluate(() => {
    const o = process.mainModule.require('node:fs').promises
    global.__qaStat = o.statfs
    o.statfs = async () => ({ bavail: 0, bsize: 4096 })
  })
  const space = await plan({ topic: '磁盘预检' })
  await app.evaluate(() => {
    process.mainModule.require('node:fs').promises.statfs = global.__qaStat
    delete global.__qaStat
  })
  trace(
    4,
    'F05',
    '注入可用空间为零，预检拒绝',
    /空间不足/.test(space.error) && !fs.existsSync(path.join(base, '磁盘预检')),
  )
  const readonly = await plan({ topic: '不可写' })
  await app.evaluate(() => {
    const o = process.mainModule.require('node:fs').promises
    global.__qaMk = o.mkdir
    o.mkdir = async function (p, ...args) {
      if (String(p).includes('.staging-')) throw Object.assign(Error('read only'), { code: 'EROFS' })
      return global.__qaMk(p, ...args)
    }
  })
  const ro = await submit(readonly)
  await app.evaluate(() => {
    process.mainModule.require('node:fs').promises.mkdir = global.__qaMk
    delete global.__qaMk
  })
  trace(
    4,
    'F06',
    '注入目标只读 EROFS，暂存与锁清理',
    !!ro.error && !names(base).length && !fs.existsSync(path.join(base, '不可写')),
  )
  const full = await plan({ topic: '写入不足', channel: 'zip' })
  await app.evaluate(() => {
    const o = process.mainModule.require('node:fs').promises
    global.__qaOpen = o.open
    o.open = async function (p, ...args) {
      const fd = await global.__qaOpen(p, ...args)
      if (String(p).endsWith('bundle')) {
        const w = fd.write.bind(fd)
        let i = 0
        fd.write = async (...a) => {
          if (++i === 3) throw Object.assign(Error('disk full'), { code: 'ENOSPC' })
          return w(...a)
        }
      }
      return fd
    }
  })
  const fullres = await submit(full)
  await app.evaluate(() => {
    process.mainModule.require('node:fs').promises.open = global.__qaOpen
    delete global.__qaOpen
  })
  trace(
    4,
    'F07',
    'ZIP 第三次写入注入 ENOSPC 后无半包',
    !!fullres.error && !names(base).length && !fs.existsSync(path.join(base, full.filename)),
    fullres.error,
  )
  const offline = await delivery('probe')
  trace(4, 'F08', '未启动接收端明确提示离线选项', /离线/.test(offline.error))
  const deep = path.join(base, '目录'.repeat(26), '目录'.repeat(24), '目录'.repeat(24))
  fs.mkdirSync(deep, { recursive: true })
  await choose('choose', deep)
  const d = await plan({ topic: '课'.repeat(60) })
  trace(1, 'I12', '组合路径超过上限，写入前拦截', !!d.error && !fs.readdirSync(deep).length, d.error)
  await choose('choose', base)
  const config = (await api('state')).ai,
    key = randomUUID()
  const stored = await api('config', { config, key })
  const backup = await api('backup')
  const vault = path.join(home, 'profile', 'deepseek.bin')
  trace(
    6,
    'U05',
    '加密凭据不进状态、备份或明文文件',
    stored.ai.configured &&
      !fs.readFileSync(vault).includes(Buffer.from(key)) &&
      !JSON.stringify(stored).includes(key) &&
      !backup.includes(key) &&
      !JSON.parse(backup).deepseek.enabled,
  )
  fs.writeFileSync(vault, 'unreadable vault')
  trace(6, 'U06', '不可解密凭据降级为未配置', !(await api('state')).ai.configured)
  await api('config', { config, clear: true })
  const before = (await items()).length
  await app.close()
  await open()
  trace(
    7,
    'R01',
    '重启素材与回执持久化',
    (await items()).length === before && (await delivery('start')).history.length >= 50,
  )
  const history = (await delivery('info')).history
  trace(
    7,
    'R02',
    '重启后落盘内容与原件完整',
    history.some((x) => x.result === '已送达') &&
      fs.readFileSync(path.join(home, '_originals', seed, '教材.txt'), 'utf8') === '光的折射' &&
      !names(base).length,
  )
  await app.close()
  const db = new DatabaseSync(path.join(home, 'basket.sqlite'), { readOnly: true })
  trace(
    7,
    'R03',
    '菜篮子 SQLite 完整性与外键',
    db.prepare('pragma integrity_check').get().integrity_check === 'ok' &&
      db.prepare('pragma foreign_key_check').all().length === 0,
  )
  db.close()
} catch (e) {
  console.error(e)
  if (ui && !ui.isClosed()) await shot('edge-stop').catch(() => {})
  process.exitCode = 1
} finally {
  if (blocker) blocker.kill()
  if (app) await app.close().catch(() => {})
}

if (!reports.length || reports.some(x=>!x.pass)) throw Error('Failed cases: '+JSON.stringify(reports.filter(x=>!x.pass)))
