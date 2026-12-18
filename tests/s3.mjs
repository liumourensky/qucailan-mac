import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { Store } from '../src/main/storage.ts'
import { Delivery } from '../src/main/delivery.ts'
import { inspect, leaf, relative } from '../src/main/dishzip.ts'
import { Gateway } from '../src/main/gateway.ts'
import { defaults } from '../src/shared/studio.ts'
import { zipSync } from 'fflate'
const fixture = (fn) => async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '送菜测试-'))
  const store = new Store(path.join(dir, 'basket')),
    target = path.join(dir, 'target')
  fs.mkdirSync(target)
  const commit = async (name, body, parent) => {
    const f = path.join(dir, 'test')
    fs.writeFileSync(f, body)
    return store.commit(f, name, '', '', undefined, parent)
  }
  try {
    const root = await commit('原题.txt', '测试原件')
    const a = await commit('教案.md', '第一课', root),
      b = await commit('教案.md', '第二课', root),
      c = await commit('副本.md', '第一课', root)
    const d = new Delivery(store),
      r = {
        channel: 'folder',
        ids: [a, b, c],
        topic: '物理',
        policy: 'rename',
        note: '教学',
        originals: false,
      }
    const prepare = (delta = {}) => d.preview({ ...r, ...delta }, target)
    const send = (p, yes = false, signal = new AbortController().signal) => d.submit(p, yes, signal)
    const lesson = path.join(target, '物理'),
      file = path.join(lesson, 'docs', '教案.md')
    await fn({ target, lesson, file, d, r, prepare, send, store, root, a, b, c })
    assert.ok(!fs.readdirSync(target).some((x) => x.startsWith('.')))
    assert.equal(fs.readFileSync(store.file(root), 'utf8'), '测试原件')
    assert.equal(store.rows().length, 4)
    assert.equal(store.pref('dish.journal', null), null)
  } finally {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8 })
  }
}
for (const overwrite of [false, true]) {
  test(
    '回退前核对发布件身份，保护同名同字节的外部替换件 ' + (overwrite ? '覆盖' : '新增'),
    fixture(async ({ d, prepare, send, target, file, a, b }) => {
      if (overwrite) await send(await prepare({ ids: [a] }))
      let replacement
      d.hook = async (phase, output) => {
        if (phase !== 'published') return
        const other = path.join(target, '另存')
        fs.copyFileSync(output, other)
        fs.renameSync(other, output)
        replacement = fs.statSync(output, { bigint: true }).ino
        throw Error('发布后外部程序用独立副本替换了文件')
      }
      await assert.rejects(send(await prepare({ ids: [b], policy: 'overwrite' }), true))
      assert.equal(d.recoveryInfo().blocked, true)
      await assert.rejects(d.recover())
      assert.equal(fs.statSync(file, { bigint: true }).ino, replacement)
      assert.equal(fs.readFileSync(file, 'utf8'), '第二课')
      const moved = path.join(target, '教师另存.md')
      fs.renameSync(file, moved)
      await d.recover()
      await d.recover()
      assert.equal(fs.readFileSync(moved, 'utf8'), '第二课')
      if (overwrite) assert.equal(fs.readFileSync(file, 'utf8'), '第一课')
      else assert.equal(fs.existsSync(file), false)
      assert.equal(d.history().length, Number(overwrite))
    }),
  )
}
test('Windows 保留字、超长中文、路径穿越', () => {
  for (const x of ['../a', 'CON.txt', 'a/../x', 'C:/a', 'a\\b', 'x:ads', 'aux.png', 'a./b', 'foo /v'])
    assert.throws(() => relative(x))
  assert.equal(leaf('con.txt'), '_con.txt')
  assert.ok(Array.from(leaf('课'.repeat(190) + '.md')).length <= 64)
})
test(
  '磁盘同批去重、重名编号和重复投递',
  fixture(async ({ prepare, send, file }) => {
    const p = await prepare()
    assert.deepEqual(
      p.entries.map((x) => x.action),
      ['新增', '自动编号', '同内容跳过'],
    )
    await send(p)
    assert.equal(fs.readFileSync(file, 'utf8'), '第一课')
    assert.equal(fs.readFileSync(file.replace('.md', '_2.md'), 'utf8'), '第二课')
    assert.equal((await send(await prepare())).count, 0)
  }),
)
test(
  '跳过、显式覆盖与恢复',
  fixture(async ({ prepare, send, file, a, b }) => {
    await send(await prepare({ ids: [a] }))
    assert.equal((await send(await prepare({ policy: 'skip', ids: [b] }))).count, 0)
    const p = await prepare({ policy: 'overwrite', ids: [b] })
    await assert.rejects(send(p))
    assert.equal(fs.readFileSync(file, 'utf8'), '第一课')
    await send(p, true)
    assert.equal(fs.readFileSync(file, 'utf8'), '第二课')
  }),
)
for (const mode of ['取消', '篡改', '覆盖后失败', '磁盘写失败', '锁冲突', '预检后变化'])
  test(
    '磁盘故障 ' + mode,
    fixture(async ({ prepare, send, file, target, d, a, b }) => {
      await send(await prepare({ ids: [a] }))
      const p = await prepare({ policy: 'overwrite', ids: [b] }),
        ctrl = new AbortController()
      d.hook = async (phase, f) => {
        if (mode === '取消' && phase === 'copied') ctrl.abort()
        if (mode === '篡改' && phase === 'copied') fs.appendFileSync(f, 'x')
        if (mode === '覆盖后失败' && phase === 'published') throw Error()
        if (mode === '磁盘写失败' && phase === 'begin') fs.mkdirSync(path.join(f, '0'))
      }
      const lock = path.join(target, '.skdish-lock')
      if (mode === '锁冲突') fs.writeFileSync(lock, 'busy')
      if (mode === '预检后变化') fs.writeFileSync(file, '已更改')
      await assert.rejects(send(p, true, ctrl.signal))
      if (mode === '锁冲突') {
        assert.equal(fs.readFileSync(lock, 'utf8'), 'busy')
        fs.unlinkSync(lock)
      }
      assert.equal(fs.readFileSync(file, 'utf8'), mode === '预检后变化' ? '已更改' : '第一课')
      d.hook = null
      await send(await prepare({ policy: 'overwrite', ids: [b] }), true)
      assert.equal(fs.readFileSync(file, 'utf8'), '第二课')
    }),
  )
test(
  '送菜包 SHA-256、Oxum、原件、异地解包与防篡改',
  fixture(async ({ prepare, send, target, d, r, file }) => {
    const p = await prepare({ channel: 'zip', originals: true }),
      zip = (await send(p)).destination,
      s = new AbortController().signal
    const m = await inspect(zip, s)
    assert.equal(m.files.length, 3)
    assert.ok(m.includesOriginals)
    assert.equal((await send(await prepare({ channel: 'zip', originals: true }))).count, 0)
    await send(await d.preview({ ...r, ids: [] }, target, '', zip))
    assert.equal(fs.readFileSync(file, 'utf8'), '第一课')
    const buf = fs.readFileSync(zip),
      pos = buf.lastIndexOf(Buffer.from('第一课'))
    assert.ok(pos > 0)
    buf[pos] ^= 1
    fs.writeFileSync(zip, buf)
    await assert.rejects(inspect(zip, s))
  }),
)
test(
  '真实 Zip-Slip 包拒绝',
  fixture(async ({ target }) => {
    const file = path.join(target, 'evil.zip')
    fs.writeFileSync(
      file,
      zipSync(
        { '../越界.txt': new Uint8Array([1]), a: new Uint8Array([2]), b: new Uint8Array([3]) },
        { level: 0 },
      ),
    )
    await assert.rejects(inspect(file, new AbortController().signal))
    assert.ok(!fs.existsSync(path.join(target, '..', '越界.txt')))
  }),
)
for (const [name, status, content, finish] of [
  ['余额不足', 402],
  ['内容过大', 413],
  ['限流', 429],
  ['回复为空', 200, '   '],
  ['未完成', 200, '{"text":"草稿"}'],
  ['截断', 200, '{}', 'length'],
  ['成功', 200, '{"text":"结构化草稿"}', 'stop'],
])
  test('DeepSeek ' + name, async () => {
    let v, request
    const g = new Gateway(
      { ...defaults, enabled: true },
      { read: () => v, write: (x) => (v = x) },
      async (_, o) => {
        request = JSON.parse(o.body)
        return Response.json({ choices: [{ message: { content }, finish_reason: finish }] }, { status })
      },
    )
    g.save(g.c, randomUUID())
    const out = await g.request('list', '光学')
    assert.equal(request.thinking.type, 'disabled')
    assert.equal(request.response_format.type, 'json_object')
    assert.equal(out.online, name === '成功')
    assert.ok(out.notice.includes(name) || name === '成功')
  })
test(
  '覆盖时保留同批仍需的旧内容',
  fixture(async ({ prepare, send, file, a, b, c }) => {
    await send(await prepare({ ids: [a] }))
    const p = await prepare({ policy: 'overwrite', ids: [b, c] })
    assert.deepEqual(
      p.entries.map((x) => x.action),
      ['自动编号', '同内容跳过'],
    )
    await send(p, true)
    assert.equal(fs.readFileSync(file, 'utf8'), '第一课')
    assert.equal(fs.readFileSync(file.replace('.md', '_2.md'), 'utf8'), '第二课')
    assert.equal((await send(await prepare({ policy: 'overwrite', ids: [b, c] }), true)).count, 0)
  }),
)
test(
  '包暂存损坏自动清理，重新导出成功',
  fixture(async ({ prepare, send, d, target }) => {
    const p = await prepare({ channel: 'zip' })
    d.hook = async (phase, f) => {
      if (phase === 'packed') fs.truncateSync(f, 32)
    }
    await assert.rejects(send(p))
    assert.deepEqual(fs.readdirSync(target), [])
    d.hook = undefined
    assert.equal((await send(await prepare({ channel: 'zip' }))).count, 2)
  }),
)

for (const fault of ['missing', 'corrupt', 'edit'])
  test(
    '复原保护并重试 ' + fault,
    fixture(async ({ a, b, c, prepare, send, d, file, store, target }) => {
      await send(await prepare({ ids: [a] }))
      const actual = await prepare({ ids: [b], policy: 'overwrite' })
      d.hook = async (phase) => {
        if (phase !== 'published') return
        const backup = path.join(store.pref('dish.journal', null).stage, 'old-0')
        if (fault === 'missing') fs.unlinkSync(backup)
        if (fault === 'corrupt') fs.writeFileSync(backup, '损坏')
        if (fault === 'edit') fs.writeFileSync(file, '教师修改')
        throw Error()
      }
      await assert.rejects(send(actual, true))
      const expected = fault === 'edit' ? '教师修改' : '第二课'
      assert.equal(fs.readFileSync(file, 'utf8'), expected)
      const j = store.pref('dish.journal', null)
      assert.ok(j.issues.length)
      await assert.rejects(d.recover())
      assert.equal(fs.readFileSync(file, 'utf8'), expected)
      assert.ok(fs.existsSync(j.stage))
      if (fault === 'edit') fs.renameSync(file, path.join(target, '教师保留.md'))
      else fs.writeFileSync(path.join(j.stage, 'old-0'), '第一课')
      await d.recover()
      await d.recover()
      assert.equal(fs.readFileSync(file, 'utf8'), '第一课')
      if (fault === 'edit')
        assert.equal(fs.readFileSync(path.join(target, '教师保留.md'), 'utf8'), '教师修改')
      assert.equal(d.history().length, 1)
    }),
  )
test(
  '第二件冲突仍回退第一件，不覆盖第三方稿件',
  fixture(async ({ prepare, send, d, file, store }) => {
    let n = 0
    d.hook = async (phase, f) => {
      if (phase === 'published' && ++n === 2) {
        fs.writeFileSync(f, '外部修订')
        throw Error()
      }
    }
    await assert.rejects(send(await prepare()))
    assert.ok(!fs.existsSync(file))
    assert.equal(store.pref('dish.journal', null).actions[0].reverted, true)
    const second = file.replace('.md', '_2.md')
    assert.equal(fs.readFileSync(second, 'utf8'), '外部修订')
    fs.renameSync(second, file)
    await d.recover()
    assert.equal(fs.readFileSync(file, 'utf8'), '外部修订')
  }),
)
test(
  '其他副本留下待恢复现场时拒绝新写入',
  fixture(async ({ target, prepare, send, file }) => {
    const p = await prepare()
    const stage = path.join(target, '.staging-' + p.id)
    fs.mkdirSync(stage)
    fs.writeFileSync(path.join(stage, 'old-0'), '原文')
    await assert.rejects(send(p), /未恢复批次/)
    assert.equal(fs.readFileSync(path.join(stage, 'old-0'), 'utf8'), '原文')
    assert.ok(!fs.existsSync(file))
    fs.unlinkSync(path.join(stage, 'old-0'))
    fs.rmdirSync(stage)
  }),
)
test(
  '空旧件覆盖失败仍完整还原',
  fixture(async ({ target, prepare, send, file, d }) => {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, '')
    d.hook = async (phase) => {
      if (phase === 'published') throw Error()
    }
    await assert.rejects(send(await prepare({ policy: 'overwrite' }), true))
    assert.equal(fs.statSync(file).size, 0)
  }),
)
test(
  '陈旧锁二次核对，拒绝隔离已换成活动进程的锁',
  fixture(async ({ target, prepare, send, d }) => {
    const lock = path.join(target, '.skdish-lock')
    const p = await prepare()
    fs.writeFileSync(lock, '')
    await assert.rejects(send(p))
    assert.ok(d.recoveryInfo().lockReview)
    fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, id: 'other' }))
    await assert.rejects(d.recover(true))
    assert.equal(JSON.parse(fs.readFileSync(lock)).id, 'other')
    fs.unlinkSync(lock)
    await d.recover()
    assert.equal(d.recoveryInfo().blocked, false)
  }),
)
test(
  '打包跳过分列已存在和计划摘要',
  fixture(async ({ prepare, send, a, b }) => {
    const one = await send(await prepare({ ids: [a], channel: 'zip' }))
    const two = await send(await prepare({ ids: [b], channel: 'zip', policy: 'skip' }))
    assert.equal(two.count, 0)
    assert.equal(two.priorHash, one.hash)
    assert.notEqual(two.hash, two.priorHash)
    assert.equal(two.hashLabel, '待送清单')
  }),
)

test(
  '去重引用的已有文件在发布期间消失时禁止成功回执',
  fixture(async ({ a, b, c, d, file, prepare, send }) => {
    await send(await prepare({ ids: [a] }))
    const plan = await prepare({ ids: [b, c] })
    d.hook = async (phase) => {
      if (phase === 'published') fs.unlinkSync(file)
    }
    await assert.rejects(send(plan), /内容已变化/)
    assert.equal(d.history().length, 1)
    assert.ok(!fs.existsSync(file.replace('.md', '_2.md')))
  }),
)
test('对入篮附图单独验真，删除或更改图片均阻断', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '图文校验-'))
  const store = new Store(path.join(dir, '篮'))
  try {
    const file = path.join(dir, '图文.md'),
      imgs = path.join(dir, 'images'),
      target = path.join(dir, '接收')
    fs.mkdirSync(imgs)
    fs.mkdirSync(target)
    fs.writeFileSync(file, '![](images/img-1.png)')
    fs.writeFileSync(path.join(imgs, 'img-1.png'), 'a')
    const id = await store.commit(file, '图文.md', '', '', imgs)
    const d = new Delivery(store)
    const pre = () =>
      d.preview({ ids: [id], policy: 'rename', channel: 'folder', topic: '示例', originals: true }, target)
    const f = store.file(id, 'img-1.png')
    assert.equal((await pre()).files.length, 2)
    fs.writeFileSync(f, 'b')
    await assert.rejects(pre(), /插图与入篮时不一致/)
    fs.unlinkSync(f)
    await assert.rejects(pre(), /插图数量/)
    fs.rmdirSync(path.dirname(f))
    await assert.rejects(pre(), /附件目录缺失/)
    assert.deepEqual(fs.readdirSync(target), [])
  } finally {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8 })
  }
})

for (const fault of ['unknown', 'hold', 'subfolder']) {
  test(
    '二次恢复保留暂存区外来内容 ' + fault,
    fixture(async ({ prepare, send, d, target, store, file, a, b }) => {
      await send(await prepare({ ids: [a] }))
      let foreign
      d.hook = async (phase) => {
        if (phase !== 'published') return
        const j = store.pref('dish.journal', null)
        if (fault === 'hold') {
          fs.renameSync(file, path.join(j.stage, 'pending-old-0'))
          foreign = path.join(j.stage, 'pending-old-0')
        } else {
          const folder = fault === 'subfolder' ? path.join(j.stage, '教师备份') : j.stage
          if (folder !== j.stage) fs.mkdirSync(folder)
          foreign = path.join(folder, '另存稿.txt')
        }
        fs.writeFileSync(foreign, '教师另存')
        throw Error('中断')
      }
      await assert.rejects(send(await prepare({ policy: 'overwrite', ids: [b] }), true))
      assert.ok(fs.existsSync(foreign), '应保留外部内容')
      await assert.rejects(d.recover())
      assert.equal(fs.readFileSync(foreign, 'utf8'), '教师另存')
      assert.ok(d.recoveryInfo().blocked)
      fs.renameSync(foreign, path.join(target, '教师另存.txt'))
      if (fault === 'subfolder') fs.rmdirSync(path.dirname(foreign))
      await d.recover()
      await d.recover()
      assert.equal(fs.readFileSync(file, 'utf8'), '第一课')
      assert.equal(fs.readFileSync(path.join(target, '教师另存.txt'), 'utf8'), '教师另存')
      assert.equal(d.history().length, 1)
    }),
  )
}
test(
  '回执已提交时清理受阻，保留回执并单独重试清理',
  fixture(async ({ d, prepare, send, target, file, store, a }) => {
    let extra
    d.hook = async (phase) => {
      if (phase === 'published') {
        extra = path.join(store.pref('dish.journal', null).stage, '外部记录.txt')
        fs.writeFileSync(extra, '他人记录')
      }
    }
    await assert.rejects(send(await prepare({ ids: [a] })))
    assert.equal(fs.readFileSync(file, 'utf8'), '第一课')
    assert.equal(d.history().length, 1)
    assert.ok(d.recoveryInfo().cleanupOnly)
    await assert.rejects(d.recover())
    assert.equal(fs.readFileSync(extra, 'utf8'), '他人记录')
    fs.renameSync(extra, path.join(target, '保留记录.txt'))
    await d.recover()
    assert.equal(fs.readFileSync(file, 'utf8'), '第一课')
    assert.equal(d.history().length, 1)
  }),
)

for (const [channel, name] of [
  ['zip', 'bundle'],
  ['folder', '0'],
]) {
  test(
    '暂存槽被外部文件占用时不清除 ' + channel,
    fixture(async ({ prepare, send, d, target, store, a }) => {
      let extra
      d.hook = async (phase, stage) => {
        if (phase === 'begin') {
          extra = path.join(stage, name)
          fs.writeFileSync(extra, '外部资料')
        }
      }
      await assert.rejects(send(await prepare({ channel, ids: [a] })))
      assert.ok(d.recoveryInfo().blocked)
      assert.equal(fs.readFileSync(extra, 'utf8'), '外部资料')
      fs.renameSync(extra, path.join(target, '保留记录.txt'))
      await d.recover()
      assert.equal(d.history().length, 0)
    }),
  )
}
test(
  '暂存文件换成外部同名文件时保留外部副本',
  fixture(async ({ prepare, send, d, target, a }) => {
    let extra
    d.hook = async (phase, file) => {
      if (phase === 'copied') {
        extra = file
        const src = path.join(target, '其他')
        fs.writeFileSync(src, '其他内容')
        fs.renameSync(src, file)
      }
    }
    await assert.rejects(send(await prepare({ ids: [a] })))
    assert.ok(d.recoveryInfo().blocked)
    assert.equal(fs.readFileSync(extra, 'utf8'), '其他内容')
    fs.renameSync(extra, path.join(target, '保留记录.txt'))
    await d.recover()
    assert.equal(d.history().length, 0)
  }),
)
