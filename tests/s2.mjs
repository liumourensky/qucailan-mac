import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Gateway } from '../src/main/gateway.ts'
import {
  defaults,
  allowed,
  validRule,
  history,
  validMedia,
  filters,
  range,
  clean,
  local,
  config,
  grants,
} from '../src/shared/studio.ts'
const c = { ...defaults, enabled: true, timeout: 2 }
function create(send) {
  let v
  const g = new Gateway(c, { read: () => v, write: (x) => (v = x) }, send)
  return g
}
const m = { mode: 'split', volume: 1, rate: 2, fade: 3, regions: [{ a: 0, b: 2 }] }
test('分段边界、超界、零长度、非数值', () => {
  assert.ok(validMedia(m, 5))
  for (const bad of [
    { rate: 0 },
    { volume: 4 },
    { fade: 11 },
    { mode: 'pipe' },
    { regions: [{ a: 2, b: 2 }] },
    { regions: [{ a: -1, b: 2 }] },
    { regions: [{ a: 0, b: 9 }] },
    { rate: NaN },
  ])
    assert.ok(!validMedia({ ...m, ...bad }, 5))
})
test('导出滤镜按语速换算时长、淡入淡出不重叠', () =>
  assert.match(filters(m, m.regions[0]), /atempo=2,afade=t=in:d=0.5,afade=t=out:st=0.5:d=0.5/))
test('页码区间保序并去重', () => assert.deepEqual(range('2,4-6,1,2', 9), [1, 3, 4, 5, 0]))
test('非法页码拒绝', () => {
  for (const s of ['0', '2-1', '3-11', 'NaN', '2a']) assert.throws(() => range(s, 7))
})
test('非破坏操作栈可还原', () => {
  const original = { w: 640 },
    before = [original]
  const after = history(before, { w: 300 })
  assert.equal(after[0], original)
  assert.equal(before.length, 1)
  assert.equal(history(after, null).at(-1), null)
})
test('本地按教学用途归类', () =>
  assert.match(local('group', '听力.mp3\n实验.mp4'), /听力与朗读[\s\S]*课堂演示/))
test('DeepSeek 禁用或无密钥时不请求', async () => {
  let n = 0
  const g = create(async () => {
    n++
  })
  assert.equal((await g.request('proof', '中文')).online, false)
  g.save(defaults, randomUUID())
  assert.equal((await g.request('summary', '摘要')).online, false)
  assert.equal(n, 0)
})
test('换地址清除密钥，回切也不恢复', () => {
  const g = create()
  g.save(c, randomUUID())
  assert.equal(g.status().configured, true)
  g.save({ ...c, url: 'https://example.org/v1' })
  g.save(c)
  assert.equal(g.status().configured, false)
})
test('禁用 URL 口令、参数和明文传输', () => {
  for (const url of ['http://example.org', 'https://a:b@example.org', 'https://example.org?a=b', 'file:///x'])
    assert.throws(() => config({ ...c, url }))
})
test('正文、响应、状态和错误去敏', async () => {
  const secret = randomUUID()
  let ok = false
  const g = create(async (u, o) => {
    ok = !o.body.includes(secret) && o.redirect === 'error' && o.credentials === 'omit'
    return Response.json({ choices: [{ finish_reason:'stop', message: { content: '内容 ' + secret } }] })
  })
  g.save(c, secret)
  const r = await g.request('tags', 'hello ' + secret)
  assert.ok(ok && r.online)
  assert.ok(!JSON.stringify([r, g.status()]).includes(secret))
  assert.equal(clean('D' + ':\\' + randomUUID() + '\\file'), '[已隐藏]')
})
for (const [label, send] of [
  ['重定向', async () => new Response(null, { status: 302 })],
  ['服务异常', async () => new Response('bad', { status: 503 })],
  ['畸形 JSON', async () => new Response('not json')],
  [
    '网络错误',
    async () => {
      throw Error('untrusted message')
    },
  ],
])
  test(label + ' 仅返回本地草稿', async () => {
    const g = create(send)
    g.save(c, randomUUID())
    const r = await g.request('summary', '文本')
    assert.ok(!r.online && r.text.includes('文本') && !JSON.stringify(r).includes('untrusted'))
  })
for (const cancel of [true, false])
  test(cancel ? '中途取消降级' : '超时降级', async () => {
    const g = create(
      async (_, o) =>
        new Promise((resolve, reject) => o.signal.addEventListener('abort', reject, { once: true })),
    )
    g.save(c, randomUUID())
    const r = g.request('summary', '测试')
    if (cancel) g.cancel()
    assert.match((await r).notice, cancel ? /取消/ : /超时/)
  })
test('MCP 默认关闭及权限逐级收敛', () => {
  assert.deepEqual(allowed('off'), [])
  assert.deepEqual(allowed('read'), grants.slice(0, 2))
  assert.deepEqual(allowed('draft'), grants.slice(0, 3))
  assert.deepEqual(allowed('prepare'), grants)
})
test('MCP 规则只能收紧', () =>
  assert.deepEqual(allowed('read', { version: 1, tools: grants }), grants.slice(0, 2)))
test('非法 MCP 规则拒绝和默认回退', () => {
  for (const v of [
    null,
    {},
    { version: 1, tools: ['exec'] },
    { version: 1, tools: grants, url: true },
    { version: 1, tools: ['file_read'] },
  ]) {
    assert.ok(!validRule(v))
    assert.deepEqual(allowed('prepare', v), [])
  }
})
test('密钥不能误放到地址或模型名中', () => {
  const key = randomUUID(),
    g = create()
  g.save(c, key)
  assert.throws(() => g.save({ ...c, model: key }))
  assert.throws(() => g.save({ ...c, url: c.url + '/' + key }))
  assert.ok(!JSON.stringify(g.status()).includes(key))
})
test('单次本地授权、连通测试与清除密钥', async () => {
  let count = 0
  const g = create(async (u, o) => {
    count++
    assert.equal(JSON.parse(o.body).messages[1].content, 'OK')
    return Response.json({ choices: [{ finish_reason:'stop', message: { content: 'OK' } }] })
  })
  g.save(c, randomUUID())
  await g.request('tags', '本地', false, true)
  assert.equal(count, 0)
  assert.ok((await g.request('summary', '', true)).online)
  assert.equal(count, 1)
  assert.ok(!g.save(c, '', true).configured)
})
test('超出响应限制立即降级', async () => {
  const g = create(async () => Response.json({ choices: [{ message: { content: 'x'.repeat(1048577) } }] }))
  g.save(c, randomUUID())
  assert.equal((await g.request('tags', '物理')).online, false)
})
test('变速之前按原始区间裁切音频', () =>
  assert.match(filters({ ...m, rate: 0.8 }, { a: 2, b: 5 }), /^atrim=duration=3,asetpts=PTS-STARTPTS,/))
import { splitRegions, fromSilence, srtTime, subtitle } from '../src/shared/cut.ts'
test('刀片不改原数组，按游标分割', () => {
  const a = [{ a: 1, b: 5 }]
  assert.deepEqual(splitRegions(a, 0, 2), [
    { a: 1, b: 2 },
    { a: 2, b: 5 },
  ])
  assert.equal(a.length, 1)
})
test('分割避开过短片段', () => {
  const a = [{ a: 0, b: 0.04 }]
  assert.equal(splitRegions(a, 0, 0.02), a)
})
test('静音切题首尾余量', () =>
  assert.deepEqual(fromSilence('silence_start: 1.0\nsilence_end: 2.0', 3), [
    { a: 0, b: 1.08 },
    { a: 1.92, b: 3 },
  ]))
test('全程静音不能生成空片', () => assert.deepEqual(fromSilence('silence_start: 0\nsilence_end: 10', 10), []))
test('连续语音保持一题', () => assert.deepEqual(fromSilence('', 9), [{ a: 0, b: 9 }]))
test('字幕整秒进位', () => assert.equal(srtTime(3599.9999), '01:00:00,000'))
test('字幕按顺序编号', () =>
  assert.match(
    subtitle([
      { a: 0, b: 1, text: '一' },
      { a: 1, b: 2, text: '二' },
    ]),
    /\n\n2\n00:00:01,000/,
  ))
test('独立淡化曲线', () =>
  assert.match(
    filters({ ...m, rate: 1, fade: 0.2, fadeOut: 0.4, curve: 'qsin' }, m.regions[0]),
    /afade=t=in:d=0.2:curve=qsin,afade=t=out:st=1.6:d=0.4:curve=qsin/,
  ))
test('禁止注入任意滤镜', () => assert.ok(!validMedia({ ...m, curve: 'bad,filter' }, 3)))
test('保留超过60步的历史', () => {
  let x = []
  for (let i = 0; i < 100; i++) x = history(x, i)
  assert.equal(x[0], 0)
  assert.equal(x.length, 100)
})
