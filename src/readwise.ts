import { loadBook, refLabel, verseIndex } from './data'
import { getState, setState } from './store'

const API = 'https://readwise.io/api/v2'
/** Wait this long before sending, so an accidental highlight can be undone. */
const GRACE_MS = 5000

let busy = false
let timer = 0

export async function checkToken(token: string): Promise<boolean> {
  const res = await fetch(`${API}/auth/`, { headers: { Authorization: `Token ${token}` } })
  return res.status === 204
}

/** Sends queued highlights to Readwise. Failures stay queued for the next attempt. */
export async function syncReadwise(force = false): Promise<void> {
  const { settings, rwQueue } = getState()
  if (busy || !settings.rwToken || !rwQueue.length || !navigator.onLine) return
  const now = Date.now()
  const due = force ? rwQueue : rwQueue.filter((q) => now - q.t >= GRACE_MS)
  if (!due.length) return scheduleSync()
  busy = true
  try {
    const { profiles } = getState()
    const highlights = []
    for (const q of due) {
      const h = profiles.find((p) => p.id === q.pid)?.hl.find((h) => h.id === q.id)
      if (!h) continue
      const chapter = (await loadBook(h.b))[h.c]
      const parts = []
      for (let v = h.sv; v <= h.ev; v++) {
        parts.push(chapter[v - 1].slice(v === h.sv ? h.so : 0, v === h.ev ? h.eo : undefined))
      }
      highlights.push({
        text: parts.join(' '),
        title: 'The Book of Mormon',
        author: 'Quick Book of Mormon',
        category: 'books',
        source_type: 'quick_book_of_mormon',
        note: refLabel(h.b, h.c, h.sv) + (h.ev > h.sv ? `–${h.ev}` : ''),
        location: verseIndex(h.b, h.c, h.sv) + 1,
        location_type: 'order',
        highlighted_at: new Date(h.t).toISOString(),
      })
    }
    const res = highlights.length
      ? await fetch(`${API}/highlights/`, {
          method: 'POST',
          headers: { Authorization: `Token ${settings.rwToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ highlights }),
        })
      : null
    if (res && !res.ok) throw new Error(`Readwise responded ${res.status}`)
    setState((s) => ({ ...s, rwQueue: s.rwQueue.filter((q) => !due.includes(q)) }))
  } finally {
    busy = false
  }
  if (getState().rwQueue.length) scheduleSync()
}

export function scheduleSync() {
  clearTimeout(timer)
  timer = window.setTimeout(() => syncReadwise().catch(() => {}), GRACE_MS + 200)
}

addEventListener('online', () => syncReadwise().catch(() => {}))
