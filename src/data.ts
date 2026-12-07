import meta from './data/meta.json'

export interface BookMeta {
  name: string
  /** Verse count for each chapter. */
  verses: number[]
}

export const BOOKS: BookMeta[] = meta

/** Number of verses that come before each book. */
const BOOK_OFFSET: number[] = []
export const TOTAL_VERSES = BOOKS.reduce((n, b) => {
  BOOK_OFFSET.push(n)
  return n + b.verses.reduce((a, c) => a + c, 0)
}, 0)

/** 0-based position of a verse in the whole book. */
export function verseIndex(b: number, c: number, v: number): number {
  let n = BOOK_OFFSET[b]
  for (let i = 0; i < c; i++) n += BOOKS[b].verses[i]
  return n + v - 1
}

export function refLabel(b: number, c: number, v?: number): string {
  const book = BOOKS[b]
  const ch = book.verses.length > 1 ? ` ${c + 1}` : v ? ' 1' : ''
  return `${book.name}${ch}${v ? `:${v}` : ''}`
}

export function nextChapter(b: number, c: number): [number, number] | null {
  if (c + 1 < BOOKS[b].verses.length) return [b, c + 1]
  return b + 1 < BOOKS.length ? [b + 1, 0] : null
}

export function prevChapter(b: number, c: number): [number, number] | null {
  if (c > 0) return [b, c - 1]
  return b > 0 ? [b - 1, BOOKS[b - 1].verses.length - 1] : null
}

type BookText = string[][]
const loaders = import.meta.glob<BookText>('./data/books/*.json', { import: 'default' })
const loaded = new Map<number, BookText>()
const pending = new Map<number, Promise<BookText>>()

export function loadBook(b: number): Promise<BookText> {
  let p = pending.get(b)
  if (!p) {
    p = loaders[`./data/books/${String(b).padStart(2, '0')}.json`]().then((text) => {
      loaded.set(b, text)
      return text
    })
    p.catch(() => pending.delete(b))
    pending.set(b, p)
  }
  return p
}

/** Verses of a chapter if its book is already in memory. */
export function chapterSync(b: number, c: number): string[] | null {
  return loaded.get(b)?.[c] ?? null
}

/**
 * Groups verse numbers into paragraphs for the paragraph format. The source
 * text has no paragraph marks, so breaks are placed at narrative transitions.
 */
export function paragraphs(verses: string[]): number[][] {
  const out: number[][] = []
  let cur: number[] = []
  verses.forEach((text, i) => {
    const transition = /^(And it came to pass|And now|Now|Behold|Wherefore|Therefore)\b/.test(text)
    if (cur.length >= 6 || (cur.length >= 2 && transition)) {
      out.push(cur)
      cur = []
    }
    cur.push(i + 1)
  })
  if (cur.length) out.push(cur)
  return out
}

/** The text covered by a range of verses and character offsets within one chapter. */
export function rangeText(chapter: string[], r: { sv: number; so: number; ev: number; eo: number }): string {
  const parts = []
  for (let v = r.sv; v <= r.ev; v++) {
    parts.push(chapter[v - 1].slice(v === r.sv ? r.so : 0, v === r.ev ? r.eo : undefined))
  }
  return parts.join(' ')
}
