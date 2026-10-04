import { useEffect, useId, useState } from 'react'
import { foodById } from '../config/foods'
import { completedCaption, runningCaption } from '../data/demo'
import { useSim } from '../store'
import { kg, pct } from './format'
import type { Summary } from '../sim/metrics'

interface Sample { time: number; summary: Summary }
const WINDOW_SECONDS = 300

function Sparkline({ samples, foodId, color, ceiling }: { samples: Sample[]; foodId?: string; color: string; ceiling: number }) {
  const gradient = useId().replace(/:/g, '')
  const latest = samples.at(-1)?.time ?? 0
  const start = Math.max(0, latest - WINDOW_SECONDS)
  const points = samples.map(sample => {
    const rate = foodId ? sample.summary.foods.find(food => food.foodId === foodId)?.wasteRate ?? 0 : sample.summary.wasteRate
    return `${2 + ((sample.time - start) / WINDOW_SECONDS) * 196},${58 - (rate / ceiling) * 52}`
  }).join(' ')
  const firstX = samples.length ? 2 + ((samples[0].time - start) / WINDOW_SECONDS) * 196 : 2
  const lastX = 2 + ((latest - start) / WINDOW_SECONDS) * 196
  return <svg className="sparkline" viewBox="0 0 200 64" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1"><stop stopColor={color} stopOpacity=".2" /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient></defs>
    <path d="M2 59H198" stroke="currentColor" opacity=".1" />
    {samples.length > 1 && <><polygon points={`${firstX},62 ${points} ${lastX},62`} fill={`url(#${gradient})`} /><polyline points={points} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" /></>}
  </svg>
}

export function StatCards() {
  const demo = useSim(s => s.demo)
  const hud = useSim(s => s.hud)
  const source = useSim(s => s.source)
  const world = source.world
  const remote = useSim(s => s.mode === 'remote')
  const [history, setHistory] = useState<{ source: typeof source; world: typeof world; samples: Sample[] }>({ source, world, samples: [] })
  const time = source.time
  const summary = hud.summary
  useEffect(() => {
    setHistory(previous => {
      const samples = previous.source === source && previous.world === world && (previous.samples.at(-1)?.time ?? 0) <= time ? previous.samples : []
      if (samples.length && time - samples[samples.length - 1].time < 5) return previous
      return { source, world, samples: [...samples.filter(sample => sample.time >= time - WINDOW_SECONDS), { time, summary }].slice(-61) }
    })
  }, [source, world, time, summary])
  const samples = history.source === source && history.world === world
    ? [...history.samples.filter(sample => sample.time >= time - WINDOW_SECONDS && sample.time < time), { time, summary }]
    : [{ time, summary }]
  const ceiling = Math.max(.1, ...samples.flatMap(sample => [sample.summary.wasteRate, ...sample.summary.foods.map(food => food.wasteRate)])) * 1.1
  const hasData = summary.servedKg > 0

  return <section className="waste-trends panel" aria-labelledby="waste-title">
    <div className="trends-heading"><h1 id="waste-title">Waste trends</h1><span className="simulation-label">Simulated</span></div>
    <div className="trends-body">
      <div className="overall-trend">
        <div className="overall-reading"><span className="swatch overall-swatch" /><div><span className="metric-label">Overall</span><div className="overall-value">{hasData ? pct(summary.wasteRate) : '—'}</div></div></div>
        <Sparkline samples={samples} color="#4a5272" ceiling={ceiling} />
        {!hasData && <span className="trend-caption">Waiting for tray returns</span>}
      </div>
      <div className="food-trends">
        {summary.foods.map(stats => {
          const food = foodById(stats.foodId)
          return <div className="food-trend" key={food.id}>
            <span className="swatch" style={{ background: food.color }} />
            <div className="food-reading"><span className="metric-label">{food.name}</span><span className="food-value">{stats.servedKg > 0 ? pct(stats.wasteRate) : '—'}</span></div>
            <Sparkline samples={samples} foodId={food.id} color={food.id === 'rice' ? '#c6ae79' : food.color} ceiling={ceiling} />
          </div>
        })}
        {!summary.foods.length && <p className="metrics-empty">Food trends appear as trays return.</p>}
      </div>
    </div>
    {demo && <div className="trend-caption"><p>{completedCaption(demo)}</p><p>{runningCaption(demo.cameraReference.gramsPerTray, summary.wastedKg*1000, summary.traysReturned)}</p></div>}
    <details className="metric-details">
      <summary><span>{kg(summary.wastedKg)} returned · {summary.traysReturned} trays</span><span className="details-symbol" aria-hidden="true">+</span></summary>
      <div className="metric-detail-content">
        <p>Waste as a share of served food. Lines show cumulative rates sampled during this visit, on a shared scale.</p>
        <div className="mass-list">{summary.foods.map(food => <span key={food.foodId}>{foodById(food.foodId).name} <strong>{kg(food.wastedKg)}</strong></span>)}</div>
        {!remote && !demo && <p>Estimated emissions: {summary.co2eKg.toFixed(1)} kg CO₂e</p>}
      </div>
    </details>
  </section>
}
