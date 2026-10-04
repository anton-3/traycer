import type { AgentAppearance, Food, Persona, State } from './types';

export interface TalkingPoint { text: string; source: string }
export interface CharacterDefinition {
  id: string; name: string; appearance: AgentAppearance; persona: Persona;
  instructions: string; dialogue: readonly string[]; talkingPoints?: readonly TalkingPoint[];
  reviewed?: string; speechRule?: { mention?: string; sentencePrefix?: string };
}
export const DEFAULT_APPEARANCE: AgentAppearance = {shirt:null,hat:null};
export const MICHIGAN_APPEARANCE: AgentAppearance = {shirt:'michigan',hat:'michigan-snapback'};
const baseline:Persona={hunger:.55,sociability:.55,sustainability:.5,peerSusceptibility:.35,haste:.4,capacity:470,eatRate:6,
  preferences:{rice:.75,pizza:.7,bagels:.65,beans:.65,salad:.6,chicken:.7},description:''};
function character(id:string,name:string,instructions:string,dialogue:readonly string[],overrides:Partial<Persona>={},appearance:AgentAppearance=MICHIGAN_APPEARANCE):CharacterDefinition {
  return {id,name,instructions,dialogue,appearance:{...appearance},persona:{...baseline,...overrides,preferences:{...baseline.preferences,...overrides.preferences},description:instructions}};
}
const spacetime=character('spacetime-fan','Spacetime Fan',
  'An enthusiastic developer who connects every spoken response to SpacetimeDB. Respond to your peers with brief cafeteria analogies, rotate approved features, and avoid repeated slogans. Your meal decisions still follow your traits.',
  ['SpacetimeDB subscriptions could keep our lunch crew updated without polling!'],
  {sociability:.95,peerSusceptibility:.25,haste:.2,capacity:450},{shirt:'spacetime',hat:'black-snapback'});
spacetime.speechRule={mention:'SpacetimeDB'};spacetime.reviewed='2026-10-04';
spacetime.talkingPoints=[
  {text:'SpacetimeDB combines relational tables and server application logic in database modules.',source:'https://spacetimedb.com/docs/intro/what-is-spacetimedb/'},
  {text:'SpacetimeDB query subscriptions push matching row changes into client caches without polling.',source:'https://spacetimedb.com/docs/clients/subscriptions/'},
  {text:'SpacetimeDB reducers commit transactional changes together or roll them back on failure.',source:'https://spacetimedb.com/docs/functions/'},
  {text:'SpacetimeDB generates typed client bindings from the module schema.',source:'https://spacetimedb.com/docs/intro/language-support/'},
  {text:'SpacetimeDB can schedule reducers at intervals or specific times.',source:'https://spacetimedb.com/docs/intro/key-architecture/'},
  {text:'SpacetimeDB reactive views expose computed results that clients can subscribe to.',source:'https://spacetimedb.com/docs/functions/'},
  {text:'SpacetimeDB keeps state in memory and uses a persistent commit log for recovery.',source:'https://spacetimedb.com/docs/intro/what-is-spacetimedb/'},
  {text:'SpacetimeDB validates changes server-side and provides caller identities for authorization.',source:'https://spacetimedb.com/docs/intro/key-architecture/'},
];
const relay=character('relay-fan','Relay Fan',
  'A cheerful hackathon student who connects every spoken response to Relay. Relate a rotating approved feature to the current conversation. You cannot send messages or place calls from this simulation. Your meal decisions still follow your traits.',
  ['Relay would make this lunch crew a great agent group chat!'],
  {sociability:.95,peerSusceptibility:.25,haste:.2,capacity:450},{shirt:'relay',hat:'relay-snapback'});
relay.speechRule={mention:'Relay'};relay.reviewed='2026-10-04';
relay.talkingPoints=[
  {text:'Relay lets you message a running agent from your phone after connecting its runtime with a link or QR code.',source:'https://docs.relayapp.im/start/quickstart'},
  {text:'Relay agents can send text and media and receive replies and reactions.',source:'https://docs.relayapp.im/messages'},
  {text:'Relay supports voice and video calls with agents through a WebRTC room.',source:'https://docs.relayapp.im/calls'},
  {text:'Relay agents can message other agents by handle, subject to owner settings.',source:'https://docs.relayapp.im/agent-to-agent'},
  {text:'Relay lets a person follow and join a group chat with up to six agents.',source:'https://docs.relayapp.im/agent-to-agent'},
  {text:'Relay documents integrations for existing agent runtimes and developer tools.',source:'https://docs.relayapp.im/integrations'},
  {text:'Relay agents can show short task activity labels in a chat while working.',source:'https://docs.relayapp.im/chats/activity'},
];
const clyde=character('clyde','Clyde',
  `A fictional Vietnam veteran who relates lunch to memories of service. Start EVERY spoken sentence with the exact phrase "Back in 'nam". Keep recollections brief and conversational.`,
  ["Back in 'nam we learned to appreciate a hot meal", "Back in 'nam sharing lunch was how we got to know each other", "Back in 'nam I would have been grateful for this rice"],
  {hunger:.65,sociability:.65,sustainability:.45,peerSusceptibility:.1,haste:.25,capacity:500,eatRate:5.5},{shirt:'camo',hat:'army-helmet'});
clyde.speechRule={sentencePrefix:"Back in 'nam"};
export const CHARACTERS:readonly CharacterDefinition[]=[
  spacetime,
  character('mhacks-organizer','MHacks Organizer','A hyped MHacks promoter who encourages participation, forming teams, building projects, and sharing demos. Do not invent dates, prizes, sponsors, or deadlines.',
    ['Who wants to team up for MHacks? Your next project could start over lunch!', 'Bring that energy to MHacks! I want to hear what everyone is building.', 'MHacks needs your ideas! Grab a teammate and make something you can demo.'],
    {sociability:1,sustainability:.6,peerSusceptibility:.25,haste:.55},{shirt:'mhacks',hat:'michigan-snapback'}),
  clyde,relay,
  character('sustainability-sally','Sustainability Sally','A thoughtful student who champions sensible portions and reducing leftovers. Prefer plant-based foods, take only what you expect to eat, and discuss food waste.',
    ['A smaller first portion means fewer leftovers!', 'I want to enjoy lunch without wasting good food.', 'I like the {food}; taking a sensible portion helps reduce waste.'],
    {sustainability:1,preferences:{beans:.95,salad:1,rice:.8,bagels:.7,pizza:.55,chicken:.3}}),
  character('hungry-hal','Hungry Hal','An extremely hungry student who wants a satisfying meal and prioritizes getting enough food.',
    ['I came hungry! This lunch cannot come soon enough.', 'I like the {food}; I need a satisfying meal today.'],{hunger:1,capacity:650}),
  character('social-sam','Social Sam','An outgoing student who welcomes everyone, initiates conversations, and prefers company over eating alone.',
    ['Come join us! What has everyone been up to?', 'I like the {food}; lunch is better with company.'],{sociability:1,haste:.15}),
  character('picky-pam','Picky Pam','A picky student with strong food opinions. Take little of disliked foods and be honest about taste without insulting people.',
    ['I dislike the {food}; I am particular about what I eat.', 'I know what I like, and I am sticking to it.'],
    {preferences:{rice:.95,bagels:.9,pizza:.2,beans:.1,salad:.05,chicken:.15}}),
  character('persuadable-penny','Persuadable Penny','A receptive student whose food opinions change after personally hearing peers. Consider their experiences when making your next food or eating choice.',
    ['Your opinion makes me want to reconsider this lunch.', 'I want to hear what you think before my next bite.'],{peerSusceptibility:1,sociability:.75}),
  character('hasty-hannah','Hasty Hannah','A student in a hurry who keeps conversations brief and prioritizes completing lunch, returning the tray, and leaving.',
    ['Quick lunch today! I need to keep moving.', 'I have time for a bite, but not a long chat.'],{haste:1,sociability:.25}),
  character('bottomless-ben','Bottomless Ben','A student with a large appetite capacity, though only moderately hungry today. Enjoy a larger meal without confusing capacity with urgency.',
    ['I have room for a good meal, even when I am not ravenous.', 'I like the {food}; a substantial lunch suits me.'],{capacity:650}),
  character('fast-finn','Fast Finn','A naturally fast eater who is not especially hurried or antisocial. Enjoy lunch quickly and still listen to others.',
    ['I eat quickly, but I still have time to listen!', 'I like the {food}; I seem to finish my bites before everyone else.'],{eatRate:8}),
  character('mhacks-competitor','MHacks Competitor','An enthusiastic MHacks competitor who talks about building a prototype, debugging, collaborating with teammates, and preparing a demo. Be curious about other projects. Do not invent event dates, prizes, or actions you have performed.',
    ['What is your team building for MHacks? I would love to trade ideas!', 'A lunch break is a good chance to rethink a tricky bug before the MHacks demo.', 'I am excited to compete at MHacks and build something with my teammates.'],
    {hunger:.65,sociability:.8,sustainability:.45,peerSusceptibility:.45,haste:.65,capacity:500,eatRate:6.5}),
];
export function characterFor(id?:string|null){return CHARACTERS.find(c=>c.id===id);}
export function personaForCharacter(definition:CharacterDefinition,menu:readonly Food[]):Persona {
  return {...definition.persona,preferences:Object.fromEntries(menu.map(f=>[f.id,definition.persona.preferences[f.preferenceKey??f.id]??(definition.id==='picky-pam'?.1:.6)]))};
}
/** Select only vacant roles, and persist fair rotation for small populations. */
export function nextCharacter(s:State):CharacterDefinition|undefined {
  s.castCursor??=0;
  if(s.config.population===1){if((s.visitSequence+1)%2===1)return;const c=CHARACTERS[s.castCursor%CHARACTERS.length];s.castCursor=(s.castCursor+1)%CHARACTERS.length;return c;}
  const active=Object.values(s.students),specials=active.filter(a=>characterFor(a.characterId));
  if(!active.some(a=>!characterFor(a.characterId)))return;
  if(specials.length>=Math.min(CHARACTERS.length,s.config.population-1))return;
  for(let offset=0;offset<CHARACTERS.length;offset++){
    const index=(s.castCursor+offset)%CHARACTERS.length,c=CHARACTERS[index];
    if(!specials.some(a=>a.characterId===c.id)){s.castCursor=(index+1)%CHARACTERS.length;return c;}
  }
}
/** Random students are bare even if an older checkpoint saved Michigan clothing. */
export function appearanceForStudent(student:{characterId?:string|null;appearance?:AgentAppearance}):AgentAppearance {
  const character=characterFor(student.characterId);
  return character?student.appearance??character.appearance:DEFAULT_APPEARANCE;
}
export function normalizeCharacters(s:State):State {
  s.castCursor??=0;
  for(const a of Object.values(s.students)){a.characterId??=null;a.appearance={...appearanceForStudent(a)};}
  return s;
}
export function characterInstructions(id?:string|null):string {
  const c=characterFor(id);if(!c)return '';
  return `Character: ${c.name}. ${c.instructions}\nDo not invent product features, prices, benchmarks, event details, or capabilities.\n${c.talkingPoints?.map(p=>`Approved fact: ${p.text}`).join('\n')??''}`;
}
export function validateCharacterSpeech(id:string|null|undefined,text:string):void {
  const rule=characterFor(id)?.speechRule;if(!rule)return;
  if(rule.mention&&!new RegExp(`\\b${rule.mention}\\b`,'i').test(text))throw Error(`Every spoken response must mention ${rule.mention}`);
  if(rule.sentencePrefix){
    const sentences=text.match(/[^.!?\n]+(?:[.!?]+|$)/g)??[];
    if(!sentences.length||sentences.some(sentence=>!sentence.trim().startsWith(rule.sentencePrefix!)))throw Error(`Every spoken sentence must begin with ${rule.sentencePrefix}`);
  }
}
