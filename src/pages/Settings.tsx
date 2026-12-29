import { useRef, useState } from 'react'
import { checkToken, syncAll } from '../readwise'
import { active, exportBackup, importBackup, setSettings, setToken as saveToken, useStore } from '../store'
import type { Format, Theme } from '../store'

function Segmented<T extends string>(props: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="segmented" role="radiogroup">
      {props.options.map(([v, label]) => (
        <button key={v} role="radio" aria-checked={v === props.value} onClick={() => props.onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  )
}

export function SettingsPage() {
  const s = useStore((st) => active(st).settings)
  const profileName = useStore((st) => active(st).name)
  const rwToken = useStore((st) => st.settings.rwToken)
  const queued = useStore((st) => st.rwQueue.length)
  const [token, setToken] = useState(rwToken)
  const [status, setStatus] = useState('')

  const connect = async () => {
    const t = token.trim()
    if (!t) {
      saveToken('')
      return setStatus('Readwise disconnected.')
    }
    setStatus('Checking…')
    try {
      if (!(await checkToken(t))) return setStatus('Readwise did not accept that token.')
      saveToken(t)
    } catch {
      return setStatus('Could not reach Readwise. Check your connection and try again.')
    }
    await sync('Connected. ')
  }

  const sync = async (prefix = '') => {
    setStatus(`${prefix}Syncing…`)
    try {
      const added = await syncAll(true)
      setStatus(
        `${prefix}Synced. ` +
          (added ? `${added} new ${added === 1 ? 'item' : 'items'} from Readwise.` : 'Nothing new in Readwise.'),
      )
    } catch {
      setStatus(`${prefix}Sync did not finish. It will retry later.`)
    }
  }

  const fileInput = useRef<HTMLInputElement>(null)
  const [backupStatus, setBackupStatus] = useState('')

  const saveBackup = async () => {
    const name = `quick-scriptures-${new Date().toISOString().slice(0, 10)}.json`
    const file = new File([exportBackup()], name, { type: 'application/json' })
    // On phones the share sheet is the dependable way to save a file from an installed app.
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] })
        return setBackupStatus('Backup shared.')
      } catch (e) {
        if ((e as Error).name === 'AbortError') return
        // fall through to a plain download
      }
    }
    const a = document.createElement('a')
    a.href = URL.createObjectURL(file)
    a.download = name
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
    setBackupStatus('Backup saved.')
  }

  const restoreBackup = async (file: File | undefined) => {
    if (!file) return
    if (!confirm('Replace everything on this device with this backup? Profiles, reading history, highlights and notes here now will be lost.')) return
    try {
      importBackup(await file.text())
      location.reload()
    } catch {
      setBackupStatus('That file is not a Quick Scriptures backup.')
    }
  }

  return (
    <>
      <section className="card setting">
        <h2>Appearance</h2>
        <p className="hint">These apply to the profile “{profileName}”. Each profile keeps its own.</p>
        <label>Theme</label>
        <Segmented<Theme>
          value={s.theme}
          options={[
            ['system', 'System'],
            ['light', 'Light'],
            ['dark', 'Dark'],
          ]}
          onChange={(theme) => setSettings({ theme })}
        />
        <label>Format</label>
        <Segmented<Format>
          value={s.format}
          options={[
            ['verse', 'Verse by verse'],
            ['paragraph', 'Paragraphs'],
          ]}
          onChange={(format) => setSettings({ format })}
        />
        <label>Verse numbers</label>
        <Segmented<'show' | 'hide'>
          value={s.verseNumbers ? 'show' : 'hide'}
          options={[
            ['show', 'Show'],
            ['hide', 'Hide'],
          ]}
          onChange={(v) => setSettings({ verseNumbers: v === 'show' })}
        />
        <label htmlFor="font-size">Text size</label>
        <input
          id="font-size"
          type="range"
          min={14}
          max={30}
          value={s.fontSize}
          onChange={(e) => setSettings({ fontSize: Number(e.target.value) })}
        />
        <p className="sample" style={{ fontSize: s.fontSize }}>
          I, Nephi, having been born of goodly parents…
        </p>
      </section>

      <section className="card setting">
        <h2>Readwise</h2>
        <p className="hint">
          Paste your access token from readwise.io/access_token to keep highlights and notes in sync between Readwise and all your devices. The
          token is stored only on this device and is shared by all profiles. Older highlights that do not name a profile are added to
          “{profileName}”.
        </p>
        <div className="add-row">
          <input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Readwise access token"
            aria-label="Readwise access token"
            autoComplete="off"
          />
          <button className="primary" onClick={connect}>
            {token.trim() || !rwToken ? 'Connect' : 'Disconnect'}
          </button>
        </div>
        <p className="hint" role="status">
          {status || (rwToken ? 'Connected.' : 'Not connected.')}
          {queued > 0 && ` ${queued} highlight${queued === 1 ? '' : 's'} waiting to sync.`}
        </p>
        {rwToken && (
          <button className="link" onClick={() => sync()}>
            Sync now
          </button>
        )}
      </section>

      <section className="card setting">
        <h2>Backup</h2>
        <p className="hint">
          Everything is kept only on this device, and removing the app erases it. Save a backup file to keep your profiles, bookmarks, reading
          history, highlights and notes, or to move them to another device. The file includes your Readwise token, so keep it private.
        </p>
        <div className="add-row backup-row">
          <button className="primary" onClick={saveBackup}>
            Save backup
          </button>
          <button className="primary" onClick={() => fileInput.current?.click()}>
            Restore backup
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              restoreBackup(e.target.files?.[0])
              e.target.value = ''
            }}
          />
        </div>
        {backupStatus && (
          <p className="hint" role="status">
            {backupStatus}
          </p>
        )}
      </section>

      <section className="card setting">
        <h2>Reading tips</h2>
        <p className="hint">
          Swipe left or right to change chapters. Press and hold, then drag, to highlight text; tap a highlight to add a note or delete it. Double tap to hide or show
          the app bar.
        </p>
      </section>
    </>
  )
}
