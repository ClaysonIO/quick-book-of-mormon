import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import type { PointerEvent as RPointerEvent } from 'react'
import { openPage } from '../App'
import {
  BOOKS,
  VOLUMES,
  chapterSync,
  chapterTitle,
  loadBook,
  nextChapter,
  paragraphs,
  prevChapter,
  rangeText,
  refLabel,
  volumeOf,
} from '../data'
import { CalendarIcon, ChevronDown, GearIcon } from '../icons'
import { MonthBar } from '../MonthBar'
import { scheduleSync } from '../readwise'
import {
  active,
  addHighlight,
  getState,
  markRead,
  removeHighlight,
  saveVolumePos,
  setHighlightNote,
  setNote,
  setPos,
  setSettings,
  useStore,
} from '../store'
import type { Highlight, Pos, TextRange } from '../store'

const LONG_PRESS_MS = 450
const DOUBLE_TAP_MS = 320
/** A verse counts as read once it has been on screen this long. */
const READ_DWELL_MS = 2000

const before = (v1: number, o1: number, v2: number, o2: number) => v1 < v2 || (v1 === v2 && o1 < o2)

/** Verse number and character offset of the text under a screen point. */
function textPointAt(x: number, y: number): [number, number] | null {
  const d = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
    caretRangeFromPoint?: (x: number, y: number) => Range | null
  }
  let node: Node | undefined
  let offset = 0
  if (d.caretPositionFromPoint) {
    const p = d.caretPositionFromPoint(x, y)
    if (p) [node, offset] = [p.offsetNode, p.offset]
  } else {
    const r = d.caretRangeFromPoint?.(x, y)
    if (r) [node, offset] = [r.startContainer, r.startOffset]
  }
  if (!node || node.nodeType !== Node.TEXT_NODE) return null
  const text = node.parentElement?.closest('.t')
  const verse = text?.closest<HTMLElement>('[data-v]')
  if (!text || !verse) return null
  const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n && n !== node; n = walker.nextNode()) offset += n.textContent!.length
  return [Number(verse.dataset.v), offset]
}

/** Start and end of the word around a character offset. */
function wordAt(text: string, o: number): [number, number] {
  let s = Math.min(o, text.length)
  let e = s
  while (s > 0 && !/\s/.test(text[s - 1])) s--
  while (e < text.length && !/\s/.test(text[e])) e++
  return [s, e]
}

/** The part of a verse covered by a range, or null. */
function within(r: TextRange, v: number, len: number): [number, number] | null {
  if (v < r.sv || v > r.ev) return null
  const s = v === r.sv ? r.so : 0
  const e = v === r.ev ? Math.min(r.eo, len) : len
  return e > s ? [s, e] : null
}

/** Verse text split into plain, highlighted and currently-selected runs. */
function VerseText({ text, v, hl, sel }: { text: string; v: number; hl: Highlight[]; sel: TextRange | null }) {
  const marks = hl.flatMap((h) => {
    const m = within(h, v, text.length)
    return m ? [{ s: m[0], e: m[1], h }] : []
  })
  const selected = sel && within(sel, v, text.length)
  if (!marks.length && !selected) return <span className="t">{text}</span>
  const cuts = [...new Set([0, text.length, ...marks.flatMap((m) => [m.s, m.e]), ...(selected ?? [])])].sort((a, b) => a - b)
  return (
    <span className="t">
      {cuts.slice(0, -1).map((s, i) => {
        const part = text.slice(s, cuts[i + 1])
        const mark = marks.find((m) => s >= m.s && s < m.e)
        if (selected && s >= selected[0] && s < selected[1]) {
          return (
            <mark key={s} className="sel">
              {part}
            </mark>
          )
        }
        return mark ? (
          <mark key={s} className={mark.h.note?.trim() ? 'hl noted' : 'hl'} data-h={mark.h.id}>
            {part}
          </mark>
        ) : (
          part
        )
      })}
    </span>
  )
}

const NO_HIGHLIGHTS: Highlight[] = []

export function Reader({ active: isActive }: { active: boolean }) {
  const pid = useStore((s) => s.activeId)
  // Select fields individually so scrolling (which moves the bookmark) doesn't re-render the chapter.
  const b = useStore((s) => active(s).pos.b)
  const c = useStore((s) => active(s).pos.c)
  const allHl = useStore((s) => active(s).hl)
  const name = useStore((s) => active(s).name)
  const color = useStore((s) => active(s).color)
  const { format, fontSize, fullscreen, verseNumbers } = useStore((s) => active(s).settings)
  const [sel, setSel] = useState<TextRange | null>(null)
  /** Id of the highlight whose note/delete sheet is open. */
  const [editing, setEditing] = useState('')
  const note = useStore((s) => active(s).notes[`${b}.${c}`])
  const vpos = useStore((s) => active(s).vpos)
  const hasToken = useStore((s) => !!s.settings.rwToken)
  const [, bump] = useReducer((n: number) => n + 1, 0)
  const [dir, setDir] = useState<'next' | 'prev' | ''>('')
  const [picker, setPicker] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLElement>(null)

  const verses = chapterSync(b, c)
  useEffect(() => {
    if (verses) return
    let live = true
    loadBook(b).then(() => live && bump())
    return () => {
      live = false
    }
  }, [b, verses])

  // Warm the neighbouring books so chapter swipes never wait.
  useEffect(() => {
    const n = nextChapter(b, c)
    const p = prevChapter(b, c)
    if (n) loadBook(n[0])
    if (p) loadBook(p[0])
  }, [b, c])

  /** Screen y below which text is readable (under the app bar when shown). */
  const topLine = () => (fullscreen ? 0 : (bar.current?.offsetHeight ?? 0))

  // Put the bookmarked verse back at the top whenever the chapter or layout changes.
  const ready = !!verses
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || !ready) return
    const { v, f = 0 } = active(getState()).pos
    const r = v > 1 || f > 0 ? el.querySelector<HTMLElement>(`[data-v="${v}"]`)?.getBoundingClientRect() : null
    el.scrollTop = r ? el.scrollTop + r.top + f * r.height - topLine() : 0
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid, b, c, ready, format, fontSize, verseNumbers])

  const verseEls = () => Array.from(scroller.current?.querySelectorAll<HTMLElement>('[data-v]') ?? [])

  // Bookmark: the first verse visible at the top of the screen, saved on every scroll event.
  const onScroll = () => {
    const line = topLine()
    for (const el of verseEls()) {
      const r = el.getBoundingClientRect()
      if (r.bottom <= line + 4) continue
      const f = Math.round(Math.min(1, Math.max(0, (line - r.top) / r.height)) * 1000) / 1000
      return setPos({ b, c, v: Number(el.dataset.v), f })
    }
  }

  // Reading log: verses that stay on screen are counted for today.
  useEffect(() => {
    if (!isActive || !ready) return
    const since = new Map<string, number>()
    const tick = () => {
      if (document.hidden) return since.clear()
      const now = Date.now()
      const lo = topLine()
      const hi = innerHeight
      const read: string[] = []
      const visible = new Set<string>()
      for (const el of verseEls()) {
        const r = el.getBoundingClientRect()
        const shown = Math.min(r.bottom, hi) - Math.max(r.top, lo)
        if (shown < Math.min(r.height, hi - lo) * 0.6) continue
        const id = `${b}.${c}.${el.dataset.v}`
        visible.add(id)
        const t = since.get(id)
        if (t === undefined) since.set(id, now)
        else if (now - t >= READ_DWELL_MS) read.push(id)
      }
      for (const id of since.keys()) if (!visible.has(id)) since.delete(id)
      if (read.length) markRead(read)
    }
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, ready, pid, b, c, fullscreen])

  /** Where we were in the chapter we last swiped away from, so swiping back returns there. */
  const left = useRef<Pos | null>(null)
  const go = (to: [number, number] | null, d: 'next' | 'prev' | '', swiped = false) => {
    if (!to) return
    const back = left.current
    // Leaving by the Next chapter button or the picker means this chapter is done: come back to its top.
    left.current = swiped ? active(getState()).pos : null
    setDir(d)
    setPos(back && back.b === to[0] && back.c === to[1] ? back : { b: to[0], c: to[1], v: 1, f: 0 })
  }
  const goNext = () => go(nextChapter(b, c), 'next', true)
  const goPrev = () => go(prevChapter(b, c), 'prev', true)

  useEffect(() => {
    if (!isActive) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as Element).closest?.('textarea, input')) return
      if (e.key === 'ArrowRight') goNext()
      else if (e.key === 'ArrowLeft') goPrev()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  })

  // Gestures: swipe between chapters, press-hold-drag to highlight, double tap for full screen.
  const g = useRef({ on: false, x: 0, y: 0, t: 0, long: false, timer: 0, lastTap: 0 })
  /** The word where a highlight drag started. */
  const anchor = useRef<{ v: number; s: number; e: number } | null>(null)
  const selRef = useRef<TextRange | null>(null)
  const select = (r: TextRange | null) => {
    selRef.current = r
    setSel(r)
  }

  // While dragging out a highlight the page must not scroll.
  useEffect(() => {
    const el = scroller.current!
    const stop = (e: TouchEvent) => {
      if (anchor.current && e.cancelable) e.preventDefault()
    }
    el.addEventListener('touchmove', stop, { passive: false })
    return () => el.removeEventListener('touchmove', stop)
  }, [])

  const onPointerDown = (e: RPointerEvent) => {
    if (!e.isPrimary || e.button !== 0 || (e.target as Element).closest('button, .notes')) return
    const s = g.current
    clearTimeout(s.timer)
    Object.assign(s, { on: true, x: e.clientX, y: e.clientY, t: Date.now(), long: false })
    s.timer = window.setTimeout(() => {
      const p = verses && textPointAt(s.x, s.y)
      if (!p) return
      s.long = true
      const [ws, we] = wordAt(verses[p[0] - 1], p[1])
      anchor.current = { v: p[0], s: ws, e: we }
      select({ sv: p[0], so: ws, ev: p[0], eo: we })
      navigator.vibrate?.(15)
    }, LONG_PRESS_MS)
  }
  const onPointerMove = (e: RPointerEvent) => {
    const s = g.current
    if (!s.on) return
    const a = anchor.current
    if (!a) {
      if (Math.hypot(e.clientX - s.x, e.clientY - s.y) > 10) clearTimeout(s.timer)
      return
    }
    const p = textPointAt(e.clientX, e.clientY)
    if (!p || !verses) return
    const [ws, we] = wordAt(verses[p[0] - 1], p[1])
    const r = { sv: a.v, so: a.s, ev: a.v, eo: a.e }
    if (before(p[0], ws, r.sv, r.so)) Object.assign(r, { sv: p[0], so: ws })
    if (before(r.ev, r.eo, p[0], we)) Object.assign(r, { ev: p[0], eo: we })
    select(r)
  }
  const onPointerUp = (e: RPointerEvent) => {
    const s = g.current
    clearTimeout(s.timer)
    if (!s.on) return
    s.on = false
    const a = anchor.current
    const r = selRef.current
    if (a && r) {
      anchor.current = null
      select(null)
      // Press and hold on an existing highlight, without dragging, opens it like a tap.
      const dragged = r.sv !== a.v || r.ev !== a.v || r.so !== a.s || r.eo !== a.e
      const existing = hl.find((h) => !before(a.v, a.s, h.sv, h.so) && before(a.v, a.s, h.ev, h.eo))
      if (existing && !dragged) setEditing(existing.id)
      else if (r.sv !== r.ev || r.eo > r.so) {
        addHighlight(b, c, r)
        scheduleSync()
      }
      return
    }
    if (s.long) return
    const dx = e.clientX - s.x
    const dy = e.clientY - s.y
    const dt = Date.now() - s.t
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && dt < 800) {
      if (dx < 0) goNext()
      else goPrev()
    } else if (Math.hypot(dx, dy) < 10 && dt < 350) {
      const tapped = (e.target as Element).closest<HTMLElement>('mark.hl')?.dataset.h
      if (tapped) {
        s.lastTap = 0
        return setEditing(tapped)
      }
      const now = Date.now()
      if (now - s.lastTap < DOUBLE_TAP_MS) {
        s.lastTap = 0
        setSettings({ fullscreen: !fullscreen })
      } else s.lastTap = now
    }
  }
  const onPointerCancel = () => {
    clearTimeout(g.current.timer)
    g.current.on = false
    anchor.current = null
    select(null)
  }

  const hl = allHl.some((h) => h.b === b && h.c === c) ? allHl.filter((h) => h.b === b && h.c === c) : NO_HIGHLIGHTS
  const book = BOOKS[b]
  const editingHl = editing ? hl.find((h) => h.id === editing) : undefined
  const verseNode = (n: number) => (
    <span key={n} data-v={n} className="v">
      {verseNumbers && <sup>{n}</sup>}
      <VerseText text={verses![n - 1]} v={n} hl={hl} sel={sel} />{' '}
    </span>
  )

  return (
    <>
      <header ref={bar} className={fullscreen ? 'reader-bar hidden' : 'reader-bar'}>
        <MonthBar />
        <div className="bar">
          <button className="title-btn" onClick={() => setPicker(true)}>
            {refLabel(b, c)}
            <ChevronDown />
          </button>
          <span className="spacer" />
          <button className="icon-btn" onClick={() => openPage('calendar')} aria-label="Reading calendar">
            <CalendarIcon />
          </button>
          <button className="icon-btn" onClick={() => openPage('profiles')} aria-label={`Profile: ${name}`}>
            <span className="avatar" style={{ background: color }}>
              {name.trim().charAt(0).toUpperCase() || '?'}
            </span>
          </button>
          <button className="icon-btn" onClick={() => openPage('settings')} aria-label="Settings">
            <GearIcon />
          </button>
        </div>
      </header>

      <div
        ref={scroller}
        className="reader"
        style={{ fontSize }}
        onScroll={onScroll}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onContextMenu={(e) => e.preventDefault()}
      >
        {verses && (
          <article key={`${pid}:${b}:${c}`} className={`chapter ${format} ${dir}`}>
            <h2>
              <small>{book.verses.length > 1 ? book.name : volumeOf(b).name}</small>
              {chapterTitle(b, c)}
            </h2>
            {book.notes?.[c] && <p className="superscription">{book.notes[c]}</p>}
            {format === 'verse'
              ? verses.map((_, i) => <p key={i}>{verseNode(i + 1)}</p>)
              : paragraphs(verses).map((p) => <p key={p[0]}>{p.map(verseNode)}</p>)}
            <section className="notes">
              <label htmlFor="chapter-notes">Notes</label>
              <textarea
                id="chapter-notes"
                rows={3}
                placeholder={`Your notes on ${refLabel(b, c)}`}
                value={note?.text ?? ''}
                onChange={(e) => {
                  setNote(b, c, e.target.value)
                  if (hasToken) scheduleSync(2000)
                }}
              />
              <small role="status">
                {!hasToken
                  ? 'Saved on this device'
                  : note?.dirty
                    ? 'Saved on this device · waiting to sync with Readwise'
                    : note
                      ? 'Synced with Readwise'
                      : 'Notes sync with Readwise'}
              </small>
            </section>
            {nextChapter(b, c) && (
              <button className="next-chapter" onClick={() => go(nextChapter(b, c), 'next')}>
                Next {(BOOKS[nextChapter(b, c)![0]].unit ?? 'chapter').toLowerCase()}
                <small>{refLabel(...nextChapter(b, c)!)}</small>
              </button>
            )}
          </article>
        )}
      </div>

      {editingHl && verses && (
        <HighlightSheet
          key={editingHl.id}
          h={editingHl}
          text={rangeText(verses, editingHl)}
          onClose={() => {
            setEditing('')
            scheduleSync()
          }}
        />
      )}

      {picker && (
        <ChapterPicker
          b={b}
          c={c}
          onClose={() => setPicker(false)}
          vpos={vpos}
          onPick={(nb, nc, pos) => {
            setPicker(false)
            const cur = active(getState()).pos
            if (volumeOf(nb).id !== volumeOf(cur.b).id) saveVolumePos(volumeOf(cur.b).id, cur)
            if (pos) {
              left.current = null
              setDir('')
              setPos(pos)
            } else go([nb, nc], '')
          }}
        />
      )}
    </>
  )
}

/** Bottom sheet for one highlight: add a note, or delete it in two taps. */
function HighlightSheet({ h, text, onClose }: { h: Highlight; text: string; onClose: () => void }) {
  const [confirming, setConfirming] = useState(false)
  return (
    <div className="sheet-backdrop bottom" onClick={onClose}>
      <div className="sheet highlight-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Highlight">
        <small>{refLabel(h.b, h.c, h.sv) + (h.ev > h.sv ? `–${h.ev}` : '')}</small>
        <blockquote>{text}</blockquote>
        <label htmlFor="highlight-note">Note</label>
        <textarea
          id="highlight-note"
          rows={3}
          placeholder="Add a note to this highlight"
          value={h.note ?? ''}
          onChange={(e) => setHighlightNote(h.id, e.target.value)}
        />
        <div className="sheet-actions">
          <button
            className={confirming ? 'danger confirm' : 'danger'}
            onClick={() => {
              if (!confirming) return setConfirming(true)
              removeHighlight(h.id)
              onClose()
            }}
          >
            {confirming ? 'Tap again to delete' : 'Delete highlight'}
          </button>
          <button className="primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  )
}

function ChapterPicker(props: {
  b: number
  c: number
  /** The profile's last place in other volumes. */
  vpos?: Record<string, Pos>
  onClose: () => void
  onPick: (b: number, c: number, resume?: Pos) => void
}) {
  const [vol, setVol] = useState(() => volumeOf(props.b))
  const [open, setOpen] = useState(props.b)
  const list = useRef<HTMLDivElement>(null)
  const current = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (current.current) current.current.scrollIntoView({ block: 'center' })
    else list.current?.scrollTo(0, 0)
  }, [vol])
  const resume = vol.id !== volumeOf(props.b).id ? props.vpos?.[vol.id] : undefined
  const books = BOOKS.slice(vol.first, vol.first + vol.count)
  return (
    <div className="sheet-backdrop" onClick={props.onClose}>
      <div className="sheet picker" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Go to chapter">
        <div className="segmented volumes" role="tablist">
          {VOLUMES.map((v) => (
            <button
              key={v.id}
              role="tab"
              aria-selected={v.id === vol.id}
              aria-label={v.name}
              onClick={() => {
                setVol(v)
                setOpen(v.id === volumeOf(props.b).id ? props.b : -1)
              }}
            >
              {v.short}
            </button>
          ))}
        </div>
        <div className="picker-list" ref={list}>
          <h3>{vol.name}</h3>
          {resume && (
            <button className="book-row resume" onClick={() => props.onPick(resume.b, resume.c, resume)}>
              Continue where you left off
              <small>{refLabel(resume.b, resume.c, resume.v)}</small>
            </button>
          )}
          {books.map((book, n) => {
            const i = vol.first + n
            const unit = (book.unit ?? 'chapter').toLowerCase()
            return (
              <div key={i} ref={i === props.b ? current : undefined}>
                {vol.count > 1 && (
                  <button
                    className={i === props.b ? 'book-row current' : 'book-row'}
                    onClick={() => (book.verses.length === 1 ? props.onPick(i, 0) : setOpen(open === i ? -1 : i))}
                  >
                    {book.name}
                    <small>{book.verses.length === 1 ? `1 ${unit}` : `${book.verses.length} ${unit}s`}</small>
                  </button>
                )}
                {(open === i || vol.count === 1) && book.verses.length > 1 && (
                  <div className="chapter-grid">
                    {book.verses.map((_, ch) => (
                      <button
                        key={ch}
                        className={i === props.b && ch === props.c ? 'current' : ''}
                        onClick={() => props.onPick(i, ch)}
                      >
                        {ch + 1}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
