import type { Action, DecisionContext } from './types';
import { characterFor } from './characters';
import { draw } from './config';

/** Only personally heard, recognizable scripted opinions influence this policy. */
export function effectivePreference(context:DecisionContext,foodId:string):number {
  const a=context.student,food=context.config.menu.find(f=>f.id===foodId);
  let preference=a.persona.preferences[foodId]??.6;
  for(const memory of a.memory){
    if(memory.type!=='heard'||!food)continue;
    const text=(memory.detail as {text?:string})?.text?.toLowerCase()??'';
    const name=food.name.toLowerCase();
    if(text.includes(`i like the ${name}`))preference+=(1-preference)*a.persona.peerSusceptibility*.5;
    else if(text.includes(`i dislike the ${name}`))preference*=1-a.persona.peerSusceptibility*.5;
  }
  return Math.max(0,Math.min(1,preference));
}
export function scriptedSpeech(context:DecisionContext):string {
  const a=context.student,c=characterFor(a.characterId),said=a.memory.filter(m=>m.type==='said').length;
  if(c?.talkingPoints?.length)return c.talkingPoints[said%c.talkingPoints.length].text;
  const ordered=[...context.config.menu].sort((x,y)=>effectivePreference(context,y.id)-effectivePreference(context,x.id));
  const food=(c?.id==='picky-pam'?ordered[ordered.length-1]:ordered[0])?.name.toLowerCase()??'lunch';
  if(c)return c.dialogue[said%c.dialogue.length].replace('{food}',food);
  const lines=[`I like the ${food}; it makes a good lunch.`,`How is everyone's day going?`,`I am enjoying lunch with this crew.`];
  return lines[said%lines.length];
}

/** Shared deterministic decisions for offline runs and model/worker failures. */
export function scriptedDecision(context:DecisionContext,options:{allowInvitations?:boolean}={}):Action {
  const a=context.student,p=a.persona,legal=context.legal;
  const action=(kind:Action['kind'],explanation:string,extra:Partial<Action>={}):Action=>({kind,explanation,...extra});
  const r=(key:string)=>draw(0,`${a.id.split(':').slice(-1)[0]}:${a.decisions}:${key}`);
  const hurry=context.time-a.entered>context.config.visitMs*.8||p.haste>.85;
  if(legal.includes('respond_to_invitation'))return action('respond_to_invitation','Considering company and time for lunch.',{invitationId:context.invitation!.id,join:!hurry&&r('join')<p.sociability});
  if(legal.includes('speak')){
    if(legal.includes('leave_conversation')&&(hurry||(context.conversation?.turn??0)>=6))return action('leave_conversation','Returning to lunch before time runs out.');
    return action('speak','Sharing a thought consistent with my personality.',{message:scriptedSpeech(context),targets:[]});
  }
  if(legal.includes('choose_food')){
    let budget=Math.min(context.config.maxTrayGrams,Math.round(p.capacity*(.4+.5*p.hunger)*(1+.3*(1-p.sustainability))));
    const sorted=[...context.config.menu].sort((x,y)=>effectivePreference(context,y.id)-effectivePreference(context,x.id));
    const accepted=sorted.filter(f=>effectivePreference(context,f.id)>=.3);
    if(!accepted.length)accepted.push(sorted[0]);
    const weight=accepted.reduce((n,f)=>n+effectivePreference(context,f.id)**2,0)||1;
    const portions=context.config.menu.map(f=>({foodId:f.id,grams:0}));
    const target=budget;
    for(const food of accepted){const grams=Math.min(food.maxGrams,budget,Math.floor(target*effectivePreference(context,food.id)**2/weight));portions.find(p=>p.foodId===food.id)!.grams=grams;budget-=grams;}
    for(const food of accepted){const part=portions.find(p=>p.foodId===food.id)!;const extra=Math.min(budget,food.maxGrams-part.grams);part.grams+=extra;budget-=extra;}
    return action('choose_food','Choosing portions for my hunger, appetite, food preferences, and waste concerns.',{portions});
  }
  if(options.allowInvitations!==false&&legal.includes('invite_nearby')&&!hurry&&r('invite')<p.sociability*.65){
    return action('invite_nearby','Taking a moment to meet a nearby student.',{targets:[context.nearby[0].id],topic:characterFor(a.characterId)?.name??'Lunch'});
  }
  if(legal.includes('continue_journey'))return action('continue_journey','Continuing lunch rather than stopping to chat.');
  const consumed=a.tray.reduce((n,f)=>n+f.consumed,0),appetite=p.capacity*(.4+.5*p.hunger);
  const remaining=[...a.tray].filter(f=>f.remaining>0).sort((x,y)=>effectivePreference(context,y.foodId)-effectivePreference(context,x.foodId));
  if(legal.includes('finish_meal')&&(hurry||consumed>=appetite||!remaining.length||effectivePreference(context,remaining[0].foodId)<.3))return action('finish_meal','Satisfied, dissatisfied with the remaining food, or short on time; returning my tray.');
  if(legal.includes('eat')&&remaining.length){const food=remaining[0];return action('eat','Enjoying a meaningful batch of my preferred food.',{portions:[{foodId:food.foodId,grams:Math.min(80,food.remaining,Math.max(1,Math.ceil(appetite-consumed)))}]});}
  return action(legal[0],'Continuing a legal lunch trajectory.');
}
