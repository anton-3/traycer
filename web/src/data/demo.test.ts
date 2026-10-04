import {expect,it} from 'vitest'
import {completedCaption,runningCaption,type DemoBundle} from './demo'
import {foodById,registerLiveFoods,resetLiveFoods} from '../config/foods'
it('keeps completed and running comparisons distinct, including negative and zero cases',()=>{
 const demo={test:{comparison:{baseline:100,candidate:110,savingsPercent:-10,verdict:'increased waste'}}} as DemoBundle
 expect(completedCaption(demo)).toContain('10.0% more waste')
 expect(runningCaption(100,0,0)).toContain('—')
 expect(runningCaption(100,1100,10)).toContain('10.0% more waste')
 expect(runningCaption(100,500,10)).toContain('50.0% less waste')
 expect(runningCaption(0,500,10)).toContain('—')
})
it('replaces configured names and clears all previous run metadata',()=>{
 registerLiveFoods([{id:'pizza',name:'Small pizza'},{id:'flatbread',name:'Tomato flatbread',preferenceKey:'pizza'}])
 expect(foodById('pizza').name).toBe('Small pizza');expect(foodById('flatbread').color).toBe(foodById('pizza').color)
 registerLiveFoods([{id:'rice',name:'Small rice'}]);expect(foodById('pizza').name).toBe('Pizza');expect(foodById('flatbread').name).toBe('flatbread');resetLiveFoods()
})
