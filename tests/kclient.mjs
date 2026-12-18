import { Store } from '../src/main/storage.ts'
import { Delivery } from '../src/main/delivery.ts'
import { receiver } from '../src/main/receiver.ts'
import { fingerprint } from '../src/main/dishzip.ts'
import path from 'node:path'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
const t = process.env.K_TMP
assert.ok(path.basename(t).startsWith('厨房接收验真-'))
const folder = path.join(t, process.env.K_TAG)
fs.mkdirSync(folder)
const store = new Store(path.join(folder, 'basket')),
  d = new Delivery(store)
try {
  let live
  for (let i = 0; !live && i < 40; i++) {
    try {
      live = await receiver()
    } catch {
      await wait(300)
    }
  }
  assert.ok(live && fs.realpathSync.native(live.home).startsWith(fs.realpathSync.native(t) + path.sep))
  const commit = async (name, data, parent) => {
    const f = path.join(folder, 'sample')
    fs.writeFileSync(f, data)
    return store.commit(f, name, '', '', undefined, parent)
  }
  const id = await commit('教材.txt', '测试原文')
  const first = await commit('光的折射.md', '# 光的折射\n\n实验记录', id)
  const second = await commit('作业.txt', '请画出法线。', id)
  const a = {
    channel: 'zip',
    topic: '光学课堂',
    originals: false,
    ids: [first],
    policy: 'rename',
    note: '课内实验',
  }
  const send = async (req, input = '') => {
    const plan = await d.preview(req, folder, live.file, input)
    return d.submit(plan, false, new AbortController().signal)
  }
  const zip = await send(a)
  const imported = await send({ ...a, channel: 'live', ids: [] }, zip.destination)
  const again = await send({ ...a, channel: 'live', ids: [second], existing: true })
  const duplicate = await send({ ...a, channel: 'live', existing: true })
  const lesson = await live.call('/lessons/' + encodeURIComponent(a.topic))
  assert.equal(lesson.files.processed.length, 2)
  assert.equal(duplicate.count, 0)
  for (const x of [first, second])
    assert.equal(
      (await fingerprint(path.join(imported.destination, 'docs', store.item(x).name))).sha256,
      store.item(x).sha256,
    )
  assert.equal(JSON.parse(fs.readFileSync(path.join(again.destination, 'lesson_meta.json'))).id, a.topic)
  const bad = { ...a, channel: 'live', topic: '回滚试验' }
  d.hook = async (phase) => {
    if (phase === 'published') throw Error('injected')
  }
  await assert.rejects(send(bad))
  assert.ok(!fs.existsSync(path.join(live.base, bad.topic)))
  assert.ok(!fs.readdirSync(live.base).some((f) => f.startsWith('.staging')))
  // Simulate an exception before the response is recorded, with the real receiver already committed.
  d.hook = async (phase) => {
    if (phase === 'created') throw Error('response not recorded')
  }
  const lost = { ...bad, topic: '创建响应中断' }
  await assert.rejects(send(lost), /response not recorded/)
  assert.equal(store.pref('dish.journal', null), null)
  assert.ok(!fs.existsSync(path.join(live.base, lost.topic)))
  assert.ok(!(await receiver()).lessons.some((x) => x.id === lost.topic))
  console.log('PASS lost response, recovered by unique marker')
  console.log('PASS receiver', live.version, lesson.files.processed.length, 'files, dedup, rollback')
} finally {
  store.close()
}
