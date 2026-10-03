import { AssumptionsDrawer } from './hud/AssumptionsDrawer'
import { ConversationPanel } from './hud/ConversationPanel'
import { Header } from './hud/Header'
import { Hotspots } from './hud/Hotspots'
import { ScenarioPanel } from './hud/ScenarioPanel'
import { StatCards } from './hud/StatCards'
import { WasteBreakdown } from './hud/WasteBreakdown'
import { CafeteriaScene } from './scene/CafeteriaScene'

export function App() {
  return (
    <div className="app">
      <div className="stage">
        <CafeteriaScene />
      </div>
      <div className="hud">
        <div className="hud-column left">
          <Header />
          <ScenarioPanel />
          <div className="spacer" />
          <WasteBreakdown />
        </div>
        <div className="hud-column right">
          <StatCards />
          <div className="spacer" />
          <ConversationPanel />
          <Hotspots />
        </div>
      </div>
      <AssumptionsDrawer />
    </div>
  )
}
