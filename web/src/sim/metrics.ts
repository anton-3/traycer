import { foodById } from '../config/foods'
import type { SimStats } from './engine'

export interface FoodSummary {
  foodId: string
  servedKg: number
  wastedKg: number
  /** Wasted share of what was served, 0 to 1. Zero until a tray comes back. */
  wasteRate: number
  co2eKg: number
}

export interface Summary {
  foods: FoodSummary[]
  servedKg: number
  wastedKg: number
  wasteRate: number
  co2eKg: number
  traysReturned: number
  dinersEntered: number
}

export function summarize(stats: SimStats): Summary {
  const foods = Object.entries(stats.byFood).map(([foodId, s]): FoodSummary => {
    const wastedKg = s.wastedGrams / 1000
    return {
      foodId,
      servedKg: s.servedGrams / 1000,
      wastedKg,
      wasteRate: s.servedGrams > 0 ? s.wastedGrams / s.servedGrams : 0,
      co2eKg: wastedKg * foodById(foodId).co2ePerKg,
    }
  })
  const servedKg = foods.reduce((sum, f) => sum + f.servedKg, 0)
  const wastedKg = foods.reduce((sum, f) => sum + f.wastedKg, 0)
  return {
    foods,
    servedKg,
    wastedKg,
    wasteRate: servedKg > 0 ? wastedKg / servedKg : 0,
    co2eKg: foods.reduce((sum, f) => sum + f.co2eKg, 0),
    traysReturned: stats.traysReturned,
    dinersEntered: stats.dinersEntered,
  }
}
