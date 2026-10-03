import { CONVERSATION_LINES, DISLIKE_THRESHOLD } from '../config/conversations'
import { foodById } from '../config/foods'
import type { Agent } from './engine'

export interface ConversationLine {
  agentId: number
  color: string
  text: string
}

const fill = (template: string, foodId: string) => template.replace('{food}', foodById(foodId).name.toLowerCase())

/**
 * What the diners at one table say about their food. Each diner comments on
 * the item they are leaving the most of, or praises their favorite if they
 * are eating everything. Stable for a given set of diners.
 */
export function buildConversation(diners: Agent[]): ConversationLine[] {
  return diners.map((agent, i): ConversationLine => {
    const pick = (lines: string[]) => lines[(agent.id + i) % lines.length]
    if (agent.tray.length === 0) return { agentId: agent.id, color: agent.color, text: pick(CONVERSATION_LINES.nothing) }
    const sorted = [...agent.tray].sort((a, b) => a.eatenFraction - b.eatenFraction)
    const worst = sorted[0]
    const best = sorted[sorted.length - 1]
    const text =
      worst.eatenFraction < DISLIKE_THRESHOLD
        ? fill(pick(CONVERSATION_LINES.disliked), worst.foodId)
        : fill(pick(CONVERSATION_LINES.liked), best.foodId)
    return { agentId: agent.id, color: agent.color, text }
  })
}
