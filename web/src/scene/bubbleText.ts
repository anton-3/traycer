import type { Action, Message, Student } from '../../../packages/sim-core/src/types'
import type { Agent } from '../sim/engine'
import { draw } from '../../../packages/sim-core/src/config'

const shortName = (name: string) => name.length > 20 ? `${name.slice(0, 19).trimEnd()}…` : name

function portionsText(action: Action, foodName: (id: string) => string, batchKey: string): string {
  const portions = action.portions?.filter(p => p.grams > 0) ?? []
  if (action.kind === 'eat') {
    // Key the sample to the student and batch, so repeated renders don't flicker.
    const sample = portions.length > 2
      ? portions.map((p, index) => ({ p, index, rank: draw(0, `${batchKey}:${p.foodId}`) }))
        .sort((a, b) => a.rank - b.rank).slice(0, 2).sort((a, b) => a.index - b.index).map(({ p }) => p)
      : portions
    return sample.map(p => `${p.grams} g of ${shortName(foodName(p.foodId).toLowerCase())}`).join(' and ')
  }
  const text = portions.map(p => `${p.grams} g ${shortName(foodName(p.foodId).toLowerCase())}`).join(' + ')
  return text.length <= 42 ? text : `${portions.reduce((total, p) => total + p.grams, 0)} g across ${portions.length} foods`
}

/** Deliberately bounded labels, rather than truncating model explanations. */
export function describeAction(action: Action, foodName: (id: string) => string, batchKey = ''): string {
  switch (action.kind) {
    case 'choose_food': return `Picked ${portionsText(action, foodName, batchKey) || 'my portions'}`
    case 'eat': return `Eating ${portionsText(action, foodName, batchKey) || 'lunch'}`
    case 'finish_meal': return 'Finished lunch'
    case 'invite_nearby': return 'Inviting someone to chat'
    case 'respond_to_invitation': return action.join ? 'Joining the conversation' : 'Declining the invitation'
    case 'speak': return 'Sharing a thought'
    case 'pass_turn': return 'Letting someone else speak'
    case 'leave_conversation': return 'Leaving the conversation'
    case 'continue_journey': return 'Continuing on my way'
  }
}

export function studentThought(student: Student, nowMs: number, foodName: (id: string) => string, stationFood?: string, speaking = false): string {
  if (speaking) return 'Sharing a thought'
  if (student.activity === 'thinking') {
    if (student.invitationId) return 'Considering an invitation'
    if (student.conversationId) return 'Thinking of a reply'
    if (student.phase === 'selecting_food') return 'Choosing my portions'
    if (student.phase === 'dining') return 'Deciding what to do next'
    return 'Considering my next move'
  }
  if (student.activity === 'invited') return 'Considering an invitation'
  // Briefly acknowledge decisions, including join/decline/pass/leave, before
  // showing the current activity. These events can change activity instantly.
  const decision = [...student.memory].reverse().find(m => m.type === 'decision')
  if (decision && nowMs >= decision.time && nowMs - decision.time < 3000) {
    const { action } = decision.detail as { action: Action }
    return describeAction(action, foodName, `${student.id}:${decision.time}`)
  }
  if (student.conversationId) return 'Listening to the conversation'
  if (student.activity === 'eating' && student.eating) {
    return describeAction({ kind: 'eat', explanation: '', portions: student.eating.portions }, foodName, `${student.id}:${student.eating.started}`)
  }
  switch (student.phase) {
    case 'entering': return 'Heading in for lunch'
    case 'queueing': return student.activity === 'walking' ? 'Moving up the queue' : 'Waiting in line'
    case 'selecting_food': return 'Choosing my portions'
    case 'collecting_food': {
      const food = stationFood ? shortName(foodName(stationFood).toLowerCase()) : 'food'
      return student.activity === 'collecting' ? `Collecting ${food}` : student.activity === 'walking' ? `Heading to ${food}` : `Waiting for ${food}`
    }
    case 'waiting_for_seat': return 'Waiting for a seat'
    case 'walking_to_seat': return 'Heading to my seat'
    case 'dining': return 'Taking a break from eating'
    case 'walking_to_return': return 'Taking my tray back'
    case 'depositing': return stationFood ? `Returning leftover ${shortName(foodName(stationFood).toLowerCase())}` : 'Returning leftovers'
    case 'exiting': return 'Heading out'
  }
}

export function localThought(agent: Agent): string {
  switch (agent.phase) {
    case 'entering': return 'Heading in for lunch'
    case 'queue': return agent.path.length ? 'Moving up the queue' : agent.timer > 0 ? 'Collecting food' : 'Waiting in line'
    case 'toSeat': return 'Heading to my seat'
    case 'eating': return 'Eating lunch'
    case 'toReturn': return 'Taking my tray back'
    case 'dumping': return 'Returning leftovers'
    case 'exiting': return 'Heading out'
  }
}

export function showConversationWords(message: Message, selected: Student | undefined): boolean {
  return !!selected && selected.conversationId === message.conversationId && message.recipients.includes(selected.id)
}
