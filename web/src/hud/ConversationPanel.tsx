import { GROUP_SIZE } from '../scene/Tables'
import { buildConversation } from '../sim/conversation'
import { useSim } from '../store'

/** Transcript for the table the user clicked. */
export function ConversationPanel() {
  const tableId = useSim((s) => s.selectedTableId)
  const source = useSim((s) => s.source)
  // Subscribing to the occupancy count re-renders this as diners sit down and leave.
  useSim((s) => (tableId ? s.hud.tableOccupancy[tableId] : 0))
  const selectTable = useSim((s) => s.selectTable)
  if (!tableId) return null

  const diners = source.world.seats
    .filter((seat) => seat.tableId === tableId)
    .map((seat) => source.agents.find((a) => a.id === source.seatOccupant[seat.id]))
    .filter((a) => a !== undefined && a.phase === 'eating')
    .map((a) => a!)
  const lines = buildConversation(diners)

  return (
    <section className="panel panel-dark conversation">
      <div className="conversation-head">
        <h2>Table {tableId.replace(/^T/, '')}</h2>
        <button className="ghost" onClick={() => selectTable(null)} aria-label="Close">
          Close
        </button>
      </div>
      {diners.length < GROUP_SIZE ? (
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
      <p className="footnote">Fictional dialogue generated from each diner's simulated leftovers.</p>
    </section>
  )
}
