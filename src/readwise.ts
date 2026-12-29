import { BOOKS, VOLUMES, findRange, loadBook, rangeText, refLabel, verseAt, verseIndex, volumeOf } from './data'
import { getState, mergeRemote, patchHighlight, patchNote, setState } from './store'
import type { Highlight, Remote, RemoteHighlight } from './store'

const API = 'https://readwise.io/api/v2'
/** Wait this long before sending, so an accidental highlight can be undone. */
const GRACE_MS = 5000
/** When the app comes back to the front, look for changes from other devices at most this often. */
const PULL_EVERY_MS = 5 * 60_000

// The Readwise author and source type keep the app's original name so highlights
// stay in the books Readwise already has for them.
const AUTHOR = 'Quick Book of Mormon'
const SOURCE = 'quick_book_of_mormon'

export async function checkToken(token: string): Promise<boolean> {
  const res = await fetch(`${API}/auth/`, { headers: { Authorization: `Token ${token}` } })
  return res.status === 204
}

/** Calls the API. Returns null when the thing asked for does not exist. */
async function api<T>(path: string, method = 'GET', body?: object): Promise<T | null> {
  const res = await fetch(API + path, {
    method,
    headers: { Authorization: `Token ${getState().settings.rwToken}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`Readwise responded ${res.status}`)
  return (res.status === 204 ? {} : await res.json()) as T
}

const canSync = () => !!getState().settings.rwToken && navigator.onLine

// Syncs run one at a time, so a fetch never overlaps with the changes being sent.
let last: Promise<unknown> = Promise.resolve()
function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  const run = last.then(() => fn())
  last = run.catch(() => {})
  return run
}

// ---- How things are stored in Readwise ----
// Each volume is a book. A highlight's note field holds "reference · profile",
// then " — " and the reader's own note. A chapter note is one highlight whose
// text is a fixed label naming the chapter and profile, and whose note field
// holds what the user wrote.

const volumeTitle = (b: number) => (volumeOf(b).id === 'bom' ? 'The Book of Mormon' : volumeOf(b).name)

const noteLabel = (b: number, c: number, profile: string) => `Notes on ${refLabel(b, c)} (${profile})`

function highlightNote(h: Highlight, profile: string) {
  const ref = `${refLabel(h.b, h.c, h.sv)}${h.ev > h.sv ? `–${h.ev}` : ''} · ${profile}`
  return h.note?.trim() ? `${ref} — ${h.note.trim()}` : ref
}

const chapters = new Map(BOOKS.flatMap((book, b) => book.verses.map((_, c) => [refLabel(b, c), [b, c]] as const)))
// Single-chapter books are called "Enos" as a chapter but "Enos 1:4" as a verse.
const refChapter = (name: string, ch: string) => chapters.get(`${name} ${ch}`) ?? (ch === '1' ? chapters.get(name) : undefined)

/** The reverse of highlightNote. A note rewritten in Readwise without the reference is all the reader's own. */
export function parseHighlightNote(raw: string) {
  const m = /^(.+?) (\d+):(\d+)(?:–(\d+))?(?: · (.+?)(?= — |\n|$))?(?:\s*—)?\s*([\s\S]*)$/.exec(raw.trim())
  const chapter = m && refChapter(m[1], m[2])
  if (!chapter) return { note: raw.trim() }
  const [b, c] = chapter
  const sv = Number(m[3])
  return { ref: { b, c, sv, ev: Number(m[4] ?? sv) }, profile: m[5]?.trim(), note: m[6].trim() }
}

// ---- Sending ----

async function create(b: number, c: number, v: number, fields: { text: string; note: string; highlighted_at?: string }) {
  const res = await api<{ modified_highlights?: number[] }[]>('/highlights/', 'POST', {
    highlights: [
      {
        ...fields,
        title: volumeTitle(b),
        author: AUTHOR,
        category: 'books',
        source_type: SOURCE,
        location: verseIndex(b, c, v) + 1,
        location_type: 'order',
      },
    ],
  })
  // One request per highlight, so the id Readwise returns can be matched to it.
  return res?.[0]?.modified_highlights?.[0]
}

/** Changes a note in Readwise. Returns false if the highlight has been deleted there. */
const updateNote = async (rwId: number, note: string) => !!(await api(`/highlights/${rwId}/`, 'PATCH', { note }))

/** Deletes removed highlights, sends new ones and updates changed notes. Failures are retried next time. */
async function pushHighlights(force: boolean) {
  for (const id of getState().rwDeletes) {
    await api(`/highlights/${id}/`, 'DELETE')
    setState((s) => ({ ...s, rwDeletes: s.rwDeletes.filter((d) => d !== id) }))
  }

  for (const p of getState().profiles) {
    for (const h of p.hl) {
      if (!h.dirty || !h.rwId) continue
      if (await updateNote(h.rwId, highlightNote(h, p.name))) {
        patchHighlight(p.id, h.id, (cur) => ({ ...cur, dirty: cur.note !== h.note }))
      } else {
        // Deleted elsewhere, but the note was edited here: send it again as new.
        patchHighlight(p.id, h.id, (cur) => ({ ...cur, rwId: undefined, dirty: false }))
        setState((s) => ({ ...s, rwQueue: [...s.rwQueue, { pid: p.id, id: h.id, t: h.t }] }))
      }
    }
  }

  let waiting = false
  for (const q of getState().rwQueue) {
    if (!force && Date.now() - q.t < GRACE_MS) {
      waiting = true
      continue
    }
    const p = getState().profiles.find((p) => p.id === q.pid)
    const h = p?.hl.find((h) => h.id === q.id)
    if (p && h && !h.rwId) {
      const rwId = await create(h.b, h.c, h.sv, {
        text: rangeText((await loadBook(h.b))[h.c], h),
        note: highlightNote(h, p.name),
        highlighted_at: new Date(h.t).toISOString(),
      })
      patchHighlight(q.pid, q.id, (cur) => ({ ...cur, rwId, dirty: cur.note !== h.note }))
      // Removed here while it was being sent.
      if (rwId && !getState().profiles.some((p) => p.hl.some((x) => x.rwId === rwId))) {
        setState((s) => ({ ...s, rwDeletes: [...s.rwDeletes, rwId] }))
        waiting = true
      }
    }
    setState((s) => ({ ...s, rwQueue: s.rwQueue.filter((x) => x !== q) }))
  }
  if (waiting) scheduleSync()
}

/** Sends locally edited chapter notes. Failures stay marked for the next attempt. */
async function pushNotes() {
  for (const p of getState().profiles) {
    for (const [key, note] of Object.entries(p.notes)) {
      if (!note.dirty) continue
      const [b, c] = key.split('.').map(Number)
      let rwId = note.rwId
      if (!note.text) {
        if (rwId) await api(`/highlights/${rwId}/`, 'DELETE')
      } else if (!rwId || !(await updateNote(rwId, note.text))) {
        rwId = await create(b, c, 1, { text: noteLabel(b, c, p.name), note: note.text })
      }
      // Keep the dirty flag if the note was edited again while this request was in flight.
      patchNote(p.id, key, (n) =>
        !n ? null : n.t !== note.t ? { ...n, rwId } : n.text ? { ...n, rwId, dirty: false } : null,
      )
    }
  }
}

async function push(force = false) {
  if (!canSync()) return
  await pushHighlights(force)
  await pushNotes()
}

// ---- Fetching ----

interface RwHighlight {
  id: number
  text: string
  note: string | null
  location: number | null
  highlighted_at: string | null
  created_at?: string | null
  is_deleted?: boolean
}
interface RwBook {
  id: number
  author: string | null
}
interface RwExport {
  nextPageCursor: string | number | null
  results: { title: string; highlights: RwHighlight[] }[]
}

/** Works out which words a Readwise highlight covers. */
async function locate(title: string, h: RwHighlight, ref: ReturnType<typeof parseHighlightNote>['ref']) {
  const vol = VOLUMES.find((v) => volumeTitle(v.first) === title)
  const starts: [number, number, number][] = []
  const at = vol && h.location ? verseAt(vol, h.location - 1) : null
  if (at) starts.push(at)
  if (ref) starts.push([ref.b, ref.c, ref.sv])
  for (const [b, c, v] of starts) {
    const range = findRange((await loadBook(b))[c], v, h.text.trim())
    if (range) return { b, c, ...range }
  }
  // The text was edited in Readwise: fall back to the whole verses it refers to.
  if (!ref) return undefined
  const { b, c, sv, ev } = ref
  const verses = (await loadBook(b))[c]
  return sv >= 1 && ev >= sv && ev <= verses.length ? { b, c, sv, so: 0, ev, eo: verses[ev - 1].length } : undefined
}

let lastPull = 0

/** Fetches highlights and notes made on other devices or changed in Readwise. Returns how many were new. */
async function pull(): Promise<number> {
  if (!canSync()) return 0
  lastPull = Date.now()
  const findBooks = async (query: string) =>
    ((await api<{ results: RwBook[] }>(`/books/?${query}&page_size=1000`))?.results ?? [])
      .filter((b) => b.author === AUTHOR)
      .map((b) => b.id)
  let ids = await findBooks(`source=${SOURCE}`)
  if (!ids.length) ids = await findBooks('category=books')
  if (!ids.length) return 0

  const remote: Remote = { highlights: [], notes: [], deleted: new Set() }
  const known = new Set(getState().profiles.flatMap((p) => p.hl.map((h) => h.rwId)))
  let cursor: string | number | null = null
  do {
    const page: RwExport | null = await api(
      `/export/?ids=${ids.join(',')}&includeDeleted=true${cursor ? `&pageCursor=${encodeURIComponent(cursor)}` : ''}`,
    )
    for (const book of page?.results ?? []) {
      for (const h of book.highlights) {
        if (h.is_deleted) {
          remote.deleted.add(h.id)
          continue
        }
        const label = /^Notes on (.+?) \((.+)\)$/.exec(h.text)
        const chapter = label && chapters.get(label[1])
        if (label) {
          if (chapter) remote.notes.push({ rwId: h.id, key: chapter.join('.'), profile: label[2], note: h.note ?? '' })
          continue
        }
        const { ref, profile, note } = parseHighlightNote(h.note ?? '')
        const item: RemoteHighlight = {
          rwId: h.id,
          profile,
          note,
          t: Date.parse(h.highlighted_at ?? h.created_at ?? '') || Date.now(),
        }
        if (!known.has(h.id)) item.at = await locate(book.title, h, ref)
        remote.highlights.push(item)
      }
    }
    cursor = page?.nextPageCursor ?? null
  } while (cursor)
  return mergeRemote(remote)
}

// ---- When to sync ----

/**
 * Fetches what Readwise has, then sends what is new here. Fetching first means
 * something already in Readwise is recognised instead of being sent twice.
 */
export function syncAll(force = false): Promise<number> {
  return inTurn(async () => {
    let failed: unknown
    const added = await pull().catch((e) => {
      failed = e
      return 0
    })
    await push(force)
    if (failed) throw failed
    return added
  })
}

let timer = 0

/** Call after a change; sends it once things settle. */
export function scheduleSync(delay = GRACE_MS + 200) {
  clearTimeout(timer)
  timer = window.setTimeout(() => inTurn(() => push()).catch(() => {}), delay)
}

addEventListener('online', () => syncAll().catch(() => {}))
document.addEventListener('visibilitychange', () => {
  if (document.hidden) inTurn(() => push()).catch(() => {})
  else if (Date.now() - lastPull > PULL_EVERY_MS) syncAll().catch(() => {})
})
