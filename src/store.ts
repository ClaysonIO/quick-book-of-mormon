import { useSyncExternalStore } from 'react'

export interface Pos {
  /** Book index, 0-based. */
  b: number
  /** Chapter index, 0-based. */
  c: number
  /** Verse number at the top of the screen, 1-based. */
  v: number
  /** How far that verse has scrolled past the top, 0-1 of its height. */
  f?: number
}

/** A highlighted run of text within one chapter. Offsets are characters into the verse text. */
export interface Highlight {
  id: string
  b: number
  c: number
  /** Start verse and offset (inclusive). */
  sv: number
  so: number
  /** End verse and offset (exclusive). */
  ev: number
  eo: number
  /** Time highlighted. */
  t: number
}

export type TextRange = Pick<Highlight, 'sv' | 'so' | 'ev' | 'eo'>

export interface Profile {
  id: string
  name: string
  color: string
  pos: Pos
  /** Verses read per local day, keyed YYYY-MM-DD. */
  days: Record<string, number>
  /** Verses already counted today, so re-reading does not count twice. */
  seen: { d: string; ids: string[] }
  hl: Highlight[]
  /** Chapter notes, keyed "b.c". */
  notes: Record<string, Note>
}

export interface Note {
  text: string
  /** Time last edited. */
  t: number
  /** Id of the Readwise highlight that holds this note, once synced. */
  rwId?: number
  /** Edited locally and not yet sent to Readwise. */
  dirty?: boolean
}

export type Theme = 'system' | 'light' | 'dark'
export type Format = 'verse' | 'paragraph'

export interface Settings {
  theme: Theme
  format: Format
  fontSize: number
  fullscreen: boolean
  verseNumbers: boolean
  rwToken: string
}

export interface State {
  profiles: Profile[]
  activeId: string
  settings: Settings
  /** Highlights waiting to be sent to Readwise. */
  rwQueue: { pid: string; id: string; t: number }[]
}

const KEY = 'qbom:v1'
/** The bookmark is kept in its own small key so it can be written on every scroll. */
const POS_KEY = 'qbom:pos:'
const COLORS = ['#2f7f9f', '#b0613a', '#5d8a3c', '#8a5aa8', '#b8892b', '#b04a6a']

function newProfile(name: string, n: number): Profile {
  return {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name,
    color: COLORS[n % COLORS.length],
    pos: { b: 0, c: 0, v: 1 },
    days: {},
    seen: { d: '', ids: [] },
    hl: [],
    notes: {},
  }
}

function load(): State {
  const defaults: Settings = { theme: 'system', format: 'verse', fontSize: 19, fullscreen: false,
    verseNumbers: true,
    rwToken: '',
  }
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as State | null
    if (s?.profiles?.length) {
      if (!s.profiles.some((p) => p.id === s.activeId)) s.activeId = s.profiles[0].id
      for (const p of s.profiles) {
        const pos = JSON.parse(localStorage.getItem(POS_KEY + p.id) ?? 'null') as Pos | null
        if (pos) p.pos = pos
        p.notes ??= {}
        // Early versions stored whole-verse highlights as { "b.c.v": time }.
        if (!Array.isArray(p.hl)) {
          p.hl = Object.entries(p.hl as Record<string, number>).map(([key, t]) => {
            const [b, c, v] = key.split('.').map(Number)
            return { id: key, b, c, sv: v, so: 0, ev: v, eo: 1e9, t }
          })
        }
      }
      const rwQueue = (s.rwQueue ?? []).map((q) => ({ ...q, id: q.id ?? (q as { key?: string }).key }))
      return { ...s, settings: { ...defaults, ...s.settings }, rwQueue }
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

/** Moves the active profile's bookmark. Written to storage immediately. */
export function setPos(pos: Pos) {
  const p = active(state)
  if (p.pos.b === pos.b && p.pos.c === pos.c && p.pos.v === pos.v && p.pos.f === pos.f) return
  updateProfile(p.id, (p) => ({ ...p, pos }))
  try {
    localStorage.setItem(POS_KEY + p.id, JSON.stringify(pos))
  } catch {
    // the debounced full save still covers it
  }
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

const before = (v1: number, o1: number, v2: number, o2: number) => v1 < v2 || (v1 === v2 && o1 < o2)

/** Highlights a range for the active profile, merging any highlights it overlaps. */
export function addHighlight(b: number, c: number, r: TextRange) {
  const p = active(state)
  const merged: Highlight = { id: Date.now().toString(36), b, c, ...r, t: Date.now() }
  const absorbed = new Set<string>()
  for (const h of p.hl) {
    if (h.b !== b || h.c !== c) continue
    if (before(h.ev, h.eo, merged.sv, merged.so) || before(merged.ev, merged.eo, h.sv, h.so)) continue
    absorbed.add(h.id)
    if (before(h.sv, h.so, merged.sv, merged.so)) Object.assign(merged, { sv: h.sv, so: h.so })
    if (before(merged.ev, merged.eo, h.ev, h.eo)) Object.assign(merged, { ev: h.ev, eo: h.eo })
  }
  setState((s) => ({
    ...s,
    profiles: s.profiles.map((q) =>
      q.id === p.id ? { ...q, hl: [...q.hl.filter((h) => !absorbed.has(h.id)), merged] } : q,
    ),
    rwQueue: [
      ...s.rwQueue.filter((q) => !(q.pid === p.id && absorbed.has(q.id))),
      { pid: p.id, id: merged.id, t: merged.t },
    ],
  }))
}

export function removeHighlight(id: string) {
  const p = active(state)
  setState((s) => ({
    ...s,
    profiles: s.profiles.map((q) => (q.id === p.id ? { ...q, hl: q.hl.filter((h) => h.id !== id) } : q)),
    rwQueue: s.rwQueue.filter((q) => !(q.pid === p.id && q.id === id)),
  }))
}

/** Saves the active profile's note for a chapter. */
export function setNote(b: number, c: number, text: string) {
  const key = `${b}.${c}`
  updateProfile(active(state).id, (p) => {
    const old = p.notes[key]
    if ((old?.text ?? '') === text) return p
    const notes = { ...p.notes }
    // An emptied note is kept until Readwise has been told to drop it.
    if (!text && !old?.rwId) delete notes[key]
    else notes[key] = { ...old, text, t: Date.now(), dirty: true }
    return { ...p, notes }
  })
}

/** Applies a change to one profile's note, e.g. after syncing. Returning null removes it. */
export function patchNote(pid: string, key: string, fn: (n: Note | undefined) => Note | null) {
  updateProfile(pid, (p) => {
    const next = fn(p.notes[key])
    const notes = { ...p.notes }
    if (next) notes[key] = next
    else delete notes[key]
    return { ...p, notes }
  })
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
    localStorage.removeItem(POS_KEY + id)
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
