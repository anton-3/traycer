import { useEffect } from 'react'
import { useSim } from '../store'

export function Header() {
  const playing = useSim(s => s.playing)
  const mode = useSim(s => s.mode)
  const allowed = useSim(s => s.remoteAllowed)
  const status = useSim(s => s.remoteStatus)
  const error = useSim(s => s.remoteError)
  const finished = useSim(s => s.hud.finished)
  const { togglePlaying, restart, useLocal } = useSim.getState()
  const disabled = mode === 'remote' && (!allowed || !['running', 'draining', 'paused'].includes(status))
  const label = finished && mode === 'local' ? 'Replay simulation' : playing ? 'Pause simulation' : 'Play simulation'

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.key.toLowerCase() !== 'p' && event.code !== 'Space') || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return
      const target = event.target
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select, button'))) return
      const state = useSim.getState()
      if (state.mode === 'remote' && (!state.remoteAllowed || !['running', 'draining', 'paused'].includes(state.remoteStatus))) return
      event.preventDefault()
      if (state.hud.finished && state.mode === 'local') state.restart()
      else state.togglePlaying()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  return <header className="sim-header">
    <div className="sim-toolbar">
      <span className="brand" aria-label="Traycer">TRAYCER</span>
      <button className="play" disabled={disabled} onClick={finished && mode === 'local' ? restart : togglePlaying} aria-label={label} title={disabled ? `Agent service: ${status}${!allowed ? ' · read-only' : ''}` : `${label} (P)`}>
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          {finished && mode === 'local' ? <path d="M5 9a8 8 0 1 1 0 7M5 4v5h5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /> : playing ? <><path d="M8 5v14M16 5v14" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /></> : <path d="m9 5 10 7-10 7Z" fill="currentColor" />}
        </svg>
      </button>
    </div>
    {mode === 'remote' && (error || !['running', 'draining', 'paused', 'stopped'].includes(status)) && <div className="service-status" role="status">
      <span title={error || undefined}>{error ? 'Agent service unavailable' : status}</span>
      {error && <button onClick={useLocal}>Try offline demo ↗</button>}
    </div>}
  </header>
}
