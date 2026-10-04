import { CHARACTERS, DEFAULT_APPEARANCE, nextCharacter, personaForCharacter, normalizeCharacters, validateCharacterSpeech } from './characters';
import { scriptedDecision } from './scripted';
import { draw, validateConfig } from './config';
import { distance, navigation, validateWorld, visible, worldFor } from './world';
import { segmentIntersectsRect, stanchionFootprint } from './layout';
import { VERSION, type State, type Student, type Action, type ActionKind, type DecisionContext, type Portion, type Vec2, type Config } from './types';

const names=['Alex','Sam','Jordan','Taylor','Riley','Morgan','Casey','Avery','Jamie','Quinn','Drew','Robin'];
const colors=['#4da3ff','#ff5fa8','#4fe38b','#b58cff','#ff7a59'];
export function createState(runId:string,input:Partial<Config>={}):State {
  const config=validateConfig(input);validateWorld(config);
  return {version:VERSION,runId,config,castCursor:0,status:'running',time:0,speed:1,sequence:0,visitSequence:0,nextAdmission:0,admissionTarget:0,
    students:{},jobs:{},conversations:{},invitations:{},pairs:{},seats:{},events:[],messages:[],waste:[],completed:[],
    metrics:{completedReturns:{trays:0,byFood:Object.fromEntries(config.menu.map(f=>[f.id,{served:0,consumed:0,waste:0,halfOrMore:0}]))},entered:0,exited:0,trays:0,modelDecisions:0,fallbackDecisions:0,tokens:0,byFood:Object.fromEntries(config.menu.map(f=>[f.id,{served:0,consumed:0,waste:0}]))}};
}
function id(s:State,prefix:string){return `${s.runId}:${prefix}:${++s.sequence}`;}
function event(s:State,type:string,studentId:string|null,detail:unknown){s.events.push({id:id(s,'event'),time:s.time,type,studentId,detail});}
function remember(s:State,a:Student,type:string,detail:unknown){a.memory.push({sequence:a.memory.length+1,time:s.time,type,detail});}
function change(s:State,a:Student,phase:Student['phase'],activity:Student['activity']){
  if(a.phase!==phase){a.phase=phase;a.phaseStarted=s.time;a.nonprogress=0;remember(s,a,'phase',{phase});event(s,'phase',a.id,{phase});}
  a.activity=activity;a.activityStarted=s.time;
}
function cancelJob(s:State,a:Student){if(a.jobId)delete s.jobs[a.jobId];a.jobId=null;a.revision++;}
function route(s:State,a:Student,to:Vec2,phase:Student['phase']){
  cancelJob(s,a);change(s,a,phase,'walking');a.path=navigation(s.config).findPath(a.position,to);a.motionRevision++;
}
function walk(a:Student,dt:number,c:Config):boolean{
  // Check persisted routes too: a running database may still hold waypoints
  // planned before the serving barrier was added to navigation.
  const barrier=stanchionFootprint(c.layout.stanchions);
  let previous=a.position;
  for(const point of a.path){
    if(segmentIntersectsRect(previous,point,barrier)){
      a.path=navigation(c).findPath(a.position,a.path[a.path.length-1]);a.motionRevision++;break;
    }
    previous=point;
  }
  let budget=dt/1000*c.walkSpeed*(.9+a.persona.haste*.2);
  while(a.path.length&&budget>0){const p=a.path[0],d=distance(a.position,p);if(d>1e-6)a.heading=Math.atan2(p.x-a.position.x,p.z-a.position.z);
    if(d<=budget){a.position={...p};a.path.shift();budget-=d;}else{a.position={x:a.position.x+(p.x-a.position.x)/d*budget,z:a.position.z+(p.z-a.position.z)/d*budget};budget=0;}}
  return !a.path.length;
}
function spawn(s:State):boolean {
  const center=s.config.layout.entrance.inside;
  const inside=Array.from({length:9},(_,i)=>({x:center.x+(i%3-1)*.7,z:center.z-Math.floor(i/3)*.7})).find(p=>navigation(s.config).isFree(p)&&!Object.values(s.students).some(a=>distance(a.position,p)<.6));
  if(!inside)return false;
  if(s.config.cohortSize&&s.visitSequence>=s.config.cohortSize)return false;
  const character=s.config.cohortSize?((s.visitSequence>0)?CHARACTERS[s.visitSequence-1]:undefined):nextCharacter(s);
  const seq=++s.visitSequence,seed=s.config.seed,studentId=`${s.runId}:student:${seq}`;
  const r=(purpose:string)=>draw(seed,`${seq}:${purpose}`),hunger=r('hunger'),haste=r('haste'),preferences=Object.fromEntries(s.config.menu.map(f=>[f.id,r(`food:${f.preferenceKey??f.id}`)]));
  const a:Student={characterId:character?.id??null,appearance:{...(character?.appearance??DEFAULT_APPEARANCE)},id:studentId,name:character?.name??`${names[Math.floor(r('name')*names.length)]} ${seq}`,color:colors[Math.floor(r('color')*colors.length)],
    phase:'entering',activity:'walking',position:{...inside},heading:Math.PI,path:[],motionRevision:0,phaseStarted:s.time,activityStarted:s.time,activityEnds:0,
    entered:s.time,seated:null,seatId:null,queueId:null,station:0,
    persona:character?personaForCharacter(character,s.config.menu):{hunger,sociability:r('social'),sustainability:r('sustainability'),peerSusceptibility:r('peer'),haste,capacity:Math.min(s.config.maxTrayGrams,Math.round(250+hunger*400)),eatRate:s.config.eatRate[0]+r('rate')*(s.config.eatRate[1]-s.config.eatRate[0]),preferences,description:`A fictional student ${haste>.65?'in a hurry':'with time for lunch'}, ${r('social')>.6?'comfortable approaching others':'more reserved'}, with individual food preferences.`},
    tray:s.config.menu.map(f=>({foodId:f.id,chosen:0,served:0,consumed:0,remaining:0,deposited:false})),memory:[],revision:0,decisionSeq:0,jobId:null,
    decisions:0,tokens:0,fallbacks:0,nonprogress:0,socialAt:s.time+s.config.socialIntervalMs*r('first-social'),cooldownUntil:0,
    conversationId:null,invitationId:null,eating:null,explanation:'Entering for lunch',source:'engine',forcedReason:null};
  for(const f of s.config.menu)a.persona.preferences[f.id]=Math.max(0,Math.min(1,a.persona.preferences[f.id]+(s.config.preferenceShiftByFood[f.preferenceKey??f.id]??0)));
  s.students[a.id]=a;s.metrics.entered++;remember(s,a,'entered',{name:a.name});event(s,'entered',a.id,{name:a.name});return true;
}
function canSocial(a:Student){return !a.forcedReason&&!a.conversationId&&!a.invitationId&&a.nonprogress<3&&['entering','queueing','waiting_for_seat','walking_to_seat','dining'].includes(a.phase);}
function pairKey(a:string,b:string){return [a,b].sort().join('|');}
export function nearby(s:State,a:Student){return Object.values(s.students).filter(b=>b.id!==a.id&&canSocial(b)&&!b.jobId&&s.time>=b.cooldownUntil&&distance(a.position,b.position)<=s.config.proximity&&visible(s.config,a.position,b.position)&&s.time>=(s.pairs[pairKey(a.id,b.id)]??0)).sort((b,c)=>distance(a.position,b.position)-distance(a.position,c.position)).slice(0,3);}
export function legalActions(s:State,a:Student):ActionKind[]{
  if(a.invitationId)return ['respond_to_invitation'];
  if(a.conversationId){const c=s.conversations[a.conversationId];return c?.speaker===a.id&&c.speakingUntil<=s.time?['speak','pass_turn','leave_conversation']:[];}
  if(a.phase==='selecting_food')return ['choose_food'];
  let legal:ActionKind[]=[];
  if(a.phase==='dining'){
    if(a.tray.some(p=>p.remaining>0))legal.push('eat');
    if(a.tray.some(p=>p.consumed>0))legal.push('finish_meal');
  }else if(canSocial(a))legal.push('continue_journey');
  if(canSocial(a)&&s.time>=a.cooldownUntil&&nearby(s,a).length)legal.push('invite_nearby');
  return legal;
}
export function contextFor(s:State,a:Student):DecisionContext {
  const c=a.conversationId?s.conversations[a.conversationId]:null,i=a.invitationId?s.invitations[a.invitationId]:null;
  return JSON.parse(JSON.stringify({version:VERSION,time:s.time,config:{menu:s.config.menu,maxTrayGrams:Math.min(s.config.maxTrayGrams,a.persona.capacity),mealMs:s.config.mealMs,visitMs:s.config.visitMs,maxGroup:s.config.maxGroup},
    student:{characterId:a.characterId,id:a.id,name:a.name,phase:a.phase,activity:a.activity,entered:a.entered,seated:a.seated,persona:a.persona,tray:a.tray,memory:a.memory,tokens:a.tokens,decisions:a.decisions},
    nearby:nearby(s,a).map(b=>({id:b.id,name:b.name,activity:b.activity,distance:distance(a.position,b.position)})),
    conversation:c?{id:c.id,members:c.members.map(id=>({id,name:s.students[id]?.name??id})),turn:c.turn,remainingMs:c.deadline-s.time}:null,
    invitation:i?{id:i.id,from:s.students[i.inviter]?.name??i.inviter,topic:i.topic}:null,legal:legalActions(s,a)}));
}
function enqueue(s:State,a:Student):void {
  if(a.jobId||a.forcedReason)return;
  const context=contextFor(s,a);if(!context.legal.length)return;
  a.activity='thinking';a.activityStarted=s.time;const jobId=`${a.id}:decision:${++a.decisionSeq}`;
  a.jobId=jobId;s.jobs[jobId]={id:jobId,studentId:a.id,revision:a.revision,created:s.time,context};
}
function resume(s:State,a:Student){a.invitationId=null;a.conversationId=null;a.cooldownUntil=s.time+s.config.cooldownMs;a.socialAt=a.cooldownUntil+s.config.socialIntervalMs;
  a.activity=a.path.length?'walking':'waiting';if(a.phase==='dining'){a.activity='idle';enqueue(s,a);}}
function closeConversation(s:State,conversationId:string){const c=s.conversations[conversationId];if(!c)return;delete s.conversations[conversationId];
  for(const member of c.members){const a=s.students[member];if(a){cancelJob(s,a);remember(s,a,'conversation_ended',{conversationId});resume(s,a);}}
  for(const i of Object.values(s.invitations))if(i.group===conversationId)decline(s,i.id,'group ended');event(s,'conversation_ended',null,{conversationId});}
function leave(s:State,a:Student){const c=a.conversationId?s.conversations[a.conversationId]:null;if(!c)return;
  c.members=c.members.filter(x=>x!==a.id);cancelJob(s,a);remember(s,a,'left_conversation',{conversationId:c.id});resume(s,a);
  if(c.members.length<2)closeConversation(s,c.id);else if(c.speaker===a.id){c.speaker=c.members[0];c.turn++;c.speakingUntil=s.time;enqueue(s,s.students[c.speaker]);}}
function decline(s:State,invitationId:string,reason:string){const i=s.invitations[invitationId];if(!i)return;delete s.invitations[i.id];
  const target=s.students[i.invitee],from=s.students[i.inviter];if(target){cancelJob(s,target);remember(s,target,'invitation_ended',{from:from?.name,reason});resume(s,target);}
  if(from){remember(s,from,'invitation_ended',{to:target?.name,reason});if(!i.group){cancelJob(s,from);resume(s,from);}}
  s.pairs[pairKey(i.inviter,i.invitee)]=s.time+s.config.pairCooldownMs;
}
function interruptEating(s:State,a:Student){if(a.eating){remember(s,a,'eating_interrupted',{consumed:a.tray.map(p=>({foodId:p.foodId,grams:p.consumed-a.eating!.base[p.foodId]}))});a.eating=null;}}
function invite(s:State,a:Student,targetId:string,topic:string,group:string|null=null){const target=s.students[targetId];
  if(!target||!nearby(s,a).some(b=>b.id===targetId))throw Error('Student is no longer an eligible nearby candidate');
  if(group){const c=s.conversations[group];if(!c||c.members.length+Object.values(s.invitations).filter(i=>i.group===group).length>=s.config.maxGroup)throw Error('Group full');}
  const invitationId=id(s,'invitation');cancelJob(s,target);interruptEating(s,target);target.activity='invited';target.invitationId=invitationId;
  if(!group){interruptEating(s,a);a.activity='invited';}
  s.invitations[invitationId]={id:invitationId,inviter:a.id,invitee:target.id,group,topic,expires:s.time+s.config.invitationMs};
  remember(s,target,'invitation_received',{invitationId,from:a.name,topic});remember(s,a,'invited',{to:target.name,topic});event(s,'invitation',a.id,{invitationId,targetId,topic});enqueue(s,target);
}
function join(s:State,a:Student,invitationId:string){const i=s.invitations[invitationId];if(!i||i.invitee!==a.id||s.time>=i.expires)throw Error('Invitation expired');
  const from=s.students[i.inviter];if(!from||distance(a.position,from.position)>s.config.proximity||!visible(s.config,a.position,from.position))throw Error('Invitation out of range');
  let c=i.group?s.conversations[i.group]:null;
  if(i.group&&!c)throw Error('Conversation ended');
  if(!c){const queue=a.phase==='queueing'||from.phase==='queueing';c={id:id(s,'conversation'),members:[from.id],speaker:from.id,turn:1,started:s.time,deadline:s.time+(queue?s.config.queueConversationMs:s.config.conversationMs),speakingUntil:s.time,utterances:0,passes:0,queue};s.conversations[c.id]=c;cancelJob(s,from);from.conversationId=c.id;from.activity='conversing';remember(s,from,'conversation_started',{conversationId:c.id,topic:i.topic});}
  if(c.members.length>=s.config.maxGroup)throw Error('Conversation full');c.members.push(a.id);a.conversationId=c.id;a.invitationId=null;a.activity='conversing';delete s.invitations[i.id];
  remember(s,a,'conversation_joined',{conversationId:c.id,topic:i.topic,members:c.members.map(id=>s.students[id].name)});s.pairs[pairKey(a.id,from.id)]=s.time+s.config.pairCooldownMs;
  event(s,'joined',a.id,{conversationId:c.id});if(c.speakingUntil<=s.time)enqueue(s,s.students[c.speaker]);
}
function portionsFor(a:Student,parts:Portion[]|undefined,c:Config,choosing:boolean){
  if(!Array.isArray(parts)||!parts.length||parts.length>c.menu.length)throw Error('Provide legal portions');
  const seen=new Set<string>();let total=0;
  for(const p of parts){const f=c.menu.find(f=>f.id===p.foodId),item=a.tray.find(x=>x.foodId===p.foodId);if(!f||!item||seen.has(p.foodId)||!Number.isSafeInteger(p.grams)||p.grams<0||p.grams>(choosing?f.maxGrams:Math.min(item.remaining,100)))throw Error('Invalid food quantity');seen.add(p.foodId);total+=p.grams;}
  if(total<=0||total>(choosing?Math.min(c.maxTrayGrams,a.persona.capacity):150)||choosing&&seen.size!==c.menu.length)throw Error('Invalid total or incomplete menu');
}
function startEating(s:State,a:Student,parts:Portion[]){interruptEating(s,a);a.eating={started:s.time,ends:s.time+Math.max(3000,parts.reduce((n,p)=>n+p.grams,0)/a.persona.eatRate*1000),portions:parts,base:Object.fromEntries(a.tray.map(p=>[p.foodId,p.consumed]))};a.activity='eating';a.activityStarted=s.time;a.activityEnds=a.eating.ends;a.nonprogress=0;}
function startReturn(s:State,a:Student){
  if(a.conversationId)leave(s,a);if(a.invitationId)decline(s,a.invitationId,'meal finished');
  for(const i of Object.values(s.invitations))if(i.inviter===a.id)decline(s,i.id,'meal finished');
  interruptEating(s,a);a.queueId=null;if(a.seatId)delete s.seats[a.seatId];a.station=0;
  route(s,a,worldFor(s.config).bins[0],'walking_to_return');
}
export function forceComplete(s:State,a:Student,reason:string){if(a.forcedReason)return;
  if(a.conversationId)leave(s,a);if(a.invitationId)decline(s,a.invitationId,reason);for(const i of Object.values(s.invitations))if(i.inviter===a.id)decline(s,i.id,reason);
  cancelJob(s,a);interruptEating(s,a);a.forcedReason=reason;a.explanation=reason;a.source='forced';remember(s,a,'forced_completion',{reason});event(s,'forced_completion',a.id,{reason});
  if(!a.tray.some(p=>p.served>0)){const parts=fallback(contextFor(s,a),'choose_food').portions!;for(const p of parts){const item=a.tray.find(t=>t.foodId===p.foodId)!;item.chosen=item.served=item.remaining=p.grams;}remember(s,a,'emergency_serving',{portions:parts});}
  if(!a.tray.some(p=>p.consumed>0)){const p=a.tray.find(p=>p.remaining>0)!;change(s,a,'dining','eating');startEating(s,a,[{foodId:p.foodId,grams:Math.min(20,p.remaining)}]);}else startReturn(s,a);
}
export function applyDecision(s:State,jobId:string,action:Action,source='model'):void {
  const job=s.jobs[jobId],a=job?s.students[job.studentId]:null;
  if(!job||!a||a.jobId!==jobId||a.revision!==job.revision)throw Error('Stale decision');
  if(s.status!=='running'&&s.status!=='draining')throw Error('World is paused');
  if(!legalActions(s,a).includes(action.kind))throw Error('Action is not legal now');
  if(typeof action.explanation!=='string'||!action.explanation.trim()||action.explanation.length>400)throw Error('Short public explanation required');
  if(action.kind==='choose_food'||action.kind==='eat')portionsFor(a,action.portions,s.config,action.kind==='choose_food');
  if(action.kind==='invite_nearby'&&(!action.targets||action.targets.length!==1||!nearby(s,a).some(b=>b.id===action.targets![0])))throw Error('Choose one eligible nearby student');
  if(action.kind==='respond_to_invitation'&&(action.invitationId!==a.invitationId||typeof action.join!=='boolean'))throw Error('Invalid invitation response');
  if(action.kind==='speak'&&(typeof action.message!=='string'||!action.message.trim()||action.message.length>240))throw Error('Speech must be 1–240 characters');
  if(action.kind==='speak')validateCharacterSpeech(a.characterId,action.message!);
  if(action.kind==='speak'&&(action.targets?.length??0)>1)throw Error('Invite at most one student per turn');
  if(action.kind==='speak'&&action.targets?.length){const c=s.conversations[a.conversationId!];if(c.members.length+Object.values(s.invitations).filter(i=>i.group===c.id).length>=s.config.maxGroup||!nearby(s,a).some(b=>b.id===action.targets![0]))throw Error('Invite target is not eligible');}
  delete s.jobs[jobId];a.jobId=null;a.decisions++;a.explanation=action.explanation;a.source=source;
  if(source==='model')s.metrics.modelDecisions++;else {s.metrics.fallbackDecisions++;a.fallbacks++;}
  remember(s,a,'decision',{action,source});event(s,'decision',a.id,{jobId,action,source});
  switch(action.kind){
    case 'choose_food': for(const p of action.portions!){const t=a.tray.find(t=>t.foodId===p.foodId)!;t.chosen=p.grams;}a.station=0;a.path=[];change(s,a,'collecting_food','waiting');break;
    case 'eat':startEating(s,a,action.portions!);break;
    case 'finish_meal':startReturn(s,a);break;
    case 'continue_journey':a.nonprogress++;a.activity=a.path.length?'walking':'waiting';a.socialAt=s.time+s.config.socialIntervalMs;break;
    case 'invite_nearby':a.nonprogress++;invite(s,a,action.targets![0],(action.topic??'Lunch').slice(0,120));break;
    case 'respond_to_invitation':if(action.join)join(s,a,action.invitationId!);else decline(s,action.invitationId!,'declined');break;
    case 'leave_conversation':a.nonprogress++;leave(s,a);break;
    case 'pass_turn':{const c=s.conversations[a.conversationId!];c.passes++;c.speakingUntil=s.time+500;a.activity='conversing';if(c.passes>=c.members.length)closeConversation(s,c.id);break;}
    case 'speak':{const c=s.conversations[a.conversationId!];const message={id:id(s,'message'),conversationId:c.id,speaker:a.id,speakerName:a.name,recipients:[...c.members],text:action.message!,started:s.time,ends:s.time+Math.max(2000,Math.min(6000,action.message!.length*45))};
      s.messages.push(message);for(const member of c.members)remember(s,s.students[member],member===a.id?'said':'heard',{speaker:a.name,text:message.text,conversationId:c.id});c.utterances++;c.passes=0;c.speakingUntil=message.ends;a.activity='conversing';if(action.targets?.length)invite(s,a,action.targets[0],'Join our lunch conversation',c.id);break;}
  }
  if(s.students[a.id]&&!a.forcedReason&&(a.decisions>=s.config.maxDecisions||a.tokens>=s.config.tokenLimit))forceComplete(s,a,'visit decision/token limit');
}
export function fallback(context:DecisionContext,forcedKind?:ActionKind):Action {
  if(!forcedKind)return scriptedDecision(context,{allowInvitations:false});
  const a=context.student,k=forcedKind??(context.legal.includes('respond_to_invitation')?'respond_to_invitation':context.legal.includes('choose_food')?'choose_food':context.legal.includes('leave_conversation')?'leave_conversation':context.legal.includes('continue_journey')?'continue_journey':context.legal.includes('finish_meal')&&a.tray.reduce((n,p)=>n+p.consumed,0)>=a.persona.capacity*.7?'finish_meal':'eat');
  const result:Action={kind:k,explanation:'Deterministic fallback: continuing a legal lunch trajectory.'};
  if(k==='choose_food'){let left=Math.min(context.config.maxTrayGrams,Math.round(a.persona.capacity*.85));result.portions=context.config.menu.map(f=>({foodId:f.id,grams:0}));const foods=[...context.config.menu].sort((b,c)=>(a.persona.preferences[c.id]??.5)-(a.persona.preferences[b.id]??.5));for(const f of foods){const amount=Math.min(f.maxGrams,left);result.portions.find(p=>p.foodId===f.id)!.grams=amount;left-=amount;}}
  if(k==='eat'){const p=a.tray.find(p=>p.remaining>0);if(!p) return {kind:'finish_meal',explanation:result.explanation};result.portions=[{foodId:p.foodId,grams:Math.min(60,p.remaining)}];}
  if(k==='respond_to_invitation'){result.invitationId=context.invitation!.id;result.join=false;}
  return result;
}
function visitOrdinal(id:string){return id.split(':').slice(-1)[0]!;}
function seat(s:State,a:Student){const world=worldFor(s.config),free=world.seats.filter(x=>!s.seats[x.id]);if(!free.length){change(s,a,'waiting_for_seat','waiting');if(!a.path.length){const p=world.holding[Number(a.id.split(':').slice(-1)[0])%world.holding.length];route(s,a,p,'waiting_for_seat');}return;}
  const picked=free[Math.floor(draw(s.config.seed,`${visitOrdinal(a.id)}:seat`)*free.length)];s.seats[picked.id]=a.id;a.seatId=picked.id;a.queueId=null;route(s,a,picked,'walking_to_seat');}
function finishVisit(s:State,a:Student){cancelJob(s,a);if(a.seatId)delete s.seats[a.seatId];
  remember(s,a,'exited',{});const w=worldFor(s.config),seat=w.seats.find(p=>p.id===a.seatId);
  s.completed.push({id:a.id,entered:a.entered,exited:s.time,student:JSON.parse(JSON.stringify(a)),waste:a.tray.filter(p=>p.served>0).map(p=>({id:`${a.id}:${p.foodId}`,studentId:a.id,foodId:p.foodId,served:p.served,consumed:p.consumed,grams:p.remaining,time:s.time,seat:seat?{x:seat.x,z:seat.z}:null,bin:w.bins.find(b=>b.foodId===p.foodId)!})),reason:a.forcedReason??'normal'});
  delete s.students[a.id];s.metrics.exited++;event(s,'exited',a.id,{});
}
function foodQueue(s:State){return Object.values(s.students).filter(a=>a.phase==='queueing'||a.phase==='selecting_food'||a.phase==='collecting_food'&&a.station===0).sort((a,b)=>a.entered-b.entered||a.id.localeCompare(b.id));}
function updateStudent(s:State,a:Student,dt:number){
  if(!a.forcedReason&&!['walking_to_return','depositing','exiting'].includes(a.phase)&&(s.time-a.entered>=s.config.visitMs||a.seated!==null&&s.time-a.seated>=s.config.mealMs||a.tokens>=s.config.tokenLimit))forceComplete(s,a,'visit/meal/token deadline');
  if(a.jobId||a.invitationId||a.conversationId||a.activity==='invited')return;
  const w=worldFor(s.config);
  if(canSocial(a)&&!a.eating&&s.time>=a.socialAt&&s.time>=a.cooldownUntil){a.socialAt=s.time+s.config.socialIntervalMs*(.7+draw(s.config.seed,`${visitOrdinal(a.id)}:social:${Math.floor(s.time/s.config.socialIntervalMs)}`)*.6);if(nearby(s,a).length&&draw(s.config.seed,`${visitOrdinal(a.id)}:opportunity:${a.decisionSeq}:${a.socialAt}`)<s.config.socialProbability*(.3+a.persona.sociability*.7)){enqueue(s,a);if(a.jobId)return;}}
  if(a.activity==='walking'&&!walk(a,dt,s.config))return;
  switch(a.phase){
    case 'entering':{const slot=foodQueue(s).length;if(slot>=w.queue.length){a.activity='waiting';return;}a.queueId=slot;route(s,a,w.queue[slot],'queueing');break;}
    case 'queueing':{
      // Choosing portions still occupies the front slot. Keep it reserved
      // through the first station, including time spent waiting to approach it.
      const line=foodQueue(s),index=line.indexOf(a);
      // Old checkpoints can contain an overflow visitor. Keep their FIFO place
      // until a physical slot opens rather than indexing outside the layout.
      if(index>=w.queue.length){a.queueId=null;a.activity='waiting';return;}
      const target=w.queue[Math.max(0,index)];a.queueId=index;
      if(distance(a.position,target)>.05){route(s,a,target,'queueing');return;}
      a.activity='waiting';if(line[0]?.id===a.id){change(s,a,'selecting_food','thinking');enqueue(s,a);}break;
    }
    case 'selecting_food':enqueue(s,a);break;
    case 'collecting_food':{
      if(a.activity==='waiting'){
        const target=w.stations[a.station];
        const occupied=Object.values(s.students).some(b=>b.id!==a.id&&b.phase==='collecting_food'&&(distance(b.position,target)<.65||b.station===a.station&&['walking','collecting'].includes(b.activity)));
        if(!occupied)route(s,a,target,'collecting_food');
      }else if(a.activity==='walking'){a.activity='collecting';a.activityStarted=s.time;a.activityEnds=s.time+s.config.serviceMs;}
      else if(s.time>=a.activityEnds){const t=a.tray[a.station];t.served=t.remaining=t.chosen;remember(s,a,'collected',{foodId:t.foodId,grams:t.served});a.station++;if(a.station<w.stations.length){a.activity='waiting';a.path=[];}else{a.queueId=null;seat(s,a);}}
      break;
    }
    case 'waiting_for_seat':seat(s,a);break;
    case 'walking_to_seat':{const p=w.seats.find(p=>p.id===a.seatId)!;a.heading=p.heading;a.seated=s.time;change(s,a,'dining','idle');enqueue(s,a);break;}
    case 'dining':if(a.eating){const eat=a.eating,f=Math.min(1,(s.time-eat.started)/(eat.ends-eat.started));for(const p of eat.portions){const t=a.tray.find(t=>t.foodId===p.foodId)!;t.consumed=eat.base[p.foodId]+Math.floor(p.grams*f);t.remaining=t.served-t.consumed;}
      if(f>=1){remember(s,a,'ate',{portions:eat.portions});a.eating=null;if(a.forcedReason||a.tray.every(p=>p.remaining===0))startReturn(s,a);else enqueue(s,a);}}
      else if(a.forcedReason)startReturn(s,a);else enqueue(s,a);break;
    case 'walking_to_return':a.activity='depositing';a.activityStarted=s.time;a.activityEnds=s.time+1500;change(s,a,'depositing','depositing');break;
    case 'depositing':if(s.time>=a.activityEnds){const t=a.tray[a.station];if(t.served>0&&!t.deposited){const seat=w.seats.find(x=>x.id===a.seatId);s.waste.push({id:`${a.id}:${t.foodId}`,studentId:a.id,foodId:t.foodId,served:t.served,consumed:t.consumed,grams:t.remaining,time:s.time,seat:seat?{x:seat.x,z:seat.z}:null,bin:w.bins[a.station]});const m=s.metrics.byFood[t.foodId];m.served+=t.served;m.consumed+=t.consumed;m.waste+=t.remaining;remember(s,a,'deposited',{foodId:t.foodId,grams:t.remaining});}t.deposited=true;a.station++;
      if(a.station<w.bins.length)route(s,a,w.bins[a.station],'walking_to_return');else{s.metrics.trays++;
        const returns=s.metrics.completedReturns!;returns.trays++;
        for(const item of a.tray){const m=returns.byFood[item.foodId];m.served+=item.served;m.consumed+=item.consumed;m.waste+=item.remaining;m.halfOrMore+=Number(item.remaining>=s.config.menu.find(f=>f.id===item.foodId)!.maxGrams*.5);}
        route(s,a,s.config.layout.entrance.inside,'exiting');}}break;
    case 'exiting':finishVisit(s,a);break;
  }
}
export function advance(s:State,milliseconds:number):void{
  normalizeState(s);
  if(s.status!=='running'&&s.status!=='draining')return;
  if(!Number.isFinite(milliseconds)||milliseconds<0)throw Error('Invalid delta');
  const end=s.time+milliseconds;
  while(s.time<end){const dt=Math.min(50,end-s.time);s.time+=dt;
    for(const i of Object.values(s.invitations))if(s.time>=i.expires)decline(s,i.id,'expired');
    for(const c of Object.values(s.conversations)){
      if(s.time>=c.deadline||c.utterances>=s.config.maxUtterances&&s.time>=c.speakingUntil){closeConversation(s,c.id);continue;}
      if(c.speakingUntil>s.time)continue;
      const a=s.students[c.speaker];if(a?.jobId)continue;
      if(c.utterances||c.passes){const index=c.members.indexOf(c.speaker);c.speaker=c.members[(index+1)%c.members.length];c.turn++;c.speakingUntil=s.time;}
      enqueue(s,s.students[c.speaker]);
    }
    for(const a of Object.values(s.students))if(s.students[a.id])updateStudent(s,a,dt);
    if(s.status==='running'){
      if(s.admissionTarget<s.config.population&&s.time>=s.nextAdmission){s.admissionTarget++;s.nextAdmission=s.time+s.config.arrivalMs*(.7+draw(s.config.seed,`arrival:${s.admissionTarget}`)*.6);}
      const desired=Math.min(s.config.population,s.admissionTarget);while(Object.keys(s.students).length<desired){if(!spawn(s))break;}
    }
    if(s.config.cohortSize&&s.metrics.entered>=s.config.cohortSize&&s.status==='running')s.status='draining';
    if(s.status==='draining'&&!Object.keys(s.students).length)s.status='stopped';
    for(const [key,expiry]of Object.entries(s.pairs))if(expiry<s.time)delete s.pairs[key];
  }
}
export function addUsage(s:State,studentId:string,tokens:number){if(!Number.isSafeInteger(tokens)||tokens<0)throw Error('Invalid usage');const a=s.students[studentId];if(a)a.tokens+=tokens;s.metrics.tokens+=tokens;}
export function assertInvariants(s:State):void{
  if(Object.keys(s.students).length!==s.metrics.entered-s.metrics.exited)throw Error('Population accounting mismatch');
  for(const a of Object.values(s.students)){for(const p of a.tray)if(!Number.isSafeInteger(p.consumed)||p.consumed<0||p.remaining<0||p.served!==p.consumed+p.remaining)throw Error('Mass not conserved');if(a.conversationId&&(a.eating||a.activity==='walking'))throw Error('Conversation movement/eating');if(a.jobId&&!s.jobs[a.jobId])throw Error('Lost job');}
  for(const [seat,student]of Object.entries(s.seats))if(s.students[student]?.seatId!==seat)throw Error('Leaked seat');
  const characterIds=Object.values(s.students).map(a=>a.characterId).filter(Boolean);
  if(new Set(characterIds).size!==characterIds.length)throw Error('Duplicate active special character');
  const members=new Set<string>();for(const c of Object.values(s.conversations)){if(c.members.length<2||c.members.length>s.config.maxGroup)throw Error('Invalid group');for(const id of c.members){if(members.has(id)||s.students[id]?.conversationId!==c.id)throw Error('Double conversation');members.add(id);}}
}

/** Migration-safe checkpoint defaults. Old partial deposits never enter return totals. */
export function normalizeState(s:State):State {
  normalizeCharacters(s);s.config.cohortSize??=0;s.config.preferenceShiftByFood??={};
  if(!s.metrics.completedReturns||s.metrics.completedReturns.trays!==s.metrics.trays){
    const byFood=Object.fromEntries(s.config.menu.map(f=>[f.id,{...s.metrics.byFood[f.id],halfOrMore:0}]));
    // Historic completed visits may already be archived/pruned. Aggregate totals
    // include them; subtract only deposits on still-incomplete returns.
    for(const a of Object.values(s.students))if(!a.tray.every(t=>t.deposited))for(const t of a.tray)if(t.deposited&&t.served>0){const m=byFood[t.foodId];m.served-=t.served;m.consumed-=t.consumed;m.waste-=t.remaining;}
    s.metrics.completedReturns={trays:s.metrics.trays,byFood};
  }
  return s;
}
