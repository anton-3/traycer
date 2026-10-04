import {describe,it,expect} from 'vitest';
import {CHARACTERS,createState,advance,applyDecision,contextFor,fallback,personaForCharacter,normalizeCharacters,scriptedSpeech,scriptedDecision,effectivePreference,validateCharacterSpeech,characterInstructions,assertInvariants,type State,type DecisionContext} from '@traycer/sim-core';

const settle=(s:State,count=s.config.population)=>{for(let i=0;i<10000&&Object.keys(s.students).length<count;i++){advance(s,50);for(const j of Object.values(s.jobs))if(s.jobs[j.id])applyDecision(s,j.id,fallback(j.context),'fallback');}return Object.values(s.students)};
const context=(id:string):DecisionContext=>{const s=createState('fixture',{population:20});const students=settle(s);return contextFor(s,students.find(a=>a.characterId===id)!)};
describe('character cast',()=>{
  it('fills twenty places with thirteen distinct named specials and seven random students',()=>{
    const s=createState('cast'),students=settle(s);expect(students).toHaveLength(20);
    expect(students.filter(a=>a.characterId).map(a=>a.name).sort()).toEqual(CHARACTERS.map(c=>c.name).sort());
    expect(students.filter(a=>!a.characterId)).toHaveLength(7);assertInvariants(s);
    expect(students.filter(a=>!a.characterId).every(a=>a.appearance?.hat===null&&a.appearance?.shirt===null)).toBe(true);
  });
  it('keeps every special trait fixed across seeds and randomizes colors independently',()=>{
    const a=settle(createState('colors',{seed:1})),b=settle(createState('colors',{seed:2}));
    for(const c of CHARACTERS){expect(a.find(a=>a.characterId===c.id)!.persona).toEqual(b.find(a=>a.characterId===c.id)!.persona);}
    expect(a.map(a=>a.color)).not.toEqual(b.map(a=>a.color));
    expect(a.find(a=>!a.characterId)!.persona).not.toEqual(b.find(a=>!a.characterId)!.persona);
  });
  it('rotates small runs without concurrent duplicates and restores its cursor',()=>{
    let s=createState('small',{population:3}),seen=new Set<string>();
    for(let visit=0;visit<20;visit++){
      const students=settle(s);expect(students.filter(a=>!a.characterId)).toHaveLength(1);
      students.filter(a=>a.characterId).forEach(a=>seen.add(a.characterId!));assertInvariants(s);
      s=JSON.parse(JSON.stringify(s));const special=Object.values(s.students).find(a=>a.characterId)!;
      delete s.students[special.id];s.metrics.exited++; // Controlled departure isolates admission selection.
    }
    expect(seen.size).toBe(13);
  });
  it('alternates a one-place run and gives unfamiliar foods fixed preferences',()=>{
    const s=createState('single',{population:1});const first=settle(s)[0];expect(first.characterId).toBeNull();
    delete s.students[first.id];s.metrics.exited++;expect(settle(s)[0].characterId).toBe('spacetime-fan');
    const soup=[{id:'soup',name:'Soup',description:'Soup',maxGrams:100,tags:[]}];
    expect(personaForCharacter(CHARACTERS.find(c=>c.id==='picky-pam')!,soup).preferences.soup).toBe(.1);
  });
  it('normalizes old snapshots without changing existing identities, traits or memories',()=>{
    const s=createState('old',{population:1});settle(s);const student=Object.values(s.students)[0],before=JSON.stringify(student.persona);
    delete student.characterId;student.appearance={shirt:'michigan',hat:'michigan-snapback'};delete s.castCursor;normalizeCharacters(s);
    expect(student.characterId).toBeNull();expect(student.appearance).toEqual({shirt:null,hat:null});
    expect(JSON.stringify(student.persona)).toBe(before);expect(s.castCursor).toBe(0);
  });
});
describe('character behavior',()=>{
  it('provides only the selected character facts and enforces explicit speech rules',()=>{
    expect(characterInstructions('spacetime-fan')).toContain('transactional');expect(characterInstructions('spacetime-fan')).not.toContain('WebRTC');
    expect(characterInstructions('relay-fan')).toContain('WebRTC');expect(characterInstructions(null)).toBe('');
    expect(()=>validateCharacterSpeech('clyde',"Back in 'nam we shared lunch. Back in 'nam rice was welcome!")).not.toThrow();
    expect(()=>validateCharacterSpeech('clyde',"Back in 'nam we shared lunch. Rice was welcome!")).toThrow();
    expect(()=>validateCharacterSpeech('relay-fan','I like lunch.')).toThrow();
    for(const c of CHARACTERS){const ctx=context(c.id);expect(()=>validateCharacterSpeech(c.id,scriptedSpeech(ctx))).not.toThrow();}
  });
  it('rejects invalid speech in the authoritative engine before changing state',()=>{
    const s=createState('speech');settle(s);const a=Object.values(s.students).find(a=>a.characterId==='clyde')!,b=Object.values(s.students)[0];
    s.jobs={};for(const student of [a,b]){student.jobId=null;student.phase='dining';student.activity='conversing';student.path=[];student.conversationId='chat'}
    s.conversations.chat={id:'chat',members:[a.id,b.id],speaker:a.id,turn:0,started:s.time,deadline:s.time+30000,speakingUntil:s.time,utterances:0,passes:0,queue:false};
    const id='speech-job';a.jobId=id;s.jobs[id]={id,studentId:a.id,revision:a.revision,created:s.time,context:contextFor(s,a)};
    const before=JSON.stringify(s);expect(()=>applyDecision(s,id,{kind:'speak',explanation:'reply',message:'Hello!'})).toThrow("Back in 'nam");expect(JSON.stringify(s)).toBe(before);
    applyDecision(s,id,{kind:'speak',explanation:'reply',message:"Back in 'nam we appreciated lunch"});expect(s.messages.at(-1)!.speakerName).toBe('Clyde');
  });
  it('distinguishes hunger, appetite capacity, food pickiness and peer influence',()=>{
    const choose=(id:string)=>{const c=context(id);c.legal=['choose_food'];return scriptedDecision(c).portions!};
    const total=(parts:{grams:number}[])=>parts.reduce((n,p)=>n+p.grams,0);
    expect(total(choose('hungry-hal'))).toBeGreaterThan(total(choose('fast-finn')));
    expect(total(choose('bottomless-ben'))).toBeGreaterThan(total(choose('fast-finn')));
    expect(choose('picky-pam').find(p=>p.foodId==='pizza')!.grams).toBe(0);
    const penny=context('persuadable-penny'),base=effectivePreference(penny,'pizza');
    penny.student.memory.push({sequence:100,time:0,type:'heard',detail:{text:'I dislike the pizza; I am particular about what I eat.'}});
    expect(effectivePreference(penny,'pizza')).toBeLessThan(base);
    penny.student.memory.push({sequence:101,time:0,type:'said',detail:{text:'I dislike the rice'}});
    expect(effectivePreference(penny,'rice')).toBe(penny.student.persona.preferences.rice);
  });
});
