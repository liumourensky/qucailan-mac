import React, { useEffect, useState } from 'react'
import { task } from './api'
import { levels, clean, type Goal } from '../shared/studio'
import type { Item } from '../shared/model'
export const actions = {
  summary: '提炼摘要',
  tags: '知识点与标签',
  proof: '校对文字',
  names: '整理文件名',
  group: '教学归类',
  list: '送菜清单',
}
export function Assistant({
  items,
  text,
  finish,
  back,
}: {
  items: Item[]
  text: string
  finish: (v: string) => void
  back: () => void
}) {
  const [goal, choose] = useState<Goal>(text ? 'summary' : 'group'),
    [draft, set] = useState(''),
    [notice, tell] = useState(''),
    [busy, wait] = useState(false),
    [online, permit] = useState(false),
    [source, change] = useState(text || items.map((x) => x.name).join('\n')),
    [cfg, config] = useState<any>()
  useEffect(() => {
    task('state')
      .then((s) => config(s.ai))
      .catch(() => {})
    return () => {
      task('cancelAI').catch(() => {})
    }
  }, [])
  async function generate() {
    wait(true)
    try {
      const r = await task('draft', { goal, text: clean(source).slice(0, 24000), offline: !online })
      set(r.text)
      tell(r.notice)
      permit(false)
    } catch {
      tell('无法生成，请重试')
    } finally {
      wait(false)
    }
  }
  return (
    <div className="assist">
      <div className="flexline">
        <button onClick={back}>← 返回编辑</button>
        <strong>素材整理</strong>
        <i />
        <small>只提交左侧可见文字，最多 24,000 字</small>
      </div>
      <div className="flexline">
        {Object.entries(actions).map(([k, n]) => (
          <button
            key={k}
            className={k === goal ? 'picked' : ''}
            disabled={busy}
            onClick={() => {
              choose(k as Goal)
              permit(false)
              set('')
              tell('')
              change(
                ['names', 'group', 'list'].includes(k) ? items.map((x) => x.name).join('\n') : text || source,
              )
            }}
          >
            {n}
          </button>
        ))}
      </div>
      <div className="duo">
        <textarea
          aria-label="待整理文字"
          disabled={busy}
          value={source}
          onChange={(e) => {
            change(e.target.value)
            permit(false)
          }}
        />
        <textarea
          aria-label="整理草稿"
          placeholder="生成后可修改，确认才会保存为新的 Markdown 成品。"
          value={draft}
          onChange={(e) => set(e.target.value)}
        />
      </div>
      <div className="flexline">
        <label>
          <input
            type="checkbox"
            disabled={!cfg?.configured || !cfg?.enabled || busy}
            checked={online}
            onChange={(e) => permit(e.target.checked)}
          />{' '}
          本次允许发送到 {cfg?.enabled && cfg.configured ? new URL(cfg.url).host : 'DeepSeek（未启用或无密钥）'}
        </label>
        <i />
        <small>{notice}</small>
      </div>
      <div className="flexline">
        <button className="outline" disabled={!source.trim() || busy} onClick={generate}>
          {busy ? '整理中…' : online ? '联网生成草稿' : '本地生成草稿'}
        </button>
        {busy && <button onClick={() => task('cancelAI')}>取消请求</button>}
        <i />
        <button className="primary" disabled={!draft.trim() || busy} onClick={() => finish(draft)}>
          确认另存草稿
        </button>
      </div>
    </div>
  )
}
export function Connections({ items, delivery }: { items: Item[]; delivery: () => void }) {
  const [s, set] = useState<any>(),
    [c, config] = useState<any>(),
    [key, secret] = useState(''),
    [msg, tell] = useState(''),
    [busy, wait] = useState(false),
    [rules, edit] = useState(''),
    [ids, pick] = useState<string[]>([]),
    [level, grade] = useState('off'),
    [tab, select] = useState('AI')
  function sync(v: any) {
    set(v)
    config(v.ai)
    secret('')
    grade(v.level)
    pick(v.granted)
    edit(v.rules)
  }
  async function go(op: string, params = {}, success = '设置已保存') {
    try {
      const v = await task(op, params)
      if (v.ai) sync(v)
      tell(v.notice || success)
      return v
    } catch (e: any) {
      tell(e.message)
      return false
    }
  }
  useEffect(() => {
    go('state', {}, '')
    return () => {
      task('cancelAI').catch(() => {})
    }
  }, [])
  if (!s) return <p>{msg || '载入设置…'}</p>
  const changed = c.url !== s.ai.url
  const apply = (clear = false) => go('config', { config: c, key, clear })
  return (
    <div className="connections scroll">
      <div className="flexline">
        {['AI', 'MCP'].map((t, i) => (
          <button
            key={t}
            className={t === tab ? 'picked' : ''}
            onClick={() => {
              select(t)
              tell('')
            }}
          >
            {i ? 'WorkBuddy MCP' : 'DeepSeek API'}
          </button>
        ))}
        <i />
        <small role="status">{msg}</small>
      </div>
      {tab === 'AI' ? (
        <>
          <label>
            <input
              type="checkbox"
              checked={c.enabled}
              onChange={(e) => config({ ...c, enabled: e.target.checked })}
            />{' '}
            启用 DeepSeek
          </label>
          <p>
            结构化整理使用 JSON 并关闭思考模式。仅在生成草稿时按次授权。密钥通过 macOS 钥匙串加密，地址改变需重新填写。
          </p>
          <label>
            服务地址
            <input
              className="field"
              aria-label="服务地址"
              value={c.url}
              onChange={(e) => {
                config({ ...c, url: e.target.value })
                secret('')
              }}
            />
          </label>
          <div className="duo">
            <label>
              模型
              <datalist id="models">
                <option value="deepseek-flash" />
                <option value="deepseek-v4-pro" />
              </datalist>
              <input
                className="field"
                list="models"
                value={c.model}
                onChange={(e) => config({ ...c, model: e.target.value })}
              />
            </label>
            <label>
              超时秒数
              <input
                className="field"
                type="number"
                min="2"
                max="120"
                value={c.timeout}
                onChange={(e) => config({ ...c, timeout: +e.target.value })}
              />
            </label>
          </div>
          <label>
            API 密钥 · {changed ? '地址已改，保存时移除原密钥' : s.ai.configured ? '已配置' : '未配置'}
            <input
              className="field"
              value={key}
              onChange={(e) => secret(e.target.value)}
              type="password"
              autoComplete="new-password"
              placeholder="仅输入新密钥"
            />
          </label>
          <div className="flexline">
            <button className="primary" disabled={busy} onClick={() => apply()}>
              保存设置
            </button>
            <button className="outline" onClick={() => apply(true)}>
              清除密钥
            </button>
            {busy ? (
              <button onClick={() => task('cancelAI')}>取消测试</button>
            ) : (
              <button
                className="outline"
                onClick={async () => {
                  wait(true)
                  if (await apply()) await go('test')
                  wait(false)
                }}
              >
                保存并测试
              </button>
            )}
            <button onClick={async () => window.qcx.call('copy', await task('backup'))}>复制无密钥配置</button>
          </div>
        </>
      ) : (
        <>
          <div className="flexline">
            <strong>访问范围</strong>
            <select aria-label="权限档位" value={level} onChange={(e) => grade(e.target.value)}>
              {levels.map((l, i) => (
                <option key={l} value={l}>
                  {['关闭', '只读检索', '检索与摘要', '归集与送菜需确认'][i]}
                </option>
              ))}
            </select>
            <i />
            <button className="outline" onClick={() => go('state', {}, '已刷新')}>
              刷新
            </button>
          </div>
          <p>
            只共享下方勾选项。摘要档及以上可用前 1,600 字的本地文本摘录。重新授权会清空待确认请求。最多 100 项。
          </p>
          <div className="scope">
            {items.map((x) => (
              <label key={x.id}>
                <input
                  type="checkbox"
                  checked={ids.includes(x.id)}
                  onChange={() => pick(ids.includes(x.id) ? ids.filter((k) => k !== x.id) : ids.concat(x.id))}
                />
                {x.name}
              </label>
            ))}
            {!items.length && <p>菜篮子为空</p>}
          </div>
          <div className="flexline">
            <button className="primary" onClick={() => go('permit', { level, ids }, '权限已生效')}>
              应用授权
            </button>
            <button className="outline" onClick={() => go('stdio', {}, '配置已复制，仅在本机使用')}>
              复制本机 stdio 配置
            </button>
          </div>
          <p>
            type = stdio · UTF-8 无 BOM · 仅粘贴到本机 WorkBuddy。规则只能收紧权限。{s.status} · 生效工具{' '}
            {s.tools.length} 个
          </p>
          <div className="policyBox">
            <div className="flexline">
              <b>建议权限 · mcp__qucailan__</b>
              <i />
              <button onClick={() => go('permissions', {}, '已复制权限模板')}>复制权限模板</button>
            </div>
            {['allow', 'ask', 'deny'].map((k, i) => (
              <div key={k}>
                <strong>{k}</strong>　
                {[
                  'basket_search',
                  'material_summary',
                  'preview_delivery',
                  'prepare_topic',
                  'export_delivery_bundle',
                ]
                  .filter(
                    (n) =>
                      (!s.tools.includes(n)
                        ? 2
                        : ['prepare_topic', 'export_delivery_bundle'].includes(n)
                          ? 1
                          : 0) === i,
                  )
                  .join(' · ') || '—'}
              </div>
            ))}
          </div>
          <textarea aria-label="规则文件" rows={6} value={rules} onChange={(e) => edit(e.target.value)} />
          <div className="flexline">
            <button className="outline" onClick={() => go('rules', { rules }, '规则已校验并保存')}>
              校验并保存规则
            </button>
            <button onClick={() => go('reset', {}, '已回退到关闭状态')}>恢复默认并关闭</button>
          </div>
          <strong>待确认课题 · {s.pending.length}</strong>
          {s.pending.map((p: any) => (
            <div key={p.ticket}>
              <b>{p.topic}</b>
              <p>{p.ids.map((id: string) => items.find((x) => x.id === id)?.name).join('、')}</p>
              <div className="flexline">
                {p.tool === 'export_delivery_bundle' && <button onClick={delivery}>进入工作台核对送菜</button>}
                {(p.tool === 'export_delivery_bundle' ? [false] : [true, false]).map((accept) => (
                  <button
                    key={String(accept)}
                    className="outline"
                    onClick={() =>
                      go('resolve', { ticket: p.ticket, accept }, accept ? '已写入本地清单' : '已拒绝')
                    }
                  >
                    {accept ? '确认创建清单' : '拒绝'}
                  </button>
                ))}
              </div>
            </div>
          ))}
          <details>
            <summary>最近调用记录</summary>
            {s.audit.map((a: any, i: number) => (
              <p key={i}>
                {new Date(a.time).toLocaleString()}　{a.tool}　{a.ok ? '允许' : '拒绝'}
              </p>
            ))}
          </details>
        </>
      )}
    </div>
  )
}
