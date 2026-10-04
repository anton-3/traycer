import type { Agent } from '../sim/engine'

export const MAX_AGENTS = 128
export const BODY_RADIUS = 0.26
export const BODY_LENGTH = 0.42
export const BODY_CENTER_Y = 0.5
export const CHAIR_SEAT_Y = 0.46
export const CHAIR_SEAT_THICKNESS = 0.07
export const CHAIR_BACK_OFFSET = BODY_RADIUS + 0.035 + 0.035
export const SEATED_BODY_SCALE_Y = 0.585
const BODY_HALF_HEIGHT = BODY_RADIUS + BODY_LENGTH / 2
// Rest the compact body on the cushion, keeping the head attached to its top.
export const SEATED_BODY_CENTER_Y = CHAIR_SEAT_Y + CHAIR_SEAT_THICKNESS / 2 + 0.01 + BODY_HALF_HEIGHT * SEATED_BODY_SCALE_Y
export const SEATED_DROP = BODY_CENTER_Y + BODY_HALF_HEIGHT - (SEATED_BODY_CENTER_Y + BODY_HALF_HEIGHT * SEATED_BODY_SCALE_Y)
export const isSeated = (agent: Agent) => agent.phase === 'eating'
export const isWalking = (a: Agent) => (!a.serverId || a.activity === 'walking') && a.phase !== 'eating' && a.phase !== 'dumping' && a.path.length > 0
export const walkingBob = (agent: Agent, time: number) => isWalking(agent) ? Math.abs(Math.sin(time * 9 + agent.id)) * 0.06 : 0
export const agentLift = (agent: Agent, time: number) => (isSeated(agent) ? -SEATED_DROP : 0) + walkingBob(agent, time)
export const bodyCenterY = (agent: Agent, time: number) => (isSeated(agent) ? SEATED_BODY_CENTER_Y : BODY_CENTER_Y) + walkingBob(agent, time)
