# Traycer web

Frontend for Traycer. Right now it contains the cafeteria service simulation
(tab 3 in `PLAN.md`): a 3D cafeteria where simulated diners queue, eat, and
return their trays, with a live waste dashboard on top.

There is no backend. All data on screen is simulated in the browser and
labeled as such.

## Run

```sh
pnpm install
pnpm dev        # http://localhost:5183
pnpm test       # simulation engine tests
pnpm build      # typecheck + production build
```

## What is on screen

- Diners enter, queue at the serving counter, sit, eat, and empty their tray
  at the return station. Food on each tray shrinks as it is eaten.
- Stat cards, waste breakdown, and estimated emissions update as trays are
  returned. Percentages are wasted mass over served mass on returned trays.
- The hotspot map shows where waste was left (tables) and binned (station).
- Menu Scenario switches between the baseline and proposed menus and shows
  full-service totals for both on the same seed, so the live run always ends
  on the numbers in that table.
- Clicking a table opens a transcript of what its diners say about the food.
  Audio is a disabled placeholder for ElevenLabs.
- "Assumptions" lists every input behind the numbers.
- Drag to orbit, scroll to zoom, right-drag to pan.

## Layout of the code

| Path | What it is | Depends on |
| --- | --- | --- |
| `src/config/` | Everything tunable: floor plan, foods, menus, behavior parameters, dialogue lines. | nothing |
| `src/sim/` | The simulation engine. Pure TypeScript, no React or three.js. Deterministic for a given seed. | `config` |
| `src/data/source.ts` | `SimulationSource`, the only interface the UI reads simulation state through. | `sim` |
| `src/store.ts` | UI state (menu, seed, speed, selection) and the HUD snapshot. | `data`, `sim` |
| `src/scene/` | The 3D cafeteria, built from the layout config. | `store`, `config` |
| `src/hud/` | The DOM panels over the scene. | `store`, `config` |

## Changing things

- **Move or add tables, planters, the counter, the door:** edit
  `src/config/layout.ts`. The scene, the pathfinding grid, and the minimap all
  follow. `pnpm test` checks that every seat is still reachable.
- **Add a food:** add it to `src/config/foods.ts` and to each menu in
  `src/config/menus.ts`. It gets a serving station, a bin, a breakdown row,
  and (if `featured`) a stat card.
- **Change the proposed menu or add a third scenario:** edit `MENUS` in
  `src/config/menus.ts`.
- **Tune diner behavior:** `src/config/sim.ts` for timings, `menus.ts` for
  take rates and how much gets eaten.
- **Restyle the scene:** colors are in `src/scene/theme.ts`, panel styles in
  `src/styles.css`.
- **Connect a backend:** write another `SimulationSource` (for example one
  that subscribes to SpacetimeDB) and construct it in `src/store.ts` in place
  of `LocalSimulationSource`. Scene and HUD code do not change.
- **Add audio:** `src/hud/ConversationPanel.tsx` has the disabled button and
  `src/sim/conversation.ts` produces the lines to voice.

In dev, `window.traycer.useSim` exposes the store in the browser console.

## Known placeholders

- Emissions factors in `foods.ts` are rough per-kg-of-retail-product values,
  not a vetted source. `PLAN.md` lists choosing real factors as an open item.
- Menu take rates and eaten fractions are illustrative, not fitted to data.
- Dialogue lines are fixed templates, not generated.
- Diners do not avoid each other while walking.
