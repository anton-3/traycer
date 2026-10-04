import { DEFAULT_APPEARANCE } from '../../../packages/sim-core/src/characters'
import type { AgentAppearance } from '../../../packages/sim-core/src/types'
export type { AgentAppearance } from '../../../packages/sim-core/src/types'
export { DEFAULT_APPEARANCE }

export type ShirtGraphic = { width:number; height:number; centerY:number }
  & ({kind:'polygon';color:string;points:readonly (readonly [number,number])[]} | {kind:'image';url:string})
export interface FabricPattern { kind:'camo'; colors:readonly string[]; seed:number }
export interface ShirtDefinition { name:string; color:string; hemY:number; graphic?:ShirtGraphic; pattern?:FabricPattern }
export interface HatDefinition { name:string; shape:'snapback'|'helmet';color:string;height:number;graphic?:ShirtGraphic }
const HEM=-0.174
const M:readonly (readonly [number,number])[]=[
  [0,1],[.3,1],[.5,.614],[.7,1],[1,1],[1,.7],[.925,.7],[.925,.3],[1,.3],[1,0],
  [.62,0],[.62,.3],[.7,.3],[.7,.529],[.5,.157],[.3,.529],[.3,.3],[.38,.3],[.38,0],
  [0,0],[0,.3],[.075,.3],[.075,.7],[0,.7],
]
const blockM=(color:string,width=.32,height=.224,centerY=.1):ShirtGraphic=>({kind:'polygon',color,points:M,width,height,centerY})
export const SHIRTS:Record<string,ShirtDefinition>={
  michigan:{name:'Michigan maize shirt',color:'#ffcb05',hemY:HEM,graphic:blockM('#00274c')},
  mhacks:{name:'MHacks white shirt',color:'#ffffff',hemY:HEM,graphic:blockM('#000000')},
  spacetime:{name:'SpacetimeDB shirt',color:'#202126',hemY:HEM,graphic:{kind:'image',url:'/wardrobe/spacetimedb.png',width:.35,height:.3,centerY:.09}},
  relay:{name:'Relay shirt',color:'#0b75ff',hemY:HEM,graphic:{kind:'image',url:'/wardrobe/relay.png',width:.3,height:.3,centerY:.08}},
  camo:{name:'Camouflage shirt',color:'#56613e',hemY:HEM,pattern:{kind:'camo',colors:['#56613e','#b5a77a','#35452e','#584b35'],seed:1776}},
  red:{name:'Red shirt',color:'#e53935',hemY:HEM},
  blue:{name:'Blue shirt',color:'#2463eb',hemY:HEM},
}
export const HATS:Record<string,HatDefinition>={
  'michigan-snapback':{name:'Michigan snapback',shape:'snapback',color:'#252e30',height:1.25,graphic:blockM('#ffcb05',.2,.14,.115)},
  'black-snapback':{name:'Black snapback',shape:'snapback',color:'#17191b',height:1.25},
  'relay-snapback':{name:'Relay blue snapback',shape:'snapback',color:'#0b75ff',height:1.25},
  'army-helmet':{name:'Olive army helmet',shape:'helmet',color:'#4b5735',height:1.23},
  'blue-snapback':{name:'Blue snapback',shape:'snapback',color:'#2463eb',height:1.25},
}
export function resolveAppearance(appearance?:AgentAppearance){
  const shirt=appearance?.shirt&&Object.hasOwn(SHIRTS,appearance.shirt)?appearance.shirt:null
  const hat=appearance?.hat===null?null:appearance?.hat&&Object.hasOwn(HATS,appearance.hat)?appearance.hat:null
  return {shirt,hat}
}
