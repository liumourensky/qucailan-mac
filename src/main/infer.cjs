// Single-process, air-gapped CPU engine. No shell, network or user-provided paths.
const ort = require('onnxruntime-node'),
  { PNG } = require('pngjs'),
  fs = require('node:fs'),
  path = require('node:path')
const dir = path.join(__dirname, 'models')
const read = (n) => fs.readFileSync(path.join(dir, n), 'utf8')
const keys = [
  '',
  ...read('rapid/keys.txt')
    .replace(/\r?\n$/, '')
    .split(/\r?\n/),
  ' ',
]
const words = []
for (const [text, id] of Object.entries(JSON.parse(read('mfr/tokenizer.json')).model.vocab)) words[id] = text
const models = {
  det: 'rapid/models/ch_PP-OCRv4_det_infer',
  rec: 'rapid/models/ch_PP-OCRv4_rec_infer',
  cls: 'rapid/models/ch_ppocr_mobile_v2.0_cls_infer',
  enc: 'mfr/encoder_model',
  dec: 'mfr/decoder_model',
  mfd: 'mfd/model',
  asr: 'asr/model.int8',
}
const sessions = {}
async function session(k) {
  return (sessions[k] ??= await ort.InferenceSession.create(path.join(dir, models[k] + '.onnx'), {
    executionProviders: ['cpu'],
    intraOpNumThreads: 3,
    interOpNumThreads: 1,
    logSeverityLevel: 3,
  }))
}
const float = (a, shape) => new ort.Tensor('float32', a, shape)
const ints = (a, shape) => new ort.Tensor('int64', BigInt64Array.from(a, BigInt), shape)
async function run(k, x) {
  const s = await session(k)
  return (await s.run(x instanceof ort.Tensor ? { [s.inputNames[0]]: x } : x))[s.outputNames[0]]
}
const clamp = (v, m) => Math.max(0, Math.min(v, m))
function rect(x, y, w, h) {
  return [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ]
}
function input(img, w, h, box, style = 'bgr', cw = w, ch = h) {
  const { data, width: W, height: H } = img,
    a = new Float32Array(w * h * 3),
    n = w * h
  if (style === 'rgb') a.fill(114 / 255)
  const [o, u, , v] = box || rect(0, 0, W, H)
  for (let y = 0; y < ch; y++)
    for (let x = 0; x < cw; x++) {
      const i = (x + 0.5) / cw,
        j = (y + 0.5) / ch,
        px = clamp(o[0] + (u[0] - o[0]) * i + (v[0] - o[0]) * j - 0.5, W - 1),
        py = clamp(o[1] + (u[1] - o[1]) * i + (v[1] - o[1]) * j - 0.5, H - 1)
      const xx = px | 0,
        yy = py | 0,
        p = 4 * (yy * W + xx),
        dx = px - xx,
        dy = py - yy,
        r = xx < W - 1 ? 4 : 0,
        b = yy < H - 1 ? W * 4 : 0
      for (let c = 0; c < 3; c++) {
        const t = p + (style === 'bgr' ? 2 - c : c)
        const val =
          (data[t] * (1 - dx) + data[t + r] * dx) * (1 - dy) +
          (data[t + b] * (1 - dx) + data[t + r + b] * dx) * dy
        a[c * n + y * w + x] = style === 'rgb' ? val / 255 : val / 127.5 - 1
      }
    }
  return float(a, [1, 3, h, w])
}
function arg(a, i, n) {
  let id = 0
  for (let j = 1; j < n; j++) if (a[i + j] > a[i + id]) id = j
  return id
}
function textBoxes(map, w, h, W, H) {
  const seen = new Uint8Array(map.length),
    q = new Int32Array(map.length),
    out = []
  for (let start = 0; start < map.length; start++) {
    if (seen[start] || map[start] < 0.3) continue
    let end = 1,
      s = 0,
      sx = 0,
      sy = 0,
      xx = 0,
      yy = 0,
      xy = 0
    seen[start] = 1
    q[0] = start
    for (let i = 0; i < end; i++) {
      const k = q[i],
        x = k % w,
        y = (k / w) | 0
      sx += x
      sy += y
      xx += x * x
      yy += y * y
      xy += x * y
      s += map[k]
      for (const j of [k - w, k - 1, k + 1, k + w])
        if (map[j] >= 0.3 && !seen[j] && Math.abs((j % w) - x) <= 1) {
          seen[j] = 1
          q[end++] = j
        }
    }
    if (end < 12 || s / end < 0.48) continue
    let rad = 0.5 * Math.atan2(2 * (xy - (sx * sy) / end), xx - yy + (sy * sy - sx * sx) / end)
    if (Math.abs(rad) > 0.48) rad = 0
    const c = Math.cos(rad),
      d = Math.sin(rad)
    let l = w + h,
      r = -l,
      t = l,
      b = r
    for (let i = 0; i < end; i++) {
      const x = q[i] % w,
        y = (q[i] / w) | 0,
        u = x * c + y * d,
        v = y * c - x * d
      l = Math.min(l, u)
      r = Math.max(r, u)
      t = Math.min(t, v)
      b = Math.max(b, v)
    }
    const dx = r - l,
      dy = b - t
    if (dx < 3 || dy < 3) continue
    const pad = (1.6 * dx * dy) / (2 * (dx + dy))
    const box = rect(l - pad, t - pad, dx + 2 * pad, dy + 2 * pad).map(([x, y]) => [
      Math.round(clamp(((x * c - y * d) * W) / w, W)),
      Math.round(clamp(((x * d + y * c) * H) / h, H)),
    ])
    out.push(box)
  }
  return out
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
async function text(img, box) {
  let width = Math.max(
    12,
    Math.min(1800, Math.round((48 * dist(box[0], box[1])) / Math.max(1, dist(box[1], box[2])))),
  )
  const cls = await run('cls', input(img, 192, 48, box, 'bgr', Math.min(width, 192)))
  if (cls.data[1] > 0.9) box = [box[2], box[3], box[0], box[1]]
  const { data, dims } = await run('rec', input(img, Math.max(width, 320), 48, box, 'bgr', width))
  let s = '',
    score = 0,
    last = 0,
    count = 0
  for (let i = 0; i < data.length; i += dims[2]) {
    const id = arg(data, i, dims[2])
    if (id && id !== last) {
      s += keys[id] || ''
      score += data[i + id]
      count++
    }
    last = id
  }
  return { text: s.trim(), score: score / (count || 1), kind: 'text' }
}
async function detect(img) {
  const { width: W, height: H } = img,
    scale = Math.min(1.6, 1024 / Math.max(W, H)),
    cw = Math.round(W * scale),
    ch = Math.round(H * scale)
  const w = Math.ceil(cw / 32) * 32,
    h = Math.ceil(ch / 32) * 32
  const { data: a, dims } = await run('mfd', input(img, w, h, null, 'rgb', cw, ch)),
    n = dims[2]
  const boxes = []
  for (let i = 0; i < n; i++) {
    const score = Math.max(a[i + 4 * n], a[i + 5 * n])
    if (score < 0.28) continue
    const x = a[i] / scale,
      y = a[i + n] / scale,
      dx = a[i + 2 * n] / scale / 2,
      dy = a[i + 3 * n] / scale / 2
    const l = clamp(x - dx, W),
      r = clamp(x + dx, W),
      t = clamp(y - dy, H),
      b = clamp(y + dy, H)
    if (r - l > 7 && b - t > 7) boxes.push({ l, r, t, b, score })
  }
  const keep = []
  for (const f of boxes.sort((a, b) => b.score - a.score)) {
    if (keep.some((g) => overlap(f, g) > 0.46)) continue
    keep.push(f)
  }
  return keep
}
function overlap(f, g) {
  const cross =
    Math.max(0, Math.min(f.r, g.r) - Math.max(f.l, g.l)) * Math.max(0, Math.min(f.b, g.b) - Math.max(f.t, g.t))
  return cross / Math.max(1, Math.min((g.r - g.l) * (g.b - g.t), (f.r - f.l) * (f.b - f.t)))
}
async function math(img, box) {
  const hidden = await run('enc', input(img, 384, 384, box, 'math'))
  const seq = [1]
  let log = 0
  for (let j = 0; j < 200; j++) {
    const a = (await run('dec', { input_ids: ints(seq, [1, seq.length]), encoder_hidden_states: hidden })).data
    const n = 1868,
      i = a.length - n,
      id = arg(a, i, n)
    if (id === 2 || id === 0) break
    let z = 0
    for (let p = i; p < a.length; p++) z += Math.exp(a[p] - a[i + id])
    log -= Math.log(z)
    seq.push(id)
  }
  const bytes = new Map()
  let k = 256
  for (let i = 0; i < 256; i++)
    bytes.set((i >= 33 && i <= 126) || (i >= 161 && i <= 172) || i >= 174 ? i : k++, i)
  const tokens = seq
    .slice(1)
    .map((i) => words[i])
    .join('')
  const latex = Buffer.from(Array.from(tokens, (c) => bytes.get(c.charCodeAt(0))))
    .toString()
    .trim()
  return { kind: 'math', text: latex, score: Math.exp(log / Math.max(1, seq.length - 1)), box }
}
function bounds(box) {
  const X = box.map((p) => p[0]),
    Y = box.map((p) => p[1])
  return { l: Math.min(...X), r: Math.max(...X), t: Math.min(...Y), b: Math.max(...Y) }
}
async function recognize(data, mode) {
  const bytes = Buffer.from(data, 'base64')
  if (bytes.readUInt32BE(16) * bytes.readUInt32BE(20) > 32000000) throw Error()
  const img = PNG.sync.read(bytes),
    { width: W, height: H } = img
  for (let i = 0; i < img.data.length; i += 4) {
    const a = img.data[i + 3] / 255
    if (a < 1) for (let c = i; c < i + 3; c++) img.data[c] = Math.round(img.data[c] * a + 255 * (1 - a))
  }
  if (mode === 'math') return { blocks: [await math(img, rect(0, 0, W, H))], width: W, height: H }
  const formulas = mode === 'plain' ? [] : await detect(img)
  if (formulas.length > 60) throw Error()
  const blocks = []
  for (const f of formulas) {
    const l = Math.max(0, Math.floor(f.l) - 3),
      t = Math.max(0, Math.floor(f.t) - 3),
      r = Math.min(W, Math.ceil(f.r) + 3),
      b = Math.min(H, Math.ceil(f.b) + 3)
    const block = await math(img, rect(l, t, r - l, b - t))
    block.detection = f.score
    if (block.text) {
      blocks.push(block)
      for (let y = t; y < b; y++) img.data.fill(255, 4 * (y * W + l), 4 * (y * W + r))
    }
  }
  const scale = Math.min(1920 / Math.max(W, H), Math.max(1, 736 / Math.min(W, H)))
  const w = Math.max(32, Math.round((scale * W) / 32) * 32),
    h = Math.max(32, Math.round((scale * H) / 32) * 32)
  const { data: mask } = await run('det', input(img, w, h))
  const candidates = textBoxes(mask, w, h, W, H)
  if (candidates.length > 500) throw Error()
  for (const box of candidates) {
    const result = await text(img, box)
    if (result.text && result.score > 0.43) blocks.push({ ...result, box })
  }
  blocks.sort((x, y) => {
    const a = bounds(x.box),
      b = bounds(y.box)
    return Math.min(a.b, b.b) - Math.max(a.t, b.t) > 0.45 * Math.min(a.b - a.t, b.b - b.t)
      ? a.l - b.l
      : a.t - b.t
  })
  return { blocks, width: W, height: H }
}
async function request(msg) {
  if (msg.mode === 'check') {
    for (const k in models) await session(k)
    return { models: Object.keys(sessions), ok: true }
  }
  if (msg.mode === 'asr')
    return require('./speech.cjs')(Buffer.from(msg.data, 'base64'), ort, await session('asr'), read)
  return recognize(msg.data, msg.mode)
}
const reader = require('node:readline').createInterface({ input: process.stdin })
process.stdin.on('end', () => process.exit(0))
;(async () => {
  for await (const line of reader) {
    try {
      const result = await request(JSON.parse(line))
      process.stdout.write(JSON.stringify({ result }) + '\n')
    } catch {
      process.stdout.write('{"error":true}\n')
    }
  }
})()
