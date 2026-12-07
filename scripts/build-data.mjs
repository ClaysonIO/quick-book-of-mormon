// Regenerates src/data from the open scriptures-json dataset
// (https://github.com/bcbooks/scriptures-json). Usage: node scripts/build-data.mjs [path-to-book-of-mormon.json]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = 'https://raw.githubusercontent.com/bcbooks/scriptures-json/master/book-of-mormon.json'
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'data')
const local = process.argv[2]
const data = local ? JSON.parse(readFileSync(local, 'utf8')) : await (await fetch(SRC)).json()

mkdirSync(join(root, 'books'), { recursive: true })
const meta = data.books.map((book, i) => {
  const chapters = book.chapters.map((ch) => ch.verses.map((v) => v.text))
  writeFileSync(join(root, 'books', `${String(i).padStart(2, '0')}.json`), JSON.stringify(chapters))
  return { name: book.book, verses: chapters.map((c) => c.length) }
})
writeFileSync(
  join(root, 'meta.json'),
  JSON.stringify(meta, null, 0).replace(/\},\{/g, '},\n{') + '\n',
)
console.log(`Wrote ${meta.length} books, ${meta.reduce((n, b) => n + b.verses.reduce((a, c) => a + c, 0), 0)} verses`)
