import { AssumptionsDrawer } from './hud/AssumptionsDrawer'
import { ConversationPanel } from './hud/ConversationPanel'
import { Header } from './hud/Header'
import { StatCards } from './hud/StatCards'
import { CafeteriaScene } from './scene/CafeteriaScene'
import { useEffect } from 'react'
import { useSim } from './store'

export function App() {
  useEffect(() => {void useSim.getState().loadDemo()}, [])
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
          <StatCards />
        </div>
        <div className="hud-column right">
          <Header />
          <div className="spacer" />
          <ConversationPanel />
        </div>
      </div>
      <AssumptionsDrawer />
      {agentId !== null && <button
        className="leave-agent-view"
        onPointerDown={event => event.stopPropagation()}
        onPointerUp={event => {
          event.stopPropagation()
          if (event.pointerType === 'touch' || event.pointerType === 'pen') {
            event.preventDefault()
            leaveAgentView(null)
          }
        }}
        onClick={() => leaveAgentView(null)}
        title="Return to cafeteria (Esc)"
      ><span aria-hidden="true">↗</span> Back to cafeteria <kbd>Esc</kbd></button>}
    </div>
  )
}
