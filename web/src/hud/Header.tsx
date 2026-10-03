import { useEffect, useState } from 'react'
import { SPEEDS } from '../config/sim'
import { useSim } from '../store'

export function Header() {
  const playing = useSim((s) => s.playing)
  const mode=useSim(s=>s.mode)
  const allowed=useSim(s=>s.remoteAllowed)
  const remoteStatus=useSim(s=>s.remoteStatus)
  const speed = useSim((s) => s.speed)
  const seed = useSim((s) => s.seed)
  const hud = useSim((s) => s.hud)
  const { togglePlaying, setSpeed, setSeed, restart } = useSim.getState()
  const [seedText, setSeedText] = useState(String(seed))
  useEffect(() => setSeedText(String(seed)), [seed])

  const applySeed = () => {
    const next = Number.parseInt(seedText, 10)
    if (Number.isFinite(next) && next !== seed) setSeed(next)
    else setSeedText(String(seed))
  }

  const status = mode==='remote' ? remoteStatus==='running'?'Live agents':remoteStatus : hud.finished ? 'Service complete' : playing ? 'Live Simulation' : 'Paused'

  return (
    <section className="panel panel-dark header">
      <div className="brand">Traycer</div>
      <h1>Food Waste Simulation</h1>
      <p className="subtitle">Sustainability Dashboard</p>
      <div className="header-row">
        <button className="play" disabled={mode==='remote'&&!allowed} onClick={hud.finished&&mode==='local' ? restart : togglePlaying} aria-label={playing ? 'Pause' : 'Play'}>
          <span className={`play-icon ${hud.finished ? 'restart' : playing ? 'pause' : 'play'}`} />
          {status}
        </button>
        <span className="clock">{hud.clockLabel}</span>
      </div>
      <div className="header-row controls">
        <div className="segmented" role="group" aria-label="Speed">
          {SPEEDS.map((s) => (
            <button key={s} disabled={mode==='remote'&&!allowed} className={s === speed ? 'active' : ''} onClick={() => setSpeed(s)}>
              {s}x
            </button>
          ))}
        </div>
        <label className="seed">
          Seed
          <input
            disabled={mode==='remote'}
            value={seedText}
            inputMode="numeric"
            onChange={(e) => setSeedText(e.target.value)}
            onBlur={applySeed}
            onKeyDown={(e) => e.key === 'Enter' && applySeed()}
          />
        </label>
        {mode==='local'&&<button className="ghost" onClick={restart}>
          Restart
        </button>}
      </div>
      <p className="meta">
        <span className="badge">Simulated data</span>
        {hud.dinersInside} diners inside, {hud.summary.traysReturned} trays returned
      </p>
    </section>
  )
}
