import { createState, advance } from '@traycer/sim-core';
import { loadEnvironment } from '../src/environment';
import { OpenAIProvider, resolveBackend } from '../src/llm';
loadEnvironment();const backend=await resolveBackend();console.log(`backend: ${backend.name}:${backend.model}`);
const s=createState('probe',{population:1});while(!Object.keys(s.jobs).length)advance(s,200);
const j=Object.values(s.jobs)[0];const result=await new OpenAIProvider(backend.model,backend.client,backend.name==='openrouter').decide(j.context,s.config,j.id,async a=>console.log(JSON.stringify(a)));
console.log(JSON.stringify(result));if(result.source!=='model')process.exitCode=1;
