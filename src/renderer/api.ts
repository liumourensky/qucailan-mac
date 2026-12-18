export async function task(op: string, p: any = {}) {
  const r = await window.qcx.call('studio', { ...p, op })
  if (r?.error) throw Error(r.error)
  return r
}
export type Job = (
  name: string,
  fn: (job: string, cancelled: () => boolean, progress: (message: string) => void) => Promise<any>,
) => Promise<any>
