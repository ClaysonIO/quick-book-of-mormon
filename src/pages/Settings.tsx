import { useState } from 'react'
import { checkToken, syncNotes, syncReadwise } from '../readwise'
import { setSettings, useStore } from '../store'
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
  const s = useStore((st) => st.settings)
  const queued = useStore((st) => st.rwQueue.length)
  const [token, setToken] = useState(s.rwToken)
  const [status, setStatus] = useState('')

  const connect = async () => {
    const t = token.trim()
    if (!t) {
      setSettings({ rwToken: '' })
      return setStatus('Readwise disconnected.')
    }
    setStatus('Checking…')
    try {
      if (!(await checkToken(t))) return setStatus('Readwise did not accept that token.')
      setSettings({ rwToken: t })
      await syncReadwise(true)
      await syncNotes()
      setStatus('Connected. Highlights and chapter notes sync with Readwise.')
    } catch {
      setStatus('Could not reach Readwise. Check your connection and try again.')
    }
  }

  return (
    <>
      <section className="card setting">
        <h2>Appearance</h2>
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
          Paste your access token from readwise.io/access_token to send highlights to Readwise and keep chapter notes there. The token is stored
          only on this device.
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
            {token.trim() || !s.rwToken ? 'Connect' : 'Disconnect'}
          </button>
        </div>
        <p className="hint" role="status">
          {status || (s.rwToken ? 'Connected.' : 'Not connected.')}
          {queued > 0 && ` ${queued} highlight${queued === 1 ? '' : 's'} waiting to sync.`}
        </p>
        {s.rwToken && queued > 0 && (
          <button
            className="link"
            onClick={() =>
              syncReadwise(true).then(
                () => setStatus('Synced.'),
                () => setStatus('Sync failed. Will retry later.'),
              )
            }
          >
            Sync now
          </button>
        )}
      </section>

      <section className="card setting">
        <h2>Reading tips</h2>
        <p className="hint">
          Swipe left or right to change chapters. Press and hold, then drag, to highlight text; press and hold a highlight to remove it. Double tap to hide or show
          the app bar.
        </p>
      </section>
    </>
  )
}
