# Traycer service scene prototype

A React + React Three Fiber cafeteria diorama implementing the first part of [SCENE_PLAN.md](SCENE_PLAN.md). All scenario data is local and simulated. It does not submit camera observations or claim measured waste reductions.

## Run

```sh
npm install
npm run dev
```

Open http://localhost:5173. `npm run build` type-checks and creates the production bundle; `npm test` runs the deterministic simulation checks.

## Available now

- Code-generated room, tiled floor, windows with entry/exit openings, serving station, food pans, rounded tables/chairs, foliage, trays, and waste stations.
- Orthographic camera with bounded pan/zoom, explicit explore mode, zoom buttons, and camera reset. Normal page scrolling stays available when explore mode is off.
- Seeded diners who arrive, queue, collect a tray, reserve a seat, eat, return leftovers to their food's station, and leave.
- Pause/resume, 1×/2×/4× playback, reset, and baseline/proposed menus with consistent seeded diner choices.
- Scenario configuration for 1–60 diners, seed, menu, and two layout presets. Changes start a new run.
- Simulated returned mass by food and its share of served mass on returned trays. This percentage is not the percentage of all food prepared.
- Clickable characters with fictional group transcripts and optional user-triggered browser speech. This is a temporary audio preview, not ElevenLabs output.
- Responsive dashboard, high/low graphics presets, local font assets, and a WebGL render-error fallback.

## Implementation

- `src/Scene.tsx`: procedural assets, lighting, camera, and animated characters.
- `src/engine.ts`: rendering-independent fixed-step simulation and run summaries.
- `src/main.tsx`: scene controls, configuration, simulated metrics, and conversation UI.
- `src/engine.test.ts`: complete crowd journey, exactly-once events, reservation release, deterministic reset, comparison input consistency, and alternate-layout completion.

## Current limits and next work

This is an initial procedural scene, not yet a visual match for the reference's detailed materials and lighting. Assets are not yet instanced, and performance targets have not been measured on the actual demo devices. Navigation follows fixed routes for the two presets; arbitrary furniture placement and obstacle validation are not implemented. Pedestrians can overlap on shared routes. Playback is tied to browser render availability and pauses in background tabs.

Next: review the representative assets and framing; add material/food/foliage detail and better pedestrian spacing; profile and optimize the room/crowd; test actual touch devices. Then connect versioned run records through SpacetimeDB and replace browser speech with cached ElevenLabs clips. No database, voice credentials, or backend service is required for this prototype.

The proposed menu deliberately assumes smaller portions and a lower leftover fraction. Its lower totals demonstrate those input assumptions; they are not learned predictions or evidence that the menu works in real diners.

The user-supplied reference is preserved at `public/scene/reference.png` for visual review. DM Sans and Manrope are bundled from Fontsource; the scene font's license is included in `public/scene/FONT-LICENSE.txt`.
