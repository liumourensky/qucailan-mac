import { infer } from './engine'
import { fromSilence, subtitle } from '../shared/cut'
import { execFile } from 'node:child_process'
import { observe } from './processes'
import { promises as io } from 'node:fs'
import path from 'node:path'
import { ff, ffprobe, external } from './downloads'
import { filters, validMedia, type Media } from '../shared/studio'
import type { Store } from './storage'
import { safeName, extension } from '../shared/rules'
function exec(file: string, argv: string[], options: any) {
  const { signal, ...rest } = options
  signal.throwIfAborted()
  return new Promise<{stdout: Buffer; stderr: Buffer}>((resolve,reject) => {
    const child = observe(require('node:child_process').spawn(file, argv, { cwd: rest.cwd, env: rest.env, detached: true, shell: false, stdio: ['ignore','pipe','pipe'] }),signal)
    const output: Buffer[] = [], errors: Buffer[] = []
    let bytes = 0, failure: any
    const timer = setTimeout(() => {failure=Error('转码超时'); child.kill('SIGKILL')},rest.timeout)
    for (const [stream,buf] of [[child.stdout,output],[child.stderr,errors]] as const) stream.on('data',(b:Buffer)=>{
      if ((bytes+=b.length)>rest.maxBuffer) {failure=Error('媒体输出过大');child.kill('SIGKILL')} else buf.push(b)
    })
    child.once('error',(e:Error)=>{failure=e})
    child.once('close',(code:number)=>{
      clearTimeout(timer)
      if(failure||signal.aborted||code!==0) reject(failure||Error('媒体处理失败'))
      else resolve({stdout:Buffer.concat(output),stderr:Buffer.concat(errors)})
    })
  })
}
export class Editor {
  active = new Map<string, AbortController>()
  constructor(
    private store: Store,
    private refresh: () => void,
  ) {}
  stop(key?: string) {
    for (const [k, v] of this.active) if (!key || k === key) v.abort()
  }
  async edit(a: any) {
    const { id, op } = a
    const s = this.store,
      it = s.item(id),
      file = s.file(id),
      title = it.name.replace(/\.[^.]+$/, '')
    if (op === 'pixels' && it.kind === 'image' && it.bytes < 80 * 1024 ** 2)
      return new Uint8Array(await io.readFile(file))
    if (op === 'document') {
      if (it.bytes > 100 * 1024 ** 2 || !['docx', 'pptx', 'pdf', 'xlsx'].includes(extension(it.name)))
        throw Error('仅支持 100 MB 内的 PDF 和新版 Office 文档')
      return new Uint8Array(await io.readFile(file))
    }
    if (!/^[\w-]{1,50}$/.test(a.job) || this.active.has(a.job) || this.active.size >= 5)
      throw Error('请等待当前任务结束')
    const ctrl = new AbortController(),
      signal = ctrl.signal
    const dir = s.scratch()
    this.active.set(a.job, ctrl)
    const args = {
      cwd: dir,
      signal,
      windowsHide: true,
      timeout: 3600000,
      maxBuffer: 12 * 1024 ** 2,
      encoding: 'buffer' as const,
      env: {
        PATH: '', TMPDIR: dir, HOME: process.env.HOME,
      },
    }
    const input = [
      '-protocol_whitelist',
      'file,pipe',
      '-format_whitelist',
      'mov,matroska,webm,mpegts,mpeg,mp3,flac,ogg,wav,aac,avi,asf',
      '-i',
      file,
    ]
    const make = async (cmd: string[]) => {
      signal.throwIfAborted()
      return (await exec(ff, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', ...cmd], args)).stdout
    }
    const commit = async (p: string, name: string, images?: string) => {
      signal.throwIfAborted()
      const next = await s.commit(p, safeName(name), it.source, '加工 · ' + title, images, it.id)
      this.refresh()
      return next
    }
    try {
      if (op === 'checkEngine') return await infer('check', Buffer.alloc(0), signal)
      if (op === 'save' || op === 'ocr') {
        const png = op === 'ocr' || a.type === 'png'
        const data = Buffer.from(a.data)
        if (!data.length || data.length > 128 * 1024 ** 2) throw Error()
        if (png && data.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw Error()
        if (a.type === 'pdf' && !data.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw Error()
        const ext = png ? 'png' : a.type === 'pdf' ? 'pdf' : 'md'
        const dest = path.join(dir, 'page.' + ext)
        await io.writeFile(dest, data)
        if (op === 'ocr') return await infer(['math', 'plain'].includes(a.mode) ? a.mode : 'auto', data, signal)
        let imgs: string | undefined
        if (ext === 'md') {
          const refs = new Set(
            Array.from(data.toString('utf8').matchAll(/\]\(images\/(img-\d+\.[a-z]+)\)/gi), (m) => m[1]),
          )
          if (refs.size > 160) throw Error()
          let total = 0
          for (const name of refs) {
            if (!/^img-\d+\.(png|webp|gif|bmp|jpeg|jpg|avif|tiff?)$/i.test(name)) throw Error()
            imgs = path.join(dir, 'images')
            await io.mkdir(imgs, { recursive: true })
            const bytes = a.images?.[name]
              ? Buffer.from(a.images[name])
              : await io.readFile(s.file(it.id, name))
            total += bytes.byteLength
            if (!bytes.length || total > 160 * 1024 ** 2) throw Error()
            await io.writeFile(path.join(imgs, name), bytes)
          }
        }
        return [await commit(dest, (a.name || title + '_编辑') + '.' + ext, imgs)]
      }
      if (!external) throw Error()
      const info = JSON.parse(
        (
          await exec(
            ffprobe,
            [
              '-v',
              'error',
              '-show_entries',
              'format=duration:stream=codec_type,codec_name,width,height,avg_frame_rate',
              '-of',
              'json',
              ...input,
            ],
            { ...args, timeout: 20000 },
          )
        ).stdout.toString(),
      )
      const duration = Number(info.format.duration),
        audio = info.streams.some((x: any) => x.codec_type === 'audio')
      if (!Number.isFinite(duration) || duration < 0.03) throw Error()
      if (op === 'film') {
        const data = await make([
          ...input,
          '-an',
          '-vf',
          'fps=12/' + duration + ',scale=128:74,tile=12x1',
          '-frames:v',
          '1',
          '-f',
          'image2pipe',
          '-c:v',
          'mjpeg',
          'pipe:1',
        ])
        return data.length ? 'data:image/jpeg;base64,' + data.toString('base64') : ''
      }
      if (op === 'silence') {
        const { db, pause } = a
        if (![db, pause].every(Number.isFinite) || db < -80 || db > -8 || pause < 0.15 || pause > 6)
          throw Error()
        const e = await exec(
          ff,
          [
            '-nostdin',
            '-hide_banner',
            ...input,
            '-vn',
            '-af',
            'silencedetect=noise=' + db + 'dB:d=' + pause,
            '-f',
            'null',
            '-',
          ],
          args,
        )
        const rr = fromSilence(e.stderr.toString(), duration)
        if (!rr.length || rr.length > 60) throw Error('未找到语音或分段超过 60，请调整阈值')
        return rr
      }
      if (op === 'asr' || op === 'srt') {
        const target = path.join(dir, 'captions.srt')
        if (op === 'srt') {
          if (!info.streams.some((x: any) => x.codec_type === 'subtitle'))
            throw Error('没有可提取的字幕轨，请尝试离线转写')
          await make([...input, '-map', '0:s:0', '-c:s', 'srt', target])
        } else {
          const lines = []
          for (let offset = 0; offset < duration; offset += 120) {
            const pcm = await make([
              '-ss',
              String(offset),
              ...input,
              '-vn',
              '-t',
              '120',
              '-ac',
              '1',
              '-ar',
              '16000',
              '-f',
              's16le',
              'pipe:1',
            ])
            if (pcm.length < 3200) break
            const result = await infer('asr', pcm, signal)
            for (const v of result.lines) lines.push({ ...v, a: offset + v.a, b: offset + v.b })
          }
          if (!lines.length) throw Error('未找到语音，请检查音轨或识别语种')
          await io.writeFile(target, subtitle(lines))
        }
        return [await commit(target, title + '_字幕.srt')]
      }
      if (op === 'probe') {
        const waveform: number[] = []
        if (it.kind === 'audio') {
          const rate = Math.max(1, Math.min(8000, Math.floor(3500000 / duration)))
          const pcm = await make([...input, '-vn', '-ac', '1', '-ar', String(rate), '-f', 's16le', 'pipe:1'])
          const size = Math.max(1, Math.ceil(pcm.length / 1800) * 2)
          for (let i = 0; i < pcm.length; i += size) {
            let max = 0
            for (let j = i; j < Math.min(pcm.length, i + size); j += 2)
              max = Math.max(max, Math.abs(pcm.readInt16LE(j)))
            waveform.push(max / 32768)
          }
        }
        const [num, den] = String(
          info.streams.find((x: any) => x.codec_type === 'video')?.avg_frame_rate || '25/1',
        )
          .split('/')
          .map(Number)
        return {
          fps: num / den || 25,
          duration,
          audio,
          waveform,
          codecs: info.streams.map((x: any) => x.codec_name).join(' / '),
        }
      }
      const m = a.media as Media
      if (!validMedia(m, duration)) throw Error()
      const outputs = []
      const multi = m.mode !== 'split' && m.mode !== 'frame' && m.regions.length > 1
      if (m.subtitle) throw Error('请单独导出字幕')
      if (m.mode === 'split' && m.tracks?.length) {
        if (m.tracks.length > 4) throw Error()
        const args2 = [...input],
          labels = ['[0:a]'],
          fx: string[] = []
        for (const [j, tr] of m.tracks.entries()) {
          if (
            !Number.isFinite(tr.offset) ||
            tr.offset < 0 ||
            tr.offset > duration ||
            !Number.isFinite(tr.gain) ||
            tr.gain < 0 ||
            tr.gain > 3 ||
            s.item(tr.id).kind !== 'audio'
          )
            throw Error()
          args2.push(...input.slice(0, -1), s.file(tr.id))
          const label = '[t' + j + ']'
          labels.push(label)
          fx.push(
            '[' +
              (j + 1) +
              ':a]volume=' +
              tr.gain +
              ',adelay=' +
              Math.round(tr.offset * 1000) +
              ':all=1' +
              label,
          )
        }
        fx.push(
          labels.join('') +
            'amix=inputs=' +
            labels.length +
            ':duration=first:normalize=0,alimiter=limit=0.94[mix]',
        )
        const mix = path.join(dir, 'mix.flac')
        await make([...args2, '-filter_complex', fx.join(';'), '-map', '[mix]', mix])
        input[input.length - 1] = mix
      }
      for (const [i, r] of (m.mode === 'frame' ? m.regions.slice(0, 1) : m.regions).entries()) {
        const ext = m.mode === 'frame' ? 'png' : ['mp3', 'split'].includes(m.mode) ? 'm4a' : 'mp4'
        const dest = path.join(dir, 'out' + i + '.' + ext)
        const cmd = [
          '-ss',
          String(r.a),
          ...input,
          ...(ext === 'm4a' ? ['-t', String((r.b - r.a) / m.rate + 0.1)] : ['-t', String(r.b - r.a)]),
          '-map_metadata',
          '-1',
          '-sn',
          '-dn',
        ]
        if (m.mode === 'frame') cmd.push('-frames:v', '1', '-an')
        else if (ext === 'm4a') cmd.push('-vn', '-af', filters(m, r), '-c:a', 'aac', '-b:a', '192k')
        else if (m.mode === 'copy')
          cmd.push('-c', 'copy', '-avoid_negative_ts', 'make_zero', '-movflags', '+faststart')
        else {
          cmd.push(
            '-vf',
            'scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p',
            '-c:v',
            'libopenh264',
            '-b:v',
            '4M',
            '-movflags',
            '+faststart',
          )
          if (m.mode === 'mute' || !audio) cmd.push('-an')
          else cmd.push('-c:a', 'aac', '-b:a', '160k', '-af', 'volume=' + m.volume)
        }
        const codec = cmd.indexOf('libopenh264')
        if (codec >= 0) {
          const hardware = [...cmd]
          hardware[codec] = 'h264_videotoolbox'
          try { await make([...hardware, '-allow_sw', '0', dest]) }
          catch { signal.throwIfAborted(); await io.rm(dest,{force:true}); await make([...cmd, dest]) }
        } else await make([...cmd, dest])
        outputs.push({
          dest,
          name:
            Array.from(String(a.name || title))
              .slice(0, 48)
              .join('') +
            '_' +
            (m.mode === 'split'
              ? String(i + 1).padStart(2, '0')
              : ({ copy: '快剪', mp4: '课堂', mute: '静音', frame: '封面', mp3: '音频' } as any)[m.mode]) +
            '.' +
            ext,
        })
      }
      signal.throwIfAborted()
      if (multi) {
        const ext = path.extname(outputs[0].dest)
        await io.writeFile(
          path.join(dir, 'clips.txt'),
          outputs.map((o) => 'file ' + path.basename(o.dest)).join('\n') + '\n',
        )
        const dest = path.join(dir, 'joined' + ext)
        await make([
          '-protocol_whitelist',
          'file',
          '-f',
          'concat',
          '-safe',
          '1',
          '-i',
          'clips.txt',
          '-c',
          'copy',
          ...(ext === '.mp4' ? ['-movflags', '+faststart'] : []),
          dest,
        ])
        outputs.splice(0, outputs.length, { dest, name: (a.name || title) + '_拼接' + ext })
      }
      const ids = []
      for (const o of outputs) ids.push(await commit(o.dest, o.name))
      return ids
    } catch (e: any) {
      if (!signal.aborted && /^(模型校验失败|没有可提取|未找到语音)/.test(e.message)) throw e
      throw Error(
        signal.aborted
          ? '任务已取消'
          : ['ocr', 'asr', 'checkEngine'].includes(op)
            ? '离线识别未完成，请运行模型自检或缩小选区'
            : op === 'save'
              ? '保存失败，请检查插图和可用空间'
              : !external
                ? '未找到已校验的包内媒体工具，请重新解压'
                : '媒体处理失败，请核对格式、区间和音轨，或改用兼容转码',
      )
    } finally {
      this.active.delete(a.job)
      await io.rm(dir, { force: true, recursive: true, maxRetries: 6 })
    }
  }
}
