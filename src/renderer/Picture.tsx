import React, { useState, useRef, useEffect, useLayoutEffect } from 'react'
import Konva from 'konva'
import {
  ArrowUpRight,
  Square,
  RotateCw,
  FlipHorizontal,
  Crop,
  Type,
  Grid3X3,
  Contrast,
  ScanText,
  Hash,
  PaintBucket,
} from 'lucide-react'
import { task } from './api'
import { warp, cleanPaper, ResultPanel, type Scan } from './Scan'
import type { Desk } from './Studio'
type Point = { x: number; y: number }
type Op = {
  tool: string
  a: Point
  b: Point
  text: string
  color: string
  ratio: number
  points?: Point[]
  size: number
  font: string
  alpha: number
  angle: number
  scale: number
}
export function renderPicture(base: HTMLImageElement, ops: Op[]) {
  let c = document.createElement('canvas')
  c.width = base.naturalWidth
  c.height = base.naturalHeight
  if (c.width * c.height > 32000000) throw Error('图片过大')
  c.getContext('2d')!.drawImage(base, 0, 0)
  for (const { tool, a, b, text, color, points, size, font, alpha, angle, scale } of ops) {
    if (tool === 'warp') {
      c = warp(c, points!)
      continue
    }
    if (tool === 'ink' || tool === 'paper') {
      cleanPaper(c, tool === 'ink')
      continue
    }
    const w = c.width,
      h = c.height,
      x = Math.min(a.x, b.x),
      y = Math.min(a.y, b.y),
      dw = Math.abs(a.x - b.x),
      dh = Math.abs(a.y - b.y)
    if (['rotate', 'mirror', 'crop'].includes(tool)) {
      const out = document.createElement('canvas')
      out.width = tool === 'rotate' ? h : tool === 'crop' ? Math.max(1, Math.round(dw)) : w
      out.height = tool === 'rotate' ? w : tool === 'crop' ? Math.max(1, Math.round(dh)) : h
      const g = out.getContext('2d')!
      if (tool === 'rotate') {
        g.translate(h, 0)
        g.rotate(Math.PI / 2)
      }
      if (tool === 'mirror') {
        g.translate(w, 0)
        g.scale(-1, 1)
      }
      g.drawImage(c, tool === 'crop' ? -x : 0, tool === 'crop' ? -y : 0)
      c = out
      continue
    }
    const g = c.getContext('2d')!,
      unit = Math.max(1, Math.round(((Math.max(w, h) / 270) * size) / 5))
    if (tool === 'brush') {
      const m = document.createElement('canvas')
      m.width = Math.ceil(w / 14)
      m.height = Math.ceil(h / 14)
      m.getContext('2d')!.drawImage(c, 0, 0, m.width, m.height)
      g.save()
      g.beginPath()
      for (const p of points!) {
        g.moveTo(p.x + unit * 4, p.y)
        g.arc(p.x, p.y, unit * 4, 0, Math.PI * 2)
      }
      g.clip()
      g.imageSmoothingEnabled = false
      g.drawImage(m, 0, 0, w, h)
      g.restore()
      continue
    }
    if (tool === 'enhance') {
      const img = g.getImageData(0, 0, w, h),
        d = img.data
      for (let i = 0; i < d.length; i += 4) {
        const v = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] - 110) * 1.7 + 110
        d[i] = d[i + 1] = d[i + 2] = v
      }
      g.putImageData(img, 0, 0)
      continue
    }
    if (tool === 'mosaic') {
      const m = document.createElement('canvas')
      m.width = Math.max(1, Math.round(dw / (unit * 3)))
      m.height = Math.max(1, Math.round(dh / (unit * 3)))
      m.getContext('2d')!.drawImage(c, x, y, dw, dh, 0, 0, m.width, m.height)
      g.imageSmoothingEnabled = false
      g.drawImage(m, x, y, dw, dh)
      g.imageSmoothingEnabled = true
      continue
    }
    const pivot = tool === 'number' || tool === 'text' ? a : { x: x + dw / 2, y: y + dh / 2 }
    g.save()
    g.globalAlpha = alpha
    g.translate(pivot.x, pivot.y)
    g.rotate((angle * Math.PI) / 180)
    g.scale(scale, scale)
    g.translate(-pivot.x, -pivot.y)
    if (tool === 'cover') {
      g.fillStyle = color
      g.fillRect(x, y, dw, dh)
      g.restore()
      continue
    }
    const layer = new Konva.Group()
    if (tool === 'box')
      layer.add(new Konva.Rect({ x, y, width: dw, height: dh, stroke: color, strokeWidth: unit }))
    if (tool === 'arrow')
      layer.add(
        new Konva.Arrow({
          points: [a.x, a.y, b.x, b.y],
          stroke: color,
          fill: color,
          strokeWidth: unit,
          pointerLength: unit * 4,
          pointerWidth: unit * 4,
        }),
      )
    if (tool === 'number') layer.add(new Konva.Circle({ x: a.x, y: a.y, radius: unit * 4.5, fill: color }))
    if (tool === 'number' || tool === 'text')
      layer.add(
        new Konva.Text({
          x: a.x - (tool === 'number' ? unit * 5 : 0),
          y: a.y - (tool === 'number' ? unit * 2.8 : 0),
          width: tool === 'number' ? unit * 10 : undefined,
          align: tool === 'number' ? 'center' : 'left',
          fill: tool === 'number' ? 'white' : color,
          text,
          fontSize: unit * (tool === 'number' ? 5.6 : 7),
          fontFamily: font,
          fontStyle: 'bold',
        }),
      )
    g.drawImage(layer.toCanvas({ x: 0, y: 0, width: w, height: h, pixelRatio: 1 }), 0, 0)
    layer.destroy()
    g.restore()
  }
  return c
}
export function Picture(desk: Desk) {
  const { item, stack, apply, job, notify } = desk
  const [scan, scanned] = useState<Scan>(),
    [ids, pick] = useState<number[]>([]),
    [corners, cornersSet] = useState<Point[]>([]),
    [layers, choose] = useState<number[]>([]),
    [guide, guides] = useState<Point>(),
    [props, style] = useState({ size: 5, angle: 0, scale: 1, alpha: 1, font: 'Microsoft YaHei' })
  const handle = useRef(-1),
    path = useRef<Point[]>([]),
    last = useRef<Op[]>([]),
    right = useRef<HTMLDivElement>(null)

  const [base, load] = useState<HTMLImageElement>(),
    [tool, select] = useState('arrow'),
    [ratio, crop] = useState(16 / 9),
    [color, paint] = useState('#e44336'),
    [text, set] = useState('重点'),
    [pending, drag] = useState<Op>(),
    [size, setSize] = useState('')
  const canvas = useRef<HTMLCanvasElement>(null),
    anchor = useRef<Point | null>(null)
  const ops: Op[] = stack || []
  const visible = ops
    .map((o, i) => ({ o, i }))
    .filter(
      ({ i, o }) =>
        ['arrow', 'box', 'number', 'text', 'cover'].includes(o.tool) &&
        !ops.slice(i + 1).some((p) => ['crop', 'warp', 'mirror', 'rotate'].includes(p.tool)),
    )
  const adjust = (p: Partial<Op>) => {
    if (layers.length) apply(ops.map((o, i) => (layers.includes(i) ? { ...o, ...p } : o)))
  }
  const recognize = (mode: string) =>
    job('本机识别', async (job) => {
      const res = await task('ocr', { mode, id: item.id, job, data: await png() })
      if (!res.blocks.length) {
        notify('未识别到内容，可裁剪后再试')
        return
      }
      pick([
        Math.max(
          0,
          res.blocks.findIndex((b: any) => b.kind === 'math'),
        ),
      ])
      scanned(res)
      select('read')
      right.current?.scrollTo(0, 0)
    })
  function scanRegion(a: Point, b: Point) {
    const chosen: number[] = []
    scan?.blocks.forEach((v, i) => {
      const x = v.box.map((p) => p[0]),
        y = v.box.map((p) => p[1])
      if (
        Math.min(...x) <= Math.max(a.x, b.x) &&
        Math.max(...x) >= Math.min(a.x, b.x) &&
        Math.min(...y) <= Math.max(a.y, b.y) &&
        Math.max(...y) >= Math.min(a.y, b.y)
      )
        chosen.push(i)
    })
    if (chosen.length) {
      pick(chosen)
      if (Math.abs(a.x - b.x) > 10) window.qcx.call('copy', chosen.map((i) => scan!.blocks[i].text).join('\n'))
    }
  }
  function transform(a: Point, b: Point) {
    let dx = b.x - a.x,
      dy = b.y - a.y
    const v = ops[layers[0]],
      x = canvas.current!.width / 2,
      y = canvas.current!.height / 2
    if (!v) return ops
    const cx = (v.a.x + v.b.x) / 2,
      cy = (v.a.y + v.b.y) / 2
    const xs = [x, ...visible.filter((p) => !layers.includes(p.i)).map(({ o }) => (o.a.x + o.b.x) / 2)],
      ys = [y, ...visible.filter((p) => !layers.includes(p.i)).map(({ o }) => (o.a.y + o.b.y) / 2)]
    const u = xs.find((t) => Math.abs(t - cx - dx) < 9),
      z = ys.find((t) => Math.abs(t - cy - dy) < 9)
    if (u != null) dx = u - cx
    if (z != null) dy = z - cy
    guides({ x: u ?? -20, y: z ?? -20 })
    const shift = (p: Point) => ({ x: p.x + dx, y: p.y + dy })
    return ops.map((o, i) => (layers.includes(i) ? { ...o, a: shift(o.a), b: shift(o.b) } : o))
  }
  useEffect(() => {
    scanned(undefined)
    if (tool === 'read') select('arrow')
    if (!stack) {
      choose([])
      cornersSet([])
    } else if (layers.some((k) => k >= ops.length)) choose([])
  }, [stack])

  useEffect(() => {
    const img = new Image()
    img.onload = () => load(img)
    img.onerror = () => notify('图片无法解码')
    let url = '',
      active = true
    task('pixels', { id: item.id })
      .then((data) => {
        if (!active) return
        url = URL.createObjectURL(new Blob([data]))
        img.src = url
      })
      .catch(() => notify('图片无法读取'))
    return () => {
      active = false
      img.onload = null
      img.onerror = null
      if (url) URL.revokeObjectURL(url)
    }
  }, [item.id])
  useLayoutEffect(() => {
    if (!base || !canvas.current) return
    try {
      const out = renderPicture(base, ops),
        c = canvas.current
      c.width = out.width
      c.height = out.height
      c.getContext('2d')!.drawImage(out, 0, 0)
      setSize(c.width + ' × ' + c.height)
    } catch {
      notify('图片尺寸过大或图层无法绘制')
    }
  }, [base, stack])
  function point(e: React.PointerEvent) {
    const c = canvas.current!,
      b = c.getBoundingClientRect()
    return {
      x: Math.round(Math.max(0, Math.min(1, (e.clientX - b.x) / b.width)) * c.width),
      y: Math.round(Math.max(0, Math.min(1, (e.clientY - b.y) / b.height)) * c.height),
    }
  }
  function operation(a: Point, b: Point, k = tool): Op {
    if (k === 'crop' && ratio) {
      let w = Math.min(Math.abs(b.x - a.x), Math.abs(b.y - a.y) * ratio)
      b = { x: a.x + Math.sign(b.x - a.x) * w, y: a.y + (Math.sign(b.y - a.y) * w) / ratio }
    }
    return {
      ...props,
      a,
      b,
      color,
      tool: k,
      ratio,
      text: k === 'number' ? String(ops.filter((x) => x.tool === 'number').length + 1) : text,
    }
  }
  const one = (k: string) => apply([...ops, operation({ x: 0, y: 0 }, { x: 0, y: 0 }, k)])
  function center() {
    const c = canvas.current!,
      w = Math.min(c.width, c.height * ratio),
      h = w / ratio
    apply([
      ...ops,
      operation(
        { x: (c.width - w) / 2, y: (c.height - h) / 2 },
        { x: (c.width + w) / 2, y: (c.height + h) / 2 },
        'crop',
      ),
    ])
  }
  async function png() {
    const blob = await new Promise<Blob | null>((r) => canvas.current!.toBlob(r))
    if (!blob) throw Error('无法生成图片')
    return new Uint8Array(await blob.arrayBuffer())
  }
  const c = canvas.current
  return (
    <>
      <div className="stage">
        <div className="photoBoard">
          <canvas
            ref={canvas}
            aria-label="编辑画布"
            onPointerDown={(e) => {
              anchor.current = point(e)
              path.current = [anchor.current]
              last.current = ops
              if (tool === 'warp')
                handle.current = corners.findIndex(
                  (p) =>
                    Math.hypot(p.x - anchor.current!.x, p.y - anchor.current!.y) <
                    canvas.current!.width * 0.066,
                )
              if (tool === 'select') {
                const p = anchor.current
                const hit = visible
                  .slice()
                  .reverse()
                  .find(
                    ({ o }) =>
                      p.x >= Math.min(o.a.x, o.b.x) - 30 &&
                      p.x <= Math.max(o.a.x, o.b.x) + 30 &&
                      p.y >= Math.min(o.a.y, o.b.y) - 30 &&
                      p.y <= Math.max(o.a.y, o.b.y) + 30,
                  )
                if (hit && !layers.includes(hit.i)) choose(e.shiftKey ? [...layers, hit.i] : [hit.i])
              }
              e.currentTarget.setPointerCapture(e.pointerId)
            }}
            onPointerMove={(e) => {
              if (!anchor.current) return
              const p = point(e)
              if (tool === 'warp') {
                if (handle.current >= 0) cornersSet(corners.map((x, i) => (handle.current === i ? p : x)))
                return
              }
              if (tool === 'select') {
                last.current = transform(anchor.current, p)
                return
              }
              if (tool === 'brush') {
                const q = path.current.at(-1)!
                const n = Math.max(
                  1,
                  Math.ceil(Math.hypot(p.x - q.x, p.y - q.y) / Math.max(2, props.size * 1.6)),
                )
                for (let j = 1; j <= n; j++)
                  path.current.push({ x: q.x + ((p.x - q.x) * j) / n, y: q.y + ((p.y - q.y) * j) / n })
              }
              drag(operation(anchor.current, p))
            }}
            onPointerCancel={() => {
              anchor.current = null
              drag(undefined)
            }}
            onPointerUp={(e) => {
              if (!anchor.current) return
              const op = operation(anchor.current, point(e))
              anchor.current = null
              drag(undefined)
              if (tool === 'warp') return
              if (tool === 'select') {
                if (last.current !== ops) apply(last.current)
                guides(undefined)
                return
              }
              if (tool === 'read') {
                scanRegion(op.a, op.b)
                return
              }
              if (tool === 'brush') {
                apply([...ops, { ...op, points: path.current.slice() }])
                return
              }
              if (
                !['number', 'text', 'arrow'].includes(tool) &&
                (Math.abs(op.a.x - op.b.x) < 3 || Math.abs(op.a.y - op.b.y) < 3)
              )
                return
              apply([...ops, op])
            }}
          />
          {c && (
            <svg className="mark" viewBox={'0 0 ' + c.width + ' ' + c.height}>
              {scan?.blocks.map((v, i) => (
                <polygon
                  key={i}
                  data-ocr={v.kind}
                  points={v.box.map((p) => p.join(',')).join(' ')}
                  fill={ids.includes(i) ? '#f6a72630' : '#0d957709'}
                  stroke={v.kind === 'math' ? '#db7a17' : '#068974'}
                  strokeWidth={ids.includes(i) ? 4 : 2}
                />
              ))}
              {tool === 'warp' && (
                <>
                  <polygon
                    points={corners.map((p) => p.x + ',' + p.y).join(' ')}
                    fill="#00a98018"
                    stroke="#157664"
                    strokeWidth="4"
                  />
                  {corners.map((p, i) => (
                    <circle
                      key={i}
                      cx={p.x}
                      cy={p.y}
                      r={c.width * 0.015}
                      stroke="white"
                      strokeWidth="4"
                      fill="#008572"
                    />
                  ))}
                </>
              )}
              {tool === 'brush' && pending && (
                <polyline
                  fill="none"
                  stroke="#0e988568"
                  strokeWidth={props.size * 8}
                  points={path.current.map((p) => p.x + ',' + p.y).join(' ')}
                />
              )}
              {tool === 'select' &&
                visible
                  .filter((v) => layers.includes(v.i))
                  .map(({ o, i }) => (
                    <rect
                      key={i}
                      x={Math.min(o.a.x, o.b.x) - 15}
                      y={Math.min(o.a.y, o.b.y) - 15}
                      width={Math.abs(o.a.x - o.b.x) + 30}
                      height={Math.abs(o.a.y - o.b.y) + 30}
                      stroke="#1379df"
                      strokeWidth={3}
                      fill="#478bdd18"
                      strokeDasharray="9 4"
                    />
                  ))}
              {guide && (
                <path
                  className="guide"
                  d={'M' + guide.x + ' 0V' + c.height + 'M0 ' + guide.y + 'H' + c.width}
                />
              )}
            </svg>
          )}
          {pending && c && tool !== 'brush' && (
            <svg className="mark" viewBox={'0 0 ' + c.width + ' ' + c.height}>
              {tool === 'arrow' ? (
                <line
                  x1={pending.a.x}
                  x2={pending.b.x}
                  y1={pending.a.y}
                  y2={pending.b.y}
                  stroke={color}
                  strokeWidth={5}
                />
              ) : (
                <rect
                  x={Math.min(pending.a.x, pending.b.x)}
                  y={Math.min(pending.a.y, pending.b.y)}
                  width={Math.abs(pending.a.x - pending.b.x)}
                  height={Math.abs(pending.a.y - pending.b.y)}
                  fill="#19968244"
                  stroke="#008576"
                  strokeWidth={3}
                />
              )}
            </svg>
          )}
        </div>
        <small>
          {size}　·　{ops.length} 步　·　
          {scan
            ? '点选校对 · 拉框复制 · 绿色为文字，橙色为公式'
            : tool === 'warp'
              ? '拖动四角对齐纸张边缘'
              : tool === 'select'
                ? '拖动所选图层 · Shift 多选 · 靠近中心自动吸附'
                : ['text', 'number'].includes(tool)
                  ? '点击画布放置标注'
                  : '在画布上拖动确定范围'}
        </small>
      </div>
      <div className="inspector" ref={right}>
        {scan ? (
          <ResultPanel
            scan={scan}
            set={scanned}
            ids={ids}
            pick={pick}
            desk={desk}
            close={() => {
              scanned(undefined)
              select('arrow')
            }}
          />
        ) : (
          <>
            <button className="outline" disabled={!size} onClick={() => recognize('auto')}>
              <ScanText />
              识别当前画面
            </button>
            <div className="choices">
              <button onClick={() => recognize('math')}>整图识公式</button>
              <button
                onClick={() =>
                  job('校验与加载', async (job) => {
                    const r = await task('checkEngine', { id: item.id, job })
                    notify('校验通过 · ' + r.models.length + ' 个模型就绪')
                  })
                }
              >
                模型自检
              </button>
            </div>
            <h3>试卷与板书</h3>
            <div className="choices">
              <button
                className={tool === 'warp' ? 'picked' : ''}
                onClick={() => {
                  if (!c) return
                  const w = c.width,
                    h = c.height
                  cornersSet([
                    { x: w * 0.04, y: h * 0.04 },
                    { x: w * 0.96, y: h * 0.04 },
                    { x: w * 0.96, y: h * 0.96 },
                    { x: w * 0.04, y: h * 0.96 },
                  ])
                  select('warp')
                }}
              >
                四点矫正
              </button>
              <button onClick={() => one('ink')}>去红蓝笔迹</button>
              <button onClick={() => one('paper')}>去阴影白底</button>
              <button onClick={() => select('brush')} className={tool === 'brush' ? 'picked' : ''}>
                马赛克画笔
              </button>
            </div>
            {tool === 'warp' && (
              <button
                className="outline"
                onClick={() => {
                  try {
                    warp(c!, corners)
                    apply([...ops, { ...operation(corners[0], corners[2]), points: corners }])
                    select('arrow')
                  } catch {
                    notify('请检查四角，避免交叉或超大图片')
                  }
                }}
              >
                应用矫正
              </button>
            )}
            <div className="flexline">
              <h3>标注与遮挡</h3>
              <i />
              <button
                className="outline"
                onClick={() => {
                  select('select')
                  choose(visible.length ? [visible.at(-1)!.i] : [])
                }}
              >
                图层 · {visible.length}
              </button>
            </div>
            {tool === 'select' && (
              <>
                <div className="choices">
                  {visible.map(({ o, i }) => (
                    <button
                      className={layers.includes(i) ? 'picked' : ''}
                      key={i}
                      onClick={() =>
                        choose(layers.includes(i) ? layers.filter((k) => k !== i) : [...layers, i])
                      }
                    >
                      {i + 1} ·{' '}
                      {
                        ({ text: '文字', box: '框选', arrow: '箭头', cover: '遮挡', number: '编号' } as any)[
                          o.tool
                        ]
                      }
                    </button>
                  ))}
                </div>
                <button
                  onClick={() => {
                    apply(ops.filter((_, i) => !layers.includes(i)))
                    choose([])
                  }}
                >
                  删除所选图层
                </button>
              </>
            )}
            <div className="choices">
              {(
                [
                  ['arrow', '箭头', ArrowUpRight],
                  ['box', '框选', Square],
                  ['number', '编号', Hash],
                  ['text', '文字', Type],
                  ['mosaic', '马赛克', Grid3X3],
                  ['cover', '色块遮挡', PaintBucket],
                ] as const
              ).map(([k, t, I]) => (
                <button key={k} className={k === tool ? 'picked' : ''} onClick={() => select(k)}>
                  <I />
                  {t}
                </button>
              ))}
            </div>
            <div className="flexline">
              {['#e44336', '#176cc0', '#0a846e', '#111111', '#ffffff'].map((v) => (
                <button
                  key={v}
                  aria-label={v}
                  className={'swatch ' + (v === color ? 'chosen' : '')}
                  style={{ background: v }}
                  onClick={() => {
                    paint(v)
                    if (tool === 'select') adjust({ color: v })
                  }}
                />
              ))}
              <input
                type="color"
                value={color}
                onChange={(e) => {
                  paint(e.target.value)
                  if (tool === 'select') adjust({ color: e.target.value })
                }}
              />
            </div>
            {tool === 'text' && <input className="field" value={text} onChange={(e) => set(e.target.value)} />}
            <details open={tool === 'select' || tool === 'brush'}>
              <summary>样式 · 线宽 / 字体 / 透明度</summary>
              {(['size', 'alpha', 'angle', 'scale'] as const).map((k, i) => (
                <label key={k}>
                  {['线宽', '透明度', '角度', '缩放'][i]}　{props[k]}
                  <input
                    type="range"
                    min={[1, 0.1, -180, 0.2][i]}
                    max={[15, 1, 180, 4][i]}
                    step={[1, 0.1, 1, 0.1][i]}
                    value={props[k]}
                    onChange={(e) => {
                      const p = { [k]: +e.target.value }
                      style({ ...props, ...p })
                      if (tool === 'select') adjust(p)
                    }}
                  />
                </label>
              ))}
              <select
                value={props.font}
                onChange={(e) => {
                  style({ ...props, font: e.target.value })
                  if (tool === 'select') adjust({ font: e.target.value })
                }}
              >
                <option value="Microsoft YaHei">微软雅黑</option>
                <option value="SimSun">宋体</option>
                <option value="KaiTi">楷体</option>
              </select>
            </details>
            <h3>画面调整</h3>
            <div className="flexline">
              <select
                value={ratio}
                onChange={(e) => {
                  crop(+e.target.value)
                  select('crop')
                }}
              >
                <option value={16 / 9}>16 ∶ 9</option>
                <option value={4 / 3}>4 ∶ 3</option>
                <option value={0}>自由比例</option>
              </select>
              <button className={tool === 'crop' ? 'picked' : 'outline'} onClick={() => select('crop')}>
                <Crop />
                裁剪
              </button>
            </div>
            <div className="choices">
              <button onClick={center} disabled={!ratio || !size}>
                居中裁剪
              </button>
              <button onClick={() => one('rotate')}>
                <RotateCw />
                旋转
              </button>
              <button onClick={() => one('mirror')}>
                <FlipHorizontal />
                镜像
              </button>
              <button onClick={() => one('enhance')}>
                <Contrast />
                去灰底
              </button>
            </div>
            <button
              className="primary"
              disabled={!size}
              onClick={() =>
                job('生成图片', async (job) =>
                  task('save', { id: item.id, job, type: 'png', data: await png() }),
                )
              }
            >
              保存 PNG 副本
            </button>
          </>
        )}
      </div>
    </>
  )
}
