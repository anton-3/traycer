import { EMISSIONS_NOTE, FOODS, foodById } from '../config/foods'
import { MENUS } from '../config/menus'
import { SIM_PARAMS } from '../config/sim'
import { useSim } from '../store'
import { pct } from './format'
import { RemoteSimulationSource } from '../data/remote'

/** Everything the numbers on screen are built from, read straight from config. */
export function AssumptionsDrawer() {
  const show = useSim((s) => s.showAssumptions)
  const setShow = useSim((s) => s.setShowAssumptions)
  const seats = useSim((s) => s.source.world.seats.length)
  const source = useSim(s=>s.source)
  if (!show) return null
  const p = SIM_PARAMS
  const live=source instanceof RemoteSimulationSource?source.config:null

  return (
    <div className="drawer-backdrop" onClick={() => setShow(false)}>
      <aside className="drawer" onClick={(e) => e.stopPropagation()}>
        <div className="conversation-head">
          <h2>Simulation assumptions</h2>
          <button className="ghost dark" onClick={() => setShow(false)}>
            Close
          </button>
        </div>
        <p>
          Everything on this screen is simulated. The behavior below is illustrative and has not been validated against real diners or
          camera observations.
        </p>

        {live ? <><h3>Autonomous students</h3><ul>
          <li>The server maintains {live.population} concurrent visits after gradual arrivals, replacing each departing student.</li>
          <li>GPT-6 Luna chooses whole grams, eating steps, invitations, and dialogue using each student's personal history. Paths, seating, service, and food accounting are deterministic.</li>
          <li>Students must eat something, cannot get seconds, and stop walking and eating during conversations. Conversations need individual consent, proximity within {live.proximity} m, and line of sight.</li>
          <li>Visits have a {live.visitMs/1000} s safety deadline and {live.maxDecisions} decision / {live.tokenLimit.toLocaleString()} token limits. Failures retry before a legal deterministic fallback.</li>
          <li>Waste is counted once when deposited. Percentages compare waste to served mass on returned trays; active trays are excluded.</li>
        </ul><h3>Current menu</h3><ul>{live.menu.map(f=><li key={f.id}>{f.name}: up to {f.maxGrams} g, with a {live.maxTrayGrams} g total cap and an individual appetite cap.</li>)}</ul><p>No emissions factors or predicted menu comparisons are applied to the live agent run.</p></> : <><h3>Diners</h3>
        <ul>
          <li>
            Arrive at random, one every {p.meanInterarrivalSec} s on average, for {(p.serviceDurationSec * p.clockSecondsPerSimSecond) / 3600}{' '}
            hours of service on the clock.
          </li>
          <li>Pass every food station and take each item with the probability listed below.</li>
          <li>Pick a free seat at random among {seats} seats, eat, then empty their tray at the return station.</li>
          <li>
            Leftovers vary between diners: most leave little and a few leave a lot, averaging out to the menu's figure below.
            Leftovers count as waste when the tray is returned.
          </li>
        </ul>

        {MENUS.map((menu) => (
          <div key={menu.id}>
            <h3>{menu.name}</h3>
            <p className="muted">{menu.description}</p>
            <table>
              <thead>
                <tr>
                  <th>Food</th>
                  <th className="num">Portion</th>
                  <th className="num">Taken by</th>
                  <th className="num">Avg eaten</th>
                </tr>
              </thead>
              <tbody>
                {menu.items.map((item) => (
                  <tr key={item.foodId}>
                    <td>
                      {foodById(item.foodId).name}
                      {item.note && <div className="note">{item.note}</div>}
                    </td>
                    <td className="num">{item.portionGrams} g</td>
                    <td className="num">{pct(item.takeRate)}</td>
                    <td className="num">{pct(item.meanEaten)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}

        <h3>Emissions factors</h3>
        <table>
          <thead>
            <tr>
              <th>Food</th>
              <th className="num">kg CO2e per kg</th>
            </tr>
          </thead>
          <tbody>
            {FOODS.map((food) => (
              <tr key={food.id}>
                <td>{food.name}</td>
                <td className="num">{food.co2ePerKg}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted">
          Estimated emissions = wasted mass x factor. {EMISSIONS_NOTE} This is emissions associated with the wasted food, not emissions
          avoided.
        </p>
        </>}
      </aside>
    </div>
  )
}
