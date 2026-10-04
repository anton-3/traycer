import { FOODS } from '../config/foods'
import { useSim } from '../store'
import { kg, pct } from './format'

/** Waste rate at which a card's bar is full. */
const BAR_FULL_RATE = 0.4

const severity = (rate: number) => (rate >= 0.2 ? 'high' : rate >= 0.1 ? 'medium' : 'low')

function RateCard({ label, rate, swatch }: { label: string; rate: number; swatch: string }) {
  return (
    <div className="panel card">
      <span className="swatch" style={{ background: swatch }} />
      <div className="card-body">
        <div className="card-label">{label}</div>
        <div className="card-value">{pct(rate)}</div>
      </div>
      <div className="bar">
        <div className={`bar-fill ${severity(rate)}`} style={{ width: `${Math.min(100, (rate / BAR_FULL_RATE) * 100)}%` }} />
      </div>
    </div>
  )
}

export function StatCards() {
  const summary = useSim((s) => s.hud.summary)
  const remote=useSim(s=>s.mode==='remote')
  const setShowAssumptions = useSim((s) => s.setShowAssumptions)
  return (
    <section className="cards">
      {FOODS.filter((food) => food.featured).map((food) => {
        const stats = summary.foods.find((f) => f.foodId === food.id)
        return stats && <RateCard key={food.id} label={`${food.name} wasted`} rate={stats.wasteRate} swatch={food.color} />
      })}
      <RateCard label="Overall waste" rate={summary.wasteRate} swatch="#4a5272" />
      {!remote&&<button className="panel card card-button" onClick={() => setShowAssumptions(true)} title="See how this is estimated">
        <span className="swatch" style={{ background: '#bba0f4' }} />
        <div className="card-body">
          <div className="card-label">Est. emissions</div>
          <div className="card-value">
            {summary.co2eKg.toFixed(1)} <small>kg CO2e</small>
          </div>
        </div>
        <div className="card-foot">{kg(summary.wastedKg)} wasted. Assumptions</div>
      </button>}
    </section>
  )
}
