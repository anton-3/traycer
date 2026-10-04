import type { Layout, Vec2 } from './layout';
export type { Layout, Vec2 } from './layout';
export const VERSION = '1.0.0';
export interface AgentAppearance { shirt?: string|null; hat?: string|null }
export interface Food { id: string; name: string; description: string; maxGrams: number; tags: string[]; preferenceKey?: string }
export interface Config {
  population: number; cohortSize: number; preferenceShiftByFood: Record<string,number>; seed: number; menu: Food[]; layout: Layout; arrivalMs: number; walkSpeed: number;
  serviceMs: number; eatRate: [number, number]; maxTrayGrams: number; mealMs: number; visitMs: number;
  maxDecisions: number; tokenLimit: number; proximity: number; socialIntervalMs: number; socialProbability: number;
  conversationMs: number; queueConversationMs: number; maxUtterances: number; maxGroup: number;
  invitationMs: number; cooldownMs: number; pairCooldownMs: number; tickMs: number;
  concurrency: number; requestMs: number; jobMs: number; retentionMs: number; maxPendingArchives: number;
}
export type Phase = 'entering'|'queueing'|'selecting_food'|'collecting_food'|'waiting_for_seat'|'walking_to_seat'|'dining'|'walking_to_return'|'depositing'|'exiting';
export type Activity = 'walking'|'waiting'|'thinking'|'collecting'|'eating'|'invited'|'conversing'|'depositing'|'idle';
export interface Persona { hunger: number; sociability: number; sustainability: number; peerSusceptibility: number; haste: number; capacity: number; eatRate: number; preferences: Record<string, number>; description: string }
export interface Portion { foodId: string; grams: number }
export interface TrayItem { foodId: string; chosen: number; served: number; consumed: number; remaining: number; deposited: boolean }
export interface Memory { sequence: number; time: number; type: string; detail: unknown }
export interface EatAction { started: number; ends: number; portions: Portion[]; base: Record<string, number> }
export interface Student {
  characterId?: string|null; appearance?: AgentAppearance;
  id: string; name: string; color: string; phase: Phase; activity: Activity; position: Vec2; heading: number; path: Vec2[];
  motionRevision: number; phaseStarted: number; activityStarted: number; activityEnds: number;
  entered: number; seated: number|null; seatId: string|null; queueId: number|null; station: number;
  persona: Persona; tray: TrayItem[]; memory: Memory[]; revision: number; decisionSeq: number; jobId: string|null;
  decisions: number; tokens: number; fallbacks: number; nonprogress: number; socialAt: number; cooldownUntil: number;
  conversationId: string|null; invitationId: string|null; eating: EatAction|null;
  explanation: string; source: string; forcedReason: string|null;
}
export interface Seat extends Vec2 { id: string; tableId: string; heading: number }
export interface World { seats: Seat[]; stations: (Vec2 & { foodId: string })[]; queue: Vec2[]; holding: Vec2[]; bins: (Vec2 & { foodId: string })[] }
export type ActionKind = 'choose_food'|'eat'|'finish_meal'|'invite_nearby'|'respond_to_invitation'|'speak'|'pass_turn'|'leave_conversation'|'continue_journey';
export interface Action { kind: ActionKind; explanation: string; portions?: Portion[]; targets?: string[]; invitationId?: string; join?: boolean; message?: string; topic?: string }
export interface DecisionContext {
  version: string; time: number; config: { menu: Food[]; maxTrayGrams: number; mealMs: number; visitMs: number; maxGroup: number };
  student: Pick<Student,'characterId'|'id'|'name'|'phase'|'activity'|'entered'|'seated'|'persona'|'tray'|'memory'|'tokens'|'decisions'>;
  nearby: { id: string; name: string; activity: Activity; distance: number }[];
  conversation: { id: string; members: {id:string;name:string}[]; turn: number; remainingMs: number }|null;
  invitation: { id: string; from: string; topic: string }|null; legal: ActionKind[];
}
export interface Job { id: string; studentId: string; revision: number; created: number; context: DecisionContext }
export interface Conversation { id: string; members: string[]; speaker: string; turn: number; started: number; deadline: number; speakingUntil: number; utterances: number; passes: number; queue: boolean }
export interface Invitation { id: string; inviter: string; invitee: string; group: string|null; topic: string; expires: number }
export interface Event { id: string; time: number; type: string; studentId: string|null; detail: unknown }
export interface Message { id: string; conversationId: string; speaker: string; speakerName: string; recipients: string[]; text: string; started: number; ends: number }
export interface Waste { id: string; studentId: string; foodId: string; served: number; consumed: number; grams: number; time: number; seat: Vec2|null; bin: Vec2 }
export interface Summary { id: string; entered: number; exited: number; student: Student; waste: Waste[]; reason: string }
export interface State {
  version: string; runId: string; config: Config; status: 'running'|'paused'|'draining'|'stopped'|'awaiting_worker'|'storage_blocked';
  castCursor?: number;
  resumeStatus?: 'running'|'draining'|null;
  time: number; speed: number; sequence: number; visitSequence: number; nextAdmission: number; admissionTarget: number;
  students: Record<string,Student>; jobs: Record<string,Job>; conversations: Record<string,Conversation>; invitations: Record<string,Invitation>;
  pairs: Record<string,number>; seats: Record<string,string>; events: Event[]; messages: Message[]; waste: Waste[]; completed: Summary[];
  metrics: { completedReturns?: { trays:number; byFood:Record<string,{served:number;consumed:number;waste:number;halfOrMore:number}> }; entered: number; exited: number; trays: number; modelDecisions: number; fallbackDecisions: number; tokens: number; byFood: Record<string,{served:number;consumed:number;waste:number}> };
}
