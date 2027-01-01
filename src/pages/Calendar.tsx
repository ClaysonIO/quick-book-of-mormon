import { useLayoutEffect, useRef, useState } from 'react'
import { active, dayKey, useStore } from '../store'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const CELL = 14

/** Intensity step 0-4 for a day's verse count. */
const level = (n: number) => (n <= 0 ? 0 : n < 10 ? 1 : n < 30 ? 2 : n < 60 ? 3 : 4)

function streak(days: Record<string, number>): number {
  const d = new Date()
  if (!days[dayKey(d)]) d.setDate(d.getDate() - 1) // today not read yet doesn't break the streak
  let n = 0
  while (days[dayKey(d)]) {
    n++
    d.setDate(d.getDate() - 1)
  }
  return n
}

function YearBar(props: { year: number; days: Record<string, number>; selected: string; onSelect: (d: string) => void }) {
  const { year, days } = props
  const today = dayKey()
  const offset = new Date(year, 0, 1).getDay()
  const cells = []
  const months: { label: string; col: number }[] = []
  for (const d = new Date(year, 0, 1); d.getFullYear() === year; d.setDate(d.getDate() + 1)) {
    const i = Math.round((d.getTime() - new Date(year, 0, 1).getTime()) / 864e5) + offset
    const col = Math.floor(i / 7)
    const key = dayKey(d)
    const n = days[key] ?? 0
    if (d.getDate() === 1) months.push({ label: MONTHS[d.getMonth()], col })
    cells.push(
      <rect
        key={key}
        x={col * CELL}
        y={(i % 7) * CELL + 16}
        width={CELL - 3}
        height={CELL - 3}
        rx={2.5}
        className={`cell l${level(n)}${key === today ? ' today' : ''}${key === props.selected ? ' selected' : ''}`}
        data-day={key}
      >
        <title>{`${key}: ${n} verses`}</title>
      </rect>,
    )
  }
  return (
    <svg
      className="year-bar"
      width={54 * CELL}
      height={7 * CELL + 16}
      role="img"
      aria-label={`Reading in ${year}`}
      onClick={(e) => {
        const day = (e.target as Element).getAttribute('data-day')
        if (day) props.onSelect(day)
      }}
    >
      {months.map((m) => (
        <text key={m.label} x={m.col * CELL} y={10}>
          {m.label}
        </text>
      ))}
      {cells}
    </svg>
  )
}

export function Calendar({ day }: { day?: string }) {
  const profile = useStore(active)
  const { days } = profile
  const thisYear = new Date().getFullYear()
  const [selected, setSelected] = useState(day ?? dayKey())
  const scrollers = useRef<HTMLDivElement>(null)

  const years = new Set([thisYear])
  for (const k in days) years.add(Number(k.slice(0, 4)))
  const sorted = [...years].sort((a, b) => b - a)

  // Bring the selected day into view; the year bar is wider than a phone screen.
  useLayoutEffect(() => {
    const el = scrollers.current?.querySelector('.selected')
    el?.scrollIntoView({ inline: 'center', block: 'nearest' })
  }, [])

  const inYear = (y: number) => Object.entries(days).filter(([k, n]) => k.startsWith(`${y}-`) && n > 0)
  const sel = new Date(`${selected}T12:00:00`)
  const selCount = days[selected] ?? 0

  return (
    <>
      <div className="stats">
        <div className="card stat">
          <strong>{streak(days)}</strong>
          <small>day streak</small>
        </div>
        <div className="card stat">
          <strong>{inYear(thisYear).length}</strong>
          <small>days read in {thisYear}</small>
        </div>
        <div className="card stat">
          <strong>{inYear(thisYear).reduce((n, [, c]) => n + c, 0).toLocaleString()}</strong>
          <small>verses in {thisYear}</small>
        </div>
      </div>

      <p className="selected-day" role="status">
        <strong>{sel.toLocaleDateString(undefined, { weekday: 'short', month: 'long', day: 'numeric', year: 'numeric' })}</strong>
        {' — '}
        {selCount ? `${selCount} verse${selCount === 1 ? '' : 's'} read` : 'no reading'}
      </p>

      <div ref={scrollers}>
        {sorted.map((y) => (
          <section key={y} className="card year">
            <h2>
              {y}
              <small>
                {inYear(y).length} day{inYear(y).length === 1 ? '' : 's'}
              </small>
            </h2>
            <div className="year-scroll">
              <YearBar year={y} days={days} selected={selected} onSelect={setSelected} />
            </div>
          </section>
        ))}
      </div>

      <div className="legend">
        Fewer verses
        {[0, 1, 2, 3, 4].map((l) => (
          <svg key={l} width={11} height={11}>
            <rect width={11} height={11} rx={2.5} className={`cell l${l}`} />
          </svg>
        ))}
        More
      </div>
      <p className="hint center">Showing {profile.name}’s reading. Tap a day for details.</p>
    </>
  )
}
