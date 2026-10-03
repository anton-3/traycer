import { RemoteSimulationSource } from '../data/remote'
import { useSim } from '../store'
export function StudentPanel(){
  const id=useSim(s=>s.selectedStudentId),source=useSim(s=>s.source),select=useSim(s=>s.selectStudent)
  useSim(s=>s.hud)
  if(id===null)return null
  const a=source.agents.find(a=>a.id===id),detail=source instanceof RemoteSimulationSource&&a?.serverId?source.details.get(a.serverId):null
  if(!a)return <section className="panel panel-dark conversation"><p>This student has left.</p><button onClick={()=>select(null)}>Close</button></section>
  return <section className="panel panel-dark conversation student-inspection"><div className="conversation-head"><h2>{a.name??`Student ${id}`}</h2><button className="ghost" onClick={()=>select(null)}>Close</button></div>
    <p>{a.activity??a.phase} · {a.explanation??'Offline simulated student'}</p>
    <ul>{detail ? detail.student.tray.map(p=><li key={p.foodId}>{p.foodId}: {p.chosen} g chosen · {p.served} g served · {p.consumed} g eaten · {p.remaining} g {p.deposited?'returned':'left'}</li>) : a.tray.map(p=><li key={p.foodId}>{p.foodId}: {p.servedGrams} g served · {p.remainingGrams??Math.round(p.servedGrams*(1-p.eatenFraction))} g left</li>)}</ul>
    {detail&&<><p className="footnote">{detail.persona.description}</p><p className="footnote">Hunger {Math.round(detail.persona.hunger*100)}% · Sociability {Math.round(detail.persona.sociability*100)}% · {detail.student.tokens.toLocaleString()} tokens</p>
      <details open><summary>Personal memory ({detail.memory.length} events)</summary><ol className="memory-log">{detail.memory.map(m=><li key={m.sequence}>{(m.time/1000).toFixed(1)}s · {m.type}<div>{JSON.stringify(m.detail)}</div></li>)}</ol></details></>}
  </section>
}
