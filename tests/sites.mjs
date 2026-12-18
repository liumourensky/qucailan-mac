import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { crc32 } from 'node:zlib'
import {
  dimensions,
  presets,
  provider,
  fromFields,
  discover,
  searchURL,
  nativeName,
  courseName,
  smartResource,
  biliPage,
  mediaArgs,
} from '../src/shared/sites.ts'
import { unpackDocuments } from '../src/main/archive.ts'
import { ChannelInbox } from '../src/main/channels.ts'
import { makeZip } from './zip.mjs'
const hd = 'https://images.example.edu/optics-original.jpg',
  thumbURL = 'https://tiny.example.edu/low.jpg'
test('七个入口域名、标签身份和搜索隔离', () => {
  assert.deepEqual(
    presets.map((p) => provider(p.url)),
    ['bing', 'sogou', 'baidu', 'bili', 'smart', 'zxxk', 'wx'],
  )
  for (const k of ['bing', 'sogou', 'baidu']) {
    const u = new URL(searchURL(k, '水 & 光'))
    assert.equal(provider(u.href), k)
    assert.ok([...u.searchParams.values()].includes('水 & 光'))
  }
  assert.equal(provider('https://www.zxxk.com.example.edu'), '')
})
for (const [k, field, extra] of [
  ['bing', 'murl', { turl: thumbURL }],
  ['baidu', 'objURL', { hoverURL: thumbURL }],
  ['baidu', 'hoverURL', { objURL: 'invalid' }],
  ['sogou', 'oriPicUrl', { picUrl: thumbURL }],
  ['sogou', 'picUrl', {}],
]) {
  test(k + ' ' + field + ' 取原图并保留尺寸', () => {
    const data = { ...extra, thumbURL, [field]: hd, width: 1920, height: 1080 }
    const hit = fromFields(k, data)
    assert.deepEqual([hit.url, hit.w, hit.h], [hd, 1920, 1080])
    assert.equal(fromFields(k, { ...data, height: 149 }), undefined)
    assert.equal(fromFields(k, { thumbURL }), undefined)
    const page = presets.find((a) => a.key === k).url
    assert.equal(discover(page, JSON.stringify({ list: [data, data] })).length, 1)
    assert.equal(discover(page, 'window.__DATA__ = ' + JSON.stringify({ list: [data] }))[0].url, hd)
  })
}
test('HTML m 属性与转义斜杠', () => {
  assert.equal(
    discover(
      presets[0].url,
      '<a m="{&quot;murl&quot;:&quot;https:\\u002F\\u002Fimages.example.edu\\u002Foptics-original.jpg&quot;}">',
    )[0].url,
    hd,
  )
  assert.equal(fromFields('bing', { murl: 'file:///c:/private' }), undefined)
  assert.equal(fromFields('sogou', { oriPicUrl: 'https://127.0.0.1/123' }), undefined)
})
test('学科网原生下载只接管教学文档并清洗文件名', () => {
  for (const ext of ['docx', 'pptx', 'pdf', 'zip'])
    assert.equal(nativeName('https://www.zxxk.com/soft/123.html', '学案 · 测试 1.' + ext), '学案_测试_1.' + ext)
  for (const n of ['a.exe', '..\\a.zip', 'a.bat', 'x.pdf:ads']) assert.equal(nativeName(presets[5].url, n), '')
  assert.equal(nativeName('https://fakezxxk.com/', 'a.zip'), '')
  assert.equal(nativeName(presets[5].url, 'CON.pdf'), '_CON.pdf')
})
test('智慧平台按课程标题识别 PDF、流媒体和附件', () => {
  for (const [ext, kind] of [
    ['pdf', 'doc'],
    ['m3u8', 'stream'],
    ['mp4', 'video'],
    ['pptx', 'doc'],
    ['mp3', 'audio'],
  ]) {
    const h = smartResource(
      presets[4].url,
      'https://cdn.example.edu/hash.' + ext + '?signature=tmp',
      '光 · 折射 - 国家中小学智慧教育平台',
    )
    assert.equal(h.name, '光_折射.' + ext)
    assert.equal(h.kind, kind)
  }
  assert.equal(
    smartResource(presets[4].url, 'https://cdn.example.edu/87', '地理', 'application/pdf').name,
    '地理.pdf',
  )
  assert.equal([...courseName('测试'.repeat(80), 'pdf')].length, 64)
})
test('B 站分 P 解析剔除跟踪参数', () => {
  const page = 'https://www.bilibili.com/video/BV1234567890/?p=3&from=abc'
  assert.equal(biliPage(page), 'https://www.bilibili.com/video/BV1234567890?p=3')
  assert.equal(
    discover(
      page,
      JSON.stringify({
        pages: [
          { page: 1, part: '透镜' },
          { page: 3, part: '反射' },
        ],
      }),
    )[1].url,
    biliPage(page),
  )
  assert.equal(biliPage('https://fakebilibili.com/video/BV1234567890'), '')
})
test('B 站单站会话、Referer、画质、封面、字幕和混流参数', () => {
  const url = 'https://www.bilibili.com/video/BV1234567890?p=2'
  const ff = '/临时 授权目录/ffmpeg'
  const args = mediaArgs(url, 'cookie.txt', '', 'agent', ff, { cover: true, subs: true, quality: 720 })
  const arg = (k) => args[args.indexOf(k) + 1]
  assert.equal(arg('--cookies'), 'cookie.txt')
  assert.equal(arg('--referer'), url)
  assert.equal(arg('--ffmpeg-location'), ff)
  assert.equal(arg('--merge-output-format'), 'mp4')
  assert.match(arg('--format'), /720\]\+bestaudio/)
  assert.ok(args.includes('--write-subs') && args.includes('--write-thumbnail'))
  assert.equal(args.at(-1), url)
  assert.ok(args.includes('--no-playlist'))
})
test('ZIP 只抽取允许的文档并拒绝逃逸和坏 CRC', async () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'qcx-ut-'))
  try {
    const z = path.join(tmp, '1.zip')
    writeFileSync(z, makeZip({ '目录/学案.docx': 'one', 'run.exe': 'no', '目录/图片.jpg': 'skip' }))
    const list = await unpackDocuments(z, tmp, new AbortController().signal)
    assert.equal(list.length, 1)
    assert.equal(list[0].name, '学案.docx')
    assert.equal(readFileSync(list[0].path, 'utf8'), 'one')
    for (const n of ['../abc.pdf', 'C:/x.zip', 'a\\b.docx', '%2e%2e/escape.docx']) {
      writeFileSync(z, makeZip({ [n]: 'PDF' }))
      await assert.rejects(unpackDocuments(z, tmp, new AbortController().signal))
    }
    const corrupt = makeZip({ '课件.pdf': 'bad' })
    corrupt[corrupt.indexOf('bad')] ^= 1
    writeFileSync(z, corrupt)
    await assert.rejects(unpackDocuments(z, tmp, new AbortController().signal))
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})
test('视频号开关默认关闭、重复停止与重建不恢复捕获', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'qcx-wx-'))
  const create = () =>
    new ChannelInbox(
      { root },
      '',
      () => {},
      () => {},
    )
  const a = create()
  try {
    assert.equal(a.enabled, false)
    await a.start()
    assert.equal(a.enabled, true)
    assert.equal(create().enabled, false)
    await a.stop()
    await a.stop()
    assert.equal(a.enabled, false)
    assert.doesNotMatch(
      readFileSync('src/main/channels.ts', 'utf8'),
      /setProxy|reg\.exe|ProxyEnable|ProxyServer|netsh|setCertificateVerifyProc/,
    )
  } finally {
    await a.stop()
    rmSync(root, { recursive: true, force: true })
  }
})
test('嵌套搜狗 SSR 结果，含子对象及方括号', () => {
  const data = JSON.stringify({
    searchList: [{ oriPicUrl: hd, title: '实[验]', meta: { tags: ['1', '2'] }, height: 455, width: 712 }],
  })
  assert.equal(discover(presets[1].url, 'window.state=' + data + ';')[0].url, hd)
})
test('PNG/JPEG 头部解析与残帧保护', () => {
  const png = Buffer.alloc(32)
  png.writeUInt32BE(0x89504e47)
  png.writeUInt32BE(0x49484452, 12)
  png.writeUInt32BE(1152, 16)
  png.writeUInt32BE(760, 20)
  assert.deepEqual(dimensions(png), { w: 1152, h: 760 })
  assert.deepEqual(
    dimensions(Buffer.from('ffd8ffc00011080300040003011100021100031100000000000000000000', 'hex')),
    { w: 1024, h: 768 },
  )
  assert.equal(dimensions(png.subarray(0, 19)), undefined)
})
import { cookieText } from '../src/shared/cookies.ts'
test('只传本次 B 站请求适用的有效 Cookie，不跨站、跨路径或拼接记录', () => {
  const url = 'https://www.bilibili.com/video/BV1234567890?p=3'
  const c = { secure: true, path: '/', domain: '.bilibili.com', name: 'sample', value: 'ok', hostOnly: false }
  const lines = cookieText(
    [
      c,
      { ...c, path: '/vid' },
      { ...c, path: '/video', name: 'match' },
      { ...c, path: '/video/', name: 'scope' },
      { ...c, domain: '.example.edu' },
      { ...c, hostOnly: true },
      { ...c, value: 'x\ny' },
      { ...c, expirationDate: 1 },
    ],
    url,
  )
    .trim()
    .split('\n')
  assert.equal(lines.length, 4)
  assert.ok(lines[1].endsWith('\tsample\tok'))
  assert.equal(cookieText([c], url.replace('https:', 'http:')).trim(), '# Netscape HTTP Cookie File')
})
import { creatorVideo } from '../src/shared/sites.ts'
test('视频号仅接受 HTTPS 创作者页的普通视频，拒绝跨站、清单和分片', () => {
  const p = presets[6].url,
    u = 'https://finder.video.qq.com/own.mp4'
  assert.equal(creatorVideo(p, u, 'video/mp4'), true)
  for (const url of [
    u + '.m4s',
    u + '.m3u8',
    'http://finder.video.qq.com/file.mp4',
    'https://video.qq.com.invalid/abc.mp4',
  ])
    assert.equal(creatorVideo(p, url, 'video/mp4'), false)
  assert.equal(creatorVideo('https://example.org/', u, 'video/mp4'), false)
  assert.equal(creatorVideo(p, u, 'application/octet-stream'), false)
})
