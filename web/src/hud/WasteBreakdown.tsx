import { foodById } from '../config/foods'
import { useSim } from '../store'
import { kg, pct } from './format'

export function WasteBreakdown() {
  const summary = useSim((s) => s.hud.summary)
  return (
    <section className="panel panel-dark breakdown">
      <h2>Waste Breakdown</h2>
      <table>
        <tbody>
          {summary.foods.map((f) => {
            const food = foodById(f.foodId)
            return (
              <tr key={f.foodId}>
                <td>
                  <span className="dot" style={{ background: food.color }} />
                  {food.wasteLabel}
                </td>
                <td className="num strong">{pct(f.wasteRate)}</td>
                <td className="num muted">({kg(f.wastedKg)})</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className="footnote">Share of each food served that came back on returned trays.</p>
    </section>
  )
}
