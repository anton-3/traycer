import { AssumptionsDrawer } from './hud/AssumptionsDrawer'
import { ConversationPanel } from './hud/ConversationPanel'
import { Header } from './hud/Header'
import { ScenarioPanel } from './hud/ScenarioPanel'
import { StatCards } from './hud/StatCards'
import { WasteBreakdown } from './hud/WasteBreakdown'
import { CafeteriaScene } from './scene/CafeteriaScene'
import { LivePanel } from './hud/LivePanel'
import { StudentPanel } from './hud/StudentPanel'
import { useSim } from './store'

export function App() {
  const mode=useSim(s=>s.mode)
  return (
    <div className="app">
      <div className="stage">
        <CafeteriaScene />
      </div>
      <div className="hud">
        <div className="hud-column left">
          <Header />
          <LivePanel />
          {mode==='local'&&<ScenarioPanel />}
          <div className="spacer" />
          <WasteBreakdown />
        </div>
        <div className="hud-column right">
          <StatCards />
          <div className="spacer" />
          <ConversationPanel />
          <StudentPanel />
        </div>
      </div>
      <AssumptionsDrawer />
    </div>
  )
}
