import { RemoteSimulationSource } from '../data/remote'
import { useSim } from '../store'
export function LivePanel(){
  const {mode,source,remoteStatus,remoteError,remoteAllowed,connectLive,useLocal,setRemoteRun,selectedStudentId,selectStudent}=useSim()
  const live=source instanceof RemoteSimulationSource?source:null
  return <section className="panel panel-dark scenario">
    <h2>Simulation mode</h2>
    <div className="segmented wide" role="group" aria-label="Simulation source"><button className={mode==='remote'?'active':''} aria-pressed={mode==='remote'} onClick={connectLive}>Live agents</button><button className={mode==='local'?'active':''} aria-pressed={mode==='local'} onClick={useLocal}>Offline demo</button></div>
    {live&&<><p className="footnote" role="status">{remoteStatus} · {remoteAllowed?'Operator controls':'Read-only viewer'}</p>
      <label>Run <select value={live.runId} onChange={e=>setRemoteRun(e.target.value)} aria-label="Simulation run"><option value="">Select run</option>{live.runs.map(r=><option key={r.id} value={r.id}>{r.id} · {r.status} · {r.active}/{r.target}</option>)}</select></label>
      <label>Student <select value={selectedStudentId??''} onChange={e=>selectStudent(e.target.value?Number(e.target.value):null)} aria-label="Inspect student"><option value="">Select student</option>{live.agents.map(a=><option key={a.serverId} value={a.id}>{a.name} · {a.activity}</option>)}</select></label>
      {!remoteAllowed&&live.identity&&<details className="footnote"><summary>Enable operator controls</summary>{live.accessError&&<p>{live.accessError}</p>}<code>npm --prefix sim run grant -- --uri {live.uri} --database {live.database} --identity {live.identity}</code></details>}
      {remoteError&&<p className="connection-error" role="alert">{remoteError}</p>}
    </>}
  </section>
}
