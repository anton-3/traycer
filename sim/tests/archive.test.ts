import {it,expect} from 'vitest';
import {createHash} from 'node:crypto';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readRecording} from '../src/archive';
it('verifies archived visit integrity before replay',async()=>{const dir=await mkdtemp(join(tmpdir(),'traycer-archive-')),file=join(dir,'visit.ndjson');try{const record={runId:'fixture',events:[{type:'decision'}],summary:{reason:'normal'}},sha256=createHash('sha256').update(JSON.stringify(record)).digest('hex');await writeFile(file,JSON.stringify({record,sha256})+'\n');expect(await readRecording(file)).toEqual([record]);await writeFile(file,JSON.stringify({record:{...record,runId:'tampered'},sha256})+'\n');await expect(readRecording(file)).rejects.toThrow('integrity');}finally{await rm(dir,{recursive:true});}});
