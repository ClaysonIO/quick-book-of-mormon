import { useEffect, useState } from 'react'
import { BackIcon } from './icons'
import { Calendar } from './pages/Calendar'
import { Profiles } from './pages/Profiles'
import { Reader } from './pages/Reader'
import { SettingsPage } from './pages/Settings'
import { active, useStore } from './store'

export type Page = 'read' | 'calendar' | 'profiles' | 'settings'
const TITLES: Record<Exclude<Page, 'read'>, string> = {
  calendar: 'Reading calendar',
  profiles: 'Profiles',
  settings: 'Settings',
}

const pageFromHash = (): Page => {
  const h = location.hash.slice(1).split('/')[0]
  return h === 'calendar' || h === 'profiles' || h === 'settings' ? h : 'read'
}

// Always open on the reading view.
if (location.hash) history.replaceState(null, '', location.pathname + location.search)

/** Opens a page; the calendar can open on a given day (YYYY-MM-DD). */
export const openPage = (p: Exclude<Page, 'read'>, day?: string) => {
  location.hash = day ? `${p}/${day}` : p
}
export const closePage = () => {
  if (pageFromHash() !== 'read') history.back()
}

function useTheme() {
  const theme = useStore((s) => active(s).settings.theme)
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const t = theme === 'system' ? (mq.matches ? 'dark' : 'light') : theme
      document.documentElement.dataset.theme = t
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--bg').trim())
    }
    apply()
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [theme])
}

export function App() {
  const [page, setPage] = useState<Page>(pageFromHash)
  useTheme()
  useEffect(() => {
    const on = () => setPage(pageFromHash())
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])

  return (
    <>
      <Reader active={page === 'read'} />
      {page !== 'read' && (
        <div className="page">
          <header className="bar">
            <button className="icon-btn" onClick={closePage} aria-label="Back to reading">
              <BackIcon />
            </button>
            <h1>{TITLES[page]}</h1>
          </header>
          <main className="page-body">
            {page === 'calendar' && <Calendar day={location.hash.split('/')[1]} />}
            {page === 'profiles' && <Profiles />}
            {page === 'settings' && <SettingsPage />}
          </main>
        </div>
      )}
    </>
  )
}
