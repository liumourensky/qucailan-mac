import React, { useState, useEffect } from 'react'
import {
  PackageCheck,
  FolderOpen,
  Send,
  FileArchive,
  History,
  CheckCircle2,
  ArrowLeft,
  ArrowRight,
} from 'lucide-react'
import type { Item } from '../shared/model'
import './dish.css'
const size = (v: number) =>
  v > 1073741824
    ? (v / 1073741824).toFixed(2) + ' GB'
    : v > 1048576
      ? (v / 1048576).toFixed(1) + ' MB'
      : v > 1024
        ? (v / 1024).toFixed(1) + ' KB'
        : v + ' B'
const channels = [
  ['zip', '离线送菜包'],
  ['folder', '离线收件目录'],
  ['live', '直投学科厨房'],
]
export function Dish({ items, initial, back }: { items: Item[]; initial: string[]; back: () => void }) {
  const [config, update] = useState<any>({
    ids: initial.filter((x) => items.find((i) => i.id === x)?.parent),
    channel: 'zip',
    originals: false,
    policy: 'rename',
    topic: '',
    note: '',
  })
  const [info, setInfo] = useState<any>({ history: [], pending: [] }),
    [plan, preview] = useState<any>(),
    [done, finish] = useState<any>(),
    [error, tell] = useState(''),
    [busy, wait] = useState(false),
    [progress, show] = useState<any>(),
    [live, online] = useState<any>(),
    [confirmed, confirm] = useState(false),
    [ledger, list] = useState(false)
  const change = (x: any) => {
    update({ ...config, ...x })
    preview(null)
    confirm(false)
    tell('')
    finish(null)
  }
  const call = async (op: string, params: any = {}) => {
    const result = await window.qcx
      .call('delivery', { op, ...params })
      .catch(() => ({ error: '送菜服务暂不可用，请重新打开送菜工作台' }))
    if (result?.error) {
      tell(result.error)
      return
    }
    return result
  }
  useEffect(() => {
    void call('start').then((x) => x && setInfo(x))
    return () => {
      void window.qcx.call('delivery', { op: 'cancel' })
    }
  }, [])
  useEffect(() => {
    if (!busy) return
    let live = true
    let timer: number
    const next = async () => {
      const state = await call('status')
      if (!live) return
      show(state)
      timer = window.setTimeout(next, 180)
    }
    timer = window.setTimeout(next, 180)
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [busy])
  const sync = async (op: string, id?: string) => {
    tell('')
    wait(true)
    try {
      const v = await call(op, { id })
      if (!v) {
        if (op === 'recover') {
          const x = await call('info')
          if (x) setInfo(x)
        }
        return
      }
      setInfo(v)
      if (op === 'retry' || op === 'input' || op === 'start') {
        change({
          ids: [],
          channel: 'zip',
          originals: false,
          ticket: '',
          topic: '',
          note: '',
          existing: false,
          policy: 'rename',
          ...v.request,
        })
        list(false)
      } else preview(null)
    } finally {
      wait(false)
    }
  }
  const submit = async () => {
    wait(true)
    tell('')
    show(null)
    try {
      if (!plan) {
        const p = await call('preview', { request: config })
        if (p) {
          preview(p)
          confirm(false)
        }
      } else {
        const v = await call('submit', { id: plan.id, confirm: confirmed })
        preview(null)
        if (v) {
          finish(v.result)
          setInfo(v.cleanupOnly ? v : { ...info, history: v.history })
          list(true)
        } else {
          const fresh = await call('info')
          if (fresh) setInfo(fresh)
        }
      }
    } finally {
      wait(false)
    }
  }
  const log = (
    <div className="dlog">
      <div className="dline">
        <History />
        <b>历史台账</b>
        <small>最近 {info.history.length} 批</small>
      </div>
      {info.history.map((x: any) => (
        <div className="drecord" key={x.id}>
          <span className="cut" title={x.topic}>
            {x.topic}
          </span>
          <small>{new Date(x.time).toLocaleString('zh-CN', { hour12: false })}</small>
          <small>
            {x.count} 份 · {size(x.bytes)}
          </small>
          <b>{x.result}</b>
          <button
            className="outline"
            onClick={() => (x.hash ? call('open', { id: x.id }) : sync('retry', x.id))}
          >
            {x.hash ? '定位' : '重投'}
          </button>
        </div>
      ))}
      {!info.history.length && <p>送达后可在此核对回执，未完成的批次可重投。</p>}
    </div>
  )
  return (
    <div className="dishBox">
      <div className="dline">
        <button disabled={busy} onClick={back}>
          <ArrowLeft /> 菜篮子
        </button>

        <i />
        <button disabled={busy} className="outline" onClick={() => sync('input')}>
          <FileArchive />
          接收送菜包
        </button>
        <button disabled={busy} onClick={() => list(!ledger)}>
          <History />
          {ledger ? '返回预检' : '历史台账'}
        </button>
      </div>
      {error && (
        <div role="alert" className="dproblem">
          {error}
        </div>
      )}
      {info.blocked && (
        <section className="recovery" role="alert">
          <b>
            {info.cleanupOnly
              ? '送菜已完成，仅需清理暂存区'
              : info.lockReview
                ? '上一次写入留下了未核实的锁'
                : '有待恢复的送菜批次 · ' + info.topic}
          </b>
          <p>
            {info.cleanupOnly
              ? '回执已保存，无需重投。请先核对暂存内容。'
              : info.lockReview
                ? '请先关闭其他发送端。有未完成的暂存时，请回原发送端恢复。'
                : '请保留暂存区中的文件，接回原磁盘或重新启动厨房。'}
          </p>
          {info.issues?.map((issue: string, i: number) => (
            <p key={i}>{issue}</p>
          ))}
          <div className="dline">
            <button className="outline" disabled={busy} onClick={() => call('locateRecovery')}>
              定位现场
            </button>
            <button className="outline" disabled={busy} onClick={() => sync('recover')}>
              {info.cleanupOnly ? '重试清理' : info.lockReview ? '核查收件锁' : '重新连接并恢复'}
            </button>
          </div>
        </section>
      )}
      {busy && (
        <div role="status" className="dline dworking">
          <b>{progress?.phase || '正在处理'}</b>
          <progress value={progress?.total ? Math.min(1, progress.done / progress.total) : undefined} />
          <button className="outline" onClick={() => call('cancel')}>
            取消任务
          </button>
        </div>
      )}
      {ledger ? (
        <>
          {done && (
            <section className={done.count ? 'dreceipt' : 'dreceipt skipped'}>
              {done.count ? <CheckCircle2 /> : <History />}
              <div>
                <h2>
                  {done.result} · {done.topic}
                </h2>
                <p>
                  {done.count} 份文件　{size(done.bytes)}　·　
                  {done.count ? '已完成逐件校验' : '本次未写入文件'}
                </p>
                <code>
                  {done.hashLabel} SHA-256　{done.hash}
                </code>
                {done.priorHash && done.hash !== done.priorHash && (
                  <code>原有包 SHA-256　{done.priorHash}</code>
                )}
                <small>批次　{done.id}</small>
              </div>
              <button className="primary" onClick={() => call('open', { id: done.id })}>
                <FolderOpen />
                打开所在目录
              </button>
            </section>
          )}
          {log}
        </>
      ) : (
        <>
          <fieldset disabled={busy} className="dishGrid">
            <section>
              <div className="dline">
                <b>{info.input ? '01　接收送菜包' : '01　勾选素材'}</b>
                <i />
                {!info.input && <small>已选 {config.ids.length} 份</small>}
              </div>
              {!info.input &&
                info.pending.map((x: any) => (
                  <button
                    key={x.ticket}
                    className="outline"
                    onClick={() =>
                      change({
                        ticket: x.ticket,
                        ids: x.ids,
                        topic: x.topic,
                        channel: 'zip',
                        originals: false,
                        policy: 'rename',
                        note: '',
                        existing: false,
                      })
                    }
                  >
                    核对 MCP 申请 · {x.topic}
                  </button>
                ))}
              {info.input ? (
                <p className="inputPackage">已验包　{info.input}</p>
              ) : (
                <>
                  <label className="dcheck">
                    <input
                      type="checkbox"
                      disabled={!!config.ticket}
                      checked={config.originals}
                      onChange={(e) =>
                        change({
                          originals: e.target.checked,
                          ids: config.ids.filter(
                            (id: string) => e.target.checked || items.find((x) => x.id === id)?.parent,
                          ),
                        })
                      }
                    />
                    附带原件 · 包括成品关联的原件
                  </label>
                  <div className="ditems">
                    {items.map((x) => (
                      <label key={x.id} className={config.ids.includes(x.id) ? 'on' : ''}>
                        <input
                          type="checkbox"
                          disabled={!!config.ticket || (!x.parent && !config.originals)}
                          checked={config.ids.includes(x.id)}
                          onChange={(e) =>
                            change({
                              ids: e.target.checked
                                ? [...config.ids, x.id]
                                : config.ids.filter((id: string) => id !== x.id),
                            })
                          }
                        />
                        <span className="cut" title={x.name}>
                          {x.name}
                        </span>
                        <small>{x.parent ? '成品' : '原件'}</small>
                      </label>
                    ))}
                  </div>
                </>
              )}
              {(info.input || config.ticket) && <button onClick={() => sync('start')}>退出接收或申请</button>}
              <input
                className="field"
                placeholder="送菜说明（选填）"
                aria-label="送菜说明"
                value={config.note}
                onChange={(e) => change({ note: e.target.value })}
              />
            </section>
            <section>
              <b>02　选择目的地</b>
              <div className="dline dchannels">
                {channels.map(([v, t]) => (
                  <button
                    disabled={(!!info.input && v === 'zip') || !!config.ticket}
                    aria-pressed={config.channel === v}
                    className={config.channel === v ? 'on' : ''}
                    key={v}
                    onClick={async () => {
                      change({ channel: v, existing: false })
                      if (v === 'live') online(await call('probe'))
                    }}
                  >
                    {t}
                  </button>
                ))}
              </div>
              {config.channel === 'live' ? (
                <div className="dline">
                  <button
                    className="outline"
                    onClick={async () => {
                      await sync('runtime')
                      online(await call('probe'))
                    }}
                  >
                    选择运行文件
                  </button>
                  {live ? (
                    <small>厨房 {live.version} 已连接</small>
                  ) : (
                    <button
                      onClick={() => change({ channel: info.input ? 'folder' : 'zip', existing: false })}
                    >
                      {info.input ? '改存收件目录' : '切换离线包'}
                    </button>
                  )}
                </div>
              ) : (
                <div className="dline">
                  <FolderOpen />
                  <span className="cut">{info.dest}</span>
                  <i />
                  <button className="outline" onClick={() => sync('choose')}>
                    更换目录
                  </button>
                </div>
              )}
              {config.channel === 'live' && live && (
                <select
                  aria-label="选择课题"
                  value={config.existing ? config.topic : ''}
                  onChange={(e) => change({ existing: !!e.target.value, topic: e.target.value })}
                >
                  <option value="">＋ 新建课题</option>
                  {live.lessons.map((x: any) => (
                    <option key={x.id} value={x.id}>
                      {x.title}
                    </option>
                  ))}
                </select>
              )}
              <div className="dline">
                <input
                  autoFocus
                  disabled={config.existing || !!config.ticket}
                  className="field"
                  value={config.topic}
                  placeholder="填写课题名称"
                  aria-label="课题名称"
                  maxLength={64}
                  onChange={(e) => change({ topic: e.target.value })}
                />
                <select
                  aria-label="重名策略"
                  value={config.policy}
                  onChange={(e) => change({ policy: e.target.value })}
                >
                  <option value="rename">重名自动编号</option>
                  <option value="skip">重名跳过</option>
                  <option value="overwrite">确认后覆盖</option>
                </select>
              </div>
              <p>同内容自动跳过。仅发送已勾选内容与必要插图，请核对隐私及版权。</p>
            </section>
          </fieldset>
          {plan && (
            <div className="dplan">
              <div className="dline">
                <PackageCheck />
                <b>送菜预检　·　{plan.channel === 'zip' ? plan.filename : plan.topic}</b>
                <i />
                <strong>
                  {plan.count} 份 · {size(plan.bytes)}
                </strong>
                <small>
                  可用 {size(plan.free)}　需 {size(plan.needed)}
                </small>
              </div>
              <div className="planTable">
                <div className="drecord tableHead">
                  <span>文件</span>
                  <span>类型</span>
                  <span title="文件指纹的前十二位">SHA-256 前缀</span>
                  <span>大小</span>
                  <span>处理方式</span>
                </div>
                <div className="dtable" aria-label="预检明细" role="region" tabIndex={0}>
                  {plan.entries.map((x: any, i: number) => (
                    <div className="drecord" key={i}>
                      <span className="cut" title={x.name}>
                        {x.name}
                      </span>
                      <small>{x.original ? '原件' : '成品'}</small>
                      <code title={x.hash}>{x.hash.slice(0, 12)}</code>
                      <small>{size(x.bytes)}</small>
                      <strong data-action={x.action} className={x.action !== '新增' ? 'warn' : ''}>
                        {x.action}
                      </strong>
                    </div>
                  ))}
                </div>
              </div>
              {plan.overwrite && (
                <label className="dcheck">
                  <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
                  我已核对并同意覆盖上述同名文件
                </label>
              )}
            </div>
          )}
          <div className="dline">
            <small>
              {plan
                ? plan.count
                  ? '请核对上方明细，确认后写入目标'
                  : '全部跳过，本次只记录回执'
                : '先检查文件完整性、重名和可用空间'}
            </small>
            <i />
            <button
              className="primary"
              disabled={
                busy ||
                info.blocked ||
                !config.topic.trim() ||
                (!info.input && !config.ids.length) ||
                (plan?.overwrite && !confirmed)
              }
              onClick={submit}
            >
              {plan
                ? config.ticket
                  ? '确认授权并导出'
                  : plan.count
                    ? '确认送菜'
                    : '确认跳过'
                : '生成预检单'}
              <ArrowRight />
            </button>
          </div>
        </>
      )}
    </div>
  )
}
