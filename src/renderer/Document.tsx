import { ResultPanel, markdown, table, type Scan } from './Scan'
import React, { useState, useRef, useEffect } from 'react'
import type { Desk } from './Studio'
import { task } from './api'
import { range } from '../shared/studio'
import { extension } from '../shared/rules'
import { unzipSync, strFromU8 } from 'fflate'
import { PDFDocument } from 'pdf-lib'
import * as pdfjs from 'pdfjs-dist'
import workerURL from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
pdfjs.GlobalWorkerOptions.workerSrc = workerURL
type Area = { x: number; y: number; w: number; h: number; mode: string }
type Page = {
  masks?: Area[]
  header?: string
  numbered?: boolean
  key: string
  id: string
  n: number
  thumb: string
  name: string
}
type Doc = { raw: Uint8Array }
export function office(bytes: Uint8Array, ext: string) {
  let size = 0,
    count = 0
  const all = unzipSync(bytes, {
    filter: (f) => {
      if (
        !/^(word\/document\.xml|ppt\/slides\/slide\d+\.xml|xl\/(?:sharedStrings|worksheets\/sheet\d+)\.xml|(?:ppt|word|xl)\/media\/[^/]+)$/i.test(
          f.name,
        )
      )
        return false
      if ((size += f.originalSize) > 80 * 1024 ** 2 || ++count > 400) throw Error()
      return true
    },
  })
  const xml = (name: string) => new DOMParser().parseFromString(strFromU8(all[name]), 'application/xml')
  const images: Record<string, Uint8Array> = {}
  const lines: string[] = []
  const nodes = (doc: Document | Element, k: string) => Array.from(doc.getElementsByTagNameNS('*', k))
  const shared = all['xl/sharedStrings.xml']
    ? nodes(xml('xl/sharedStrings.xml'), 'si').map((x) => x.textContent)
    : []
  for (const name of Object.keys(all).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
    if (name.includes('/media/')) {
      const suffix = extension(name)
      if (!/^(?:jpeg|png|jpg|webp|gif|bmp|tiff?)$/.test(suffix)) throw Error('含不支持的插图，请先转换为 PDF')
      images['img-' + (Object.keys(images).length + 1) + '.' + suffix] = all[name]
      continue
    }
    if (name.includes('sharedStrings')) continue
    const doc = xml(name)
    if (doc.querySelector('parsererror')) throw Error()
    if (ext === 'xlsx') {
      lines.push('## 工作表 ' + name.match(/\d+/)?.[0])
      lines.push(
        table(
          nodes(doc, 'row').map((row) =>
            nodes(row, 'c').map((c) =>
              String(c.getAttribute('t') === 's' ? shared[Number(c.textContent)] : c.textContent || ''),
            ),
          ),
        ),
      )
    } else {
      if (ext === 'pptx') lines.push('## 幻灯片 ' + name.match(/\d+/)?.[0])
      for (const p of Array.from(doc.getElementsByTagName('*')).filter((e) =>
        ['p', 'tbl'].includes(e.localName),
      )) {
        if (p.localName === 'tbl') {
          lines.push(
            table(
              nodes(p, 'tr').map((r) =>
                nodes(r, 'tc').map((c) =>
                  nodes(c, 't')
                    .map((t) => t.textContent)
                    .join(''),
                ),
              ),
            ),
          )
          continue
        }
        if (nodes(doc, 'tbl').some((t) => t.contains(p))) continue
        const text = nodes(p, 't')
          .map((t) => t.textContent)
          .join('')
        const heading =
          nodes(p, 'pStyle')[0]?.attributes[0]?.value ||
          (ext === 'pptx' && lines.at(-1)?.startsWith('## 幻灯片') ? 'Heading2' : '')
        if (text.trim())
          lines.push(
            (/heading|标题/i.test(heading)
              ? '#'.repeat(Math.min(6, 1 + Number(heading.match(/\d+/)?.[0] || 1))) + ' '
              : '') + text,
          )
      }
    }
  }
  if (Object.keys(images).length)
    lines.push('## 原文插图', ...Object.keys(images).map((n, i) => '![插图 ' + (i + 1) + '](images/' + n + ')'))
  return { text: lines.join('\n\n'), images }
}
async function paint(renderer: any, n: number, width: number) {
  const page = await renderer.getPage(n)
  const scale = width / page.getViewport({ scale: 1 }).width
  const viewport = page.getViewport({ scale })
  if (viewport.width * viewport.height > 22000000) throw Error()
  const c = document.createElement('canvas')
  c.width = Math.round(viewport.width)
  c.height = Math.round(viewport.height)
  await page.render({ canvas: c, viewport }).promise
  return c
}
async function png(c: HTMLCanvasElement) {
  const b = await new Promise<Blob | null>((r) => c.toBlob(r))
  if (!b) throw Error()
  return new Uint8Array(await b.arrayBuffer())
}
function decorate(c: HTMLCanvasElement, p: Page, n: number) {
  const g = c.getContext('2d')!,
    W = c.width,
    H = c.height
  for (const a of p.masks || []) {
    const x = a.x * W,
      y = a.y * H,
      w = a.w * W,
      h = a.h * H
    if (a.mode === 'mosaic') {
      const m = document.createElement('canvas')
      m.width = Math.max(1, Math.round((w * 62) / W))
      m.height = Math.max(1, Math.round((h * 62) / W))
      m.getContext('2d')!.drawImage(c, x, y, w, h, 0, 0, m.width, m.height)
      g.imageSmoothingEnabled = false
      g.drawImage(m, x, y, w, h)
      g.imageSmoothingEnabled = true
    } else {
      g.fillStyle = '#fff'
      g.fillRect(Math.floor(x), Math.floor(y), Math.ceil(w) + 1, Math.ceil(h) + 1)
    }
  }
  g.fillStyle = '#4c6465'
  g.font = Math.round(W / 47) + 'px Microsoft YaHei'
  if (p.header) g.fillText(p.header, W * 0.05, H * 0.037, W * 0.9)
  if (p.numbered) {
    g.textAlign = 'center'
    g.fillText('— ' + n + ' —', W / 2, H * 0.977)
  }
  return c
}
export function DocumentDesk(desk: Desk) {
  const { item, items, stack, apply, job, organize, notify } = desk
  const [pageMode, focus] = useState(false),
    [crop, select] = useState<Area>(),
    [mode, tool] = useState('crop'),
    [header, title] = useState('课堂练习'),
    [scan, result] = useState<Scan>(),
    [ids, pickIds] = useState<number[]>([])
  const sheet = useRef<HTMLCanvasElement>(null),
    start = useRef<number[]>([]),
    source = useRef<HTMLCanvasElement | null>(null)

  const ext = extension(item.name),
    pdf = ext === 'pdf'
  const [text, write] = useState(''),
    [initial, init] = useState<Page[]>([]),
    [selected, pick] = useState(0),
    [spec, specify] = useState(''),
    [other, choose] = useState(''),
    [status, tell] = useState('正在读取文档…')
  const docs = useRef(new Map<string, Doc>()),
    assets = useRef<Record<string, Uint8Array>>({}),
    alive = useRef(true)
  const pages: Page[] = stack?.pages ?? initial,
    body: string = stack?.text ?? text,
    at = Math.min(Math.max(0, pages.length - 1), selected)
  // PDF.js 5.4 shares a page index across documents in one renderer.
  // Keep one active PDF and lazily reopen each source when exporting a mixed page list.
  const active = useRef<{ id: string; renderer: any } | null>(null)
  async function renderSource(id: string) {
    if (active.current?.id === id) return active.current.renderer
    const prev = active.current
    active.current = null
    if (prev) await prev.renderer.destroy()
    const raw = docs.current.get(id)!.raw
    const renderer = await pdfjs.getDocument({
      data: new Uint8Array(raw),
      cMapUrl: new URL('./cmaps/', document.baseURI).href,
      cMapPacked: true,
      useWorkerFetch: false,
      isEvalSupported: false,
      useWasm: false,
      useSystemFonts: true,
      disableFontFace: false,
    }).promise
    if (!alive.current || renderer.numPages > 300) {
      await renderer.destroy()
      throw Error('单份 PDF 不超过 300 页')
    }
    active.current = { id, renderer }
    return renderer
  }
  async function open(id: string) {
    if (!docs.current.has(id)) docs.current.set(id, { raw: await task('document', { id }) })
    const renderer = await renderSource(id)
    const data: Page[] = []
    for (let n = 1; n <= renderer.numPages && alive.current; n++) {
      const c = await paint(renderer, n, 182)
      data.push({
        id,
        n,
        key: id + ':' + n,
        name: items.find((x) => x.id === id)!.name,
        thumb: c.toDataURL('image/jpeg', 0.82),
      })
    }
    return data
  }
  useEffect(() => {
    alive.current = true
    async function load() {
      if (pdf) init(await open(item.id))
      else if (['txt', 'md', 'srt', 'vtt'].includes(ext)) write((await window.qcx.call('text', item.id)) || '')
      else if (['docx', 'pptx', 'xlsx'].includes(ext)) {
        const o = office(await task('document', { id: item.id }), ext)
        assets.current = o.images
        write('# ' + item.name.replace(/\.[^.]+$/, '') + '\n\n' + o.text)
      } else throw Error('请先将旧版文档另存为 DOCX、PPTX、XLSX 或 PDF')
      tell('')
    }
    load().catch((e) =>
      tell(/^[\u4e00-\u9fff]/.test(e.message) ? e.message : '文档无法读取，请检查格式、加密状态和大小'),
    )
    return () => {
      alive.current = false
      active.current?.renderer.destroy().catch(() => {})
      active.current = null
      docs.current.clear()
    }
  }, [item.id])
  const change = (v: Page[]) => {
    apply({ pages: v })
    specify('')
  }
  const selectedPage = pages[at]
  const refresh = () => {
    const c = sheet.current,
      raw = source.current
    if (c && raw && selectedPage) {
      c.width = raw.width
      c.height = raw.height
      c.getContext('2d')!.drawImage(raw, 0, 0)
      decorate(c, selectedPage, at + 1)
    }
  }
  useEffect(() => {
    refresh()
  }, [selectedPage, pageMode])
  function pageOpen() {
    job('打开页面', async () => {
      const p = selectedPage
      source.current = await paint(await renderSource(p.id), p.n, 2000)
      focus(true)
      select(undefined)
      result(undefined)
      tool('crop')
    })
  }
  function point(e: React.PointerEvent) {
    const r = sheet.current!.getBoundingClientRect()
    return [
      Math.max(0, Math.min(1, (e.clientX - r.x) / r.width)),
      Math.max(0, Math.min(1, (e.clientY - r.y) / r.height)),
    ]
  }
  function area(e: React.PointerEvent) {
    const [x, y] = point(e),
      [a, b] = start.current
    return { x: Math.min(x, a), y: Math.min(y, b), w: Math.abs(x - a), h: Math.abs(y - b), mode }
  }
  function snippet(fine: boolean) {
    job('提取题目', async (job) => {
      const c = sheet.current!,
        a = crop!,
        cut = document.createElement('canvas')
      cut.width = Math.round(c.width * a.w)
      cut.height = Math.round(c.height * a.h)
      cut.getContext('2d')!.drawImage(c, -a.x * c.width, -a.y * c.height)
      const data = await png(cut)
      if (fine) {
        const saved = await task('save', { job, id: item.id, name: '截题_' + (at + 1), type: 'png', data })
        const next = (await window.qcx.call('init')).items.find((x: any) => x.id === saved[0])
        if (next) desk.openImage(next)
      } else {
        const scan = await task('ocr', { job, id: item.id, data })
        if (!scan.blocks.length) {
          notify('选区没有识别到内容')
          return
        }
        result(scan)
        pickIds([
          Math.max(
            0,
            scan.blocks.findIndex((x: any) => x.kind === 'math'),
          ),
        ])
      }
    })
  }
  function move(offset: number) {
    const out = pages.slice()
    out.splice(at + offset, 0, ...out.splice(at, 1))
    pick(at + offset)
    change(out)
  }
  function list() {
    return spec.trim() ? range(spec, pages.length).map((n) => pages[n]) : pages
  }
  async function savePdf(batch: Page[], cancelled = () => false) {
    const out = await PDFDocument.create(),
      loaded = new Map<string, PDFDocument>()
    for (const p of batch) {
      if (cancelled()) throw Error('任务已取消')
      if (!loaded.has(p.id))
        loaded.set(p.id, await PDFDocument.load(docs.current.get(p.id)!.raw, { updateMetadata: false }))
      if (p.masks?.length || p.header || p.numbered) {
        const renderer = await renderSource(p.id),
          raw = await paint(renderer, p.n, 2200)
        const vp = (await renderer.getPage(p.n)).getViewport({ scale: 1 })
        const image = await out.embedPng(await png(decorate(raw, p, pages.indexOf(p) + 1)))
        const newPage = out.addPage([vp.width, vp.height])
        newPage.drawImage(image, { width: vp.width, height: vp.height })
        continue
      }
      const [page] = await out.copyPages(loaded.get(p.id)!, [p.n - 1])
      out.addPage(page)
    }
    const bytes = await out.save()
    if (cancelled()) throw Error('任务已取消')
    return bytes
  }
  function output(mode: string) {
    job('处理文档', async (job, cancelled, progress) => {
      const data = list(),
        ids: string[] = [],
        images: Record<string, Uint8Array> = {}
      if (!data.length || data.length > 500) throw Error('请检查总页数')
      const name = item.name.replace(/\.[^.]+$/, '')
      if (mode === 'pdf')
        return task('save', { job, id: item.id, type: 'pdf', data: await savePdf(data, cancelled) })
      if (data.length > 80) throw Error('请每次选择 80 页以内')
      let pixels = 0
      const lines = ['# ' + name]
      for (const [i, p] of data.entries()) {
        if (!alive.current || cancelled()) throw Error('任务已取消')
        const label = '第 ' + (i + 1) + ' / ' + data.length + ' 页'
        progress(label + ' · ' + (mode === 'md' ? '读取版面' : mode === 'split' ? '拆分 PDF' : '导出高清图'))
        const doc = mode === 'split' ? null : await renderSource(p.id)
        if (mode === 'md') {
          const page = await doc.getPage(p.n)
          // Never use an underlying text layer from masked pages.
          const content = p.masks?.length ? { items: [] } : await page.getTextContent()
          const file = 'img-' + (i + 1) + '.png'
          images[file] = await png(decorate(await paint(doc, p.n, 1440), p, pages.indexOf(p) + 1))
          const body = content.items
            .map((x: any) => (x.str || '') + (x.hasEOL ? '\n' : ' '))
            .join('')
            .trim()
          if (cancelled()) throw Error('任务已取消')
          progress(label + (body ? ' · 提取文本' : ' · 离线识别文字与公式'))
          const extracted =
            p.masks?.length || !body
              ? markdown((await task('ocr', { job, id: item.id, data: images[file] })).blocks)
              : body
          if (cancelled()) throw Error('任务已取消')
          pixels += images[file].byteLength
          if (pixels > 150 * 1024 ** 2) throw Error('图片总量过大，请减少页数')
          lines.push('## 第 ' + (i + 1) + ' 页', extracted, '![页面原貌](images/' + file + ')')
        } else {
          const payload =
            mode === 'png'
              ? await png(decorate(await paint(doc, p.n, 2400), p, pages.indexOf(p) + 1))
              : await savePdf([p], cancelled)
          if (cancelled()) throw Error('任务已取消')
          ids.push(
            ...(await task('save', {
              job,
              id: item.id,
              name: name + '_' + String(i + 1).padStart(2, '0'),
              type: mode === 'png' ? 'png' : 'pdf',
              data: payload,
            })),
          )
        }
      }
      if (cancelled()) throw Error('任务已取消')
      if (mode === 'md') {
        assets.current = images
        apply({ pages, text: lines.join('\n\n') })
        return
      }
      return ids
    })
  }
  const edit = typeof stack?.text === 'string' || !pdf
  if (pageMode && selectedPage && !edit)
    return (
      <>
        <div className="stage">
          <div className="paper">
            <div className="ruler" />
            <div className="ruler y" />
            <canvas
              aria-label="截题画布"
              ref={sheet}
              onPointerDown={(e) => {
                if (scan) return
                start.current = point(e)
                e.currentTarget.setPointerCapture(e.pointerId)
              }}
              onPointerMove={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) select(area(e))
              }}
              onPointerUp={(e) => {
                if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
                const a = area(e)
                if (a.w < 0.005 || a.h < 0.005) {
                  select(undefined)
                  return
                }
                if (mode === 'crop') select(a)
                else {
                  change(pages.map((p, i) => (i !== at ? p : { ...p, masks: [...(p.masks || []), a] })))
                  select(undefined)
                  tool('crop')
                }
              }}
            />
            {crop && (
              <div
                className="selection"
                style={{
                  left: crop.x * 100 + '%',
                  top: crop.y * 100 + '%',
                  width: crop.w * 100 + '%',
                  height: crop.h * 100 + '%',
                }}
              />
            )}
          </div>
          <small>
            第 {at + 1} 页　·　{selectedPage.masks?.length || 0} 处遮挡　·　
            {crop
              ? '截题选区 ' +
                Math.round(crop.w * 2000) +
                ' × ' +
                Math.round(crop.h * (sheet.current?.height || 0))
              : '在页面上拖动框选'}
          </small>
        </div>
        <div className="inspector">
          {scan ? (
            <ResultPanel
              scan={scan}
              ids={ids}
              set={result}
              pick={pickIds}
              desk={desk}
              close={() => result(undefined)}
            />
          ) : (
            <>
              <div className="flexline">
                <button className="outline" onClick={() => focus(false)}>
                  ← 全部页面
                </button>
                <i />
                <b>第 {at + 1} 页</b>
              </div>
              <h3>截取题目</h3>
              <button className={mode === 'crop' ? 'picked' : 'outline'} onClick={() => tool('crop')}>
                框选截题
              </button>
              <button className="primary" disabled={!crop} onClick={() => snippet(false)}>
                识别文字与公式
              </button>
              <button className="outline" disabled={!crop} onClick={() => snippet(true)}>
                送图片台精修
              </button>
              <h3>遮挡答案</h3>
              <div className="choices">
                {['white', 'mosaic'].map((k, i) => (
                  <button
                    key={k}
                    className={mode === k ? 'picked' : ''}
                    onClick={() => {
                      tool(k)
                      select(undefined)
                    }}
                  >
                    {i ? '马赛克' : '盖白块'}
                  </button>
                ))}
              </div>
              <small>在答案上拖动。遮挡页以新图写回，避免保留隐藏文字。</small>
              <input
                className="field"
                aria-label="页眉文字"
                value={header}
                onChange={(e) => title(e.target.value)}
              />
              <button
                className="outline"
                onClick={() => change(pages.map((p) => ({ ...p, header, numbered: true })))}
              >
                全篇添加页眉与页码
              </button>
              <button className="primary" onClick={() => output('pdf')}>
                保存所选 PDF
              </button>
            </>
          )}
        </div>
      </>
    )
  return (
    <>
      <div className="stage docStage">
        {status ? (
          <p>{status}</p>
        ) : edit ? (
          <textarea
            aria-label="Markdown 正文"
            spellCheck={false}
            value={body}
            onChange={(e) => apply({ pages, text: e.target.value })}
          />
        ) : (
          <div className="pages">
            {pages.map((p, i) => (
              <button key={p.key} className={i === at ? 'selected' : ''} onClick={() => pick(i)}>
                {p.masks?.length ? <span>已遮挡 · {p.masks.length} 处</span> : <img src={p.thumb} />}
                <b>{i + 1}</b>
                <small className="cut">
                  {p.name} · {p.n}
                </small>
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="inspector">
        {!edit ? (
          <>
            <h3>页面管理 · {pages.length} 页</h3>
            <button className="primary" disabled={!pages.length} onClick={pageOpen}>
              截题与遮挡
            </button>
            <div className="choices">
              <button disabled={!at} onClick={() => move(-1)}>
                向前移
              </button>
              <button disabled={at === pages.length - 1} onClick={() => move(1)}>
                向后移
              </button>
              <button
                disabled={pages.length < 2}
                onClick={() => {
                  change(pages.filter((_, i) => i !== at))
                  pick(0)
                }}
              >
                删除选页
              </button>
              <button onClick={() => specify(String(at + 1))}>仅选本页</button>
            </div>
            <h3>追加菜篮子中的 PDF</h3>
            <select aria-label="合并文档" value={other} onChange={(e) => choose(e.target.value)}>
              <option value="">选择文档</option>
              {items
                .filter(
                  (x) => extension(x.name) === 'pdf' && x.id !== item.id && !pages.some((p) => p.id === x.id),
                )
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
            </select>
            <button
              className="outline"
              disabled={!other}
              onClick={() =>
                job('追加页面', async () => {
                  change([...pages, ...(await open(other))])
                  choose('')
                })
              }
            >
              合并到末尾
            </button>
            <h3>输出范围</h3>
            <input
              className="field"
              aria-label="输出页码"
              value={spec}
              onChange={(e) => specify(e.target.value)}
              placeholder="全部，或 1,3-5"
            />
            <p>按当前排序后的页码输出。导出图片宽 2400 像素。Markdown 附带整页插图。</p>
            <button className="primary" disabled={!pages.length} onClick={() => output('pdf')}>
              保存所选 PDF
            </button>
            <button className="outline" onClick={() => output('split')}>
              逐页拆分 PDF
            </button>
            <button className="outline" onClick={() => output('png')}>
              导出高清 PNG
            </button>
            <button className="outline" onClick={() => output('md')}>
              转为 Markdown
            </button>
          </>
        ) : (
          <>
            <h3>结构化 Markdown</h3>
            <p>在左侧校对标题、文字和本地插图引用。Office 图片集中保存在文末。保留图片引用即可随副本另存。</p>
            <small>
              {body.length} 字符 · {body.match(/\]\(images\//g)?.length || 0} 张插图
            </small>
            <button className="outline" disabled={!body} onClick={() => organize(body)}>
              摘要与校对
            </button>
            <button
              className="primary"
              disabled={!body}
              onClick={() =>
                job('保存文档', (job) =>
                  task('save', { id: item.id, job, type: 'md', data: body, images: assets.current }),
                )
              }
            >
              保存 Markdown
            </button>
          </>
        )}
      </div>
    </>
  )
}
