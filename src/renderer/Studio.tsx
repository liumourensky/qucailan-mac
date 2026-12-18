import React, { useState, useRef, useEffect } from 'react'
import { Redo2, Undo2, History, ArrowLeft, FolderOpen, Sparkles } from 'lucide-react'
import { task, type Job } from './api'
import { history } from '../shared/studio'
import type { Item } from '../shared/model'
import { Picture } from './Picture'
import { MediaDesk } from './Media'
const DocumentDesk = React.lazy(() => import('./Document').then((m) => ({ default: m.DocumentDesk })))
import { Assistant } from './Assistant'
import './studio.css'
import './advanced.css'
export type Desk = {
  openImage: (it: Item) => void
  item: Item
  items: Item[]
  stack: any
  apply: (v: any) => void
  job: Job
  organize: (text: string) => void
  notify: (msg: string) => void
}
export function Studio({
  items,
  selected,
  mode,
  back,
  notify,
  open,
}: {
  items: Item[]
  selected: Item[]
  mode: string
  back: () => void
  notify: (v: string) => void
  open: (it: Item) => void
}) {
  const item = selected[0]
  const [undo, past] = useState<any[]>([null]),
    [redo, future] = useState<any[]>([]),
    [busy, set] = useState(''),
    [ai, assistant] = useState(mode === 'assist'),
    [body, text] = useState(''),
    [done, result] = useState<string[]>([])
  const current = useRef(''),
    live = useRef(true)
  const aborted = useRef('')
  const cancel = () => {
    if (live.current && current.current) set('正在取消')
    aborted.current = current.current
    if (current.current) task('cancel', { job: current.current }).catch(() => {})
  }
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
      cancel()
    }
  }, [])
  const job: Job = async (label, fn) => {
    if (current.current) return
    const id = (current.current = crypto.randomUUID())
    set(label)
    try {
      const cancelled = () => !live.current || aborted.current === id
      const value = await fn(id, cancelled, (message) => {
        if (current.current === id && !cancelled()) set(message)
      })
      if (live.current && Array.isArray(value) && value.length) {
        result(value)
        notify('已另存 ' + value.length + ' 份成品，原件保留')
      }
      return value
    } catch (e: any) {
      if (live.current) notify(/^[\u4e00-\u9fff]/.test(e.message) ? e.message : '无法处理此素材')
    } finally {
      if (current.current === id) {
        current.current = ''
        set('')
      }
    }
  }
  const apply = (x: any) => {
    past((prev) => history(prev, x))
    future([])
  }
  const props = {
    openImage: open,
    items,
    item,
    stack: undo.at(-1),
    apply,
    job,
    organize: (t: string) => {
      text(t)
      assistant(true)
    },
    notify,
  }
  const Pane = item.kind === 'image' ? Picture : ['audio', 'video'].includes(item.kind) ? MediaDesk : DocumentDesk
  const original = items.find((x) => x.id === item.parent)
  return (
    <div className="studio">
      {ai ? (
        <Assistant
          items={selected}
          text={body}
          back={() => (mode === 'assist' ? back() : assistant(false))}
          finish={(data) =>
            job('保存草稿', (job) =>
              task('save', { id: item.id, job, type: 'md', name: '整理_' + item.name.split('.')[0], data }),
            )
          }
        />
      ) : null}
      {mode !== 'assist' && (
        <div hidden={ai} className="editBody">
          <div className="flexline studioBar" inert={!!busy}>
            <button onClick={back}>
              <ArrowLeft />
              菜篮子
            </button>
            <b className="cut" title={item.name}>
              {item.name}
            </b>
            <i />
            <button
              title="撤销"
              disabled={undo.length <= 1}
              onClick={() => {
                future([...redo, undo.at(-1)])
                past(undo.slice(0, -1))
              }}
            >
              <Undo2 />
              撤销
            </button>
            <button
              title="重做"
              disabled={!redo.length}
              onClick={() => {
                past([...undo, redo.at(-1)])
                future(redo.slice(0, -1))
              }}
            >
              <Redo2 />
              重做
            </button>
            <button onClick={() => (original ? open(original) : apply(null))}>
              <History />
              还原原件
            </button>
            <button className="outline" onClick={() => props.organize('')}>
              <Sparkles />
              整理素材
            </button>
          </div>
          <div className="editGrid" inert={!!busy}>
            <React.Suspense fallback={<p>载入编辑组件…</p>}>
              <Pane {...props} />
            </React.Suspense>
          </div>
        </div>
      )}
      <div className="flexline output">
        <small role="status" aria-live="polite">
          {busy
            ? busy + '…'
            : done.length
              ? '已保存 ' + done.length + ' 份成品 · 可在菜篮子继续加工'
              : '原件已保留 · 编辑结果另存到成品区'}
        </small>
        <i />
        {busy ? (
          <button className="outline" onClick={cancel}>
            取消任务
          </button>
        ) : (
          done.length > 0 && (
            <>
              <button onClick={() => window.qcx.call('reveal', done[0])}>
                <FolderOpen />
                定位成品
              </button>
              <button className="outline" onClick={() => window.qcx.call('export', done)}>
                另存成品
              </button>
            </>
          )
        )}
      </div>
    </div>
  )
}
