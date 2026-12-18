import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
const bins = process.env.QCX_EXE
  ? path.join(path.dirname(process.env.QCX_EXE), '../Resources/bin')
  : path.resolve('resources/bin')
export function fixtures(root) {
  const run = (args) =>
    execFileSync(
      path.join(bins, 'ffmpeg'),
      ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args],
      { cwd: root, windowsHide: true, timeout: 30000 },
    )
  run([
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=480x270:rate=24:duration=6',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:sample_rate=48000:duration=6',
    '-c:v',
    'libopenh264',
    '-g',
    '48',
    '-b:v',
    '780k',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '96k',
    '-movflags',
    '+faststart',
    'lesson.mp4',
  ])
  run([
    '-i',
    'lesson.mp4',
    '-map',
    '0',
    '-c',
    'copy',
    '-f',
    'hls',
    '-hls_time',
    '2',
    '-hls_list_size',
    '0',
    '-hls_segment_filename',
    'chunk%d.ts',
    'play.m3u8',
  ])
  run([
    '-i',
    'lesson.mp4',
    '-map',
    '0',
    '-c',
    'copy',
    '-f',
    'dash',
    '-seg_duration',
    '2',
    '-adaptation_sets',
    'id=0,streams=v id=1,streams=a',
    'lesson.mpd',
  ])
  return fs.readFileSync(path.join(root, 'lesson.mp4'))
}
export function probe(file) {
  const data = execFileSync(
    path.join(bins, 'ffprobe'),
    [
      '-v',
      'error',
      '-show_entries',
      'format=format_name,duration:stream=codec_name,codec_type,width,height',
      '-of',
      'json',
      file,
    ],
    { windowsHide: true, encoding: 'utf8', timeout: 12000 },
  )
  return JSON.parse(data)
}
export function valid(r) {
  return (
    r?.format?.format_name?.includes('mp4') &&
    Number(r.format.duration) >= 5.9 &&
    r.streams.some((x) => x.codec_name === 'h264' && x.width === 480) &&
    r.streams.some((x) => x.codec_name === 'aac')
  )
}
