import { useSyncExternalStore } from 'react'

export interface Pos {
  /** Book index, 0-based. */
  b: number
  /** Chapter index, 0-based. */
  c: number
  /** Verse number at the top of the screen, 1-based. */
  v: number
}

export interface Profile {
  id: string
  name: string
  color: string
  pos: Pos
  /** Verses read per local day, keyed YYYY-MM-DD. */
  days: Record<string, number>
  /** Verses already counted today, so re-reading does not count twice. */
  seen: { d: string; ids: string[] }
  /** Highlighted verses, "b.c.v" -> time highlighted. */
  hl: Record<string, number>
}

export type Theme = 'system' | 'light' | 'dark'
export type Format = 'verse' | 'paragraph'

export interface Settings {
  theme: Theme
  format: Format
  fontSize: number
  fullscreen: boolean
  rwToken: string
}

export interface State {
  profiles: Profile[]
  activeId: string
  settings: Settings
  /** Highlights waiting to be sent to Readwise. */
  rwQueue: { pid: string; key: string; t: number }[]
}

const KEY = 'qbom:v1'
const COLORS = ['#2f7f9f', '#b0613a', '#5d8a3c', '#8a5aa8', '#b8892b', '#b04a6a']

function newProfile(name: string, n: number): Profile {
  return {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name,
    color: COLORS[n % COLORS.length],
    pos: { b: 0, c: 0, v: 1 },
    days: {},
    seen: { d: '', ids: [] },
    hl: {},
  }
}

function load(): State {
  const defaults: Settings = { theme: 'system', format: 'verse', fontSize: 19, fullscreen: false, rwToken: '' }
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as State | null
    if (s?.profiles?.length) {
      if (!s.profiles.some((p) => p.id === s.activeId)) s.activeId = s.profiles[0].id
      return { ...s, settings: { ...defaults, ...s.settings }, rwQueue: s.rwQueue ?? [] }
    }
  } catch {
    // fall through to a fresh state
  }
  const me = newProfile('Me', 0)
  return { profiles: [me, newProfile('Family', 1)], activeId: me.id, settings: defaults, rwQueue: [] }
}

let state = load()
const listeners = new Set<() => void>()
let saveTimer = 0

function flush() {
  clearTimeout(saveTimer)
  saveTimer = 0
  try {
    localStorage.setItem(KEY, JSON.stringify(state))
  } catch {
    // storage full or unavailable; keep running in memory
  }
}

// Make sure the bookmark survives the app being closed or backgrounded.
addEventListener('pagehide', flush)
document.addEventListener('visibilitychange', () => document.hidden && flush())

export const getState = () => state

export function setState(fn: (s: State) => State) {
  const next = fn(state)
  if (next === state) return
  state = next
  if (!saveTimer) saveTimer = window.setTimeout(flush, 400)
  listeners.forEach((l) => l())
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useStore<T>(selector: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state))
}

export const active = (s: State): Profile => s.profiles.find((p) => p.id === s.activeId) ?? s.profiles[0]

function updateProfile(id: string, fn: (p: Profile) => Profile) {
  setState((s) => ({ ...s, profiles: s.profiles.map((p) => (p.id === id ? fn(p) : p)) }))
}

export function dayKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function setPos(pos: Pos) {
  const p = active(state)
  if (p.pos.b === pos.b && p.pos.c === pos.c && p.pos.v === pos.v) return
  updateProfile(p.id, (p) => ({ ...p, pos }))
}

/** Counts verses ("b.c.v") as read today for the active profile. */
export function markRead(ids: string[]) {
  const p = active(state)
  const d = dayKey()
  const already = p.seen.d === d ? p.seen.ids : []
  const set = new Set(already)
  const fresh = ids.filter((id) => !set.has(id))
  if (!fresh.length) return
  updateProfile(p.id, (p) => ({
    ...p,
    seen: { d, ids: [...already, ...fresh] },
    days: { ...p.days, [d]: (p.days[d] ?? 0) + fresh.length },
  }))
}

export function toggleHighlight(key: string): boolean {
  const p = active(state)
  const on = !(key in p.hl)
  setState((s) => ({
    ...s,
    profiles: s.profiles.map((q) => {
      if (q.id !== p.id) return q
      const hl = { ...q.hl }
      if (on) hl[key] = Date.now()
      else delete hl[key]
      return { ...q, hl }
    }),
    rwQueue: on
      ? [...s.rwQueue, { pid: p.id, key, t: Date.now() }]
      : s.rwQueue.filter((q) => !(q.pid === p.id && q.key === key)),
  }))
  return on
}

export function setSettings(patch: Partial<Settings>) {
  setState((s) => ({ ...s, settings: { ...s.settings, ...patch } }))
}

export function addProfile(name: string) {
  setState((s) => ({ ...s, profiles: [...s.profiles, newProfile(name, s.profiles.length)] }))
}

export function renameProfile(id: string, name: string) {
  updateProfile(id, (p) => ({ ...p, name }))
}

export function deleteProfile(id: string) {
  setState((s) => {
    if (s.profiles.length < 2) return s
    const profiles = s.profiles.filter((p) => p.id !== id)
    return {
      ...s,
      profiles,
      activeId: s.activeId === id ? profiles[0].id : s.activeId,
      rwQueue: s.rwQueue.filter((q) => q.pid !== id),
    }
  })
}

export function switchProfile(id: string) {
  setState((s) => ({ ...s, activeId: id }))
}
