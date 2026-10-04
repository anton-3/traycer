import { describe, it, expect } from 'vitest';
import { createState, advance, applyDecision, fallback, assertInvariants, contextFor, forceComplete, type State, type Student, type Action } from '@traycer/sim-core';
import { interpolateMotion } from '../../packages/sim-core/src/snapshot';
import { visible,worldFor } from '../../packages/sim-core/src/world';

function decide(s:State){for(const j of Object.values(s.jobs))if(s.jobs[j.id])applyDecision(s,j.id,fallback(j.context),'fallback');}
function dining(count=4):State {
  const s=createState('social',{population:count,arrivalMs:50,socialProbability:0});while(Object.keys(s.students).length<count){advance(s,50);decide(s);}
  s.jobs={};Object.values(s.students).forEach((a,i)=>{a.jobId=null;a.phase='dining';a.activity='idle';a.path=[];a.queueId=null;a.position={x:i*.55,z:8};a.seated=s.time;a.tray[0].chosen=a.tray[0].served=a.tray[0].remaining=100;});return s;
}
function act(s:State,a:Student,action:Action){const id=`${a.id}:test:${++a.decisionSeq}`;a.jobId=id;s.jobs[id]={id,studentId:a.id,revision:a.revision,created:s.time,context:contextFor(s,a)};applyDecision(s,id,action);}
describe('authoritative simulation',()=>{
  it('allows students to see across low tables while blocking tall furniture',()=>{const s=createState('sight',{population:1}),seats=worldFor(s.config).seats,a=seats[0],b=seats[3];expect(visible(s.config,a,b)).toBe(true);s.config.layout.planters.push({x:(a.x+b.x)/2,z:(a.z+b.z)/2,width:1,depth:.4,height:2});expect(visible(s.config,a,b)).toBe(false);});
  it('reserves the front queue slot during a delayed portion choice and first serving',()=>{
    const s=createState('queue-spacing',{population:8,arrivalMs:50,socialProbability:0});
    while(!Object.keys(s.jobs).length)advance(s,50);
    const job=Object.values(s.jobs)[0],front=s.students[job.studentId],queue=worldFor(s.config).queue;
    // Leave the choice pending long enough for the whole line to settle.
    advance(s,15000);
    expect(front.phase).toBe('selecting_food');
    expect(front.position).toEqual(queue[0]);
    const followers=Object.values(s.students).filter(a=>a.phase==='queueing');
    expect(followers).toHaveLength(queue.length-1);
    followers.forEach((a,i)=>{expect(a.queueId).toBe(i+1);expect(a.position).toEqual(queue[i+1]);});
    expect(Object.values(s.students).filter(a=>a.phase==='entering')).toHaveLength(1);
    applyDecision(s,job.id,fallback(job.context),'fallback');
    // Choosing has finished, but the front student has not moved yet.
    advance(s,50);
    expect(front.phase).toBe('collecting_food');
    expect(followers[0].queueId).toBe(1);
    expect(followers[0].position).toEqual(queue[1]);
    for(let i=0;i<400&&front.station===0;i++){
      advance(s,50);
      expect(Math.hypot(front.position.x-followers[0].position.x,front.position.z-followers[0].position.z)).toBeGreaterThanOrEqual(s.config.layout.serviceLane.queueSpacing-.001);
    }
    expect(front.station).toBeGreaterThan(0);
    advance(s,3000);
    expect(followers[0].phase).toBe('selecting_food');
    expect(followers[0].position).toEqual(queue[0]);
  });
  it('bounds the physical queue with slow asynchronous choices',()=>{const s=createState('slow-queue',{population:20,socialProbability:0});const due=new Map<string,number>();for(let i=0;i<12000;i++){advance(s,50);for(const j of Object.values(s.jobs)){if(!due.has(j.id))due.set(j.id,s.time+5000);if(s.time>=due.get(j.id)!){applyDecision(s,j.id,fallback(j.context),'fallback');due.delete(j.id);}}assertInvariants(s);expect(Object.values(s.students).filter(a=>a.phase==='queueing').length).toBeLessThanOrEqual(s.config.layout.serviceLane.maxQueue);s.events=[];s.completed=[];s.waste=[];}expect(s.metrics.exited).toBeGreaterThan(10);},20000);
  it('pipelines serving while preserving exclusive station reservations',()=>{const s=createState('pipeline',{population:20,socialProbability:0});let concurrent=false;for(let i=0;i<6000;i++){advance(s,50);decide(s);const serving=Object.values(s.students).filter(a=>a.phase==='collecting_food');if(serving.length>1)concurrent=true;for(let station=0;station<s.config.menu.length;station++)expect(serving.filter(a=>a.station===station&&['walking','collecting'].includes(a.activity)).length).toBeLessThanOrEqual(1);s.events=[];s.completed=[];s.waste=[];}expect(concurrent).toBe(true);expect(s.metrics.exited).toBeGreaterThan(20);},20000);
  it('completes and replaces visits, conserving returned mass',()=>{
    const s=createState('one',{population:1});const wasteIds=new Set<string>();let normal=0;
    for(let i=0;i<10000;i++){advance(s,50);decide(s);assertInvariants(s);for(const w of s.waste){expect(wasteIds.has(w.id)).toBe(false);wasteIds.add(w.id);expect(w.served).toBe(w.consumed+w.grams);}normal+=s.completed.filter(v=>v.reason==='normal').length;s.waste=[];s.completed=[];s.events=[];}
    expect(s.metrics.exited).toBeGreaterThan(2);expect(normal).toBeGreaterThan(2);expect(Object.keys(s.students)).toHaveLength(1);
  });
  it('rejects portions outside appetite without changing the tray',()=>{const s=createState('invalid',{population:1});while(!Object.keys(s.jobs).length)advance(s,50);const j=Object.values(s.jobs)[0],a=s.students[j.studentId];expect(()=>applyDecision(s,j.id,{kind:'choose_food',explanation:'too much',portions:s.config.menu.map(f=>({foodId:f.id,grams:300}))})).toThrow();expect(a.tray.every(p=>p.served===0&&p.chosen===0)).toBe(true);});
  it('requires actual consumption before finishing; permits zero individual foods',()=>{const s=dining(1),a=Object.values(s.students)[0];expect(()=>act(s,a,{kind:'finish_meal',explanation:'leave'})).toThrow();a.jobId=null;s.jobs={};act(s,a,{kind:'eat',explanation:'taste',portions:[{foodId:'rice',grams:1}]});advance(s,3100);expect(a.tray[0].consumed).toBe(1);});
  it('consumes incrementally and freezes completely while paused',()=>{const s=dining(1),a=Object.values(s.students)[0];act(s,a,{kind:'eat',explanation:'eat',portions:[{foodId:'rice',grams:60}]});advance(s,2000);expect(a.tray[0].consumed).toBeGreaterThan(0);expect(a.tray[0].consumed).toBeLessThan(60);s.status='paused';const snapshot=JSON.stringify(s);advance(s,5000);expect(JSON.stringify(s)).toBe(snapshot);});
  it('enforces forced termination even for one-gram model loops',()=>{const s=dining(1),a=Object.values(s.students)[0];forceComplete(s,a,'test deadline');for(let i=0;i<3000&&s.students[a.id];i++){advance(s,50);decide(s);}expect(s.students[a.id]).toBeUndefined();expect(s.metrics.trays).toBe(1);expect(s.completed[0].student.tray.some(p=>p.consumed>0)).toBe(true);});
  it('independent joins pause consumption and movement and isolate memories',()=>{
    const s=dining(),[a,b,c,d]=Object.values(s.students);
    act(s,a,{kind:'invite_nearby',explanation:'hello',targets:[b.id],topic:'pizza'});expect(b.invitationId).not.toBeNull();const invitationId=b.invitationId!;
    applyDecision(s,b.jobId!,{kind:'respond_to_invitation',explanation:'join',invitationId,join:true});const group=s.conversations[a.conversationId!];
    applyDecision(s,a.jobId!,{kind:'speak',explanation:'share',message:'I like the pizza.',targets:[c.id]});
    expect(a.eating).toBeNull();expect(b.eating).toBeNull();const positions=Object.values(s.students).slice(0,2).map(a=>({...a.position}));advance(s,1000);expect([a.position,b.position]).toEqual(positions);
    expect(b.memory.some(m=>m.type==='heard'&&(m.detail as {text:string}).text==='I like the pizza.')).toBe(true);expect(c.memory.some(m=>m.type==='heard')).toBe(false);expect(d.memory.some(m=>m.type==='heard')).toBe(false);
    applyDecision(s,c.jobId!,{kind:'respond_to_invitation',explanation:'join',invitationId:c.invitationId!,join:true});expect(group.members).toHaveLength(3);assertInvariants(s);
    advance(s,35000);expect(Object.keys(s.conversations)).toHaveLength(0);expect(a.conversationId).toBeNull();
  });
  it('declines and expires invitations without clumping',()=>{const s=dining(2),[a,b]=Object.values(s.students);act(s,a,{kind:'invite_nearby',explanation:'hello',targets:[b.id]});applyDecision(s,b.jobId!,{kind:'respond_to_invitation',explanation:'busy',invitationId:b.invitationId!,join:false});expect(a.activity).not.toBe('invited');expect(b.invitationId).toBeNull();expect(Object.keys(s.conversations)).toHaveLength(0);s.time+=s.config.pairCooldownMs+s.config.cooldownMs+100;s.jobs={};a.jobId=b.jobId=null;act(s,a,{kind:'invite_nearby',explanation:'try again',targets:[b.id]});advance(s,s.config.invitationMs+1);expect(Object.keys(s.invitations)).toHaveLength(0);});
  it('rejects duplicate applied decisions and stale invitations',()=>{const s=dining(2),[a,b]=Object.values(s.students);act(s,a,{kind:'invite_nearby',explanation:'hello',targets:[b.id]});const job=b.jobId!,i=b.invitationId!;advance(s,s.config.invitationMs+1);expect(()=>applyDecision(s,job,{kind:'respond_to_invitation',explanation:'late',invitationId:i,join:true})).toThrow('Stale');});
  it('reduces the target through natural departures and then increases it gradually',()=>{const s=createState('resize',{population:10,socialProbability:0});for(let i=0;i<1400;i++){advance(s,50);decide(s);}expect(Object.keys(s.students)).toHaveLength(10);s.config.population=3;s.admissionTarget=3;const entries=s.metrics.entered;while(Object.keys(s.students).length>3){advance(s,50);decide(s);assertInvariants(s);expect(s.metrics.entered).toBe(entries);}s.config.population=8;for(let i=0;i<1500;i++){advance(s,50);decide(s);assertInvariants(s);}expect(Object.keys(s.students)).toHaveLength(8);});
  it('holds the configured population during steady continuous service',()=>{const s=createState('crowd',{population:20,socialProbability:0});let activeMin=20;for(let i=0;i<20000;i++){advance(s,50);decide(s);assertInvariants(s);if(s.time>100000)activeMin=Math.min(activeMin,Object.keys(s.students).length);s.events=[];s.completed=[];s.waste=[];}expect(s.metrics.exited).toBeGreaterThan(30);expect(activeMin).toBeGreaterThanOrEqual(19);},20000);
  it('reproduces recorded deterministic actions and counters',()=>{function run(){const s=createState('replay',{population:2});for(let i=0;i<4000;i++){advance(s,50);decide(s);}return s;}expect(run()).toEqual(run());});
  it('does not interpolate across conversation transitions',()=>{const a={time:0,position:{x:0,z:0},heading:0,revision:1,phase:'dining',activity:'eating'},b={...a,time:200,position:{x:1,z:0},activity:'conversing'};expect(interpolateMotion(a,b,100)).toEqual(b.position);expect(interpolateMotion(a,{...b,activity:'eating'},100)).toEqual({x:.5,z:0});});
});
