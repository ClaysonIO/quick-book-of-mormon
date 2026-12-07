import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import type { PointerEvent as RPointerEvent } from 'react'
import { openPage } from '../App'
import { BOOKS, chapterSync, loadBook, nextChapter, paragraphs, prevChapter, refLabel } from '../data'
import { CalendarIcon, ChevronDown, GearIcon } from '../icons'
import { scheduleSync } from '../readwise'
import { active, getState, markRead, setPos, setSettings, toggleHighlight, useStore } from '../store'

const LONG_PRESS_MS = 450
const DOUBLE_TAP_MS = 320
/** A verse counts as read once it has been on screen this long. */
const READ_DWELL_MS = 2000

export function Reader({ active: isActive }: { active: boolean }) {
  const pid = useStore((s) => s.activeId)
  const profile = useStore(active)
  const { b, c } = profile.pos
  const hl = profile.hl
  const { format, fontSize, fullscreen } = useStore((s) => s.settings)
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
    const { v } = active(getState()).pos
    const target = v > 1 ? el.querySelector<HTMLElement>(`[data-v="${v}"]`) : null
    el.scrollTop = target ? el.scrollTop + target.getBoundingClientRect().top - topLine() : 0
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid, b, c, ready, format, fontSize])

  const verseEls = () => Array.from(scroller.current?.querySelectorAll<HTMLElement>('[data-v]') ?? [])

  // Bookmark: the first verse visible at the top of the screen.
  const onScroll = () => {
    const line = topLine() + 4
    const top = verseEls().find((el) => el.getBoundingClientRect().bottom > line)
    if (top) setPos({ b, c, v: Number(top.dataset.v) })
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

  const go = (to: [number, number] | null, d: 'next' | 'prev' | '') => {
    if (!to) return
    setDir(d)
    setPos({ b: to[0], c: to[1], v: 1 })
  }
  const goNext = () => go(nextChapter(b, c), 'next')
  const goPrev = () => go(prevChapter(b, c), 'prev')

  useEffect(() => {
    if (!isActive) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') goNext()
      else if (e.key === 'ArrowLeft') goPrev()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  })

  // Gestures: swipe between chapters, press and hold to highlight, double tap for full screen.
  const g = useRef({ on: false, x: 0, y: 0, t: 0, long: false, timer: 0, lastTap: 0 })
  const onPointerDown = (e: RPointerEvent) => {
    if (!e.isPrimary || e.button !== 0 || (e.target as Element).closest('button')) return
    const s = g.current
    clearTimeout(s.timer)
    Object.assign(s, { on: true, x: e.clientX, y: e.clientY, t: Date.now(), long: false })
    const verse = (e.target as Element).closest<HTMLElement>('[data-v]')
    if (verse) {
      s.timer = window.setTimeout(() => {
        s.long = true
        if (toggleHighlight(`${b}.${c}.${verse.dataset.v}`)) scheduleSync()
        navigator.vibrate?.(15)
      }, LONG_PRESS_MS)
    }
  }
  const onPointerMove = (e: RPointerEvent) => {
    const s = g.current
    if (s.on && Math.hypot(e.clientX - s.x, e.clientY - s.y) > 10) clearTimeout(s.timer)
  }
  const onPointerUp = (e: RPointerEvent) => {
    const s = g.current
    clearTimeout(s.timer)
    if (!s.on) return
    s.on = false
    if (s.long) return
    const dx = e.clientX - s.x
    const dy = e.clientY - s.y
    const dt = Date.now() - s.t
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && dt < 800) {
      if (dx < 0) goNext()
      else goPrev()
    } else if (Math.hypot(dx, dy) < 10 && dt < 350) {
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
  }

  const book = BOOKS[b]
  const verseNode = (n: number) => (
    <span key={n} data-v={n} className={`${b}.${c}.${n}` in hl ? 'v hl' : 'v'}>
      <sup>{n}</sup>
      {verses![n - 1]}{' '}
    </span>
  )

  return (
    <>
      <header ref={bar} className={fullscreen ? 'bar reader-bar hidden' : 'bar reader-bar'}>
        <button className="title-btn" onClick={() => setPicker(true)}>
          {refLabel(b, c)}
          <ChevronDown />
        </button>
        <span className="spacer" />
        <button className="icon-btn" onClick={() => openPage('calendar')} aria-label="Reading calendar">
          <CalendarIcon />
        </button>
        <button className="icon-btn" onClick={() => openPage('profiles')} aria-label={`Profile: ${profile.name}`}>
          <span className="avatar" style={{ background: profile.color }}>
            {profile.name.trim().charAt(0).toUpperCase() || '?'}
          </span>
        </button>
        <button className="icon-btn" onClick={() => openPage('settings')} aria-label="Settings">
          <GearIcon />
        </button>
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
              <small>{book.name}</small>
              {book.verses.length > 1 ? `Chapter ${c + 1}` : book.name}
            </h2>
            {format === 'verse'
              ? verses.map((_, i) => <p key={i}>{verseNode(i + 1)}</p>)
              : paragraphs(verses).map((p) => <p key={p[0]}>{p.map(verseNode)}</p>)}
            <nav className="chapter-nav">
              <button onClick={goPrev} disabled={!prevChapter(b, c)}>
                ‹ Previous
              </button>
              <button onClick={goNext} disabled={!nextChapter(b, c)}>
                Next ›
              </button>
            </nav>
          </article>
        )}
      </div>

      {picker && (
        <ChapterPicker
          b={b}
          c={c}
          onClose={() => setPicker(false)}
          onPick={(nb, nc) => {
            setPicker(false)
            go([nb, nc], '')
          }}
        />
      )}
    </>
  )
}

function ChapterPicker(props: { b: number; c: number; onClose: () => void; onPick: (b: number, c: number) => void }) {
  const [open, setOpen] = useState(props.b)
  const current = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    current.current?.scrollIntoView({ block: 'center' })
  }, [])
  return (
    <div className="sheet-backdrop" onClick={props.onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Go to chapter">
        {BOOKS.map((book, i) => (
          <div key={i} ref={i === props.b ? current : undefined}>
            <button
              className={i === props.b ? 'book-row current' : 'book-row'}
              onClick={() => (book.verses.length === 1 ? props.onPick(i, 0) : setOpen(open === i ? -1 : i))}
            >
              {book.name}
              <small>{book.verses.length === 1 ? '1 chapter' : `${book.verses.length} chapters`}</small>
            </button>
            {open === i && book.verses.length > 1 && (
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
        ))}
      </div>
    </div>
  )
}
