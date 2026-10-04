import { LAYOUT } from './layout';
import type { Config } from './types';
export const DEFAULT_CONFIG: Config = {
  population:20,cohortSize:0,preferenceShiftByFood:{},seed:42,layout:LAYOUT,
  menu:[{id:'rice',name:'Rice',description:'Plain fluffy rice.',maxGrams:300,tags:['vegan']},{id:'pizza',name:'Pizza',description:'Cheese pizza with tomato sauce and a crisp crust.',maxGrams:300,tags:['vegetarian']},{id:'bagels',name:'Bagels',description:'Plain bagels with a chewy center and golden crust.',maxGrams:300,tags:['vegan']}],
  arrivalMs:3000,walkSpeed:1.5,serviceMs:2000,eatRate:[4,8],maxTrayGrams:650,mealMs:180000,visitMs:300000,
  maxDecisions:64,tokenLimit:256000,proximity:2.8,socialIntervalMs:15000,socialProbability:.6,
  conversationMs:30000,queueConversationMs:12000,maxUtterances:8,maxGroup:4,invitationMs:12000,cooldownMs:20000,pairCooldownMs:45000,
  tickMs:200,concurrency:8,requestMs:10000,jobMs:30000,retentionMs:3600000,maxPendingArchives:1000,
};
export function validateConfig(input: unknown): Config {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('Config must be an object');
  const c = {...DEFAULT_CONFIG,...input as Partial<Config>};
  for (const key of Object.keys(DEFAULT_CONFIG)) {
    if (typeof DEFAULT_CONFIG[key as keyof Config]==='number') {
      const v=c[key as keyof Config];
      if(typeof v!=='number'||!Number.isFinite(v)||v<0) throw Error(`Invalid ${key}`);
    }
  }
  for(const key of ['cohortSize','population','seed','maxTrayGrams','maxDecisions','tokenLimit','maxGroup','maxUtterances','concurrency','maxPendingArchives'] as const) if(!Number.isSafeInteger(c[key])) throw Error(`${key} must be an integer`);
  if(c.population<1||c.population>60||c.maxGroup<2||c.maxGroup>4||c.concurrency<1||c.concurrency>100) throw Error('Population 1–60, groups 2–4, concurrency 1–100');
  for(const key of ['arrivalMs','walkSpeed','serviceMs','mealMs','visitMs','maxTrayGrams','maxDecisions','tokenLimit','proximity','socialIntervalMs','conversationMs','queueConversationMs','invitationMs','tickMs','requestMs','jobMs','maxPendingArchives'] as const) if(c[key]<=0) throw Error(`${key} must be positive`);
  if(c.tickMs<50||c.tickMs>1000||c.socialProbability>1||c.jobMs<c.requestMs) throw Error('Invalid timing/probability');
  if(!Array.isArray(c.eatRate)||c.eatRate.length!==2||c.eatRate.some(x=>!Number.isFinite(x)||x<=0)||c.eatRate[1]<c.eatRate[0]) throw Error('Invalid eating rate');
  if(!Array.isArray(c.menu)||!c.menu.length||c.menu.length>12) throw Error('Menu must have 1–12 foods');
  if(!c.preferenceShiftByFood||typeof c.preferenceShiftByFood!=='object'||Array.isArray(c.preferenceShiftByFood)||Object.entries(c.preferenceShiftByFood).some(([k,v])=>!/^[-a-z0-9_]{1,32}$/.test(k)||!Number.isFinite(v)||v<-.75||v>.75))throw Error('Invalid preference shifts');
  const ids=new Set<string>();
  for(const f of c.menu) {
    if(!f||typeof f.id!=='string'||!/^[-a-z0-9_]{1,32}$/.test(f.id)||ids.has(f.id)||typeof f.name!=='string'||typeof f.description!=='string'||!Number.isSafeInteger(f.maxGrams)||f.maxGrams<1||!Array.isArray(f.tags)||f.tags.some(t=>typeof t!=='string')) throw Error('Invalid/duplicate menu food');
    if(f.preferenceKey!==undefined&&!/^[-a-z0-9_]{1,32}$/.test(f.preferenceKey))throw Error('Invalid preference key');
    ids.add(f.id);
  }
  const l=c.layout;
  if(!l||!Array.isArray(l.tables)||!l.tables.length||!Array.isArray(l.planters)||!l.entrance||!l.counter||!l.wasteStation||!l.serviceLane||!l.stanchions) throw Error('Incomplete layout');
  function numbers(v:unknown):void {if(typeof v==='number'&&!Number.isFinite(v))throw Error('Nonfinite layout coordinate');if(v&&typeof v==='object')for(const x of Object.values(v))numbers(x);}
  numbers(l);
  if(l.room.minX>=l.room.maxX||l.room.minZ>=l.room.maxZ||!Number.isInteger(l.serviceLane.maxQueue)||l.serviceLane.maxQueue<1||l.serviceLane.queueSpacing<.5)throw Error('Invalid room/queue');
  if(l.tables.some(t=>!Number.isInteger(t.seatsPerSide)||t.seatsPerSide<1||t.width<=0||t.depth<=0)||new Set(l.tables.map(t=>t.id)).size!==l.tables.length)throw Error('Invalid tables');
  if(c.population>l.tables.reduce((n,t)=>n+t.seatsPerSide*2,0)+l.serviceLane.maxQueue+c.menu.length)throw Error('Population exceeds layout capacity');
  return JSON.parse(JSON.stringify(c)) as Config;
}
/** Stateless keyed draws keep personality, seating and social streams independent. */
export function draw(seed:number,key:string):number {let h=seed|0;for(let i=0;i<key.length;i++)h=Math.imul(h^key.charCodeAt(i),16777619);h^=h>>>16;h=Math.imul(h,0x7feb352d);h^=h>>>15;h=Math.imul(h,0x846ca68b);return((h^(h>>>16))>>>0)/4294967296;}
