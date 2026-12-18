import test from 'node:test'
import assert from 'node:assert/strict'
import {
  safeName,
  strictLeaf,
  address,
  http,
  engine,
  identify,
  ytArgs,
  originInfo,
} from '../src/shared/rules.ts'
for (const [raw, output] of [
  ['3.1 水的三态·实验.mp4', '3.1_水的三态_实验.mp4'],
  ['CON.docx', '_CON.docx'],
  ['LPT1', '_LPT1'],
  ['a:b*c?.png', 'a_b_c_.png'],
  ['··   ', 'untitled'],
  ['X__·__y.PDF', 'X_y.pdf'],
  ['e\u0301.pdf', 'é.pdf'],
  ['COM1.file.png', '_COM1.file.png'],
])
  test('filename ' + raw, () => assert.equal(safeName(raw), output))
test('unicode length and suffix', () => {
  for (let i = 1; i < 10000; i += 23) {
    const n = safeName('🎵'.repeat(120) + '.MP3', i)
    assert.equal([...n].length, 64)
    assert.ok(n.endsWith(i === 1 ? '.mp3' : '_' + i + '.mp3'))
  }
})
for (const n of [
  '../x',
  'a\\b',
  'C' + ':\\p',
  '\\\\server',
  '%2e%2e',
  '%252e%252e',
  'a:b',
  'aux.csv',
  'p.',
  '\0',
  'COM2',
  '..',
  'CON.foo.bar',
])
  test('reject ' + n, () => assert.throws(() => strictLeaf(n)))
for (const n of [
  'javascript:alert(1)',
  'file:///C:/q',
  'https://a:a@abc.com',
  'http://x\\evil',
  'data:,test',
  'https://a.com/\nabc',
  '--exec',
  '-o',
])
  test('url ' + n, () => assert.throws(() => http(n)))
test('query and fragments removed from provenance', () =>
  assert.equal(originInfo('https://foo.test/a?token=top#secret'), 'https://foo.test/a'))
test('argument boundaries', () => {
  const u = 'https://example.org/a?id=1&x=$(test);|%20--exec'
  const args = ytArgs(u, 'session', 'https://teacher.org/', 'ua')
  assert.deepEqual(args.slice(-2), ['--', u])
  assert.equal(args.includes('--exec'), false)
})
test('routing', () => {
  assert.equal(engine('https://a/v.m3u8?x=1'), 'N_m3u8DL-RE')
  assert.equal(engine('https://a/v'), 'yt-dlp')
  assert.equal(engine('https://a/a.mp3'), 'direct')
  assert.equal(identify('https://a/d', 'application/pdf').kind, 'doc')
  assert.equal(identify('https://a/a.png', 'text/html'), undefined)
  assert.throws(() => address('file:///C:/q'))
})
