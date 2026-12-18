import type { ChildProcess } from 'node:child_process'
const running = new Set<ChildProcess>()
function signal(child: ChildProcess, value: NodeJS.Signals) {
  if (!child.pid || child.exitCode !== null || child.signalCode) return
  try { process.kill(process.platform === 'win32' ? child.pid : -child.pid, value) }
  catch { try { child.kill(value) } catch {} }
}
export function observe<T extends ChildProcess>(child: T, abort?: AbortSignal) {
  running.add(child)
  const stop = () => { void terminate(child) }
  child.once('close', () => { running.delete(child); abort?.removeEventListener('abort', stop) })
  abort?.addEventListener('abort',stop,{once:true})
  if (abort?.aborted) stop()
  return child
}
export async function terminate(child: ChildProcess) {
  if (!running.has(child)) return
  await new Promise<void>(resolve => {
    const timer = setTimeout(() => signal(child,'SIGKILL'),1800)
    child.once('close', () => { clearTimeout(timer); resolve() })
    signal(child,'SIGTERM')
  })
}
export const drain = () => Promise.allSettled([...running].map(terminate))

