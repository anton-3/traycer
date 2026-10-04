import { useSim } from '../store'
import { foodById } from '../config/foods'
import { HATS, SHIRTS, resolveAppearance } from '../config/wardrobe'
export function StudentPanel(){
  const id=useSim(s=>s.selectedStudentId),source=useSim(s=>s.source),select=useSim(s=>s.selectStudent)
  useSim(s=>s.hud)
  if(id===null)return null
  const a=source.agents.find(a=>a.id===id),detail=a?.serverId?source.details.get(a.serverId):undefined
  if(!a)return <section className="panel panel-dark conversation"><p>This student has left.</p><button onClick={()=>select(null)}>Close</button></section>
  const outfit=resolveAppearance(a.appearance)
  return <section className="panel panel-dark conversation student-inspection">
    <div className="conversation-head"><h2>{a.name??`Student ${id}`}</h2><button className="ghost" onClick={()=>select(null)}>Close</button></div>
    <p>{a.activity??a.phase}{a.explanation&&<> · {a.explanation}</>}</p>
    <p className="footnote">{outfit.shirt?SHIRTS[outfit.shirt].name:'No shirt'} · {outfit.hat?HATS[outfit.hat].name:'No hat'}</p>
    <ul>{detail?detail.student.tray.map(p=><li key={p.foodId}>{foodById(p.foodId).name}: {p.chosen} g chosen · {p.served} g served · {p.consumed} g eaten · {p.remaining} g {p.deposited?'returned':'left'}</li>):a.tray.map(p=><li key={p.foodId}>{foodById(p.foodId).name}: {p.servedGrams} g served · {p.remainingGrams??Math.round(p.servedGrams*(1-p.eatenFraction))} g left</li>)}</ul>
    {detail&&<>
      <p className="footnote">{detail.persona.description}</p>
      <ul className="footnote">
        <li>Hunger {Math.round(detail.persona.hunger*100)}% · Sociability {Math.round(detail.persona.sociability*100)}%</li>
        <li>Sustainability {Math.round(detail.persona.sustainability*100)}% · Peer influence {Math.round(detail.persona.peerSusceptibility*100)}%</li>
        <li>Haste {Math.round(detail.persona.haste*100)}% · Appetite capacity {detail.persona.capacity} g · Eating speed {detail.persona.eatRate.toFixed(1)} g/s</li>
        <li>Food preferences: {Object.entries(detail.persona.preferences).map(([food,score])=>`${foodById(food).name} ${Math.round(score*100)}%`).join(' · ')}</li>
      </ul>
      <details open><summary>Personal memory ({detail.memory.length} events)</summary><ol className="memory-log">{detail.memory.map(m=><li key={m.sequence}>{(m.time/1000).toFixed(1)}s · {m.type}<div>{JSON.stringify(m.detail)}</div></li>)}</ol></details>
    </>}
  </section>
}
