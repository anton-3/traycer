import type { Config } from '../../../packages/sim-core/src/types'
export interface DemoBundle {
  testId:string; recommendationId:string; previewRunId:string|null; previewConfiguration:Config;
  cameraReference:{gramsPerTray:number};
  test:{comparison:{baseline:number;candidate:number;savingsPercent:number|null;verdict:string}};
}
export function cachedDemo():DemoBundle|null {try{return JSON.parse(localStorage.getItem('traycer:demo-bundle')??'null')}catch{return null}}
export async function loadDemo():Promise<DemoBundle|null>{
  try{const response=await fetch('/core-loop/demo',{cache:'no-store'});if(!response.ok)throw Error('Saved bundle unavailable');const bundle=await response.json();try{localStorage.setItem('traycer:demo-bundle',JSON.stringify(bundle))}catch{}return bundle}
  catch(error){console.warn('Saved bundle:',error);return cachedDemo()}
}
export function completedCaption(bundle:DemoBundle){const c=bundle.test.comparison;return `Completed test: ${c.savingsPercent===null?'—':`${Math.abs(c.savingsPercent).toFixed(1)}% ${c.savingsPercent<0?'more':'less'} waste`} · ${c.baseline.toFixed(1)} → ${c.candidate.toFixed(1)} g/tray · ${c.verdict}`}
export function runningCaption(reference:number,grams:number,trays:number){if(!trays||!reference)return `Running estimate: — · ${trays} returned trays`;const mean=grams/trays,savings=(reference-mean)/reference*100;return `Running estimate: ${Math.abs(savings).toFixed(1)}% ${savings<0?'more':'less'} waste · ${mean.toFixed(1)} g/tray · ${trays} returned trays`}
