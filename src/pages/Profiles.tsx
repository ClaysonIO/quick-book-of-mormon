import { useState } from 'react'
import { closePage } from '../App'
import { refLabel, verseIndex, volumeOf, volumeVerses } from '../data'
import { addProfile, dayKey, deleteProfile, renameProfile, switchProfile, useStore } from '../store'

export function Profiles() {
  const profiles = useStore((s) => s.profiles)
  const activeId = useStore((s) => s.activeId)
  const [editing, setEditing] = useState('')
  const [name, setName] = useState('')
  const today = dayKey()

  return (
    <>
      <ul className="list">
        {profiles.map((p) => {
          const vol = volumeOf(p.pos.b)
          const pct = Math.round((verseIndex(p.pos.b, p.pos.c, p.pos.v) / volumeVerses(vol)) * 100)
          return (
            <li key={p.id} className={p.id === activeId ? 'card current' : 'card'}>
              <button
                className="profile-main"
                onClick={() => {
                  switchProfile(p.id)
                  closePage()
                }}
              >
                <span className="avatar big" style={{ background: p.color }}>
                  {p.name.trim().charAt(0).toUpperCase() || '?'}
                </span>
                <span className="profile-text">
                  {editing === p.id ? (
                    <input
                      autoFocus
                      defaultValue={p.name}
                      maxLength={30}
                      aria-label="Profile name"
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                      onBlur={(e) => {
                        const v = e.currentTarget.value.trim()
                        if (v) renameProfile(p.id, v)
                        setEditing('')
                      }}
                    />
                  ) : (
                    <strong>{p.name}</strong>
                  )}
                  <small>
                    {refLabel(p.pos.b, p.pos.c, p.pos.v)} · {pct}% of {vol.short}
                    {p.days[today] ? ' · read today' : ''}
                  </small>
                  <span className="progress">
                    <span style={{ width: `${pct}%`, background: p.color }} />
                  </span>
                </span>
              </button>
              <div className="row-actions">
                <button onClick={() => setEditing(p.id)}>Rename</button>
                {profiles.length > 1 && (
                  <button
                    className="danger"
                    onClick={() =>
                      confirm(`Delete “${p.name}” and its bookmark, highlights and reading history?`) &&
                      deleteProfile(p.id)
                    }
                  >
                    Delete
                  </button>
                )}
              </div>
            </li>
          )
        })}
      </ul>
      <form
        className="add-row"
        onSubmit={(e) => {
          e.preventDefault()
          if (!name.trim()) return
          addProfile(name.trim())
          setName('')
        }}
      >
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="New profile name"
          maxLength={30}
          aria-label="New profile name"
        />
        <button className="primary" disabled={!name.trim()}>
          Add
        </button>
      </form>
    </>
  )
}
