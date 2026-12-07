import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import { App } from './App'
import { loadBook } from './data'
import { syncNotes, syncReadwise } from './readwise'
import { active, getState } from './store'
import './styles.css'

// Start fetching the current book before React renders.
loadBook(active(getState()).pos.b)

createRoot(document.getElementById('root')!).render(<App />)

registerSW({ immediate: true })
syncReadwise().catch(() => {})
syncNotes().catch(() => {})
