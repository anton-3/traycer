// Movement constraints matter independently of the renderer: routes must stay
// continuous, reach every service state, and leave the furniture's footprint clear.
import assert from 'node:assert/strict';
import { CAFETERIA_ROUTES, sampleCafeteriaRoute, createCafeteriaTraffic, advanceCafeteriaTraffic } from '../assets/cafeteria-routes.js';

const bodyRadius = .23;
const rectangles = [
  ['serving counter', -4.9, .55, -3.24, -1.81],
  ['return station', 2.64, 5.82, -3.17, -2.10],
  ['west table', -3.17, -.63, -.13, 1.33],
  ['east table', .53, 3.07, .64, 2.10],
];
for (const [x,z] of [[-2.59,-.38],[-1.21,-.38],[-2.59,1.58],[-1.21,1.58],
                     [1.11,.39],[2.49,.39],[1.11,2.35],[2.49,2.35]]) {
  rectangles.push(['chair',x-.30,x+.30,z-.30,z+.30]);
}
for (const [index, route] of CAFETERIA_ROUTES.entries()) {
  assert.ok(Number.isFinite(route.duration) && route.duration > 10);
  assert.deepEqual(new Set(route.segments.map(s=>s.state)),new Set(['queue','serve','to-table','eat','to-return','return','exit']));
  const start=sampleCafeteriaRoute(route,0), end=sampleCafeteriaRoute(route,route.duration);
  assert.deepEqual(start,end,'the loop closes without teleporting');
  let prior=start;
  const dt=.025;
  for (let time=dt;time<route.duration+dt;time+=dt) {
    const point=sampleCafeteriaRoute(route,time);
    assert.ok(Math.hypot(point.x-prior.x,point.z-prior.z)<=.941*dt,`diner${index} jumps at${time}`);
    assert.ok(Math.abs(point.x)+bodyRadius<6 && Math.abs(point.z)+bodyRadius<4.2,'diner remains on the 12 × 8.4 floor');
    assert.ok(point.food>=0 && point.food<=1 && Number.isFinite(point.heading));
    for (const [name,x0,x1,z0,z1] of rectangles) {
      const dx=Math.max(x0-point.x,0,point.x-x1),dz=Math.max(z0-point.z,0,point.z-z1);
      assert.ok(Math.hypot(dx,dz)>bodyRadius,`diner${index} intersects ${name} at${time.toFixed(2)}`);
    }
    for (const [x,z] of [[-4.8,2.9],[5,3.25],[.75,-3.3]]) {
      assert.ok(Math.hypot(point.x-x,point.z-z)>.6,'diner clears planters');
    }
    prior=point;
  }
  for (const segment of route.segments.filter(s=>!s.moving)) {
    const a=sampleCafeteriaRoute(route,segment.start+segment.duration*.1);
    const b=sampleCafeteriaRoute(route,segment.start+segment.duration*.9);
    assert.equal(a.x,b.x,'station dwell holds position');assert.equal(a.z,b.z);
    if(segment.state==='eat')assert.ok(a.food>b.food,'food decreases during the meal');
    if(segment.state==='return')assert.equal(b.carrying,false,'tray is deposited at the return');
  }
  const t=route.duration*.45;
  assert.deepEqual(sampleCafeteriaRoute(route,t),sampleCafeteriaRoute(route,t),'fixed simulation time stays fixed');
}
const initial=new Set(CAFETERIA_ROUTES.map(route=>{
  const point=sampleCafeteriaRoute(route,route.phase);return`${point.x.toFixed(2)},${point.z.toFixed(2)}`;
}));
assert.equal(initial.size,CAFETERIA_ROUTES.length,'diners start at different positions');
// Exercise the renderer's actual traffic controller through repeated service
// cycles. Geometry alone cannot catch two diners waiting forever for each other.
for (const dt of [1/60,.06]) {
  let actors=createCafeteriaTraffic();
  const startClocks=actors.map(actor=>actor.clock);
  const lastMoved=actors.map(()=>0);
  for (let time=0;time<600;time+=dt) {
    const next=advanceCafeteriaTraffic(actors,dt);
    next.forEach((actor,i)=>{
      const distance=Math.hypot(actor.pose.x-actors[i].pose.x,actor.pose.z-actors[i].pose.z);
      assert.ok(distance<=.941*dt,'yielding must not teleport a diner');
      if(distance>.0001)lastMoved[i]=time;
      assert.ok(time-lastMoved[i]<15,`diner${i} stalls in ${actor.pose.state} at ${time.toFixed(1)}s`);
      for (let j=0;j<i;j++) {
        assert.ok(Math.hypot(actor.pose.x-next[j].pose.x,actor.pose.z-next[j].pose.z)>=bodyRadius*2,
          `diners${i} and${j} overlap at ${time.toFixed(1)}s`);
      }
    });
    actors=next;
  }
  actors.forEach((actor,i)=>assert.ok(actor.clock-startClocks[i]>actor.route.duration*3,'each diner completes several service cycles'));
  const paused=structuredClone(actors);
  assert.deepEqual(advanceCafeteriaTraffic(actors,0),paused,'pause preserves every clock and pose');
}
console.log('PASS: eight continuous service loops, furniture/floor clearance, tray lifecycle, pause, and ten-minute traffic runs at 60fps and capped frame intervals');
