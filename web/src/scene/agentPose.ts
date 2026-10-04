import type { Agent } from '../sim/engine'

export const MAX_AGENTS = 128
export const SEATED_DROP = 0.2
export const isWalking = (a: Agent) => (!a.serverId || a.activity === 'walking') && a.phase !== 'eating' && a.phase !== 'dumping' && a.path.length > 0
export const walkingBob = (agent: Agent, time: number) => isWalking(agent) ? Math.abs(Math.sin(time * 9 + agent.id)) * 0.06 : 0
export const agentLift = (agent: Agent, time: number) => (agent.phase === 'eating' ? -SEATED_DROP : 0) + walkingBob(agent, time)
