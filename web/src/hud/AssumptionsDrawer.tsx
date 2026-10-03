import { EMISSIONS_NOTE, FOODS, foodById } from '../config/foods'
import { MENUS } from '../config/menus'
import { SIM_PARAMS } from '../config/sim'
import { useSim } from '../store'
import { pct } from './format'

/** Everything the numbers on screen are built from, read straight from config. */
export function AssumptionsDrawer() {
  const show = useSim((s) => s.showAssumptions)
  const setShow = useSim((s) => s.setShowAssumptions)
  const seats = useSim((s) => s.source.world.seats.length)
  if (!show) return null
  const p = SIM_PARAMS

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

        <h3>Diners</h3>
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
      </aside>
    </div>
  )
}
