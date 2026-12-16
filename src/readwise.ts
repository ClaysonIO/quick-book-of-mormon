import { BOOKS, loadBook, rangeText, refLabel, verseIndex, volumeOf } from './data'
import { getState, patchHighlight, patchNote, setState } from './store'
import type { Highlight } from './store'

const API = 'https://readwise.io/api/v2'
/** Wait this long before sending, so an accidental highlight can be undone. */
const GRACE_MS = 5000

let busy = false
let timer = 0

export async function checkToken(token: string): Promise<boolean> {
  const res = await fetch(`${API}/auth/`, { headers: { Authorization: `Token ${token}` } })
  return res.status === 204
}

/** Each volume is a separate book in Readwise. */
const volumeTitle = (b: number) => (volumeOf(b).id === 'bom' ? 'The Book of Mormon' : volumeOf(b).name)

const highlightRef = (h: Highlight) => refLabel(h.b, h.c, h.sv) + (h.ev > h.sv ? `–${h.ev}` : '')
/** What goes in the Readwise note field: the reference, then the reader's own note. */
const highlightNote = (h: Highlight) => (h.note?.trim() ? `${highlightRef(h)} — ${h.note.trim()}` : highlightRef(h))

/**
 * Brings Readwise up to date with highlights: deletes removed ones, sends new
 * ones and updates changed notes. Anything that fails is retried next time.
 */
export async function syncReadwise(force = false): Promise<void> {
  if (busy || !getState().settings.rwToken || !navigator.onLine) return
  busy = true
  let waiting = false
  try {
    for (const id of getState().rwDeletes) {
      await api(`/highlights/${id}/`, { method: 'DELETE' })
      setState((s) => ({ ...s, rwDeletes: s.rwDeletes.filter((d) => d !== id) }))
    }

    const now = Date.now()
    for (const q of getState().rwQueue) {
      if (!force && now - q.t < GRACE_MS) {
        waiting = true
        continue
      }
      const h = getState()
        .profiles.find((p) => p.id === q.pid)
        ?.hl.find((h) => h.id === q.id)
      if (h && !h.rwId) {
        // One request per highlight, so the id Readwise returns can be matched to it.
        const created = await api<{ modified_highlights?: number[] }[]>('/highlights/', {
          method: 'POST',
          body: JSON.stringify({
            highlights: [
              {
                text: rangeText((await loadBook(h.b))[h.c], h),
                title: volumeTitle(h.b),
                author: 'Quick Book of Mormon',
                category: 'books',
                source_type: 'quick_book_of_mormon',
                note: highlightNote(h),
                location: verseIndex(h.b, h.c, h.sv) + 1,
                location_type: 'order',
                highlighted_at: new Date(h.t).toISOString(),
              },
            ],
          }),
        })
        const rwId = created?.[0]?.modified_highlights?.[0]
        patchHighlight(q.pid, q.id, (cur) => ({ ...cur, rwId, dirty: cur.note !== h.note }))
      }
      setState((s) => ({ ...s, rwQueue: s.rwQueue.filter((x) => x !== q) }))
    }

    for (const p of getState().profiles) {
      for (const h of p.hl) {
        if (!h.dirty || !h.rwId) continue
        await api(`/highlights/${h.rwId}/`, { method: 'PATCH', body: JSON.stringify({ note: highlightNote(h) }) })
        patchHighlight(p.id, h.id, (cur) => ({ ...cur, dirty: cur.note !== h.note }))
      }
    }
  } finally {
    busy = false
  }
  if (waiting) scheduleSync()
}

export function scheduleSync() {
  clearTimeout(timer)
  timer = window.setTimeout(() => syncReadwise().catch(() => {}), GRACE_MS + 200)
}

addEventListener('online', () => syncReadwise().catch(() => {}))

// ---- Chapter notes ----
// Each note lives in Readwise as one highlight in the same book: the highlight
// text is a fixed label naming the chapter and profile, and the note field
// holds what the user wrote.

// The Readwise author and source type keep the app's original name so highlights
// stay in the books Readwise already has for them.
const SOURCE = 'quick_book_of_mormon'
const noteLabel = (b: number, c: number, profile: string) => `Notes on ${refLabel(b, c)} (${profile})`

const auth = () => ({ Authorization: `Token ${getState().settings.rwToken}`, 'Content-Type': 'application/json' })

async function api<T>(path: string, init?: RequestInit): Promise<T | null> {
  const res = await fetch(path.startsWith('http') ? path : API + path, { ...init, headers: auth() })
  if (!res.ok && !(init?.method === 'DELETE' && res.status === 404)) throw new Error(`Readwise responded ${res.status}`)
  return res.status === 204 || res.status === 404 ? null : ((await res.json()) as T)
}

let pushing = false
let pushTimer = 0

/** Sends locally edited notes to Readwise. Failures stay marked for the next attempt. */
export async function pushNotes(): Promise<void> {
  if (pushing || !getState().settings.rwToken || !navigator.onLine) return
  pushing = true
  try {
    for (const p of getState().profiles) {
      for (const [key, note] of Object.entries(p.notes)) {
        if (!note.dirty) continue
        const [b, c] = key.split('.').map(Number)
        let rwId = note.rwId
        if (!note.text) {
          if (rwId) await api(`/highlights/${rwId}/`, { method: 'DELETE' })
        } else if (rwId) {
          await api(`/highlights/${rwId}/`, { method: 'PATCH', body: JSON.stringify({ note: note.text }) })
        } else {
          const created = await api<{ modified_highlights?: number[] }[]>('/highlights/', {
            method: 'POST',
            body: JSON.stringify({
              highlights: [
                {
                  text: noteLabel(b, c, p.name),
                  note: note.text,
                  title: volumeTitle(b),
                  author: 'Quick Book of Mormon',
                  category: 'books',
                  source_type: SOURCE,
                  location: verseIndex(b, c, 1) + 1,
                  location_type: 'order',
                },
              ],
            }),
          })
          rwId = created?.[0]?.modified_highlights?.[0]
        }
        // Keep the dirty flag if the note was edited again while this request was in flight.
        patchNote(p.id, key, (n) =>
          !n ? null : n.t !== note.t ? { ...n, rwId } : n.text ? { ...n, rwId, dirty: false } : null,
        )
      }
    }
  } finally {
    pushing = false
  }
}

/** Call after a note is edited; sends it once typing pauses. */
export function scheduleNotePush() {
  clearTimeout(pushTimer)
  pushTimer = window.setTimeout(() => pushNotes().catch(() => {}), 2000)
}

interface RwPage<T> {
  next: string | null
  results: T[]
}

/** Fetches notes from Readwise and applies them wherever there are no unsent local edits. */
export async function pullNotes(): Promise<void> {
  if (!getState().settings.rwToken || !navigator.onLine) return
  const chapters = new Map<string, string>()
  BOOKS.forEach((book, b) => book.verses.forEach((_, c) => chapters.set(refLabel(b, c), `${b}.${c}`)))

  const books = await api<RwPage<{ id: number }>>(`/books/?source=${SOURCE}&page_size=100`)
  for (const book of books?.results ?? []) {
    let url: string | null = `/highlights/?book_id=${book.id}&page_size=1000`
    while (url) {
      const page: RwPage<{ id: number; text: string; note: string }> | null = await api(url)
      for (const h of page?.results ?? []) {
        const m = /^Notes on (.+) \((.+)\)$/.exec(h.text)
        const key = m && chapters.get(m[1])
        const profile = m && getState().profiles.find((p) => p.name === m[2])
        if (!key || !profile || !h.note) continue
        patchNote(profile.id, key, (n) =>
          n?.dirty ? { ...n, rwId: n.rwId ?? h.id } : { text: h.note, t: n?.text === h.note ? n.t : Date.now(), rwId: h.id },
        )
      }
      url = page?.next ?? null
    }
  }
}

/** Sends local edits, then fetches whatever Readwise has. */
export async function syncNotes(): Promise<void> {
  await pushNotes()
  await pullNotes()
}

addEventListener('online', () => syncNotes().catch(() => {}))
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pushNotes().catch(() => {})
})
