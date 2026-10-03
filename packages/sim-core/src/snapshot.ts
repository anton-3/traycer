import type { Student, Vec2 } from './types';
export interface MotionSnapshot { time:number; position:Vec2; heading:number; revision:number; phase:string; activity:string }
export function motionSnapshot(a:Student,time:number):MotionSnapshot{return {time,position:{...a.position},heading:a.heading,revision:a.motionRevision,phase:a.phase,activity:a.activity};}
export function interpolateMotion(a:MotionSnapshot,b:MotionSnapshot,time:number):Vec2{
  if(a.phase!==b.phase||a.activity!==b.activity||a.revision!==b.revision||b.time<=a.time)return {...b.position};
  const t=Math.max(0,Math.min(1,(time-a.time)/(b.time-a.time)));return {x:a.position.x+(b.position.x-a.position.x)*t,z:a.position.z+(b.position.z-a.position.z)*t};
}
