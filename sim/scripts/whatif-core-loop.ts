// Instant what-if for the Relay characters: the selected candidate menu with one dish's serving
// ceiling changed, run through the scripted engine (no model calls, about a second per run).
// Usage: whatif-core-loop.ts <demo.json> <baseline food id> <grams>...   Prints one JSON object.
import {readFileSync} from 'node:fs';
import {createState,advance,applyDecision,scriptedDecision,contextFor,validateConfig,type Config} from '@traycer/sim-core';
const [file,food,...ceilings]=process.argv.slice(2);
const demo=JSON.parse(readFileSync(file,'utf8'));
const candidate=validateConfig(demo.test.configurations.candidate);
const dish=candidate.menu.find(item=>(item.preferenceKey??item.id)===food);
if(!dish)throw Error('No candidate dish is made from '+food);
function leftPerTray(config:Config){
  const s=createState('what-if',config);
  for(let i=0;i<18000&&s.status!=='stopped';i++){
    advance(s,200);for(const j of Object.values(s.jobs))if(s.jobs[j.id])applyDecision(s,j.id,scriptedDecision(contextFor(s,s.students[j.studentId])),'scripted');
    s.waste=[];s.messages=[];s.events=[];s.completed=[];
  }
  if(s.status!=='stopped')throw Error('Scripted cohort stuck');
  const returns=s.metrics.completedReturns!;return (returns.byFood[dish!.id]?.waste??0)/returns.trays;
}
const estimates=Object.fromEntries(ceilings.map(text=>{
  const grams=Number(text);if(!Number.isInteger(grams)||grams<=0)throw Error('Invalid serving ceiling');
  return [grams,leftPerTray(validateConfig({...candidate,menu:candidate.menu.map(item=>item.id===dish.id?{...item,maxGrams:grams}:item)}))];
}));
console.log(JSON.stringify({dishId:dish.id,dishName:dish.name,currentCeiling:dish.maxGrams,estimates}));
