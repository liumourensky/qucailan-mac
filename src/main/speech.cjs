// 80-bin log mel filter bank, 25 ms Povey frame / 10 ms stride, 16 kHz PCM
function features(pcm) {
  const mel = (f) => 1127 * Math.log(1 + f / 700),
    start = mel(20),
    step = (mel(8000) - start) / 81
  const bins = Array.from({ length: 256 }, (_, i) => (mel(i * 31.25) - start) / step)
  const win = Float32Array.from({ length: 400 }, (_, i) =>
    Math.pow(0.5 - 0.5 * Math.cos((i * 2 * Math.PI) / 399), 0.85),
  )
  const frames = Math.floor((pcm.length / 2 - 400) / 160) + 1
  const feat = new Float32Array(frames * 80),
    x = new Float64Array(512),
    y = new Float64Array(512)
  const cos = Array.from({ length: 256 }, (_, i) => Math.cos((-i * Math.PI) / 256)),
    sin = cos.map((_, i) => Math.sin((-i * Math.PI) / 256))
  for (let t = 0; t < frames; t++) {
    x.fill(0)
    y.fill(0)
    let avg = 0
    for (let i = 0; i < 400; i++) avg += (x[i] = pcm.readInt16LE(t * 320 + i * 2) / 32768) / 400
    for (let i = 399; i >= 0; i--) x[i] = (x[i] - avg - 0.97 * (x[Math.max(0, i - 1)] - avg)) * win[i]
    for (let i = 1, j = 0; i < 512; i++) {
      let bit = 256
      while (j & bit) {
        j ^= bit
        bit >>= 1
      }
      j |= bit
      if (j > i) {
        const s = x[i]
        x[i] = x[j]
        x[j] = s
      }
    }
    for (let m = 1; m < 512; m *= 2)
      for (let i = 0; i < 512; i += m * 2)
        for (let j = 0; j < m; j++) {
          const a = i + j,
            b = a + m,
            k = (j * 256) / m,
            r = x[b] * cos[k] - y[b] * sin[k],
            im = y[b] * cos[k] + x[b] * sin[k]
          x[b] = x[a] - r
          y[b] = y[a] - im
          x[a] += r
          y[a] += im
        }
    const base = t * 80
    for (let k = 1; k < 256; k++) {
      const p = bins[k],
        i = Math.floor(p),
        v = x[k] ** 2 + y[k] ** 2
      if (i > 0 && i <= 80) feat[base + i - 1] += (1 - p + i) * v
      if (i >= 0 && i < 80) feat[base + i] += (p - i) * v
    }
    for (let i = base; i < base + 80; i++) feat[i] = Math.log(Math.max(feat[i], 1.1920929e-7))
  }
  return { feat, frames }
}
function decode(seq, dict) {
  const map = new Map()
  for (let i = 0; i < 256; i++)
    map.set(
      i + (i < 32 ? 256 : i < 127 ? 0 : i < 145 ? 161 : i < 156 ? 163 : i < 164 ? 165 : i < 217 ? 166 : 167),
      i,
    )
  return Buffer.from(
    Array.from(
      seq
        .map((x) => dict[x] || '')
        .join('')
        .replaceAll('▁', ' '),
      (c) => map.get(c.codePointAt(0)) ?? 32,
    ),
  )
    .toString()
    .replace(/[\ufffd]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/(?<=[\u4e00-\u9fa5]) +(?=[\u4e00-\u9fa5])/g, '')
    .trim()
}
async function transcribe(pcm, ort, session, read) {
  const dict = []
  for (const row of read('asr/tokens.txt').split(/\r?\n/)) {
    const i = row.lastIndexOf(' ')
    dict[+row.slice(i + 1)] = row.slice(0, i)
  }
  const lines = []
  let seq = [],
    a = 0,
    last = -1
  const emit = () => {
    const text = decode(seq, dict)
    if (text) lines.push({ a, b: Math.min(pcm.length / 32000, last + 0.32), text })
    seq = []
  }
  for (let offset = 0; offset < pcm.length - 3200; offset += 20 * 32000) {
    const { feat, frames } = features(pcm.subarray(offset, offset + 20 * 32000))
    const out = await session.run({
      x: new ort.Tensor('float32', feat, [1, frames, 80]),
      x_lens: new ort.Tensor('int64', BigInt64Array.of(BigInt(frames)), [1]),
    })
    const data = out.log_probs.data
    let prev = 0
    for (let i = 0; i < data.length; i += 1000) {
      let id = 0
      for (let j = 1; j < 1000; j++) if (data[i + j] > data[i + id]) id = j
      const time = offset / 32000 + (i * 0.04) / 1000
      if (id > 2 && id !== prev) {
        if (seq.length && (time - last > 0.58 || time - a > 6)) emit()
        if (!seq.length) a = Math.max(0, time - 0.16)
        last = time
        seq.push(id)
      }
      prev = id
    }
  }
  if (seq.length) emit()
  return { lines }
}
module.exports = transcribe
