/** A small menu rehearsal. Illustrative geometry, not a prediction engine. */
import * as THREE from './vendor/three.module.min.js';

const COLORS = {
  floor: '#f0e8dc', edge: '#a7bfab', slate: '#515b7e', steel: '#abb1c2',
  wood: '#d9b48b', tray: '#41495c', rice: '#fff5d9', bean: '#b96c50',
  lavender: '#8fcfa3', yellow: '#edc96c', coral: '#eb957e', blue: '#84a8dd',
  mint: '#91c8a3', pink: '#d79fbd', leaf: '#729771',
};
// Volume ratios mirror the menu presets; they say nothing about future waste.
const FOOD_RATIOS = Object.fromEntries([...document.querySelectorAll('[data-portion]')].map(item => [
  item.dataset.portion, Number(item.dataset.proposed) / Number(item.dataset.baseline),
]));
const clamp = value => Math.min(1, Math.max(0, value));
const materials = new Map();
const geometries = new Map();
const reusableSphere = new THREE.SphereGeometry(1, 22, 14);
const reusableCapsule = new THREE.CapsuleGeometry(.2, .38, 8, 20);

function material(color) {
  if (!materials.has(color)) materials.set(color, new THREE.MeshStandardMaterial({ color, roughness: .53, metalness: .015 }));
  return materials.get(color);
}
function roundedGeometry(width, height, depth, radius) {
  const key = [width, height, depth, radius].join(':');
  if (!geometries.has(key)) {
    const left = -width / 2, back = -depth / 2, shape = new THREE.Shape();
    shape.moveTo(left + radius, back);
    shape.lineTo(left + width - radius, back);
    shape.quadraticCurveTo(left + width, back, left + width, back + radius);
    shape.lineTo(left + width, back + depth - radius);
    shape.quadraticCurveTo(left + width, back + depth, left + width - radius, back + depth);
    shape.lineTo(left + radius, back + depth);
    shape.quadraticCurveTo(left, back + depth, left, back + depth - radius);
    shape.lineTo(left, back + radius);
    shape.quadraticCurveTo(left, back, left + radius, back);
    const geometry = new THREE.ExtrudeGeometry(shape, {
      depth: height, bevelEnabled: true, bevelSegments: 2, curveSegments: 6,
      bevelSize: Math.min(.022, height / 5), bevelThickness: Math.min(.022, height / 5),
    });
    geometry.rotateX(-Math.PI / 2);
    geometry.translate(0, -height / 2, 0);
    geometries.set(key, geometry);
  }
  return geometries.get(key);
}
function mesh(parent, geometry, color, position) {
  const result = new THREE.Mesh(geometry, material(color));
  result.position.set(...position);
  result.castShadow = result.receiveShadow = true;
  parent.add(result);
  return result;
}
function box(parent, size, position, color, radius = .06) {
  return mesh(parent, roundedGeometry(...size, radius), color, position);
}
function sphere(parent, size, position, color) {
  const result = mesh(parent, reusableSphere, color, position);
  result.scale.set(...(Array.isArray(size) ? size : [size, size, size]));
  return result;
}

function buildRoom() {
  const root = new THREE.Group();
  const portions = [];
  const diners = [];
  box(root, [7.8,.2,5.25], [0,-.15,0], COLORS.edge, .23);
  box(root, [7.72,.09,5.17], [0,-.005,0], COLORS.floor, .23);
  const gridMaterial = new THREE.LineBasicMaterial({ color: '#d9cebf', transparent: true, opacity: .45 });
  const gridPoints = [];
  for(let x=-3.2;x<3.3;x+=.8) gridPoints.push(new THREE.Vector3(x,.043,-2.42),new THREE.Vector3(x,.043,2.42));
  for(let z=-2.0;z<2.1;z+=.8) gridPoints.push(new THREE.Vector3(-3.65,.043,z),new THREE.Vector3(3.65,.043,z));
  root.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(gridPoints),gridMaterial));
  box(root,[7.68,.42,.12],[0,.21,-2.5],'#e9e6e9',.025);
  box(root,[.12,.42,5.02],[-3.78,.21,0],'#e9e6e9',.025);

  function tray(parent, position, angle = 0, empty = false) {
    const group = new THREE.Group(); group.position.set(...position); group.rotation.y = angle;
    box(group,[.63,.055,.4],[0,0,0],COLORS.tray,.045);
    box(group,[.23,.014,.3],[-.155,.04,0],'#5c667d',.025);
    if (!empty) {
      const portion = new THREE.Group(); portion.position.set(-.15,.047,0);
      sphere(portion,[.105,.056,.127],[0,.018,0],COLORS.rice);
      for (let i=0;i<10;i++) {
        const a=i*2.4, radius=.025+((i*7)%9)*.007;
        const grain=sphere(portion,[.018,.011,.009],[Math.cos(a)*radius,.06+(i%3)*.005,Math.sin(a)*radius],COLORS.rice);
        grain.rotation.y=a;
      }
      portions.push({group:portion,ratio:FOOD_RATIOS.rice}); group.add(portion);
      const beans=new THREE.Group();beans.position.set(.105,.045,-.045);group.add(beans);
      for(let i=0;i<3;i++) sphere(beans,[.042,.032,.036],[-.025+(i%2)*.055,.019,-.025+Math.floor(i/2)*.052],COLORS.bean);
      portions.push({group:beans,ratio:FOOD_RATIOS.bean});
      const salad=new THREE.Group();salad.position.set(.12,.045,.085);group.add(salad);
      for(let i=0;i<3;i++) sphere(salad,[.047,.045,.046],[-.025+(i%2)*.05,.023,-.02+Math.floor(i/2)*.04],COLORS.mint);
      portions.push({group:salad,ratio:FOOD_RATIOS.salad});
    }
    parent.add(group); return group;
  }
  function chair(x,z,angle=0) {
    const group=new THREE.Group();group.position.set(x,0,z);group.rotation.y=angle;
    box(group,[.47,.065,.45],[0,.38,0],COLORS.slate,.045);
    box(group,[.47,.43,.065],[0,.59,-.2],COLORS.slate,.035);
    for(const dx of [-.17,.17]) for(const dz of [-.16,.16]) box(group,[.035,.38,.035],[dx,.18,dz],'#949bad',.008);
    root.add(group);
  }
  function table(x,z) {
    box(root,[2.25,.12,1.15],[x,.75,z],COLORS.wood,.075);
    for(const dx of [-.9,.9]) for(const dz of [-.39,.39]) box(root,[.075,.68,.075],[x+dx,.37,z+dz],'#b69370',.02);
    chair(x-.5,z-.86);chair(x+.5,z-.86);
    chair(x-.5,z+.86,Math.PI);chair(x+.5,z+.86,Math.PI);
    for(const dx of [-.5,.5]) for(const dz of [-.28,.28]) tray(root,[x+dx,.845,z+dz],dz>0?Math.PI:0);
  }
  table(-1.75,.72);table(1.45,.72);

  // A compact serving line gives the adjustment an obvious menu context.
  box(root,[4.85,.72,.7],[-.4,.4,-1.73],COLORS.steel,.055);
  box(root,[5.02,.09,.88],[-.4,.82,-1.73],'#d8dbe2',.055);
  for(let i=0;i<3;i++) {
    const x=-1.94+i*1.52;
    box(root,[1.1,.07,.53],[x,.9,-1.71],COLORS.tray,.045);
    const food=new THREE.Group();food.position.set(x,.915,-1.71);root.add(food);
    for(let j=0;j<5;j++) sphere(food,[.105,.055,.12],[-.36+j*.18,.05,0],[COLORS.bean,COLORS.rice,COLORS.mint][i]);
    portions.push({group:food,ratio:[FOOD_RATIOS.bean,FOOD_RATIOS.rice,FOOD_RATIOS.salad][i]});
  }
  for(const x of [-2.68,1.88]) box(root,[.045,.5,.045],[x,1.1,-2],'#949bad',.014);
  box(root,[4.82,.065,.23],[-.4,1.38,-2],'#d7dbe4',.025);

  function person(color,x,z,angle,carrying,lean=0) {
    const group=new THREE.Group();group.position.set(x,.06,z);group.rotation.y=angle;
    const figure=new THREE.Group();figure.rotation.z=lean;group.add(figure);
    mesh(figure,reusableCapsule,color,[0,.39,0]);
    sphere(figure,.205,[lean*-.24,.965,0],color);
    if(carrying) tray(figure,[0,.57,.3],0);
    root.add(group);diners.push({group,figure,lean,phase:diners.length*1.8,standing:carrying});
  }
  person(COLORS.lavender,-2.25,-.1,.1,false,.035);
  person(COLORS.yellow,-1.25,1.56,Math.PI,false,-.045);
  person(COLORS.coral,.95,-.1,-.2,false,.02);
  person(COLORS.blue,1.95,1.56,Math.PI,false,-.025);
  person(COLORS.mint,-2.8,-.86,.3,true,-.07);
  person(COLORS.pink,.05,1.98,-.5,true,.06);

  for(const [x,z] of [[3.1,-1.75],[-3.1,1.9]]) {
    box(root,[.43,.35,.43],[x,.2,z],'#eee9e2',.04);
    for(let i=0;i<5;i++) {
      const a=i*2.4;
      const leaf=sphere(root,[.075,.24,.07],[x+Math.cos(a)*.09,.53+(i%2)*.04,z+Math.sin(a)*.09],COLORS.leaf);
      leaf.rotation.set(Math.sin(a)*.28,a,Math.cos(a)*.28);
    }
  }
  return {root,portions,diners};
}

class PlanningScene {
  constructor(canvas) {
    this.canvas=canvas;
    this.parent=document.getElementById('planningVisual') || canvas.parentElement;
    this.fallback=document.getElementById('planningFallback');
    this.media=matchMedia('(prefers-reduced-motion: reduce)');
    this.motion=!this.media.matches&&!document.body.classList.contains('motion-off');
    this.mode=this.parent?.dataset.scenario==='adjusted'?'adjusted':'baseline';
    this.adjustment=this.mode==='adjusted'?1:0;
    this.visible=false;this.failed=false;this.ready=false;this.frame=0;this.last=0;this.elapsed=0;
    this.pointer=0;this.wantedPointer=0;
    this.scene=new THREE.Scene();
    this.camera=new THREE.OrthographicCamera(-5,5,4,-4,.1,80);
    this.renderer=new THREE.WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:'low-power'});
    this.renderer.setClearColor('#343b57',0);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.5));
    this.renderer.outputColorSpace=THREE.SRGBColorSpace;
    this.renderer.toneMapping=THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure=1.05;
    this.renderer.shadowMap.enabled=true;
    this.renderer.shadowMap.type=THREE.PCFShadowMap;
    this.scene.add(new THREE.HemisphereLight('#fff9ee','#8aa591',2.05));
    const sun=new THREE.DirectionalLight('#fff6de',2.8);sun.position.set(-5,9,8);sun.castShadow=true;
    sun.shadow.mapSize.set(1024,1024);Object.assign(sun.shadow.camera,{left:-7,right:7,top:7,bottom:-7,near:.1,far:30});
    sun.shadow.normalBias=.025;sun.shadow.bias=-.0001;this.scene.add(sun);
    const fill=new THREE.DirectionalLight('#d9efde',.8);fill.position.set(5,4,-6);this.scene.add(fill);
    this.model=buildRoom();this.scene.add(this.model.root);
    this.resizeObserver=new ResizeObserver(()=>{this.resize();this.request();});this.resizeObserver.observe(canvas);
    this.intersectionObserver=new IntersectionObserver(([entry])=>{this.visible=entry.isIntersecting;this.sync();},{rootMargin:'80px'});this.intersectionObserver.observe(canvas);
    this.parent?.addEventListener('pointermove',event=>{
      if(!this.motion||event.pointerType==='touch')return;
      const rect=canvas.getBoundingClientRect();this.wantedPointer=clamp((event.clientX-rect.left)/rect.width)*2-1;this.request();
    },{passive:true});
    this.parent?.addEventListener('pointerleave',()=>{this.wantedPointer=0;this.request();});
    document.addEventListener('traycer:scenario',event=>{
      if(!['baseline','adjusted'].includes(event.detail?.mode))return;
      this.mode=event.detail.mode;canvas.dataset.scenario=this.mode;
      if(this.parent)this.parent.dataset.scenario=this.mode;
      this.request();
    });
    document.addEventListener('traycer:motion',event=>{this.motion=Boolean(event.detail?.enabled)&&!this.media.matches;this.wantedPointer=0;this.sync();});
    this.media.addEventListener('change',()=>{this.motion=!this.media.matches&&!document.body.classList.contains('motion-off');this.wantedPointer=0;this.sync();});
    document.addEventListener('visibilitychange',()=>this.sync());
    canvas.addEventListener('webglcontextlost',event=>{event.preventDefault();this.fail();});
    this.resize();this.draw(0);
  }
  resize() {
    const width=this.canvas.clientWidth,height=this.canvas.clientHeight;if(!width||!height)return;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.5));
    this.renderer.setSize(width,height,false);
    const aspect=width/height,span=Math.max(5.7,10.25/aspect);
    this.camera.left=-span*aspect/2;this.camera.right=span*aspect/2;this.camera.top=span/2;this.camera.bottom=-span/2;
    this.camera.updateProjectionMatrix();
    const target=new THREE.Vector3(0,width<450?.18:.24,0);
    this.camera.position.copy(target).add(new THREE.Vector3(10,width<450?11.5:9,15));this.camera.lookAt(target);
  }
  request() {
    if(this.frame||this.failed||document.hidden||!this.visible)return;
    this.frame=requestAnimationFrame(time=>this.draw(time));
  }
  sync() {
    if(document.hidden||!this.visible){cancelAnimationFrame(this.frame);this.frame=0;this.last=0;return;}
    this.request();
  }
  draw(time) {
    this.frame=0;if(this.failed||document.hidden)return;
    try {
      const delta=this.last?Math.min((time-this.last)/1000,.05):0;this.last=time;
      if(this.motion)this.elapsed+=delta;
      const target=this.mode==='adjusted'?1:0;
      const easing=this.motion?1-Math.exp(-Math.max(delta,.016)*6):1;
      this.adjustment+=(target-this.adjustment)*easing;
      this.pointer+=((this.motion?this.wantedPointer:0)-this.pointer)*easing;
      this.model.root.rotation.y=-.045+this.pointer*.018;
      this.model.portions.forEach(({group,ratio})=>group.scale.setScalar(Math.cbrt(1+(ratio-1)*this.adjustment)));
      this.model.diners.forEach(({group,figure,lean,phase,standing})=>{
        figure.rotation.z=lean+(this.motion?Math.sin(this.elapsed*.75+phase)*.009:0);
        group.position.y=.06+(this.motion&&standing?Math.sin(this.elapsed*1.15+phase)*.008:0);
      });
      this.renderer.render(this.scene,this.camera);
      if(!this.ready){
        this.ready=true;this.canvas.dataset.ready='true';this.canvas.dataset.scenario=this.mode;this.canvas.style.opacity='1';
        this.fallback?.setAttribute('hidden','');this.fallback?.setAttribute('aria-hidden','true');
        if(this.fallback)this.fallback.style.display='none';
        this.parent?.classList.add('scene-ready');
        document.dispatchEvent(new CustomEvent('traycer:scene-ready',{detail:{scene:'planning'}}));
      }
      if(this.motion||Math.abs(target-this.adjustment)>.001)this.request();
    } catch(error){this.fail(error);}
  }
  fail(error) {
    this.failed=true;cancelAnimationFrame(this.frame);this.frame=0;
    this.canvas.dataset.ready='false';this.canvas.style.opacity='0';
    this.fallback?.removeAttribute('hidden');this.fallback?.removeAttribute('aria-hidden');
    if(this.fallback)this.fallback.style.display='';
    this.parent?.classList.remove('scene-ready');
    if(error)console.warn('Traycer menu preview unavailable:',error.message);
  }
}

const canvas=document.getElementById('planningCanvas');
if(canvas){
  try{new PlanningScene(canvas);}catch(error){
    canvas.dataset.ready='false';canvas.style.opacity='0';
    const fallback=document.getElementById('planningFallback');fallback?.removeAttribute('hidden');fallback?.removeAttribute('aria-hidden');
    console.warn('Traycer menu preview unavailable:',error.message);
  }
}
