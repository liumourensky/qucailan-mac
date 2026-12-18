import React, { useState } from 'react'
import katex from 'katex'
import 'katex/dist/katex.min.css'
import { task } from './api'
import type { Desk } from './Studio'
export type Point = { x: number; y: number }
export type Block = { box: number[][]; kind: 'text' | 'math'; text: string; score: number; detection?: number }
export type Scan = { blocks: Block[]; width: number; height: number; engine: string }
export function warp(src: HTMLCanvasElement, points: Point[]) {
  const [a, b, c, d] = points
  const len = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
  const w = Math.round(Math.max(len(a, b), len(c, d))),
    h = Math.round(Math.max(len(b, c), len(d, a)))
  for (let i = 0; i < 4; i++) {
    const p = points[i],
      q = points[(i + 1) % 4],
      r = points[(i + 2) % 4]
    if ((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x) < 15) throw Error('四角不可交叉')
  }
  if (w * h > 32000000 || w < 10 || h < 10) throw Error()
  const ux = b.x - c.x,
    uy = b.y - c.y,
    vx = d.x - c.x,
    vy = d.y - c.y,
    ex = a.x - b.x + c.x - d.x,
    ey = a.y - b.y + c.y - d.y
  const den = ux * vy - uy * vx,
    g = (ex * vy - ey * vx) / den,
    k = (ux * ey - uy * ex) / den
  const out = document.createElement('canvas')
  out.width = w
  out.height = h
  const t = out.getContext('2d')!,
    im = t.createImageData(w, h),
    W = src.width,
    H = src.height,
    p = src.getContext('2d')!.getImageData(0, 0, W, H).data
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const u = x / w,
        v = y / h,
        z = 1 + g * u + k * v
      const X = Math.max(
        0,
        Math.min(W - 1.001, ((b.x * (1 + g) - a.x) * u + (d.x * (1 + k) - a.x) * v + a.x) / z),
      )
      const Y = Math.max(
        0,
        Math.min(H - 1.001, ((b.y * (1 + g) - a.y) * u + (d.y * (1 + k) - a.y) * v + a.y) / z),
      )
      const xx = X | 0,
        yy = Y | 0,
        i = (yy * W + xx) * 4,
        dx = X - xx,
        dy = Y - yy
      for (let l = 0; l < 4; l++)
        im.data[4 * (y * w + x) + l] =
          (1 - dy) * ((1 - dx) * p[i + l] + dx * p[i + 4 + l]) +
          dy * ((1 - dx) * p[i + 4 * W + l] + dx * p[i + 4 * W + 4 + l])
    }
  t.putImageData(im, 0, 0)
  return out
}
export function cleanPaper(c: HTMLCanvasElement, ink: boolean) {
  const w = c.width,
    h = c.height,
    g = c.getContext('2d')!,
    img = g.getImageData(0, 0, w, h),
    p = img.data
  const s = Math.max(15, Math.round(Math.min(w, h) / 24)),
    nx = Math.ceil(w / s),
    ny = Math.ceil(h / s)
  const lum = new Float32Array(nx * ny)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4,
        r = p[i],
        b = p[i + 2],
        v = p[i + 1]
      if (ink) {
        if ((r - Math.max(b, v) > 26 || b - Math.max(r, v) > 22) && Math.max(r, b) > 75)
          p[i] = p[i + 1] = p[i + 2] = 255
      } else {
        const t = Math.floor(y / s) * nx + Math.floor(x / s)
        lum[t] = Math.max(lum[t], 0.3 * r + 0.59 * v + 0.11 * b)
      }
    }
  if (!ink)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4,
          xx = Math.max(0, x / s - 0.5),
          yy = Math.max(0, y / s - 0.5),
          j = (xx | 0) + (yy | 0) * nx,
          dx = xx % 1,
          dy = yy % 1
        const u = xx < nx - 1 ? 1 : 0,
          v = yy < ny - 1 ? nx : 0,
          bg =
            (1 - dy) * ((1 - dx) * lum[j] + dx * lum[j + u]) +
            dy * ((1 - dx) * lum[j + v] + dx * lum[j + u + v])
        const f = (0.3 * p[i] + 0.59 * p[i + 1] + 0.11 * p[i + 2]) / Math.max(128, bg)
        p[i] = p[i + 1] = p[i + 2] = (f - 0.45) * 530
      }
  g.putImageData(img, 0, 0)
}
export function table(rows: string[][]) {
  const width = Math.max(...rows.map((r) => r.length))
  if (!rows.length || width < 1) return ''
  const line = (v: string[]) =>
    '| ' +
    Array.from({ length: width }, (_, i) => (v[i] || '').replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(
      ' | ',
    ) +
    ' |'
  return [line(rows[0]), line(Array(width).fill('---')), ...rows.slice(1).map(line)].join('\n')
}
export function markdown(blocks: Block[]) {
  const rows: { x: number; y: number; h: number; s: string }[][] = []
  for (const b of blocks) {
    const h = Math.abs(b.box[3][1] - b.box[0][1]),
      x = b.box[0][0],
      y = b.box[0][1] + h / 2
    const row = rows.at(-1),
      s = b.kind === 'math' ? '$' + b.text + '$' : b.text
    const v = { x, y, h, s }
    if (row && Math.abs(row[0].y - y) < Math.max(h, row[0].h) * 0.5) row.push(v)
    else rows.push([v])
  }
  const out: string[] = [],
    median = blocks.map((b) => Math.abs(b.box[3][1] - b.box[0][1])).sort((x, y) => x - y)[
      Math.floor(blocks.length / 2)
    ]
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    let j = i + 1
    if (row.length >= 2)
      while (
        j < rows.length &&
        rows[j].length === row.length &&
        rows[j].every((b, k) => Math.abs(b.x - row[k].x) < b.h * 1.6)
      )
        j++
    if (j > i + 1) {
      out.push(table(rows.slice(i, j).map((r) => r.map((b) => b.s))))
      i = j - 1
    } else
      out.push(
        (row[0].h > median * 1.25 && !row[0].s.startsWith('$') ? '## ' : '') + row.map((v) => v.s).join(' '),
      )
  }
  return out.join('\n\n')
}
export function ResultPanel({
  scan,
  set,
  ids,
  pick,
  desk,
  close,
}: {
  scan: Scan
  set: (s: Scan) => void
  ids: number[]
  pick: (v: number[]) => void
  desk: Desk
  close: () => void
}) {
  const blocks = scan.blocks,
    selected = blocks.filter((x, i) => ids.includes(i)),
    one = selected[0]
  const all = markdown(blocks),
    plain = selected.map((x) => x.text).join('\n')

  const value = one?.text || ''
  return (
    <>
      <div className="flexline">
        <b>识别校对 · {blocks.length} 块</b>
        <i />
        <button onClick={close}>返回</button>
      </div>
      <small>PP-OCRv4　·　Pix2Text 1.5</small>
      {one && (
        <>
          <div className="flexline">
            <b>{one.kind === 'math' ? 'LaTeX 公式' : '文字块'}</b>
            <i />
            <small>置信度 {(one.score * 100).toFixed(1)}%</small>
          </div>
          <textarea
            aria-label="校对选中块"
            rows={2}
            disabled={selected.length > 1}
            value={selected.length > 1 ? plain : value}
            onChange={(e) => {
              set({ ...scan, blocks: blocks.map((x) => (x === one ? { ...x, text: e.target.value } : x)) })
            }}
          />
          {one.kind === 'math' && (
            <div
              className="mathPreview"
              dangerouslySetInnerHTML={{
                __html: katex.renderToString(value, {
                  throwOnError: false,
                  trust: false,
                  maxExpand: 200,
                  maxSize: 12,
                  displayMode: true,
                  strict: 'ignore',
                }),
              }}
            />
          )}
          <div className="choices">
            <button onClick={() => window.qcx.call('copy', plain)}>复制所选</button>
            <button onClick={() => pick(blocks.map((_, i) => i))}>全选文字</button>
          </div>
        </>
      )}
      <div className="segments blockList">
        {blocks.map((b, i) => (
          <button className={ids.includes(i) ? 'picked cut' : 'cut'} key={i} onClick={() => pick([i])}>
            {b.kind === 'math' ? 'ƒ  ' : 'T  '}
            {b.text}
          </button>
        ))}
      </div>
      <button
        className="primary"
        disabled={!all}
        onClick={() =>
          desk.job('保存图文', (job) =>
            task('save', {
              job,
              id: desk.item.id,
              type: 'md',
              name: '识别_' + desk.item.name.split('.')[0],
              data: all,
            }),
          )
        }
      >
        导出 Markdown
      </button>
      <button className="outline" onClick={() => desk.organize(all)}>
        校对与整理
      </button>
    </>
  )
}
