import { Store } from '../src/main/storage.ts'
import { Delivery } from '../src/main/delivery.ts'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
const records = []
for (const mode of ['loss', 'zero', 'nested', 'emptylock', 'race', 'changed', 'img', 'sameretry', 'samedata']) {
  const t = fs.mkdtempSync(path.join(process.env.QA_ROOT, '事务-')),
    base = path.join(t, '收件'),
    file = path.join(base, '课题', 'docs', '习题.md')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const store = new Store(path.join(t, 'basket'))
  const d = new Delivery(store)
  const add = async (name, txt, parent, imgs) => {
    const p = path.join(t, 'temp')
    fs.writeFileSync(p, txt)
    return store.commit(p, name, '', '', imgs, parent)
  }
  const src = await add('教材.txt', '原件')
  const f = async (body) => add('习题.md', body, src)
  const id = await f('新稿'),
    o = await add('原案.md', '前案', src)
  const req = { ids: [id], topic: '课题', policy: 'overwrite', note: '', originals: false, channel: 'folder' }
  const preview = async (r = {}) => d.preview({ ...req, ...r }, base)
  const go = (p) => d.submit(p, true, new AbortController().signal)
  const val = () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null)
  const rec = (caseName, ok, fields) => {
    records.push({ mode, caseName, pass: !!ok, ...fields })
    console.log(mode, ok, fields)
  }
  try {
    fs.writeFileSync(file, '旧稿')
    if (mode === 'loss') {
      d.hook = async (phase, p) => {
        if (phase === 'published') {
          const j = store.pref('dish.journal', null)
          fs.unlinkSync(path.join(j.stage, 'old-0'))
          throw Error('backup unavailable')
        }
      }
      await assert.rejects(go(await preview()))
      rec('覆盖备份丢失后应停止破坏并保留恢复记录', !!val() && !!store.pref('dish.journal', null), {
        final: val(),
        journal: !!store.pref('dish.journal', null),
      })
    }
    if (mode === 'zero') {
      fs.writeFileSync(file, '')
      let passed = false
      try {
        await go(await preview())
        passed = val() === '新稿'
      } catch {}
      rec('零字节同名目标显式覆盖', passed, { final: val() })
    }
    if (mode === 'nested') {
      fs.unlinkSync(file)
      const other = path.join(base, '课题', 'docs', '夹层')
      fs.mkdirSync(other)
      fs.writeFileSync(path.join(other, '别名.md'), '新稿')
      const p = await preview()
      fs.renameSync(path.join(other, '别名.md'), path.join(other, '迁移.md'))
      const a = await go(p)
      rec('同内容文件原地改名后不重复投递', a.count === 0, { count: a.count })
    }
    if (mode === 'emptylock') {
      const p = await preview()
      const lock = path.join(base, '.skdish-lock')
      fs.writeFileSync(lock, '')
      store.set('dish.journal', {
        base,
        id: p.id,
        stage: path.join(base, '.staging-' + p.id),
        actions: [],
        dirs: [],
        topic: '课题',
        creating: false,
        index: false,
        runtime: '',
      })
      await d.recover()
      let ok = true
      try {
        await go(p)
      } catch {
        ok = false
      }
      rec('空锁文件重启后能恢复或明确告警', ok || !!store.pref('dish.journal', null), {
        locked: fs.existsSync(lock),
        journal: !!store.pref('dish.journal', null),
      })
    }
    if (mode === 'race') {
      fs.unlinkSync(file)
      d.hook = async (phase, p) => {
        if (phase === 'copied') fs.writeFileSync(file, '他人稿')
      }
      await assert.rejects(go(await preview()))
      rec('复制中出现他人同名稿时保护他人稿', val() === '他人稿', { final: val() })
    }
    if (mode === 'changed') {
      let count = 0
      d.hook = async (phase, p) => {
        if (phase === 'published' && ++count === 2) {
          fs.writeFileSync(p, '他人改动')
          throw Error('stop')
        }
      }
      await assert.rejects(go(await preview({ ids: [id, o] })))
      const old = val(),
        journal = !!store.pref('dish.journal', null)
      rec('第二件外部改动后第一件仍应独立回退', old === '旧稿', {
        first: old,
        journal,
        other: fs.readFileSync(path.join(path.dirname(file), '原案.md'), 'utf8'),
      })
    }
    if (mode === 'img') {
      const imgs = path.join(t, 'images')
      fs.mkdirSync(imgs)
      fs.writeFileSync(path.join(imgs, 'img-1.png'), 'illustration')
      const article = await add('插图.md', '![](images/img-1.png)', src, imgs)
      const one = await preview({ ids: [article] })
      await go(one)
      const image = path.join(base, '课题', ...one.files.find((x) => x.path.endsWith('.png')).path.split('/'))
      fs.writeFileSync(image, 'changed')
      const two = await preview({ ids: [article], policy: 'rename' })
      await go(two)
      const doc = path.join(base, '课题', two.files.find((x) => x.path.endsWith('.md')).path)
      const linked = path.join(path.dirname(doc), fs.readFileSync(doc, 'utf8').match(/\(([^)]+)\)/)[1])
      const third = await preview({ ids: [article], policy: 'rename' })
      rec(
        'Markdown 文档新版本按实际引用复读，旧版本独立保留',
        fs.readFileSync(linked, 'utf8') === 'illustration' &&
          fs.readFileSync(image, 'utf8') === 'changed' &&
          third.files.length === 0,
        {
          actions: two.entries.map((x) => x.action),
          linked: fs.readFileSync(linked, 'utf8'),
          old: fs.readFileSync(image, 'utf8'),
          retry: third.files.length,
        },
      )
    }
    if (mode === 'sameretry') {
      const one = await go(await preview({ channel: 'zip' }))
      const two = await go(await preview({ channel: 'zip' }))
      rec('相同包重投跳过且摘要一致', two.count === 0 && one.hash === two.hash, { count: two.count })
    }
    if (mode === 'samedata') {
      const one = await go(await preview({ channel: 'zip' }))
      const p = await preview({ channel: 'zip', policy: 'skip', ids: [o] })
      const two = await go(p)
      rec('不同内容同名跳过能区分原包与待送摘要', two.hash !== one.hash, {
        skipped: two.count === 0,
        receiptShowsPriorHash: two.hash === one.hash,
      })
    }
  } finally {
    store.close()
  }
}
fs.writeFileSync(path.join(process.env.QCX_SHOTS, 'white-disk.json'), JSON.stringify(records, null, 2))
assert.ok(records.length===9 && records.every(x=>x.pass))
