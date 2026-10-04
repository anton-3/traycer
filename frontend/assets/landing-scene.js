/** Traycer's little world. Original procedural geometry; Three.js is self-hosted. */
import * as THREE from './vendor/three.module.min.js';
import { CAFETERIA_ROUTES, sampleCafeteriaRoute, createCafeteriaTraffic, advanceCafeteriaTraffic } from './cafeteria-routes.js';

const PALETTE = {
  ink: '#292b45', slate: '#4a5272', tray: '#404451', trayInside: '#54596b',
  lavender: '#b79be9', field: '#dbeadf', platform: '#c6dfcb', cream: '#f1e7dc',
  rice: '#fff6de', green: '#72bd78', leaf: '#4c995e', coral: '#f58d75',
  yellow: '#f9ce60', bean: '#b9654d', wood: '#dcb98f', blue: '#7d9de0',
};
const TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
// The inline landing controller runs before this deferred module and may have
// already dispatched its initial preference event. Read its rendered state too.
let motionEnabled = !motionQuery.matches && !document.body.classList.contains('motion-off');
const stages = new Set();
const materials = new Map();
const geometries = new Map();

function material(color, roughness = .44) {
  const key = color + roughness;
  if (!materials.has(key)) materials.set(key, new THREE.MeshStandardMaterial({ color, roughness, metalness: .025 }));
  return materials.get(key);
}
function geometry(key, make) {
  if (!geometries.has(key)) geometries.set(key, make());
  return geometries.get(key);
}
function mesh(geo, mat, parent, position = [0, 0, 0]) {
  const result = new THREE.Mesh(geo, typeof mat === 'string' ? material(mat) : mat);
  result.position.set(...position);
  result.castShadow = true;
  result.receiveShadow = true;
  parent.add(result);
  return result;
}
function roundedPath(width, depth, radius) {
  const x = -width / 2, y = -depth / 2;
  const p = new THREE.Shape();
  p.moveTo(x + radius, y);
  p.lineTo(x + width - radius, y);
  p.quadraticCurveTo(x + width, y, x + width, y + radius);
  p.lineTo(x + width, y + depth - radius);
  p.quadraticCurveTo(x + width, y + depth, x + width - radius, y + depth);
  p.lineTo(x + radius, y + depth);
  p.quadraticCurveTo(x, y + depth, x, y + depth - radius);
  p.lineTo(x, y + radius);
  p.quadraticCurveTo(x, y, x + radius, y);
  return p;
}
function roundedGeo(w, h, d, r = .1) {
  return geometry(`round:${w}:${h}:${d}:${r}`, () => {
    const g = new THREE.ExtrudeGeometry(roundedPath(w, d, r), {
      depth: h, bevelEnabled: true, bevelSegments: 3, steps: 1,
      bevelSize: Math.min(.035, h / 5), bevelThickness: Math.min(.035, h / 5), curveSegments: 8,
    });
    g.rotateX(-Math.PI / 2);
    g.translate(0, -h / 2, 0);
    return g;
  });
}
function box(parent, size, pos, color, radius = .08) {
  return mesh(roundedGeo(...size, radius), color, parent, pos);
}
function sphere(parent, size, position, color) {
  const m = mesh(geometry('sphere', () => new THREE.SphereGeometry(1, 32, 20)), color, parent, position);
  m.scale.set(...(Array.isArray(size) ? size : [size, size, size]));
  return m;
}
function cylinder(parent, radius, height, position, color) {
  return mesh(geometry(`cylinder:${radius}:${height}`, () => new THREE.CylinderGeometry(radius, radius, height, 64)), color, parent, position);
}
function makePerson(color, scale = 1, withTray = false, pose = 'standing') {
  const person = new THREE.Group();
  const body = new THREE.Group();
  person.add(body);
  mesh(geometry('body', () => new THREE.CapsuleGeometry(.34, .63, 12, 32)), color, body, [0, .67, 0]);
  const head = sphere(body, .35, [0, 1.63, 0], color);
  // Keep the simulation's simple, faceless silhouette. A lean, a turn, and an
  // object tell the character's story without adding a different mascot style.
  if (pose === 'curious') { body.rotation.z = -.14; head.position.x = -.09; }
  if (pose === 'proud') { body.rotation.z = .09; head.position.x = .045; }
  if (pose === 'greens') { body.rotation.x = .1; head.position.z = .06; }
  const carried = new THREE.Group();
  body.add(carried);
  if (withTray) {
    box(carried, [.95, .065, .6], [0, .8, .51], PALETTE.tray, .075);
    box(carried, [.85, .025, .5], [0, .843, .51], PALETTE.trayInside, .06);
    const food = new THREE.Group();
    carried.add(food);
    if (pose === 'greens') {
      broccoli(food, [-.19, .86, .51], .37);
      broccoli(food, [.17, .86, .52], .32);
    } else {
      rice(food, [-.25, .87, .51], 28, .125);
      for (let i = 0; i < 3; i++) sphere(food, [.075, .055, .065], [.12 + i * .06, .886, .48 + (i % 2) * .09], PALETTE.bean);
      broccoli(food, [.015, .86, .48], .25);
    }
    person.userData.food = food;
  } else if (pose === 'proud') {
    // A little empty tray, tipped towards us: the meal was enjoyed.
    box(carried,[.85,.06,.56],[0,.78,.45],PALETTE.tray,.07);
    carried.rotation.x = .18;
  }
  person.scale.setScalar(scale);
  person.userData.body = body;
  person.userData.head = head;
  person.userData.carried = carried;
  person.userData.pose = pose;
  return person;
}
function rng(seed = 19) {
  return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
}
function rice(parent, center, amount = 95, size = 1) {
  const random = rng(17);
  const group = new THREE.Group();
  group.position.set(...center);
  group.scale.setScalar(size);
  // A soft mound beneath the individual grains gives the food a coherent silhouette.
  sphere(group, [1.22, .24, 1.48], [0, .14, 0], PALETTE.rice);
  const grains = new THREE.InstancedMesh(geometry('rice-grain', () => new THREE.SphereGeometry(1, 10, 8)), material(PALETTE.rice, .65), amount);
  const transform = new THREE.Object3D();
  for (let i = 0; i < amount; i++) {
    const angle = random() * TAU, radius = Math.sqrt(random());
    transform.position.set(Math.cos(angle) * radius * 1.2, .22 + Math.sqrt(1 - radius * radius) * .22 + random() * .035, Math.sin(angle) * radius * 1.42);
    transform.rotation.set(random() * .4, random() * TAU, random() * .5);
    transform.scale.set(.11 + random() * .035, .065, .04);
    transform.updateMatrix();
    grains.setMatrixAt(i, transform.matrix);
  }
  grains.castShadow = grains.receiveShadow = true;
  group.add(grains);
  parent.add(group);
}
function broccoli(parent, center, size = 1) {
  const group = new THREE.Group();
  group.position.set(...center);
  group.scale.setScalar(size);
  // A cut food floret: short pale stalk, visible forks, and a tight crown.
  // The fine buds share one draw call instead of reading as a few green balls.
  mesh(geometry('broccoli-cut-stalk', () => new THREE.CylinderGeometry(.125, .10, .27, 14)), '#aacb8d', group, [0, .135, 0]);
  const lobes = [
    [-.21,.43,.01,.225,.145,.215], [.2,.44,.015,.225,.15,.22],
    [-.075,.535,-.135,.24,.15,.22], [.13,.525,-.12,.205,.14,.21],
    [.01,.43,.205,.225,.14,.19],
  ];
  const up = new THREE.Vector3(0, 1, 0);
  lobes.forEach(([x,y,z,rx,ry,rz]) => {
    const start = new THREE.Vector3(0, .19, 0);
    const end = new THREE.Vector3(x, y-.04, z);
    const direction = end.clone().sub(start);
    const branch = mesh(geometry('broccoli-fork', () => new THREE.CylinderGeometry(.72, 1, 1, 10)), '#95b978', group, start.clone().add(end).multiplyScalar(.5).toArray());
    branch.scale.set(.055, direction.length(), .055);
    branch.quaternion.setFromUnitVectors(up, direction.normalize());
    const crown = mesh(geometry('broccoli-crown', () => new THREE.IcosahedronGeometry(1, 2)), '#46864e', group, [x,y,z]);
    crown.scale.set(rx,ry,rz);
  });
  const perLobe = 42;
  const buds = new THREE.InstancedMesh(
    geometry('broccoli-bud', () => new THREE.IcosahedronGeometry(1, 1)),
    material('#ffffff', .83), lobes.length * perLobe,
  );
  const transform = new THREE.Object3D(), random = rng(63);
  const dark = new THREE.Color('#387a45'), light = new THREE.Color('#74ad63');
  const color = new THREE.Color();
  lobes.forEach(([x,y,z,rx,ry,rz], lobe) => {
    for (let j=0;j<perLobe;j++) {
      const height = 1 - j / (perLobe-1) * 1.18;
      const radial = Math.sqrt(1-height*height);
      const angle = j * 2.399963 + lobe * 1.13;
      transform.position.set(x+Math.cos(angle)*radial*rx, y+height*ry, z+Math.sin(angle)*radial*rz);
      const radius = .026 + random()*.012;
      transform.scale.set(radius, radius*(.83+random()*.27), radius);
      transform.rotation.set(random()*2,angle,random()*2);
      transform.updateMatrix();
      const index = lobe * perLobe + j;
      buds.setMatrixAt(index, transform.matrix);
      color.copy(dark).lerp(light, .2+random()*.65);
      buds.setColorAt(index, color);
    }
  });
  buds.castShadow = buds.receiveShadow = true;
  group.add(buds);
  parent.add(group);
  return group;
}

function beans(parent, center, size = 1) {
  const random = rng(22);
  const group = new THREE.Group();
  group.position.set(...center);
  group.scale.setScalar(size);
  for (let row = 0; row < 5; row++) for (let col = 0; col < 6; col++) {
    const bean = sphere(group, [.17, .1, .12], [(col - 2.5) * .27 + random() * .07, .12 + random() * .06, (row - 2) * .24 + random() * .07], row % 3 ? PALETTE.bean : '#c5795b');
    bean.rotation.y = random() * TAU;
    bean.rotation.z = (random() - .5) * .4;
  }
  parent.add(group);
}
function makeTray() {
  const tray = new THREE.Group();
  box(tray, [7.8, .22, 5.15], [0, 0, 0], PALETTE.tray, .48);
  // Separate inset wells preserve the familiar segmented cafeteria-tray shape.
  box(tray, [3.75, .065, 4.45], [-1.68, .14, 0], PALETTE.trayInside, .3);
  box(tray, [2.7, .065, 2.07], [1.83, .14, -1.18], PALETTE.trayInside, .27);
  box(tray, [2.7, .065, 2.07], [1.83, .14, 1.18], PALETTE.trayInside, .27);
  const ring = roundedPath(7.8, 5.15, .48);
  ring.holes.push(new THREE.Path(roundedPath(7.5, 4.85, .4).getPoints(48).reverse()));
  const rimGeo = geometry('tray-rim', () => {
    const g = new THREE.ExtrudeGeometry(ring, { depth: .15, bevelEnabled: true, bevelSize: .04, bevelThickness: .035, bevelSegments: 3, curveSegments: 10 });
    g.rotateX(-Math.PI / 2);
    return g;
  });
  mesh(rimGeo, PALETTE.tray, tray, [0, .1, 0]);
  box(tray, [.22, .21, 4.7], [.46, .18, 0], PALETTE.tray, .1);
  box(tray, [3.1, .2, .22], [2.03, .18, 0], PALETTE.tray, .1);
  rice(tray, [-1.69, .19, -.05], 120);
  [[1.18,-1.38,.88],[2.14,-1.36,.94],[1.66,-.78,.82],[2.65,-.99,.7]].forEach(([x,z,s]) => broccoli(tray, [x,.21,z], s));
  beans(tray, [1.89,.23,1.14], 1.12);
  return tray;
}

function makeHero() {
  const root = new THREE.Group();
  // A single large sculpture anchors the composition, with a small cast
  // arranged in depth. There is no product-card frame or presentation plinth.
  const specs = [
    { color: PALETTE.lavender, size: 3.6, x: 1.5, z: -.5, turn: .12, tray: true, pose: 'standing' },
    { color: PALETTE.yellow, size: 1.6, x: -3.65, z: .35, turn: .6, tray: true, pose: 'curious' },
    { color: PALETTE.coral, size: 1.35, x: 4.5, z: -.7, turn: -.25, tray: false, pose: 'proud' },
    { color: PALETTE.green, size: 1.12, x: -1.55, z: .9, turn: .15, tray: true, pose: 'greens' },
  ];
  const people = specs.map((spec, i) => {
    const person = makePerson(spec.color, spec.size, spec.tray, spec.pose);
    person.position.set(spec.x, 0, spec.z);
    person.rotation.y = spec.turn;
    Object.assign(person.userData, { baseY: 0, phase: i * 1.7, baseRotation: spec.turn, baseX: spec.x, baseZ: spec.z });
    root.add(person);
    return person;
  });
  let narrow = false;
  return {
    root,
    layout(width) { narrow = width < 700; },
    update(time, pointer, scroll, animate) {
      root.rotation.y = -.16 + pointer.x * .055 + scroll * .22;
      root.rotation.z = pointer.y * .008;
      people.forEach((p, i) => {
        const d = p.userData;
        p.position.x = d.baseX * (narrow ? .65 : 1);
        p.position.z = d.baseZ;
        p.position.y = d.baseY + (animate ? Math.sin(time * 1.1 + d.phase) * (i ? .035 : .065) : 0);
        p.rotation.z = (animate ? Math.sin(time * .72 + d.phase) * .012 : 0) + (i === 0 ? -.025 + scroll * .055 : 0);
        p.rotation.y = d.baseRotation + (i === 0 ? scroll * -.25 + pointer.x * .035 : 0);
        // The hero turns its tray to the viewer as it moves into the intro.
        if (i === 0) d.carried.rotation.x = -.06 - scroll * .12;
      });
    },
  };
}

function makeChair(parent, x, z, rotation = 0) {
  const chair = new THREE.Group();
  chair.position.set(x, 0, z);
  chair.rotation.y = rotation;
  box(chair, [.56,.1,.56], [0,.53,0], PALETTE.slate);
  box(chair, [.56,.62,.08], [0,.83,-.27], PALETTE.slate);
  for (const dx of [-.22,.22]) for (const dz of [-.21,.21]) box(chair, [.045,.52,.045], [dx,.26,dz], '#9e9dab', .015);
  parent.add(chair);
}
function makeTable(parent, x, z) {
  box(parent, [2.45,.16,1.37], [x,1,z], PALETTE.wood, .08);
  for (const dx of [-1.02,1.02]) for (const dz of [-.47,.47]) box(parent, [.09,.9,.09], [x+dx,.47,z+dz], '#be9b76', .02);
  for (const dx of [-.69,.69]) { makeChair(parent,x+dx,z-.98); makeChair(parent,x+dx,z+.98,Math.PI); }
  for (const dx of [-.69,.69]) for (const dz of [-.36,.36]) {
    box(parent, [.49,.04,.32], [x+dx,1.12,z+dz], PALETTE.tray, .025);
    sphere(parent, [.06,.035,.055], [x+dx-.11,1.17,z+dz], PALETTE.rice);
    sphere(parent, [.06,.04,.055], [x+dx+.07,1.17,z+dz], PALETTE.green);
  }
}
function makePlanter(parent, x, z, scale = 1) {
  const group = new THREE.Group();
  group.position.set(x,0,z);
  group.scale.setScalar(scale);
  box(group,[.62,.5,.62],[0,.25,0],'#f6f2ef',.035);
  cylinder(group,.25,.035,[0,.52,0],'#747868');
  for (let i=0;i<7;i++) {
    const angle=i*2.4;
    const leaf=sphere(group,[.105,.35,.11],[Math.cos(angle)*.13,.77+Math.sin(i)*.04,Math.sin(angle)*.13], i%2?PALETTE.leaf:PALETTE.green);
    leaf.rotation.set(Math.sin(angle)*.36,angle,Math.cos(angle)*.36);
  }
  parent.add(group);
}
function roomSign(parent, text, width, position) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(128 * (width - .06) / .35); canvas.height = 128;
  const context = canvas.getContext('2d');
  if (!context) return;
  context.fillStyle = PALETTE.slate;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#f7f5f8';
  context.font = '500 58px sans-serif';
  context.textAlign = 'center'; context.textBaseline = 'middle';
  context.fillText(text, canvas.width / 2, 68);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  box(parent, [width,.4,.09], position, PALETTE.slate, .02);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(width-.06,.35),new THREE.MeshBasicMaterial({map:texture}));
  sign.position.set(position[0],position[1],position[2]+.086);
  parent.add(sign);
}
function makeStory() {
  const root = new THREE.Group();
  box(root,[12.2,.28,8.6],[0,-.3,0],PALETTE.platform,.28);
  box(root,[12,.14,8.4],[0,-.06,0],PALETTE.cream,.24);
  const lines = new THREE.Group();
  const lineMat = new THREE.LineBasicMaterial({ color:'#e2d6c8', transparent:true, opacity:.6 });
  for(let x=-5;x<=5;x++) lines.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x,.058,-4),new THREE.Vector3(x,.058,4)]),lineMat));
  for(let z=-4;z<=4;z++) lines.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-5.85,.058,z),new THREE.Vector3(5.85,.058,z)]),lineMat));
  root.add(lines);
  // A low cutaway wall and serving counter carry the simulation's room language.
  box(root,[12,.86,.18],[0,.39,-4.09],'#eee9e8',.03);
  box(root,[.18,.86,8.25],[-5.91,.39,0],'#eee9e8',.03);
  box(root,[5.15,1.05,1.18],[-2.18,.55,-2.52],'#b2b2bd',.07);
  box(root,[5.38,.13,1.36],[-2.18,1.14,-2.52],'#d1d2da',.06);
  box(root,[5.42,.1,.31],[-2.18,1.85,-2.85],'#e1dfe6',.03);
  for(const x of [-4.65,.3]) box(root,[.065,.7,.065],[x,1.5,-2.85],'#8e97ad',.02);
  for(let i=0;i<3;i++) {
    box(root,[1.2,.07,.68],[-3.9+i*1.67,1.24,-2.46],PALETTE.trayInside,.07);
    for(let j=0;j<5;j++) sphere(root,[.14,.07,.13],[-4.27+i*1.67+j*.19,1.32,-2.47],[PALETTE.bean,PALETTE.rice,PALETTE.green][i]);
  }
  roomSign(root,'Food serving',5.32,[-2.18,2.24,-3.12]);
  roomSign(root,'Tray return',3.24,[4.23,1.94,-3.16]);
  makeTable(root,-1.9,.6);
  makeTable(root,1.8,1.37);
  for(let i=0;i<3;i++) {
    box(root,[.95,1.08,.91],[3.16+i*1.07,.57,-2.63],'#969eb2',.035);
    box(root,[.98,.095,.96],[3.16+i*1.07,1.16,-2.63],[PALETTE.bean,PALETTE.rice,PALETTE.green][i],.03);
  }
  [[-4.8,2.9],[5,3.25],[.75,-3.3]].forEach(([x,z])=>makePlanter(root,x,z,1.15));
  const colors=[PALETTE.lavender,PALETTE.yellow,PALETTE.coral,PALETTE.blue,PALETTE.green,'#b9a6e3','#e5b27c','#81bccc'];
  const people=CAFETERIA_ROUTES.map((route,i)=>{
    const p=makePerson(colors[i],.66,true,i===7?'curious':'standing');
    const pose=sampleCafeteriaRoute(route,route.phase);
    p.position.set(pose.x,.02,pose.z);p.rotation.y=pose.heading;
    Object.assign(p.userData,{route,clock:route.phase,pose,heading:pose.heading,walking:pose.moving,lift:pose.state==='eat'?.79:0,initialized:false});
    root.add(p);return p;
  });
  let simulationTime=0;
  let traffic=createCafeteriaTraffic();
  // This clock advances only while the overview is visible and motion is on.
  // Close-up chapters and pause/resume preserve every diner's exact route pose.
  return { root, update(_time,pointer,_scroll,animate,context={}) {
    const running=animate&&context.chapter===3;
    const delta=running?context.delta||0:0;
    simulationTime+=delta;
    if(delta)traffic=advanceCafeteriaTraffic(traffic,delta);
    if(animate)root.rotation.y=-.025+pointer.x*.008;
    const turn=delta?1-Math.exp(-delta*9):0;
    people.forEach((p,i)=>{
      const d=p.userData;
      if(!delta&&d.initialized)return;
      const actor=traffic[i],pose=actor.pose,blocked=actor.blocked;
      d.clock=actor.clock;
      p.position.x=pose.x;p.position.z=pose.z;
      if(turn){
        const difference=Math.atan2(Math.sin(pose.heading-d.heading),Math.cos(pose.heading-d.heading));
        d.heading+=difference*turn;
      }
      p.rotation.y=d.heading;
      const step=d.clock*8.5+i*1.7;
      const walking=pose.moving&&!blocked;
      p.position.y=.02+(walking?Math.abs(Math.sin(step))*.04:Math.sin(simulationTime*1.2+i)*.009);
      p.rotation.z=walking?Math.sin(step)*.025:Math.sin(simulationTime*.9+i)*.01;
      const eating=pose.state==='eat';
      // Lift the tray onto the table at the end stop. The final approach docks
      // it before the diner begins eating, so it never travels through the wood.
      const approach=pose.docking;
      const targetLift=eating?.79:approach?.79*Math.min(1,pose.progress/.6):0;
      d.lift+= (targetLift-d.lift)*(delta?1-Math.exp(-delta*11):d.initialized?0:1);
      d.initialized=true;
      d.carried.position.y=d.lift;
      d.carried.visible=pose.carrying;
      d.food.visible=pose.food>.025;
      // Shrink around the food's base, not the tray origin, during the meal.
      const foodAmount=Math.max(.001,Math.cbrt(pose.food));
      d.food.scale.set(1,foodAmount,1);d.food.position.y=.84*(1-foodAmount);
      d.pose=pose;
    });
  }};

}

const smoothstep = t => t * t * (3 - 2 * t);
const STORY_SHOTS = [
  { target: [-2.1, .6, -2.2], camera: [10.6, 14.2, 20.5], span: 6.3 },
  { target: [-.05, .45, 1.1], camera: [8.6, 16, 21.2], span: 6.9 },
  { target: [3.95, .65, -2.4], camera: [12.8, 13.5, 18.6], span: 6.15 },
  { target: [0, .3, 0], camera: [10.6, 16, 21.2], span: 10.2 },
];

class Stage {
  constructor(canvas, kind) {
    this.canvas=canvas;
    this.kind=kind;
    this.fallback=document.getElementById(kind==='hero'?'heroFallback':'storyFallback');
    this.visible=false;
    this.ready=false;
    this.failed=false;
    this.frame=0;
    this.last=0;
    this.elapsed=0;
    this.pointer={x:0,y:0};
    this.targetPointer={x:0,y:0};
    this.storyIndex=kind==='story'?Math.round(clamp(Number(document.getElementById('storyVisual')?.dataset.stage)||0,0,3)):0;
    this.storyProgress=null;
    this.viewSpan=10;
    this.aspect=1;
    this.viewTarget=new THREE.Vector3(0,kind==='hero'?4.7:.6,0);
    this.viewOffset=new THREE.Vector3(...(kind==='hero'?[4,6,17]:STORY_SHOTS[this.storyIndex].camera));
    this.wantedTarget=new THREE.Vector3();
    this.wantedOffset=new THREE.Vector3();
    this.cameraRight=new THREE.Vector3();
    this.cameraUp=new THREE.Vector3(0,1,0);
    this.nextTarget=new THREE.Vector3();
    this.nextOffset=new THREE.Vector3();
    this.hasFrame=false;
    this.scene=new THREE.Scene();
    this.camera=new THREE.OrthographicCamera(-10,10,6,-6,.1,100);
    this.renderer=new THREE.WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:'low-power'});
    this.renderer.setClearColor(PALETTE.field,0);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,window.innerWidth<700?1.35:1.7));
    this.renderer.outputColorSpace=THREE.SRGBColorSpace;
    this.renderer.toneMapping=THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure=1.06;
    this.renderer.shadowMap.enabled=true;
    this.renderer.shadowMap.type=THREE.PCFShadowMap;
    this.scene.add(new THREE.HemisphereLight('#ffffff','#a9c4b0',1.9));
    const sun=new THREE.DirectionalLight('#fff3de',2.8);
    sun.position.set(-7,15,9);
    sun.castShadow=true;
    const shadowSize=window.innerWidth<700?1024:1536;
    sun.shadow.mapSize.set(shadowSize,shadowSize);
    Object.assign(sun.shadow.camera,{left:-11,right:11,top:11,bottom:-11,near:.1,far:40});
    sun.shadow.bias=-.00035;
    sun.shadow.normalBias=.035;
    sun.shadow.radius=4;
    this.scene.add(sun);
    const fill=new THREE.DirectionalLight('#e2f2e6',.9);fill.position.set(7,5,-7);this.scene.add(fill);
    const floor=mesh(geometry('shadow-floor',()=>new THREE.PlaneGeometry(100,100)),new THREE.ShadowMaterial({color:'#5f7a66',opacity:.14}),this.scene,[0,-.435,0]);
    floor.rotation.x=-Math.PI/2;floor.castShadow=false;
    this.model=kind==='hero'?makeHero():makeStory();
    
    this.scene.add(this.model.root);
    this.canvas.style.touchAction='pan-y';
    this.resize=()=>{this.layout();this.request();};
    this.ro=new ResizeObserver(this.resize);this.ro.observe(canvas);
    this.io=new IntersectionObserver(([entry])=>{this.visible=entry.isIntersecting;this.sync();},{rootMargin:'100px'});this.io.observe(canvas);
    this.onPointer=(event)=>{
      if(!motionEnabled||event.pointerType==='touch')return;
      const r=this.canvas.getBoundingClientRect();
      this.targetPointer.x=clamp((event.clientX-r.left)/r.width*2-1,-1,1);
      this.targetPointer.y=clamp((event.clientY-r.top)/r.height*2-1,-1,1);
      this.request();
    };
    this.onLeave=()=>{this.targetPointer.x=this.targetPointer.y=0;};
    canvas.parentElement?.addEventListener('pointermove',this.onPointer,{passive:true});
    canvas.parentElement?.addEventListener('pointerleave',this.onLeave);
    canvas.addEventListener('webglcontextlost',event=>{event.preventDefault();this.fail();});
    this.layout();
    this.draw(0);
    stages.add(this);
  }
  layout(){
    const width=this.canvas.clientWidth,height=this.canvas.clientHeight;
    if(!width||!height)return;
    const pixelRatio=Math.min(window.devicePixelRatio||1,window.innerWidth<700?1.35:1.7);
    if(this.renderer.getPixelRatio()!==pixelRatio)this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width,height,false);
    const aspect=width/height;
    this.aspect=aspect;
    const span=this.kind==='hero'?Math.max(10.6,(width<700?7.8:9.8)/aspect):Math.max(6.3,7.5/aspect);
    this.viewSpan=span;
    this.camera.left=-span*aspect/2;this.camera.right=span*aspect/2;this.camera.top=span/2;this.camera.bottom=-span/2;
    this.camera.updateProjectionMatrix();
    this.model.layout?.(width,height);
    this.hasFrame=false;
  }
  setChapter(index,progress){
    this.storyIndex=index;
    this.storyProgress=Number.isFinite(progress)?clamp(progress):null;
    if(this.visible)this.request();
  }
  sync(){
    if(document.hidden||!this.visible||this.failed){cancelAnimationFrame(this.frame);this.frame=0;this.last=0;return;}
    this.request();
  }
  request(){if(!this.frame&&!this.failed&&!document.hidden)this.frame=requestAnimationFrame(t=>this.draw(t));}
  draw(time){
    this.frame=0;
    if(this.failed||document.hidden)return;
    try{
      const delta=this.last?Math.min((time-this.last)/1000,.06):0;this.last=time;
      const animated=motionEnabled;
      if(animated)this.elapsed+=delta;
      this.pointer.x=lerp(this.pointer.x,animated?this.targetPointer.x:0,.045);
      this.pointer.y=lerp(this.pointer.y,animated?this.targetPointer.y:0,.045);
      const r=this.canvas.getBoundingClientRect();
      const heroRect=this.kind==='hero'?this.canvas.closest('section')?.getBoundingClientRect():null;
      const scroll=heroRect?clamp(-heroRect.top/Math.max(1,heroRect.height)):0;
      this.model.update(this.elapsed,this.pointer,animated?scroll:0,animated,{chapter:this.storyIndex,delta:animated&&this.visible?delta:0});
      let wantedSpan;
      if(this.kind==='hero') {
        wantedSpan = Math.max(10.6, (this.canvas.clientWidth < 700 ? 7.8 : 9.8) / this.aspect);
        // Frame the cast higher so the opening viewport has less empty space.
        this.wantedTarget.set(this.aspect < .8 ? 0 : .35, this.aspect < .8 ? 3.5 : 3.45, 0);
        this.wantedOffset.set(4,6,17);
      } else {
        const scaled = this.storyProgress === null ? this.storyIndex : this.storyProgress * 4;
        const current = Math.min(3,Math.floor(scaled));
        const next = Math.min(3,current+1);
        const glide = this.storyProgress === null ? 0 : smoothstep(clamp((scaled-current-2/3)*3));
        const shot = STORY_SHOTS[current], destination = STORY_SHOTS[next];
        this.wantedTarget.set(...shot.target).lerp(this.nextTarget.set(...destination.target),glide);
        this.wantedOffset.set(...shot.camera).lerp(this.nextOffset.set(...destination.camera),glide);
        const span = lerp(shot.span,destination.span,glide) * (1 + .055 * Math.sin(glide * Math.PI));
        const minimumWidth = lerp(current === 3 ? 13.5 : 7.6, next === 3 ? 13.5 : 7.6, glide);
        wantedSpan = Math.max(span, minimumWidth / this.aspect);
        // Leave the lower-right caption clear. The room occupies the full
        // viewport and the selected station stays near its visual center.
        this.cameraRight.crossVectors(this.cameraUp,this.wantedOffset).normalize();
        this.wantedTarget.addScaledVector(this.cameraRight, wantedSpan * this.aspect * (this.aspect > 1.1 ? .055 : 0));
        if(this.aspect < .8) this.wantedTarget.y += .55;
      }
      const damping = animated && this.hasFrame ? 1-Math.exp(-Math.max(delta,.016)*5.5) : 1;
      this.viewTarget.lerp(this.wantedTarget,damping);
      this.viewOffset.lerp(this.wantedOffset,damping);
      this.viewSpan=lerp(this.viewSpan,wantedSpan,damping);
      this.camera.left=-this.viewSpan*this.aspect/2;this.camera.right=this.viewSpan*this.aspect/2;this.camera.top=this.viewSpan/2;this.camera.bottom=-this.viewSpan/2;
      this.camera.updateProjectionMatrix();
      this.camera.position.copy(this.viewTarget).add(this.viewOffset);
      this.camera.lookAt(this.viewTarget);
      this.hasFrame=true;
      this.renderer.render(this.scene,this.camera);
      // Capture consumers must copy WebGL pixels before the drawing buffer clears.
      if(this.kind==='hero')this.canvas.dispatchEvent(new CustomEvent('traycer:hero-frame'));
      if(!this.ready){
        this.ready=true;
        this.canvas.dataset.ready='true';
        this.canvas.style.opacity='1';
        this.fallback?.setAttribute('hidden','');
        this.fallback?.setAttribute('aria-hidden','true');
        document.dispatchEvent(new CustomEvent('traycer:scene-ready',{detail:{scene:this.kind}}));
      }
      if(this.visible&&animated)this.request();
    }catch(error){this.fail(error);}
  }
  fail(error){
    this.failed=true;cancelAnimationFrame(this.frame);this.frame=0;
    this.canvas.style.opacity='0';this.canvas.dataset.ready='false';
    this.fallback?.removeAttribute('hidden');this.fallback?.removeAttribute('aria-hidden');
    if(error)console.warn('Traycer illustration unavailable:',error.message);
  }
}

function refreshMotion(){for(const stage of stages){stage.targetPointer.x=stage.targetPointer.y=0;stage.sync();}}
motionQuery.addEventListener('change',()=>{motionEnabled=!motionQuery.matches;refreshMotion();});
document.addEventListener('traycer:motion',event=>{motionEnabled=Boolean(event.detail?.enabled);refreshMotion();});
document.addEventListener('traycer:chapter',event=>{
  const index=Math.round(clamp(Number(event.detail?.index)||0,0,3));
  const progress=Number(event.detail?.progress);
  for(const stage of stages)if(stage.kind==='story')stage.setChapter(index,Number.isFinite(progress)?progress:undefined);
});
document.addEventListener('visibilitychange',()=>{for(const stage of stages)stage.sync();});
for(const [id,kind] of [['heroCanvas','hero'],['storyCanvas','story']]){
  const canvas=document.getElementById(id);
  if(!canvas)continue;
  try{new Stage(canvas,kind);}catch(error){
    canvas.style.opacity='0';
    console.warn('Traycer illustration unavailable:',error.message);
  }
}
