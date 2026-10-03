import { RemoteSimulationSource } from '../data/remote'
import { useSim } from '../store'
export function LivePanel(){
  const {mode,source,remoteStatus,remoteError,remoteAllowed,connectLive,useLocal,setRemoteRun,selectedStudentId,selectStudent}=useSim()
  const live=source instanceof RemoteSimulationSource?source:null
  return <section className="panel panel-dark scenario">
    <h2>Agent service</h2>
    <div className="segmented wide"><button className={mode==='remote'?'active':''} onClick={connectLive}>Live agents</button><button className={mode==='local'?'active':''} onClick={useLocal}>Offline demo</button></div>
    {live&&<><p className="footnote" role="status">SpacetimeDB · {remoteStatus} · {remoteAllowed?'Operator controls':'Read-only viewer'}</p>
      <label>Run <select value={live.runId} onChange={e=>setRemoteRun(e.target.value)} aria-label="Simulation run"><option value="">Select run</option>{live.runs.map(r=><option key={r.id} value={r.id}>{r.id} · {r.status} · {r.active}/{r.target}</option>)}</select></label>
      <label>Student <select value={selectedStudentId??''} onChange={e=>selectStudent(e.target.value?Number(e.target.value):null)} aria-label="Inspect student"><option value="">Click or select a student</option>{live.agents.map(a=><option key={a.serverId} value={a.id}>{a.name} · {a.activity}</option>)}</select></label>
      {live.config&&<p className="footnote">Continuous {live.config.population}-student population. Each student chooses portions, eats in stages, and can talk to nearby students. Click a student to inspect.</p>}
      {!remoteAllowed&&live.identity&&<details className="footnote"><summary>Enable operator controls</summary><p>{live.accessError||'Local development grants access automatically. For manual access, run:'}</p><code>npm --prefix sim run grant -- --uri {live.uri} --database {live.database} --identity {live.identity}</code></details>}
      {remoteError&&<p className="connection-error" role="alert">{remoteError}</p>}
    </>}
  </section>
}
