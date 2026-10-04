import { LAYOUT } from '../config/layout'
import { MENUS } from '../config/menus'
import { AGENT_COLORS, SIM_PARAMS } from '../config/sim'
import { runToCompletion } from './engine'
import { summarize } from './metrics'

self.onmessage=(event:MessageEvent<{seed:number}>)=>{
  try{
    const result=Object.fromEntries(MENUS.map(menu=>[menu.id,summarize(runToCompletion({layout:LAYOUT,menu,params:SIM_PARAMS,agentColors:AGENT_COLORS,seed:event.data.seed}))]))
    self.postMessage({result})
  }catch(error){self.postMessage({error:(error as Error).message})}
}
