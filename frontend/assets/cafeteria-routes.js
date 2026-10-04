/** Deterministic, obstacle-aware paths for the illustrative cafeteria. */
export const DINER_ROUTE_CONFIGS = [
  { side: 'west', mealZ: .25, serveX: -3.8, phase: .035, mealSeconds: 5.2, leftover: .16 },
  { side: 'east', mealZ: 1.05, serveX: -2.25, phase: .19, mealSeconds: 5.8, leftover: .28 },
  { side: 'west', mealZ: .95, serveX: -.65, phase: .33, mealSeconds: 4.8, leftover: .22 },
  { side: 'east', mealZ: 1.7, serveX: -3.8, phase: .46, mealSeconds: 5.4, leftover: .34 },
  { side: 'west', mealZ: .25, serveX: -2.25, phase: .58, mealSeconds: 5.2, leftover: .16 },
  { side: 'east', mealZ: 1.05, serveX: -.65, phase: .71, mealSeconds: 5.8, leftover: .28 },
  { side: 'west', mealZ: .95, serveX: -3.8, phase: .83, mealSeconds: 4.8, leftover: .22 },
  { side: 'east', mealZ: 1.7, serveX: -2.25, phase: .94, mealSeconds: 5.4, leftover: .34 },
];

/** Returned segments are also useful for verifying routes against room geometry. */
export function createCafeteriaRoute(config, speed = .94) {
  const segments = [];
  let point = [0, 3.9], duration = 0;
  const add = (to, state, seconds, heading) => {
    const distance = Math.hypot(to[0]-point[0],to[1]-point[1]);
    if (!seconds && distance < .0001) return;
    const segment = {
      from: [...point], to: [...to], state, start: duration,
      duration: seconds || distance / speed, moving: distance > .0001,
      heading: heading ?? Math.atan2(to[0]-point[0],to[1]-point[1]),
    };
    duration += segment.duration; segments.push(segment); point = [...to];
  };
  const walk = (points,state) => points.forEach(to=>add(to,state));
  // One-way circulation avoids opposing traffic at the narrow serving line.
  // All diners pass both tables; each pauses only at its assigned table.
  walk([[-5.5,3.9],[-5.5,-1.52],[-3.8,-1.52],[-3.8,-1.18]],'queue');
  add(point,'serve',2.2,Math.PI);
  walk([[-3.65,-.95],[-3.65,.6]],'to-table');
  const west=config.side==='west';
  if(west)add(point,'eat',5.2,Math.PI/2);
  walk([[-3.65,2.4],[0,2.95],[3.65,2.95],[3.65,1.37]],west?'to-return':'to-table');
  if(!west)add(point,'eat',5.2,-Math.PI/2);
  walk([[3.65,-1.01],[4.3,-1.55]],'to-return');
  add(point,'return',1.8,Math.PI);
  walk([[5.55,-1.55],[5.55,2.1],[4.3,2.65],[4.3,3.9],[0,3.9]],'exit');
  add(point,'exit',1.2,0);
  return {segments,duration,phase:config.phase*duration,leftover:config.leftover??.2};
}

/** Pure sampler: no timers, randomness, browser globals, or mutable route state. */
export function sampleCafeteriaRoute(route, elapsed) {
  const time=((elapsed%route.duration)+route.duration)%route.duration;
  const index=route.segments.findIndex(item=>time<item.start+item.duration);
  const segment=route.segments[index] || route.segments.at(-1);
  const progress=Math.min(1,Math.max(0,(time-segment.start)/segment.duration));
  const state=segment.state;
  const carrying=state==='serve'?progress>.28:state==='to-table'||state==='eat'||state==='to-return'||(state==='return'&&progress<.88);
  const food=state==='serve'?(progress>.65?1:0):state==='to-table'?1:state==='eat'?1-(1-route.leftover)*progress:state==='to-return'?route.leftover:state==='return'?route.leftover*Math.max(0,1-progress/.62):0;
  return {
    x:segment.from[0]+(segment.to[0]-segment.from[0])*progress,
    z:segment.from[1]+(segment.to[1]-segment.from[1])*progress,
    heading:segment.heading,moving:segment.moving,state,progress,carrying,food,
    docking:state==='to-table'&&route.segments[index+1]?.state==='eat',
  };
}

export const CAFETERIA_ROUTES = DINER_ROUTE_CONFIGS.map((config,index)=>createCafeteriaRoute({...config,phase:index/8+.02}));


export function createCafeteriaTraffic(routes = CAFETERIA_ROUTES) {
  return routes.map(route => ({route,clock:route.phase,pose:sampleCafeteriaRoute(route,route.phase),blocked:false}));
}

/** Local right-of-way keeps bodies separate; clocks stop instead of teleporting. */
export function advanceCafeteriaTraffic(actors, delta) {
  if (!(delta > 0)) return actors;
  const next = actors.map(actor => ({...actor}));
  next.forEach((actor,index) => {
    const candidate = sampleCafeteriaRoute(actor.route,actor.clock+delta);
    const prior = actor.pose;
    const travels = Math.hypot(candidate.x-prior.x,candidate.z-prior.z)>.0001;
    const blocked = travels && next.some((other,i) => {
      if(i===index)return false;
      const distance=Math.hypot(candidate.x-other.pose.x,candidate.z-other.pose.z);
      const previous=Math.hypot(prior.x-other.pose.x,prior.z-other.pose.z);
      return distance<.47&&distance<previous-.0001;
    });
    actor.blocked=blocked;
    if(!blocked){actor.clock+=delta;actor.pose=candidate;}
  });
  return next;
}
