import { useEffect, useState } from 'react'
import { openPage } from './App'
import { active, dayKey, useStore } from './store'

/** One segment per day of this month; filled segments are days with reading. Tap a day to see it in the calendar. */
export function MonthBar() {
  const days = useStore((s) => active(s).days)
  const [today, setToday] = useState(() => dayKey())

  // Keep "today" correct across midnight, including when the app was asleep.
  useEffect(() => {
    const update = () => setToday(dayKey())
    const timer = setInterval(update, 30_000)
    document.addEventListener('visibilitychange', update)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])

  const [y, m, date] = today.split('-').map(Number)
  const month = Array.from({ length: new Date(y, m, 0).getDate() }, (_, i) => dayKey(new Date(y, m - 1, i + 1)))
  const read = month.filter((d) => days[d] > 0).length
  const name = new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long' })

  return (
    <button
      className="month-bar"
      aria-label={`${name}: read on ${read} of ${date} day${date === 1 ? '' : 's'} so far. Open reading calendar`}
      onClick={(e) => {
        const d = (e.target as HTMLElement).dataset.day
        openPage('calendar', d && d <= today ? d : undefined)
      }}
    >
      {month.map((d) => (
        <span
          key={d}
          data-day={d}
          className={`seg${days[d] > 0 ? ' read' : d > today ? ' future' : ''}${d === today ? ' today' : ''}`}
        />
      ))}
    </button>
  )
}
