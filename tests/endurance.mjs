// A seeded state machine over real SQLite profiles and independently re-opened file trees.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Store } from '../src/main/storage.ts'
import { Delivery } from '../src/main/delivery.ts'
import { inspect } from '../src/main/dishzip.ts'
import { setTimeout as wait } from 'node:timers/promises'
let seed = Number(process.env.QA_SEED) || 1729
const initial = seed
function random(n) {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
  return seed % n
}
const rounds = Number(process.env.QA_TRIALS || 80)
const stats = {
  seed: initial,
  rounds,
  accepted: 0,
  aborted: 0,
  repaired: 0,
  retries: 0,
  packs: 0,
  skipped: 0,
  checks: 0,
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), '送菜耐久-'))
const receipt = path.join(tmp, '收件')
const home = path.join(tmp, '篮子')
fs.mkdirSync(receipt)
let store = new Store(home),
  d = new Delivery(store)
const restart = async () => {
  store.close()
  store = new Store(home)
  d = new Delivery(store)
  await d.recover()
}
const add = async (name, content, root) => {
  const file = path.join(tmp, 'x')
  fs.writeFileSync(file, content)
  return store.commit(file, name, '', '', undefined, root)
}
const sig = () => new AbortController().signal
const tree = () => {
  let r = {}
  for (const f of fs.readdirSync(receipt, { recursive: true }).sort()) {
    assert.ok(!f.startsWith('.'))
    const p = path.join(receipt, f)
    if (fs.statSync(p).isFile()) r[f] = fs.readFileSync(p).toString('base64')
  }
  return r
}
try {
  const root = await add('样本.txt', '原题')
  const data = []
  for (let i = 0; i < 12; i++) {
    const body = '实验 ' + initial + ' ' + i + ' 🧪'.repeat(random(50))
    const id = await add(['作业', '小结', '示例', '第①题'][i % 4] + '.md', body, root)
    data.push({ id, body })
  }
  for (let i = 0; i < rounds; i++) {
    const topic = ['物理', 'é化学', 'NUL', '温度 🌡️', '课堂'][random(5)]
    const chosen = new Set()
    for (let j = 0, n = random(5) + 1; j < n; j++) chosen.add(data[random(data.length)].id)
    const req = {
      ids: [...chosen],
      topic,
      policy: ['rename', 'skip', 'overwrite'][random(3)],
      channel: random(9) ? 'folder' : 'zip',
      originals: false,
      note: '',
    }
    const before = tree()
    const p = await d.preview(req, receipt)
    let seen = 0
    const ctrl = new AbortController()
    const fail = p.files.length && random(5) === 0
    const hit = fail ? random(req.channel === 'zip' ? 1 : p.files.length) + 1 : 0
    let copy
    d.hook = async (phase, file) => {
      if (phase !== 'published' || ++seen !== hit) return
      const j = store.pref('dish.journal', null)
      const backup = path.join(j.stage, j.actions.at(-1).slot)
      if (fs.existsSync(backup) && random(2)) {
        copy = { backup, data: fs.readFileSync(backup) }
        fs.writeFileSync(backup, '测试损坏')
      }
      ctrl.abort()
    }
    if (fail) {
      await assert.rejects(d.submit(p, true, ctrl.signal))
      if (copy) {
        assert.ok(d.recoveryInfo().blocked)
        await assert.rejects(d.recover())
        fs.writeFileSync(copy.backup, copy.data)
        stats.repaired++
      }
      await restart()
      assert.deepEqual(tree(), before)
      stats.aborted++
    } else {
      const rec = await d.submit(p, true, sig())
      if (!p.files.length) {
        assert.deepEqual(tree(), before)
        stats.skipped++
      } else {
        if (req.channel === 'zip') {
          const m = await inspect(rec.destination, sig())
          assert.equal(m.files.length, rec.count)
          stats.packs++
        } else {
          for (const f of p.files) {
            const dest = path.join(p.output, f.path)
            assert.deepEqual(fs.readFileSync(dest), fs.readFileSync(f.src))
            stats.checks++
          }
        }
        stats.accepted++
      }
      if (i % 7 === 0) await restart()
      const next = await d.preview(req, receipt)
      assert.equal(next.files.length, 0, '重投产生重复内容')
      const retry = await d.submit(next, true, sig())
      assert.equal(retry.count, 0)
      stats.retries++
    }
    assert.equal(store.pref('dish.journal', null), null)
    assert.equal(store.db.prepare('pragma integrity_check').get().integrity_check, 'ok')
    assert.equal(store.db.prepare('pragma foreign_key_check').all().length, 0)
    if (process.env.QA_DELAY) await wait(Number(process.env.QA_DELAY))
  }
  assert.equal(fs.readFileSync(store.file(root), 'utf8'), '原题')
  for (const row of data) assert.equal(fs.readFileSync(store.file(row.id), 'utf8'), row.body)
  console.log(JSON.stringify(stats))
} finally {
  store.close()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 8 })
}
