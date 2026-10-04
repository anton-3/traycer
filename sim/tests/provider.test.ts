import {expect,it,vi} from 'vitest';
import type OpenAI from 'openai';
import {createState,advance,fallback} from '@traycer/sim-core';
import {OpenAIProvider,type Attempt} from '../src/llm';
function setup(){const s=createState('provider',{population:1});while(!Object.keys(s.jobs).length)advance(s,50);return {context:Object.values(s.jobs)[0].context,config:s.config};}
function complete(args:unknown){return {id:'response-fixture',status:'completed',model:'fixture',usage:{total_tokens:20},output:[{type:'function_call',name:'choose_food',arguments:JSON.stringify(args)}]};}
it('charges each transient failure and successful retry once',async()=>{const {context,config}=setup(),calls=vi.fn().mockRejectedValueOnce({status:429}).mockResolvedValue(complete(fallback(context))),attempts:Attempt[]=[];const p=new OpenAIProvider('fixture',{responses:{create:calls}} as unknown as OpenAI);const result=await p.decide(context,config,'job',async a=>{attempts.push(a)});expect(result.source).toBe('model');expect(calls).toHaveBeenCalledTimes(2);expect(attempts.map(a=>a.status)).toEqual(['api_error:429','success']);expect(new Set(attempts.map(a=>a.id)).size).toBe(2);expect(attempts[0].estimated).toBe(true);});
it('repairs an invalid portion once and then falls back',async()=>{const {context,config}=setup(),calls=vi.fn().mockResolvedValue(complete({portions:[{foodId:'unknown',grams:1}],explanation:'wrong'})),attempts:Attempt[]=[];const p=new OpenAIProvider('fixture',{responses:{create:calls}} as unknown as OpenAI);const result=await p.decide(context,config,'job',async a=>{attempts.push(a)});expect(result.source).toBe('fallback');expect(calls).toHaveBeenCalledTimes(2);expect(attempts.map(a=>a.status)).toEqual(['invalid_action','invalid_action']);expect(calls.mock.calls[1][0].input[1].content).toContain('Correction:');});
it('opens the auth-error circuit and preserves token headroom',async()=>{const {context,config}=setup(),calls=vi.fn().mockRejectedValue({status:401});const p=new OpenAIProvider('fixture',{responses:{create:calls}} as unknown as OpenAI);await p.decide(context,config,'a',async()=>{});await p.decide(context,config,'b',async()=>{});expect(calls).toHaveBeenCalledTimes(1);const q=new OpenAIProvider('fixture',{responses:{create:calls}} as unknown as OpenAI);context.student.tokens=config.tokenLimit-1;expect((await q.decide(context,config,'c',async()=>{})).source).toBe('fallback');expect(calls).toHaveBeenCalledTimes(1);});
it('repairs a character speech violation using trusted character context',async()=>{
  const {context,config}=setup();context.student.characterId='clyde';context.legal=['speak'];context.conversation={id:'chat',members:[{id:context.student.id,name:'Clyde'}],turn:0,remainingMs:10000};
  const speech=(message:string)=>({id:'reply',status:'completed',model:'fixture',usage:{total_tokens:10},output:[{type:'function_call',name:'speak',arguments:JSON.stringify({message,explanation:'reply',targets:[]})}]});
  const calls=vi.fn().mockResolvedValueOnce(speech('Hello!')).mockResolvedValueOnce(speech("Back in 'nam we appreciated a hot lunch"));
  const attempts:Attempt[]=[];const provider=new OpenAIProvider('fixture',{responses:{create:calls}} as unknown as OpenAI);
  const result=await provider.decide(context,config,'speech',async attempt=>{attempts.push(attempt)});
  expect(result.source).toBe('model');expect(calls).toHaveBeenCalledTimes(2);expect(calls.mock.calls[0][0].input[0].content).toContain('EVERY spoken sentence');
  expect(calls.mock.calls[1][0].input[1].content).toContain("Every spoken sentence must begin with Back in 'nam");
  expect(attempts.map(a=>a.status)).toEqual(['invalid_action','success']);
});
it('keeps fan talking points isolated and uses a compliant fallback after repeated failures',async()=>{
  const {context,config}=setup();context.student.characterId='relay-fan';context.legal=['speak'];
  context.conversation={id:'chat',members:[{id:context.student.id,name:'Relay Fan'}],turn:0,remainingMs:10000};
  const calls=vi.fn().mockResolvedValue({id:'reply',status:'completed',model:'fixture',usage:{total_tokens:10},output:[{type:'function_call',name:'speak',arguments:JSON.stringify({message:'Lunch is fun!',explanation:'reply',targets:[]})}]});
  const result=await new OpenAIProvider('fixture',{responses:{create:calls}} as unknown as OpenAI).decide(context,config,'fan',async()=>{});
  expect(result.source).toBe('fallback');expect(result.action.message).toContain('Relay');
  const prompt=calls.mock.calls[0][0].input[0].content;expect(prompt).toContain('WebRTC');expect(prompt).not.toContain('transactional changes');
});
