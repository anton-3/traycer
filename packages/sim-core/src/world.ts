import type { Config, World, Vec2 } from './types';
import { NavGrid } from './nav';
import { stanchionFootprint } from './layout';
const worldCache=new Map<string,World>();
export function worldFor(c:Config):World {
  const key=JSON.stringify([c.layout,c.menu,c.population]);const cached=worldCache.get(key);if(cached)return cached;
  const l=c.layout, nav=navigation(c);
  const world:World = {
    seats:l.tables.flatMap(t=>[-1,1].flatMap(side=>Array.from({length:t.seatsPerSide},(_,i)=>({id:`${t.id}:${side}:${i}`,tableId:t.id,x:t.x+((i+.5)/t.seatsPerSide-.5)*t.width,z:t.z+side*(t.depth/2+.6),heading:side<0?0:Math.PI})))),
    stations:c.menu.map((f,i)=>({foodId:f.id,x:l.serviceLane.x,z:l.serviceLane.firstStationZ+(c.menu.length===1?0:i/(c.menu.length-1))*(l.serviceLane.lastStationZ-l.serviceLane.firstStationZ)})),
    queue:Array.from({length:l.serviceLane.maxQueue},(_,i)=>({x:l.serviceLane.x,z:l.serviceLane.queueStartZ+i*l.serviceLane.queueSpacing})),
    holding:Array.from({length:96},(_,i)=>({x:-2+(i%12)*.65,z:5.2+Math.floor(i/12)*.65})).filter(p=>nav.isFree(p)).slice(0,c.population),
    bins:c.menu.map((f,i)=>({foodId:f.id,x:l.wasteStation.minX+(i+1)/(c.menu.length+1)*(l.wasteStation.maxX-l.wasteStation.minX),z:l.wasteStation.standZ})),
  };
  if(worldCache.size>4)worldCache.clear();worldCache.set(key,world);return world;
}
const navCache=new Map<string,NavGrid>();
export function navigation(c:Config):NavGrid {
  const key=JSON.stringify(c.layout);let nav=navCache.get(key);if(nav)return nav;
  const l=c.layout;
  nav=new NavGrid(l.room,[l.counter,l.wasteStation,stanchionFootprint(l.stanchions),...l.tables.map(t=>({minX:t.x-t.width/2,maxX:t.x+t.width/2,minZ:t.z-t.depth/2,maxZ:t.z+t.depth/2})),...l.planters.map(p=>({minX:p.x-p.width/2,maxX:p.x+p.width/2,minZ:p.z-p.depth/2,maxZ:p.z+p.depth/2}))],.25,.18);
  if(navCache.size>4)navCache.clear();navCache.set(key,nav);return nav;
}
export function distance(a:Vec2,b:Vec2){return Math.hypot(a.x-b.x,a.z-b.z);}
export function visible(c:Config,a:Vec2,b:Vec2):boolean {
  // A tabletop blocks walking, but does not block seated students' sight.
  // Only furniture reaching eye height occludes conversations in this open room.
  const l=c.layout,blockers=[l.counter,l.wasteStation,...l.planters.map(p=>({minX:p.x-p.width/2,maxX:p.x+p.width/2,minZ:p.z-p.depth/2,maxZ:p.z+p.depth/2,height:p.height}))].filter(r=>r.height>=1.15);
  const n=Math.max(1,Math.ceil(distance(a,b)/.1));
  for(let i=0;i<=n;i++){const x=a.x+(b.x-a.x)*i/n,z=a.z+(b.z-a.z)*i/n;if(blockers.some(r=>x>=r.minX&&x<=r.maxX&&z>=r.minZ&&z<=r.maxZ))return false;}
  return true;
}
export function validateWorld(c:Config):void {const nav=navigation(c),w=worldFor(c);if(w.holding.length<c.population)throw Error("Insufficient holding space");for(const p of [...w.seats,...w.stations,...w.queue,...w.bins,...w.holding,c.layout.entrance.inside]){if(!nav.isFree(p))throw Error(`Anchor blocked at ${p.x},${p.z}`);nav.findPath(c.layout.entrance.inside,p);}}
