export interface Food {
  id: string
  name: string
  /** Label used in the waste breakdown list. */
  wasteLabel: string
  color: string
  /** kg CO2e per kg of food. See EMISSIONS_NOTE for scope. */
  co2ePerKg: number
  /** Featured foods get their own stat card in the top bar. */
  featured: boolean
}

/**
 * Placeholder factors, rounded from the Poore & Nemecek (2018) figures as
 * published by Our World in Data. They are per kg of retail product, not per
 * kg of cooked food, so they overstate cooked rice and beans. PLAN.md lists
 * choosing and documenting the real factors as an open decision.
 */
export const EMISSIONS_NOTE =
  'Placeholder factors, approximated from Poore & Nemecek (2018) via Our World in Data. Per kg of retail product, not cooked weight. Verify before using in a pitch.'

export const FOODS: Food[] = [
  { id: 'beans', name: 'Beans', wasteLabel: 'Beans', color: '#a8553a', co2ePerKg: 1.8, featured: true },
  { id: 'rice', name: 'Rice', wasteLabel: 'Rice', color: '#f1ead9', co2ePerKg: 4.5, featured: true },
  { id: 'pizza', name: 'Pizza', wasteLabel: 'Pizza', color: '#e88942', co2ePerKg: 0, featured: true },
  { id: 'bagels', name: 'Bagels', wasteLabel: 'Bagels', color: '#c99658', co2ePerKg: 0, featured: true },
  { id: 'salad', name: 'Salad', wasteLabel: 'Salad', color: '#4fbf6b', co2ePerKg: 0.5, featured: true },
  { id: 'chicken', name: 'Chicken', wasteLabel: 'Chicken', color: '#e8b04a', co2ePerKg: 9.9, featured: false },
]

let liveFoods = new Map<string, Food>()
export const foodById = (id: string): Food => liveFoods.get(id) ?? FOODS.find(f => f.id === id) ?? { id, name: id, wasteLabel: id, color: '#9da888', co2ePerKg: 0, featured: true }

/** Replace, rather than append, metadata whenever the selected run changes. */
export function registerLiveFoods(items: { id: string; name: string; preferenceKey?: string }[]) {
  liveFoods = new Map(items.map(item => {
    const base = FOODS.find(f => f.id === (item.preferenceKey ?? item.id))
    return [item.id, { id: item.id, name: item.name, wasteLabel: item.name, color: base?.color ?? '#9da888', co2ePerKg: 0, featured: true }]
  }))
}
export function resetLiveFoods() { liveFoods.clear() }
