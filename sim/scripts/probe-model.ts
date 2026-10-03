import { createState, advance } from '@traycer/sim-core';
import { loadEnvironment, settings } from '../src/environment';
import { OpenAIProvider } from '../src/llm';
loadEnvironment();if(!process.env.OPENAI_API_KEY)throw Error('OPENAI_API_KEY is not loaded');
const s=createState('probe',{population:1});while(!Object.keys(s.jobs).length)advance(s,200);
const j=Object.values(s.jobs)[0];const result=await new OpenAIProvider(settings().model).decide(j.context,s.config,j.id,async a=>console.log(JSON.stringify(a)));
console.log(JSON.stringify(result));if(result.source!=='model')process.exitCode=1;
