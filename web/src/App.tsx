import { AssumptionsDrawer } from './hud/AssumptionsDrawer'
import { ConversationPanel } from './hud/ConversationPanel'
import { Header } from './hud/Header'
import { ScenarioPanel } from './hud/ScenarioPanel'
import { StatCards } from './hud/StatCards'
import { WasteBreakdown } from './hud/WasteBreakdown'
import { CafeteriaScene } from './scene/CafeteriaScene'
import { LivePanel } from './hud/LivePanel'
import { useEffect } from 'react'
import { useSim } from './store'

export function App() {
  const mode=useSim(s=>s.mode)
  const agentId = useSim((s) => s.selectedStudentId)
  const leaveAgentView = useSim((s) => s.selectStudent)
  useEffect(() => {
    if (agentId === null) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') leaveAgentView(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [agentId, leaveAgentView])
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
        </div>
      </div>
      <AssumptionsDrawer />
      {agentId !== null && <button className="panel panel-dark leave-agent-view" onClick={() => leaveAgentView(null)}>Leave agent view</button>}
    </div>
  )
}
