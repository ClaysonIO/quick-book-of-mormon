import meta from './data/meta.json'

export interface BookMeta {
  name: string
  /** Verse count for each chapter. */
  verses: number[]
  /** Short name used in references, when different from the name (e.g. "D&C"). */
  ref?: string
  /** What a chapter is called in this book, when not "Chapter" (e.g. "Section", "Psalm"). */
  unit?: string
  /** Superscriptions shown under a chapter heading, keyed by chapter index. */
  notes?: Record<string, string>
}

export interface Volume {
  id: string
  name: string
  short: string
  /** Position in the volume list. */
  order: number
  /** Index of the volume's first book, and how many books it has. */
  first: number
  count: number
}

// Book indexes are saved in bookmarks and highlights. The Book of Mormon was
// the first volume, so its books are 0-14 and other volumes follow.
export const BOOKS: BookMeta[] = meta.books
export const VOLUMES: Volume[] = [...meta.volumes].sort((a, b) => a.order - b.order)

export const volumeOf = (b: number): Volume => VOLUMES.find((v) => b >= v.first && b < v.first + v.count)!

const bookVerses = (b: number) => BOOKS[b].verses.reduce((a, c) => a + c, 0)

export function volumeVerses(vol: Volume): number {
  let n = 0
  for (let b = vol.first; b < vol.first + vol.count; b++) n += bookVerses(b)
  return n
}

/** 0-based position of a verse within its volume. */
export function verseIndex(b: number, c: number, v: number): number {
  let n = 0
  for (let i = volumeOf(b).first; i < b; i++) n += bookVerses(i)
  for (let i = 0; i < c; i++) n += BOOKS[b].verses[i]
  return n + v - 1
}

/** The verse at a 0-based position within a volume: the reverse of verseIndex. */
export function verseAt(vol: Volume, index: number): [number, number, number] | null {
  if (index < 0) return null
  for (let b = vol.first; b < vol.first + vol.count; b++) {
    for (let c = 0; c < BOOKS[b].verses.length; c++) {
      if (index < BOOKS[b].verses[c]) return [b, c, index + 1]
      index -= BOOKS[b].verses[c]
    }
  }
  return null
}

export function refLabel(b: number, c: number, v?: number): string {
  const book = BOOKS[b]
  const ch = book.verses.length > 1 ? ` ${c + 1}` : v ? ' 1' : ''
  return `${book.ref ?? book.name}${ch}${v ? `:${v}` : ''}`
}

/** Heading for a chapter, e.g. "Chapter 3", "Section 76", "Psalm 23". */
export const chapterTitle = (b: number, c: number) =>
  BOOKS[b].verses.length > 1 ? `${BOOKS[b].unit ?? 'Chapter'} ${c + 1}` : BOOKS[b].name

/** The chapter after this one, staying within the volume. */
export function nextChapter(b: number, c: number): [number, number] | null {
  if (c + 1 < BOOKS[b].verses.length) return [b, c + 1]
  const vol = volumeOf(b)
  return b + 1 < vol.first + vol.count ? [b + 1, 0] : null
}

export function prevChapter(b: number, c: number): [number, number] | null {
  if (c > 0) return [b, c - 1]
  return b > volumeOf(b).first ? [b - 1, BOOKS[b - 1].verses.length - 1] : null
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

/** Where a text appears in a chapter, given the verse it starts in: the reverse of rangeText. */
export function findRange(chapter: string[], sv: number, text: string) {
  const first = chapter[sv - 1]
  const so = first === undefined || !text ? -1 : chapter.slice(sv - 1).join(' ').indexOf(text)
  if (so < 0 || so >= first.length) return null
  let ev = sv
  let eo = so + text.length
  while (eo > chapter[ev - 1].length) eo -= chapter[ev++ - 1].length + 1
  return { sv, so, ev, eo }
}
