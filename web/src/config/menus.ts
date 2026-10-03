export interface MenuItem {
  foodId: string
  portionGrams: number
  /** Probability that a diner takes this item at all. */
  takeRate: number
  /** Mean fraction of the portion a diner eats. Individual leftovers are exponentially distributed. */
  meanEaten: number
  /** What changed versus the baseline menu, shown in the assumptions drawer. */
  note?: string
}

export interface Menu {
  id: string
  name: string
  description: string
  items: MenuItem[]
}

/**
 * Illustrative assumptions, not measurements. Once camera observations exist,
 * meanEaten should be fitted from them and the proposed menu should come from
 * the recipe recommendations.
 */
export const MENUS: Menu[] = [
  {
    id: 'baseline',
    name: 'Baseline menu',
    description: 'Current portions and recipes.',
    items: [
      { foodId: 'beans', portionGrams: 150, takeRate: 0.85, meanEaten: 0.8 },
      { foodId: 'rice', portionGrams: 200, takeRate: 0.95, meanEaten: 0.9 },
      { foodId: 'salad', portionGrams: 120, takeRate: 0.7, meanEaten: 0.76 },
      { foodId: 'chicken', portionGrams: 140, takeRate: 0.9, meanEaten: 0.92 },
    ],
  },
  {
    id: 'proposed',
    name: 'Proposed menu',
    description: 'Smaller sides and reworked recipes for the most-wasted foods.',
    items: [
      { foodId: 'beans', portionGrams: 110, takeRate: 0.85, meanEaten: 0.88, note: 'Portion cut from 150 g to 110 g, seasoned recipe.' },
      { foodId: 'rice', portionGrams: 180, takeRate: 0.95, meanEaten: 0.92, note: 'Portion cut from 200 g to 180 g.' },
      { foodId: 'salad', portionGrams: 90, takeRate: 0.7, meanEaten: 0.87, note: 'Portion cut from 120 g to 90 g, dressed to order.' },
      { foodId: 'chicken', portionGrams: 140, takeRate: 0.9, meanEaten: 0.92 },
    ],
  },
]

export const menuById = (id: string): Menu => {
  const menu = MENUS.find((m) => m.id === id)
  if (!menu) throw new Error(`Unknown menu: ${id}`)
  return menu
}
