import fs, { promises as io } from 'node:fs'
import path from 'node:path'
import { digest, DishError, fingerprint, guard, relative } from './dishzip.ts'
import { checkDir, receiver } from './receiver.ts'

export type Undo = {
  rel: string
  sha: string
  before?: string
  slot: string
  reverted?: boolean
  publishedIdentity?: string
}
export type Journal = {
  stageReserved?: boolean
  stageOwned?: boolean
  stageCount?: number | 'bundle'
  opened?: { name: string; identity: string }[]
  stage: string
  base: string
  topic: string
  runtime: string
  id: string
  actions: Undo[]
  dirs: string[]
  creating: boolean
  created?: string
  index: boolean
  finished?: boolean
  issues?: string[]
  marker?: string
  lessonState?: string
  patched?: boolean
  completeTitle?: boolean
}

export function exists(p: string) {
  try {
    return fs.lstatSync(p)
  } catch (e: any) {
    if (e.code !== 'ENOENT') throw e
  }
}
export function fileIdentity(file: string) {
  const st = fs.lstatSync(file, { bigint: true })
  guard(st.isFile() && !st.isSymbolicLink(), '文件类型或归属已改变')
  return st.ino + ':' + st.birthtimeNs
}
export function resolve(base: string, rel: string) {
  let p = base
  for (const n of relative(rel).split('/')) {
    p = path.join(p, n)
    guard(p.length < 248 && !exists(p)?.isSymbolicLink(), '路径过长或包含链接，请改用较短的目录或课题名')
  }
  return p
}
// Empty existing destinations are valid. Incoming material is still required to be nonempty.
export async function diskHash(file: string, signal?: AbortSignal) {
  const st = exists(file)
  if (!st) return undefined
  guard(st.isFile() && !st.isSymbolicLink(), '目标含链接或不是普通文件')
  return st.size === 0 ? digest('') : (await fingerprint(file, signal)).sha256
}
function validStage(j: Journal) {
  checkDir(j.base)
  guard(j.stage === path.join(j.base, '.staging-' + j.id) && /^[a-f0-9-]{36}$/.test(j.id))
  if (exists(j.stage)) checkDir(j.stage)
}
export function publishExclusive(src: string, target: string) {
  // NTFS publishes without overwriting a racing writer. Keep the staged link until cleanup.
  try {
    fs.linkSync(src, target)
    return 'link'
  } catch (e: any) {
    if (!['ENOSYS', 'EPERM', 'ENOTSUP', 'EINVAL', 'EOPNOTSUPP'].includes(e.code) || exists(target)) throw e
    // Removable media without hard links: exclusively create and verify the new copy.
    fs.copyFileSync(src, target, fs.constants.COPYFILE_EXCL)
    const fd = fs.openSync(target, 'r+')
    try {
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    return 'copy'
  }
}

// A staging directory can survive a crash and acquire unrelated files. Never recursively delete it.
// Old RC1 journals have no stageCount. They used the same bundle / numeric payload scheme.
async function cleanStage(j: Journal) {
  validStage(j)
  if (!exists(j.stage)) return
  const expected = new Map<string, string>()
  for (const action of j.actions) {
    if (action.before) expected.set(action.slot, action.before)
    expected.set('pending-' + action.slot, action.sha)
  }
  const owned = new Map(j.opened?.map((x) => [x.name, x.identity]))
  const remove: Array<{ file: string; stat: fs.Stats }> = []
  for (const name of await io.readdir(j.stage)) {
    const file = path.join(j.stage, name),
      st = exists(file)
    const numeric = /^(?:0|[1-9][0-9]{0,2})$/.test(name)
    const payload =
      j.stageCount === undefined
        ? name === 'bundle' || numeric
        : j.stageCount === 'bundle'
          ? name === 'bundle'
          : numeric && Number(name) < j.stageCount
    // A write probe may have left an empty directory in a reserved payload slot.
    // rmdir is non-recursive and rejects any directory populated after the check.
    if (payload && st?.isDirectory() && !st.isSymbolicLink() && fs.readdirSync(file).length === 0) {
      fs.rmdirSync(file)
      continue
    }
    guard(
      st && st.isFile() && !st.isSymbolicLink() && (payload || expected.has(name)),
      '暂存区有其他资料，请先移出并保留，再重试清理',
    )
    if (payload && j.opened) {
      guard(
        owned.get(name) === fileIdentity(file),
        '暂存文件归属不明，请先核对并移出，再重试清理',
      )
    }
    if (expected.has(name))
      guard(
        (await diskHash(file)) === expected.get(name),
        '暂存区的旧件或替换件已变化，请先核对并移出，再重试清理',
      )
    remove.push({ file, stat: st })
  }
  validStage(j)
  for (const { file, stat } of remove) {
    const now = exists(file)
    guard(
      now?.isFile() &&
        !now.isSymbolicLink() &&
        now.ino === stat.ino &&
        now.dev === stat.dev &&
        now.size === stat.size &&
        now.mtimeMs === stat.mtimeMs,
      '清理时文件发生变化，已保留现场',
    )
    fs.unlinkSync(file)
  }
  // Any file created since enumeration must survive and block removal.
  await io.rmdir(j.stage)
}
async function undo(j: Journal, a: Undo) {
  guard(/^old-\d+$/.test(a.slot) && /^[a-f0-9]{64}$/.test(a.sha))
  const target = resolve(j.base, a.rel),
    backup = path.join(j.stage, a.slot)
  const hold = path.join(j.stage, 'pending-' + a.slot)
  const current = await diskHash(target)
  // The same bytes can belong to an independently saved file. A legacy
  // journal has only hashes, so preserve compatibility with its recovery path.
  const checkPublished = () => {
    if (a.publishedIdentity !== undefined)
      guard(fileIdentity(target) === a.publishedIdentity, '文件已被其他副本替换，请先核对并移出再恢复')
  }
  if (a.before) {
    guard(/^[a-f0-9]{64}$/.test(a.before))
    if (current === a.before) return
    guard(current === undefined || current === a.sha, '目标已被其他程序修改')
    guard(exists(backup), '旧件备份缺失，请找回原备份后重试')
    guard((await diskHash(backup)) === a.before, '旧件备份校验失败，已保留目标')
    // Keep the replacement intact until every old byte is accounted for.
    if (current !== undefined) {
      guard(!exists(hold), '存在待核对的替换件')
      guard((await diskHash(target)) === a.sha, '目标在恢复期间发生变化')
      checkPublished()
      fs.renameSync(target, hold)
    }
    try {
      guard(!exists(target) && (await diskHash(backup)) === a.before, '恢复前复核失败')
      guard(!exists(target), '目标已被其他程序修改')
      publishExclusive(backup, target)
      guard((await diskHash(target)) === a.before, '恢复后校验失败')
    } catch (e) {
      if (!exists(target) && exists(hold) && (await diskHash(hold)) === a.sha && !exists(target)) {
        publishExclusive(hold, target)
        fs.unlinkSync(hold)
      }
      throw e
    }
  } else if (current !== undefined) {
    guard(current === a.sha, '已有人修改这份新文件')
    guard(!exists(hold), '暂存中有同名替换件')
    checkPublished()
    fs.renameSync(target, hold)
    guard((await diskHash(hold)) === a.sha, '新文件在回退中发生变化')
  }
}
export function lessonState(lesson: any) {
  const { updated_at, title, ...stable } = lesson
  return digest(JSON.stringify(stable))
}
async function undoLesson(j: Journal) {
  const live = await receiver(j.runtime)
  guard(live.base === j.base, '请连接原厨房工作区')
  if (j.creating) {
    const marked = live.lessons.filter((x: any) => j.marker && x.title === j.marker)
    guard(marked.length <= 1, '厨房返回多个相同批次，需人工核查')
    const candidate = j.created || marked[0]?.id
    if (!candidate) {
      guard(
        !live.lessons.some((x: any) => x.id === j.topic) && !exists(resolve(j.base, j.topic)),
        '无法确认新课题归属，请先核查厨房',
      )
    } else {
      guard(
        relative(candidate) === candidate &&
          !candidate.includes('/') &&
          (candidate === j.topic || candidate.startsWith(j.topic + '_')),
        '需人工核查厨房课题编号',
      )
      const dir = resolve(j.base, candidate)
      const end = path.join(live.home, '03_最终成品知识库', candidate)
      if (live.lessons.some((x: any) => x.id === candidate)) {
        const endpoint = '/lessons/' + encodeURIComponent(candidate)
        const data = await live.call(endpoint)
        const lesson = data.lesson
        const owned =
          j.marker &&
          (lesson.title === j.marker ||
            ((j.patched || j.completeTitle) && lesson.title === j.topic && j.lessonState))
        guard(
          owned &&
            lesson.id === candidate &&
            (!j.lessonState || j.lessonState === lessonState(lesson)) &&
            !data.files.processed.length &&
            !data.files.final.length,
          '课题已变更，保留现场供核查',
        )
        if (!j.lessonState) guard(lesson.created_at === lesson.updated_at, '课题已被编辑')
        checkDir(dir)
        // The receiver omits hidden files from its list. Independently check both trees.
        for (const f of fs.readdirSync(dir)) {
          const p = path.join(dir, f)
          if (f === 'lesson_meta.json') {
            guard(exists(p)?.isFile() && !exists(p)?.isSymbolicLink())
            continue
          }
          guard(
            ['texts', 'images', 'videos'].includes(f) && fs.readdirSync(checkDir(p)).length === 0,
            '课题内有其他资料，未删除',
          )
        }
        if (exists(end)) guard(fs.readdirSync(checkDir(end)).length === 0, '终稿目录非空，未删除')
        await live.call(endpoint + '?delete_files=true', undefined, 'DELETE')
      }
      guard(!exists(dir) && !exists(end), '课题仍有文件，请在厨房核查')
    }
  }
  if (j.index) await live.call('/library/reindex', { force: false })
}
export async function compensate(j: Journal, store: (value: Journal) => void) {
  validStage(j)
  if (j.stageOwned === false) {
    guard(!j.actions.length && !j.creating, '暂存区状态异常，已停止自动清理')
    if (j.stageReserved && exists(j.stage)) {
      guard(!fs.readdirSync(j.stage).length, '暂存区归属不明，请核查后恢复')
      fs.rmdirSync(j.stage)
    }
    return
  }
  if (!j.finished) {
    const issues: string[] = []
    for (const a of [...j.actions].reverse()) {
      if (a.reverted) continue
      try {
        await undo(j, a)
        a.reverted = true
        store(j)
      } catch (e) {
        issues.push(
          path.basename(a.rel) +
            '（' +
            a.slot +
            '） · ' +
            (e instanceof DishError ? e.message : '文件被占用或暂不可用'),
        )
      }
    }
    for (const rel of [...j.dirs].reverse()) {
      try {
        const d = resolve(j.base, rel)
        if (exists(d)) await io.rmdir(d)
      } catch (e: any) {
        if (e.code !== 'ENOTEMPTY' && e.code !== 'ENOENT') issues.push('有目录暂时无法清理')
      }
    }
    if (!issues.length && j.runtime && (j.creating || j.index)) {
      try {
        await undoLesson(j)
      } catch (e) {
        issues.push(e instanceof DishError ? e.message : '请重新连接原厨房后恢复')
      }
    }
    if (issues.length) {
      j.issues = issues.slice(0, 20)
      store(j)
      throw new DishError('已保留现场，' + issues.length + ' 项待核查。' + issues[0])
    }
  }
  try {
    await cleanStage(j)
  } catch (e) {
    const message = e instanceof DishError ? e.message : '暂存区暂时无法清理，请检查文件占用后重试'
    j.issues = [message]
    store(j)
    throw new DishError(message)
  }
}
