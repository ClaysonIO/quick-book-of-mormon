// Regenerates src/data from the open scriptures-json dataset
// (https://github.com/bcbooks/scriptures-json).
// Usage: node scripts/build-data.mjs [directory-with-downloaded-json-files]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = 'https://raw.githubusercontent.com/bcbooks/scriptures-json/master/'
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'data')
const local = process.argv[2]
const read = async (file) =>
  local ? JSON.parse(readFileSync(join(local, file), 'utf8')) : await (await fetch(SRC + file)).json()

// Book indexes are stored in bookmarks and highlights, so the build order must
// never change: the Book of Mormon stays first, new volumes are appended.
// `order` is the order volumes are shown in.
const VOLUMES = [
  { id: 'bom', file: 'book-of-mormon.json', name: 'Book of Mormon', short: 'BoM', order: 2 },
  { id: 'ot', file: 'old-testament.json', name: 'Old Testament', short: 'OT', order: 0 },
  { id: 'nt', file: 'new-testament.json', name: 'New Testament', short: 'NT', order: 1 },
  { id: 'dc', file: 'doctrine-and-covenants.json', name: 'Doctrine and Covenants', short: 'D&C', order: 3 },
  { id: 'pgp', file: 'pearl-of-great-price.json', name: 'Pearl of Great Price', short: 'PGP', order: 4 },
]

mkdirSync(join(root, 'books'), { recursive: true })
const books = []
const volumes = []
for (const vol of VOLUMES) {
  const data = await read(vol.file)
  // The Doctrine and Covenants is one "book" whose chapters are its sections.
  const source = data.books ?? [{ book: vol.name, ref: 'D&C', unit: 'Section', chapters: data.sections }]
  volumes.push({ id: vol.id, name: vol.name, short: vol.short, order: vol.order, first: books.length, count: source.length })
  for (const book of source) {
    const chapters = book.chapters.map((ch) => ch.verses.map((v) => v.text))
    writeFileSync(join(root, 'books', `${String(books.length).padStart(2, '0')}.json`), JSON.stringify(chapters))
    const meta = { name: book.book, verses: chapters.map((c) => c.length) }
    if (book.ref) meta.ref = book.ref
    if (book.unit) meta.unit = book.unit
    if (book.book === 'Psalms') meta.unit = 'Psalm'
    // Superscriptions such as "A Psalm of David", keyed by chapter index.
    const notes = Object.fromEntries(book.chapters.flatMap((ch, i) => (ch.note ? [[i, ch.note]] : [])))
    if (Object.keys(notes).length) meta.notes = notes
    books.push(meta)
  }
}
const lines = (list) => '[\n' + list.map((x) => JSON.stringify(x)).join(',\n') + '\n]'
writeFileSync(join(root, 'meta.json'), `{"volumes":${lines(volumes)},\n"books":${lines(books)}}\n`)
console.log(`Wrote ${volumes.length} volumes, ${books.length} books, ${books.reduce((n, b) => n + b.verses.reduce((a, c) => a + c, 0), 0)} verses`)
