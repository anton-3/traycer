import { MENUS } from '../config/menus'
import { useSim } from '../store'
import { kg, pct } from './format'

/** Menu switch plus full-service totals for each menu on the current seed. */
export function ScenarioPanel() {
  const menuId = useSim((s) => s.menuId)
  const seed = useSim((s) => s.seed)
  const comparison = useSim((s) => s.comparison)
  const { setMenu, setShowAssumptions } = useSim.getState()

  const base = comparison?.[MENUS[0].id]
  const last = comparison?.[MENUS[MENUS.length - 1].id]
  const savedKg = base && last ? base.wastedKg - last.wastedKg : 0
  const savedCo2e = base && last ? base.co2eKg - last.co2eKg : 0

  return (
    <section className="panel panel-dark scenario">
      <h2>Menu Scenario</h2>
      <div className="segmented wide" role="group" aria-label="Menu">
        {MENUS.map((menu) => (
          <button key={menu.id} className={menu.id === menuId ? 'active' : ''} onClick={() => setMenu(menu.id)} title={menu.description}>
            {menu.name.replace(' menu', '')}
          </button>
        ))}
      </div>
      {comparison ? (
        <>
          <table>
            <thead>
              <tr>
                <th>Full service</th>
                <th className="num">Waste</th>
                <th className="num">Mass</th>
                <th className="num">CO2e</th>
              </tr>
            </thead>
            <tbody>
              {MENUS.map((menu) => {
                const s = comparison[menu.id]
                return (
                  <tr key={menu.id} className={menu.id === menuId ? 'current' : ''}>
                    <td>{menu.name.replace(' menu', '')}</td>
                    <td className="num strong">{pct(s.wasteRate)}</td>
                    <td className="num">{kg(s.wastedKg)}</td>
                    <td className="num">{kg(s.co2eKg)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {base && last && base !== last && (
            <p className="delta">
              {MENUS[MENUS.length - 1].name} wastes {kg(savedKg)} less ({kg(savedCo2e)} CO2e) in this scenario.
            </p>
          )}
        </>
      ) : (
        <p className="footnote">Running both menus...</p>
      )}
      <p className="footnote">
        Same diners, seed {seed}. A projection, not a measured saving.{' '}
        <button className="link" onClick={() => setShowAssumptions(true)}>
          View assumptions
        </button>
      </p>
    </section>
  )
}
