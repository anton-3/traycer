import { describe, expect, it } from 'vitest'
import type { Action, ActionKind, Message, Student } from '../../../packages/sim-core/src/types'
import { describeAction, showConversationWords, studentThought } from './bubbleText'

const name = (id: string) => id
const student = (changes: Partial<Student> = {}) => ({
  id: 'alex', phase: 'dining', activity: 'idle', memory: [],
  conversationId: null, invitationId: null, eating: null, ...changes,
}) as Student

describe('agent bubble labels', () => {
  it('describes every decision with a short, distinct action label', () => {
    const labels: Record<ActionKind, string> = {
      choose_food: 'Picked 40 g rice', eat: 'Eating 40 g rice', finish_meal: 'Finished lunch',
      invite_nearby: 'Inviting someone to chat', respond_to_invitation: 'Joining the conversation',
      speak: 'Sharing a thought', pass_turn: 'Letting someone else speak',
      leave_conversation: 'Leaving the conversation', continue_journey: 'Continuing on my way',
    }
    for (const [kind, expected] of Object.entries(labels)) {
      const action: Action = { kind: kind as ActionKind, explanation: 'Long model explanation', join: true, portions: [{ foodId: 'rice', grams: 40 }] }
      expect(describeAction(action, name)).toBe(expected)
    }
    expect(describeAction({ kind: 'respond_to_invitation', explanation: '', join: false }, name)).toBe('Declining the invitation')
  })

  it('keeps large menus concise without losing amounts or including zero portions', () => {
    const text = describeAction({ kind: 'choose_food', explanation: '', portions: [
      { foodId: 'an extremely long custom menu item', grams: 200 },
      { foodId: 'another unusually lengthy name', grams: 100 },
      { foodId: 'salad', grams: 0 },
    ] }, name)
    expect(text).toBe('Picked 300 g across 2 foods')
    expect(text.length).toBeLessThanOrEqual(50)
  })

  it('shows current work instead of stale decisions and handles waiting for a model', () => {
    const s = student({ phase: 'collecting_food', activity: 'collecting', memory: [{ sequence: 1, time: 0, type: 'decision', detail: { action: { kind: 'choose_food', portions: [{ foodId: 'rice', grams: 40 }] } } }] })
    expect(studentThought(s, 5000, name, 'salad')).toBe('Collecting salad')
    expect(studentThought(student({ phase: 'selecting_food', activity: 'thinking' }), 5000, name)).toBe('Choosing my portions')
    expect(studentThought(student({ conversationId: 'chat', activity: 'thinking' }), 5000, name)).toBe('Thinking of a reply')
    expect(studentThought(student({ activity: 'eating', eating: { portions: [{ foodId: 'rice', grams: 40 }] } as Student['eating'] }), 5000, name)).toBe('Eating 40 g rice')
  })

  it('acknowledges social actions even when they immediately change the activity', () => {
    const s = student({ memory: [{ sequence: 1, time: 1000, type: 'decision', detail: { action: { kind: 'respond_to_invitation', join: false } } }] })
    expect(studentThought(s, 1500, name)).toBe('Declining the invitation')
    expect(studentThought(s, 5000, name)).toBe('Taking a break from eating')
  })

  it('reveals words only for the selected student’s current conversation', () => {
    const message = { conversationId: 'chat', recipients: ['alex', 'sam'] } as Message
    expect(showConversationWords(message, undefined)).toBe(false)
    expect(showConversationWords(message, student({ conversationId: 'chat' }))).toBe(true)
    expect(showConversationWords(message, student({ id: 'sam', conversationId: 'chat' }))).toBe(true)
    expect(showConversationWords(message, student({ conversationId: 'other' }))).toBe(false)
    expect(showConversationWords(message, student({ id: 'outsider', conversationId: 'chat' }))).toBe(false)
    expect(showConversationWords(message, student())).toBe(false)
  })
})
