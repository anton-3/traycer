import { GROUP_SIZE } from '../scene/Tables'
import { buildConversation } from '../sim/conversation'
import { useSim } from '../store'
import { RemoteSimulationSource } from '../data/remote'

/** Transcript for the table the user clicked. */
export function ConversationPanel() {
  const tableId = useSim((s) => s.selectedTableId)
  const source = useSim((s) => s.source)
  // Subscribing to the occupancy count re-renders this as diners sit down and leave.
  useSim((s) => s.hud)
  const selectTable = useSim((s) => s.selectTable)
  if (!tableId) return null

  const diners = source.world.seats
    .filter((seat) => seat.tableId === tableId)
    .map((seat) => source.agents.find((a) => a.id === source.seatOccupant[seat.id]))
    .filter((a) => a !== undefined && a.phase === 'eating')
    .map((a) => a!)
  const lines = buildConversation(diners)
  const remote=source instanceof RemoteSimulationSource
  const ids=new Set(diners.map(a=>a.serverId))
  const messages=remote ? source.messages.filter(m=>m.recipients.some(id=>ids.has(id))).slice(-12) : []

  return (
    <section className="panel panel-dark conversation">
      <div className="conversation-head">
        <h2>Table {tableId.replace(/^T/, '')}</h2>
        <button className="ghost" onClick={() => selectTable(null)} aria-label="Close">
          Close
        </button>
      </div>
      {remote ? <>{diners.length===0 ? <p className="footnote">Nobody is sitting here right now.</p> : messages.length===0 ? <p className="footnote">No conversations heard by these students yet.</p> : <ul>{messages.map(m=><li key={m.id}><strong>{m.speakerName}:</strong> {m.text}</li>)}</ul>}</> : diners.length < GROUP_SIZE ? (
        <p className="footnote">
          {diners.length === 0 ? 'Nobody is sitting here right now.' : 'One diner eating alone. Conversations start with two.'}
        </p>
      ) : (
        <ul>
          {lines.map((line) => (
            <li key={line.agentId}>
              <span className="dot" style={{ background: line.color }} />
              {line.text}
            </li>
          ))}
        </ul>
      )}
      <button className="audio" disabled title="ElevenLabs audio is not connected yet">
        Play audio (not connected)
      </button>
      <p className="footnote">{remote ? 'Actual simulated messages heard by the students currently at this table, including earlier conversations elsewhere.' : "Fictional dialogue generated from each diner's simulated leftovers."}</p>
    </section>
  )
}
