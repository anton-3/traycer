import { useSim } from '../store'

/** Both sources expose actual personally heard conversations from the shared rules. */
export function ConversationPanel(){
  const tableId=useSim(s=>s.selectedTableId),source=useSim(s=>s.source),selectTable=useSim(s=>s.selectTable)
  useSim(s=>s.hud)
  if(!tableId)return null
  const diners=source.world.seats.filter(s=>s.tableId===tableId).map(s=>source.agents.find(a=>a.id===source.seatOccupant[s.id])).filter(a=>a&&a.phase==='eating')
  const ids=new Set(diners.map(a=>a!.serverId))
  const messages=source.messages.filter(m=>m.recipients.some(id=>ids.has(id))).slice(-12)
  return <section className="panel panel-dark conversation">
    <div className="conversation-head"><h2>Table {tableId.replace(/^T/,'')}</h2><button className="ghost" onClick={()=>selectTable(null)} aria-label="Close">Close</button></div>
    {diners.length===0?<p className="footnote">No diners seated.</p>:messages.length===0?<p className="footnote">No conversations yet.</p>:<ul>{messages.map(m=><li key={m.id}><strong>{m.speakerName}:</strong> {m.text}</li>)}</ul>}
  </section>
}
