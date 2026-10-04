// Copied from frontend/src/dashboard.js (2026-10-03). The dashboard stays the source of these numbers;
// change both together.
const CO2E: Record<string, number> = { rice: 1.3, fries: 1.5, pasta: 1.0, chicken: 7.5, pizza: 3.5, salad: 0.7, bread: 1.0, sandwich: 3.5, cookie: 3.5, default: 3.5 };
const PRICE: Record<string, number> = { rice: 0.9, fries: 4, pasta: 1.3, chicken: 12.6, pizza: 6.5, salad: 9, bread: 4, default: 6 };
const WATER: Record<string, number> = { rice: 890, fries: 1080, pasta: 830, chicken: 5800, pizza: 1680, salad: 237, bread: 1608, default: 1000 };
const PORTION: Record<string, number> = { fries: 120, rice: 180, pasta: 200, chicken: 150, pizza: 140, salad: 90, bread: 50, sandwich: 180, cookie: 30, default: 120 };

export const LEVEL_FRAC: Record<string, number> = { none: 0.05, some: 0.25, most: 0.6, full: 0.9 };
export const LANDFILL_KG_PER_KG = 0.55;
export const DEFAULT_FOOD = 'default';

const SOURCE = 'frontend/src/dashboard.js 2026-10-03';
const factor = (table: Record<string, number>, food: string) => table[food] ?? table.default;
const foods = [...new Set([...Object.keys(CO2E), ...Object.keys(PRICE), ...Object.keys(WATER), ...Object.keys(PORTION)])];

// One impact_factor row per food named in any table; a value missing from one table falls back to that table's default.
export const FACTORS = foods.map(food => ({
  food,
  carbonKgPerKg: factor(CO2E, food),
  priceUsdPerKg: factor(PRICE, food),
  waterLPerKg: factor(WATER, food),
  portionG: factor(PORTION, food),
  source: SOURCE,
}));
