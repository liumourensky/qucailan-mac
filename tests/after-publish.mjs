// Terminate the actual writer after replacement but before receipt commit.
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { Store } from '../src/main/storage.ts'
import { Delivery } from '../src/main/delivery.ts'
const child = process.argv[2] === 'child'
const dir = child ? process.argv[3] : fs.mkdtempSync(path.join(os.tmpdir(), '送菜覆盖恢复-'))
assert.ok(path.basename(dir).startsWith('送菜覆盖恢复-'))
const target = path.join(dir, 'target'),
  file = path.join(target, '教学', 'docs', '物理.md')
const config = { channel: 'folder', topic: '教学', policy: 'overwrite', note: '', originals: false }
const signal = new AbortController().signal
const open = () => new Store(path.join(dir, '篮子'))
if (child) {
  const store = open(),
    d = new Delivery(store)
  const plan = await d.preview({ ...config, ids: [process.argv[4]] }, target)
  d.hook = async (phase) => {
    if (phase === 'published') process.exit(37)
  }
  await d.submit(plan, true, signal)
  throw Error('未触发故障')
} else {
  let store
  try {
    store = open()
    const commit = async (s, parent) => {
      const temp = path.join(dir, 'test')
      fs.writeFileSync(temp, s)
      return store.commit(temp, '物理.md', '', '', undefined, parent)
    }
    const root = await commit('原件'),
      id = await commit('替换', root)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, '旧版')
    store.close()
    store = null
    const proc = spawnSync(process.execPath, [fileURLToPath(import.meta.url), 'child', dir, id], {
      windowsHide: true,
    })
    assert.equal(proc.status, 37)
    assert.equal(fs.readFileSync(file, 'utf8'), '替换')
    store = open()
    const d = new Delivery(store)
    assert.ok(store.pref('dish.journal', null))
    assert.ok(fs.readdirSync(target).some((x) => x.startsWith('.staging-')))
    await d.recover()
    await d.recover()
    assert.equal(fs.readFileSync(file, 'utf8'), '旧版')
    assert.deepEqual(fs.readdirSync(target), ['教学'])
    assert.equal(d.history().length, 0)
    const send = async () => d.submit(await d.preview({ ...config, ids: [id] }, target), true, signal)
    assert.equal((await send()).count, 1)
    assert.equal((await send()).count, 0)
    assert.equal(fs.readFileSync(file, 'utf8'), '替换')
    assert.equal(fs.readFileSync(store.file(root), 'utf8'), '原件')
    assert.deepEqual(fs.readdirSync(target), ['教学'])
    assert.equal(store.pref('dish.journal', null), null)
  } finally {
    store?.close()
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8 })
  }
  assert.ok(!fs.existsSync(dir))
  fs.writeFileSync(
    path.join(process.env.QCX_SHOTS, 'after-publish.json'),
    JSON.stringify({
      interruptedAfterReplace: true,
      priorBytesRestored: true,
      phantomReceipts: 0,
      recoveredTwice: true,
      originalIntact: true,
      retryCount: 1,
      repeatCount: 0,
      temporaryEntries: 0,
      removed: true,
    }),
  )
  console.log('PASS after-publish recovery')
}
