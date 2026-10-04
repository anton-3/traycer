import type { Config, Student, World as CoreWorld, Waste, Memory, Persona } from '../../../packages/sim-core/src/types'
import { appearanceForStudent } from '../../../packages/sim-core/src/characters'
import { foodById } from '../config/foods'
import type { Agent, WasteEvent } from '../sim/engine'
import type { World } from '../sim/world'

export interface StudentDetail { student: Student; persona: Persona; memory: Memory[] }
const phases: Record<Student['phase'], Agent['phase']> = {
  entering: 'entering', queueing: 'queue', selecting_food: 'queue', collecting_food: 'queue',
  waiting_for_seat: 'toSeat', walking_to_seat: 'toSeat', dining: 'eating', walking_to_return: 'toReturn', depositing: 'dumping', exiting: 'exiting',
}
export function projectStudent(student:Student,seatIndex:Map<string,number>):Agent {
  const id=Number(student.id.split(':').at(-1))
  return {id,serverId:student.id,characterId:student.characterId??null,appearance:appearanceForStudent(student),
    name:student.name,activity:student.activity,explanation:student.explanation,color:student.color,
    x:student.position.x,z:student.position.z,hx:Math.sin(student.heading),hz:Math.cos(student.heading),phase:phases[student.phase],
    path:student.activity==='walking'?student.path:[],lineIndex:student.queueId??-1,servedAt:student.station-1,timer:0,eatDuration:0,
    tray:student.tray.filter(t=>t.served>0&&!t.deposited).map(t=>({foodId:t.foodId,servedGrams:t.served,eatenFraction:t.served?t.consumed/t.served:0,remainingGrams:t.remaining})),
    seatId:student.seatId?seatIndex.get(student.seatId)??-1:-1}
}
export function projectWorld(config:Config,core:CoreWorld,obstacles:World['obstacles']=[]):World {
  return {layout:config.layout,seats:core.seats.map((p,id)=>({id,tableId:p.tableId,x:p.x,z:p.z,facing:Math.cos(p.heading)>0?1:-1})),stations:core.stations,
    bins:[{id:'trays',kind:'trays',label:'Trays',color:'#8a93a6',x:config.layout.wasteStation.minX,z:(config.layout.wasteStation.minZ+config.layout.wasteStation.maxZ)/2},
      ...core.bins.map(p=>({id:p.foodId,kind:'food' as const,foodId:p.foodId,label:foodById(p.foodId).name,color:foodById(p.foodId).color,x:p.x,z:(config.layout.wasteStation.minZ+config.layout.wasteStation.maxZ)/2}))],
    linePositions:core.queue,standPoints:core.bins,obstacles}
}
export function projectWaste(waste:Waste,core:CoreWorld):WasteEvent {
  const seat=core.seats.find(p=>p.x===waste.seat?.x&&p.z===waste.seat?.z)
  return {time:waste.time/1000,foodId:waste.foodId,grams:waste.grams,tableId:seat?.tableId??'',seat:waste.seat??waste.bin,bin:waste.bin}
}
