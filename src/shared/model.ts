import type { Shortcut, MediaOptions } from './sites.ts'
export type Kind = 'image' | 'audio' | 'video' | 'doc' | 'stream'
export type Engine = 'direct' | 'yt-dlp' | 'N_m3u8DL-RE' | 'HLS'
export type Hit = {
  id: string
  url: string
  name: string
  kind: Kind
  bytes: number
  w: number
  h: number
  mime: string
  via: string
  special?: 'original' | 'part' | 'course'
  preview?: string
}
export type Tab = {
  id: string
  url: string
  title: string
  private: boolean
  loading: boolean
  back: boolean
  forward: boolean
  error: string
}
export type Item = {
  parent?: string
  id: string
  name: string
  kind: Kind
  bytes: number
  sha256: string
  source: string
  title: string
  created: number
}
export type Group = { name: string; sites: { name: string; url: string }[] }
export type Job = {
  id: string
  name: string
  state: '等待' | '下载中' | '暂停' | '完成' | '失败' | '已取消'
  engine: Engine
  done: number
  total: number
  error: string
}
export type State = {
  tabs: Tab[]
  active: string
  hits: Hit[]
  items: Item[]
  jobs: Job[]
  groups: Group[]
  dark: boolean
  block: boolean
  blocked: number
  tools: { yt: boolean; hls: boolean; external: boolean }
  shortcuts: Shortcut[]
  media: MediaOptions
  unzip: boolean
  channels: { enabled: boolean; count: number }
  accepted: boolean
}
export type Bounds = { x: number; y: number; width: number; height: number; hidden: boolean }
export interface Actions {
  delivery: { op: string; [key: string]: any }
  studio: { op: string; [key: string]: any }
  init: void
  site: { url: string; reuse: boolean }
  channels: 'start' | 'stop' | 'folder'
  dimensions: { id: string; w: number; h: number }
  layout: Bounds
  new: { url?: string; private?: boolean }
  go: string
  focus: string
  close: string
  back: void
  forward: void
  reload: void
  stop: void
  clear: void
  scan: void
  clip: void
  capture: 'full' | 'area' | 'view'
  crop: { x: number; y: number; width: number; height: number }
  discard: void
  download: string[]
  batch: { urls: string[]; mode: Engine | 'auto' }
  job: { id: string; action: 'pause' | 'retry' | 'cancel' | 'clear' }
  settings: Partial<Pick<State, 'shortcuts' | 'media' | 'unzip' | 'groups' | 'dark' | 'block' | 'accepted'>>
  import: 'files' | 'dir'
  drop: string[]
  reveal: string
  open: string
  basket: void
  export: string[]
  text: string
  copy: string
}
export type Command = keyof Actions
export type EventMsg =
  | { type: 'state'; data: State }
  | { type: 'notice' | 'capture' | 'key' | 'preview'; data: string }
export interface Bridge {
  call<K extends Command>(key: K, ...args: Actions[K] extends void ? [] : [Actions[K]]): Promise<any>
  subscribe(fn: (message: EventMsg) => void): () => void
  drop(files: File[]): Promise<any>
}
declare global {
  interface Window {
    qcx: Bridge
  }
}
