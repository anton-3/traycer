import { createHash } from 'node:crypto';
import { mkdir, open, rename, readFile, readdir, stat, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { SIM_DIR } from './environment';
import type { Connection } from './connection';
export const ARCHIVES=resolve(SIM_DIR,'archives');
export async function archiveVisits(conn:Connection,runId:string,epoch:string):Promise<void>{
  const run=conn.db.run.runId.find(runId);if(!run)return;const dir=resolve(ARCHIVES,runId);await mkdir(dir,{recursive:true});
  const pending=[...conn.db.summary.iter()].filter(v=>v.runId===runId&&!v.archived).slice(0,50);
  for(const v of pending){
    const events=[...conn.db.journal.iter()].filter(e=>e.studentId===v.id).map(e=>JSON.parse(e.json));
    const messages=[...conn.db.message.iter()].map(m=>JSON.parse(m.json)).filter(m=>m.recipients.includes(v.id));
    const record={version:run.version,runId,visitId:v.id,config:JSON.parse(run.configJson),summary:JSON.parse(v.json),events,messages};
    const data=JSON.stringify(record),envelope=JSON.stringify({sha256:createHash('sha256').update(data).digest('hex'),record})+'\n';
    const file=resolve(dir,v.id.replace(/[^a-zA-Z0-9_-]/g,'_')+'.ndjson'),tmp=file+'.tmp';
    const handle=await open(tmp,'w',0o600);try{await handle.writeFile(envelope);await handle.sync();}finally{await handle.close();}await rename(tmp,file);
    const directory=await open(dir,'r');try{await directory.sync();}finally{await directory.close();}
    await conn.reducers.acknowledgeArchive({runId,epoch,visitIds:[v.id]});
  }
  await conn.reducers.pruneArchive({runId,epoch});
  for(const file of await readdir(dir))if(file.endsWith('.ndjson')){const path=resolve(dir,file);if((await stat(path)).mtimeMs<Date.now()-7*86400000)await unlink(path);}
}
export async function readRecording(path:string){const envelopes=(await readFile(path,'utf8')).trim().split('\n').map(line=>JSON.parse(line));for(const e of envelopes)if(createHash('sha256').update(JSON.stringify(e.record)).digest('hex')!==e.sha256)throw Error('Archive integrity failure');return envelopes.map(e=>e.record);}
