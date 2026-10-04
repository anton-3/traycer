import {expect,it} from 'vitest'
import {createState,advance,worldFor,CHARACTERS,personaForCharacter,type Student} from '../../../packages/sim-core/src/index'
import {projectStudent,projectWorld,projectWaste} from './projection'
it('projects saved character identity, outfit, original color and actual food remaining',()=>{
  const state=createState('project',{population:1});advance(state,50)
  const student=Object.values(state.students)[0],character=CHARACTERS[0]
  student.characterId=character.id;student.appearance={...character.appearance};student.persona=personaForCharacter(character,state.config.menu)
  student.tray[0]={foodId:'rice',chosen:100,served:100,consumed:40,remaining:60,deposited:false}
  const core=worldFor(state.config),seats=new Map(core.seats.map((s,i)=>[s.id,i]))
  const saved=JSON.parse(JSON.stringify(student)) as Student,agent=projectStudent(saved,seats)
  expect(agent.characterId).toBe(character.id);expect(agent.appearance).toEqual(character.appearance);expect(agent.color).toBe(student.color)
  expect(agent.tray[0].remainingGrams).toBe(60)
  expect(projectWorld(state.config,core).seats).toHaveLength(core.seats.length)
  expect(projectWaste({id:'w',studentId:student.id,foodId:'rice',served:100,consumed:40,grams:60,time:1000,seat:core.seats[0],bin:core.bins[0]},core).tableId).toBe(core.seats[0].tableId)
})
it('strips old random outfits and restores a special character outfit when missing',()=>{
  const state=createState('old-random',{population:1});advance(state,50)
  const student=Object.values(state.students)[0]
  student.appearance={shirt:'michigan',hat:'michigan-snapback'}
  expect(projectStudent(student,new Map()).appearance).toEqual({shirt:null,hat:null})
  student.characterId='mhacks-competitor';delete student.appearance
  const agent=projectStudent(student,new Map())
  expect(agent.appearance).toEqual({shirt:'michigan',hat:'michigan-snapback'})
  expect(agent.color).toBe(student.color)
})
