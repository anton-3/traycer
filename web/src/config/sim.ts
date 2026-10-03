/**
 * Behavior assumptions for the simulation. None of these are fitted to real
 * diners. They are surfaced in the assumptions drawer so nobody mistakes the
 * output for measured data.
 */
export interface SimParams {
  /** Fixed step, in sim seconds. Results depend only on the seed, not on frame rate. */
  fixedDt: number
  /** How long diners keep arriving, in sim seconds. */
  serviceDurationSec: number
  /** Wall clock shown in the HUD at sim time zero, in minutes after midnight. */
  clockStartMinutes: number
  /** Displayed clock seconds per sim second. Movement runs in sim seconds. */
  clockSecondsPerSimSecond: number
  meanInterarrivalSec: number
  walkSpeed: number
  stationServiceSec: number
  eatSecRange: [number, number]
  dumpSec: number
  defaultSeed: number
}

export const SIM_PARAMS: SimParams = {
  fixedDt: 1 / 30,
  serviceDurationSec: 600,
  clockStartMinutes: 11 * 60,
  clockSecondsPerSimSecond: 12,
  meanInterarrivalSec: 4.5,
  walkSpeed: 1.6,
  stationServiceSec: 1.6,
  eatSecRange: [40, 75],
  dumpSec: 2.5,
  defaultSeed: 42,
}

export const AGENT_COLORS = ['#4da3ff', '#ff5fa8', '#ffc83d', '#4fe38b', '#ff7a59', '#b58cff', '#39d5e0']

export const SPEEDS = [1, 2, 4, 8]
