import WaveSurfer from 'wavesurfer.js'
import { splitRegions } from '../shared/cut'
import React, { useState, useRef, useEffect } from 'react'
import type { Desk } from './Studio'
import { task } from './api'
import type { Media } from '../shared/studio'
const modes = { copy: '无损快剪', mp4: '课堂 MP4', frame: '抽帧封面', mp3: '提取音频', mute: '静音视频' }
function Peaks({ values, duration }: {values: number[]; duration:number}) {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!host.current || !duration || !values.length) return
    const w = WaveSurfer.create({container:host.current,peaks:[values],duration,height:'auto',interact:false,cursorWidth:0,waveColor:'#36a48d',normalize:true})
    return () => w.destroy()
  },[values,duration])
  return <div ref={host} style={{position:'absolute',inset:0,pointerEvents:'none'}}/>
}
export function MediaDesk({ item, items, stack, apply, job, notify }: Desk) {
  const audio = item.kind === 'audio'
  const [info, load] = useState<any>(),
    [index, pick] = useState(0),
    [at, seek] = useState(0),
    [name, rename] = useState(item.name.replace(/\.[^.]+$/, '')),
    [drag, mark] = useState<number>()
  const [film, show] = useState(''),
    [zoom, scale] = useState(1),
    [threshold, level] = useState(-38),
    [pause, delay] = useState(0.55),
    [hover, preview] = useState<number>()
  const trackRef = useRef<HTMLDivElement>(null),
    edge = useRef(''),
    end = useRef(0),
    mixRef = useRef({ x: 0, v: 0 })
  useEffect(() => {
    if (audio) return
    const job = crypto.randomUUID()
    task('film', { id: item.id, job })
      .then(show)
      .catch(() => {})
    return () => {
      task('cancel', { job }).catch(() => {})
    }
  }, [item.id])
  const ref = useRef<HTMLMediaElement | null>(null)
  const [error, fail] = useState('')
  useEffect(() => {
    const job = crypto.randomUUID()
    let active = true
    task('probe', { id: item.id, job })
      .then((t) => {
        if (active) load(t)
      })
      .catch((e) => {
        if (active) fail(e.message)
      })
    return () => {
      active = false
      task('cancel', { job }).catch(() => {})
    }
  }, [item.id])
  const d = info?.duration || 1
  const m: Media = stack || {
    mode: audio ? 'split' : 'copy',
    regions: [{ a: 0, b: d }],
    volume: 1,
    rate: 1,
    fade: 0,
    fadeOut: 0,
    curve: 'qsin',
    tracks: [],
  }
  const i = Math.min(index, m.regions.length - 1),
    r = m.regions[i]
  const edit = (p: Partial<Media>) => apply({ ...m, ...p })
  const update = (a: number, b: number) => {
    if (!Number.isFinite(a + b) || a < 0 || b - a < 0.03 || b > d + 0.01) return
    edit({ regions: m.regions.map((s, n) => (n === i ? { a, b } : s)) })
  }
  // Keep the edit cursor independent of a paused decoder's keyframe timestamps.
  const pinned = useRef(false)
  const move = (t: number) => {
    const el = ref.current
    pinned.current = true
    seek(t)
    if (el && el.readyState > 0) el.currentTime = t
  }
  const pos = (e: React.PointerEvent) => {
    const b = e.currentTarget.getBoundingClientRect()
    return Math.max(0, Math.min(d, ((e.clientX - b.left) * d) / b.width))
  }
  const props = {
    src: 'qcx://local/' + item.id,
    controls: true,
    onPlay: () => { pinned.current = false },
    onPointerDown: () => { pinned.current = false },
    onKeyDown: () => { pinned.current = false },
    onTimeUpdate: () => {
      const el = ref.current
      if (!el || (el.paused && pinned.current)) return
      if (end.current && el.currentTime >= end.current) {
        el.pause()
        el.currentTime = end.current
        end.current = 0
      }
      seek(el.currentTime)
    },
    onError: () => fail('当前编码无法直接预览，可尝试转码'),
  }
  function reorder(offset: number) {
    const regions = m.regions.slice()
    regions.splice(i + offset, 0, ...regions.splice(i, 1))
    edit({ regions })
    pick(i + offset)
  }
  function changeTrack(k: number, values: any) {
    edit({ tracks: m.tracks!.map((x, j) => (k === j ? { ...x, ...values } : x)) })
  }
  function snap(e: React.PointerEvent) {
    const v = pos(e),
      points = m.regions.flatMap((s, k) => (k === i ? [] : [s.a, s.b]))
    return points.find((x) => Math.abs(v - x) < (d * 0.009) / zoom) ?? v
  }
  const max = Math.max(0.01, ...(info?.waveform || []))
  return (
    <>
      <div className="stage mediaStage">
        {audio ? (
          <>
            <strong>听力分段</strong>
            <audio
              {...props}
              ref={(e) => {
                ref.current = e
              }}
            />
          </>
        ) : (
          <video
            {...props}
            ref={(e) => {
              ref.current = e
            }}
          />
        )}
        {info && (
          <>
            <div className="flexline">
              <b>{at.toFixed(2)} s</b>
              <i />
              <small>
                {info.codecs}　·　{d.toFixed(2)} 秒
              </small>
            </div>
            <div className="flexline">
              <button className="outline" onClick={() => scale(Math.max(1, zoom / 2))}>
                −
              </button>
              <small>{zoom}×</small>
              <button className="outline" onClick={() => scale(Math.min(16, zoom * 2))}>
                ＋
              </button>
              {!audio && (
                <>
                  <button
                    onClick={() => {
                      ref.current?.pause()
                      move(Math.max(0, at - 1 / info.fps))
                    }}
                  >
                    上一帧
                  </button>
                  <button
                    onClick={() => {
                      ref.current?.pause()
                      move(Math.min(d, at + 1 / info.fps))
                    }}
                  >
                    下一帧
                  </button>
                </>
              )}
              <button
                onClick={() => {
                  move(r.a)
                  end.current = r.b
                  ref.current?.play().catch(() => {})
                }}
              >
                {audio ? '单段试听' : '预览此段'}
              </button>
              <i />
              <button
                className="outline"
                disabled={m.regions.length >= 60}
                onClick={() => {
                  const regions = splitRegions(m.regions, i, at)
                  edit({ regions })
                  pick(i + 1)
                }}
              >
                {audio ? '切分此段' : '刀片拆分'}
              </button>
              <button
                disabled={m.regions.length <= 1}
                onClick={() => {
                  edit({ regions: m.regions.filter((s, k) => k !== i) })
                  pick(0)
                }}
              >
                删段
              </button>
            </div>
            <div className="timeline" ref={trackRef}>
              <div style={{ width: zoom * 100 + '%' }}>
                <div className="ticks">
                  {Array.from({ length: 9 }, (_, j) => (
                    <span key={j}>{((d * j) / 8).toFixed(2)} s</span>
                  ))}
                </div>
                <div
                  className={'wave ' + (audio ? '' : 'videoWave')}
                  aria-label="拖动选区"
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId)
                    mark(pos(e))
                    edge.current = (e.target as HTMLElement).dataset.edge || ''
                  }}
                  onPointerMove={(e) => {
                    if (drag != null) preview(snap(e))
                  }}
                  onPointerCancel={() => {
                    preview(undefined)
                    mark(undefined)
                  }}
                  onPointerUp={(e) => {
                    const t = snap(e)
                    if (edge.current === 'a') update(t, r.b)
                    else if (edge.current === 'b') update(r.a, t)
                    else if (drag != null && Math.abs(drag - t) > 0.06) {
                      update(Math.min(drag, t), Math.max(drag, t))
                      move(Math.min(drag, t))
                    } else {
                      move(t)
                      const k = m.regions.findIndex((s) => s.a <= t && s.b >= t)
                      if (k >= 0) pick(k)
                    }
                    preview(undefined)
                    mark(undefined)
                    edge.current = ''
                  }}
                >
                  {!audio && film && <img className="film" src={film} />}
                  {audio && <Peaks values={info.waveform} duration={d} />}
                  {m.regions.map((s, k) => (
                    <div
                      className={'segment ' + (i === k ? 'current' : '')}
                      key={k}
                      style={{
                        left:
                          (100 *
                            (k === i && edge.current === 'a' && hover != null ? Math.min(hover, s.b) : s.a)) /
                            d +
                          '%',
                        width:
                          (100 *
                            Math.max(
                              0,
                              (k === i && edge.current === 'b' && hover != null ? hover : s.b) -
                                (k === i && edge.current === 'a' && hover != null ? hover : s.a),
                            )) /
                            d +
                          '%',
                      }}
                    >
                      <em data-edge="a" onPointerDown={() => pick(k)} />
                      <b>{String(k + 1).padStart(2, '0')}</b>
                      <em data-edge="b" onPointerDown={() => pick(k)} />
                    </div>
                  ))}
                  <div className="cursorLine" style={{ left: (100 * (hover ?? at)) / d + '%' }} />
                </div>
                {m.tracks?.map((tr, k) => (
                  <div className="mixrow" key={k}>
                    <span
                      style={{ left: (100 * tr.offset) / d + '%', width: (100 * (d - tr.offset)) / d + '%' }}
                      onPointerDown={(e) => {
                        mixRef.current = { x: e.clientX, v: tr.offset }
                        e.currentTarget.setPointerCapture(e.pointerId)
                      }}
                      onPointerMove={(e) => {
                        if (e.currentTarget.hasPointerCapture(e.pointerId))
                          changeTrack(k, {
                            offset: Math.min(
                              d - 0.03,
                              Math.max(
                                0,
                                mixRef.current.v +
                                  ((e.clientX - mixRef.current.x) * d) / trackRef.current!.scrollWidth,
                              ),
                            ),
                          })
                      }}
                    >
                      音轨 {k + 2}　{items.find((x) => x.id === tr.id)?.name}　+{tr.offset.toFixed(2)} s
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <div className="sequence">
              {m.regions.map((s, k) => (
                <button
                  key={k}
                  className={i === k ? 'picked' : ''}
                  onClick={() => {
                    pick(k)
                    move(s.a)
                  }}
                >
                  {audio ? '题' : '片段'} {k + 1}　{s.a.toFixed(2)} – {s.b.toFixed(2)} s
                </button>
              ))}
            </div>
            <div className="flexline">
              <button onClick={() => reorder(-1)} disabled={i === 0}>
                前移
              </button>
              <button onClick={() => reorder(1)} disabled={i === m.regions.length - 1}>
                后移
              </button>
              <button className="outline" onClick={() => update(at, r.b)}>
                设为起点
              </button>
              <button className="outline" onClick={() => update(r.a, at)}>
                设为终点
              </button>
              <i />
              <small>在时间轴上拖动，或输入起止秒数</small>
            </div>
          </>
        )}
        {error && <small>{error}</small>}
        {!info && !error && <small>正在读取媒体信息…</small>}
      </div>
      <div className="inspector">
        {info && (
          <>
            <h3>{audio ? '导出区间' : '视频处理方式'}</h3>
            {!audio ? (
              <div className="choices">
                {Object.entries(modes).map(([k, t]) => (
                  <button className={m.mode === k ? 'picked' : ''} key={k} onClick={() => edit({ mode: k })}>
                    {t}
                  </button>
                ))}
              </div>
            ) : (
              <>
                <div className="duo">
                  <label>
                    静音阈值 dB
                    <input
                      className="field"
                      aria-label="静音阈值"
                      type="number"
                      min={-80}
                      max={-8}
                      value={threshold}
                      onChange={(e) => level(+e.target.value)}
                    />
                  </label>
                  <label>
                    最短停顿 s
                    <input
                      className="field"
                      aria-label="最短停顿"
                      type="number"
                      min=".15"
                      max="6"
                      step=".05"
                      value={pause}
                      onChange={(e) => delay(+e.target.value)}
                    />
                  </label>
                </div>
                <button
                  className="outline"
                  onClick={() =>
                    job('分析停顿', async (job) => {
                      const regions = await task('silence', { job, id: item.id, db: threshold, pause })
                      edit({ regions })
                      pick(0)
                    })
                  }
                >
                  静音自动切题
                </button>
                <small>保留首尾各 80 毫秒，拖动两端微调。</small>
              </>
            )}
            <div className="duo">
              {(['a', 'b'] as const).map((k, n) => (
                <label key={k}>
                  {n ? '结束' : '开始'}（秒）
                  <input
                    className="field"
                    type="number"
                    step=".01"
                    key={String(r[k])}
                    defaultValue={+r[k].toFixed(3)}
                    onBlur={(e) => {
                      const v = +e.target.value
                      update(n ? r.a : v, n ? v : r.b)
                      if (!Number.isFinite(v) || v < 0 || v > d || (n ? v - r.a : r.b - v) < 0.03)
                        e.target.value = String(r[k])
                    }}
                  />
                </label>
              ))}
            </div>
            {m.mode === 'copy' && <p>按关键帧快速剪切，起点可能提前。精确裁剪或调整音量请选择课堂 MP4。</p>}
            {m.mode === 'frame' && <button onClick={() => update(at, d)}>使用当前帧</button>}
            {m.mode === 'mp4' && <p>希沃兼容输出 · H.264 + AAC，保留原画面尺寸。</p>}
            {(['volume', 'rate', 'fade', 'fadeOut'] as const).map(
              (k, n) =>
                (audio || (!n && ['mp4', 'mp3'].includes(m.mode))) && (
                  <label key={k}>
                    {['音量倍数', '语速倍数', '淡入秒数', '淡出秒数'][n]}　{m[k]}
                    <input
                      type="range"
                      min={n === 1 ? 0.5 : 0}
                      max={[3, 2, 5, 5][n]}
                      step=".1"
                      value={m[k]}
                      onChange={(e) => edit({ [k]: +e.target.value })}
                    />
                  </label>
                ),
            )}
            {audio && (
              <>
                <select aria-label="淡化曲线" value={m.curve} onChange={(e) => edit({ curve: e.target.value })}>
                  <option value="qsin">正弦淡化</option>
                  <option value="tri">线性淡化</option>
                  <option value="exp">指数淡化</option>
                </select>
                <select
                  aria-label="添加音轨"
                  value=""
                  disabled={(m.tracks?.length || 0) >= 4}
                  onChange={(e) =>
                    edit({ tracks: [...(m.tracks || []), { id: e.target.value, offset: 0, gain: 0.5 }] })
                  }
                >
                  <option value="">添加伴奏或朗读音轨</option>
                  {items
                    .filter((x) => x.id !== item.id && x.kind === 'audio')
                    .map((x) => (
                      <option value={x.id} key={x.id}>
                        {x.name}
                      </option>
                    ))}
                </select>
                {m.tracks?.map((t, k) => (
                  <div className="flexline" key={k}>
                    轨{k + 2}
                    <input
                      aria-label="音轨音量"
                      type="range"
                      min={0}
                      max={2}
                      step={0.1}
                      value={t.gain}
                      onChange={(e) => changeTrack(k, { gain: +e.target.value })}
                    />
                    <button onClick={() => edit({ tracks: m.tracks?.filter((_, j) => j !== k) })}>移除</button>
                  </div>
                ))}
                {!!m.tracks?.length && <small>拖动音轨调整延时，导出混音。试听仅播放原轨。</small>}
              </>
            )}
            <div className="choices">
              <button onClick={() => job('离线普通话转写', (job) => task('asr', { job, id: item.id }))}>
                转写中文 SRT
              </button>
              {!audio && (
                <button onClick={() => job('提取字幕', (job) => task('srt', { job, id: item.id }))}>
                  提取 SRT
                </button>
              )}
            </div>

            <input
              aria-label="成品名称"
              className="field"
              value={name}
              onChange={(e) => rename(e.target.value)}
            />
            <button
              className="primary"
              onClick={() =>
                job('处理媒体', (job) =>
                  task('media', {
                    job,
                    id: item.id,
                    name,
                    media: m.mode === 'frame' ? { ...m, regions: [r] } : m,
                  }),
                )
              }
            >
              {audio ? '批量导出 M4A · ' + m.regions.length : '生成成品'}
            </button>
          </>
        )}
      </div>
    </>
  )
}
