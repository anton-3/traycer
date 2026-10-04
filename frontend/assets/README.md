# Traycer visual assets

- `mascots/traycer-mascot.png`: original transparent lavender companion, based on the user's cafeteria screenshot. Live-camera header and landing WebGL fallback.
- `mascots/yellow-rice.png`: separately generated reclining golden character and rice bowl. Dashboard header.
- `mascots/mint-sprout.png`: separately generated mint character tending a sprout. Simulation header.
- `editorial/{dining,serving,returns,trays}.png`: four distinct generated cafeteria scenes used by the two full-width image reels. Prompts and provenance are in `editorial/GENERATION.md`.
- `editorial/vision-tray.png`: generated photographic returned tray used in the illustrative computer-vision panel. Food boxes are real HTML aligned to rice, broccoli and beans; Original/Analysis controls toggle the annotations.
- `cafeteria-preview.png`: generated editorial cafeteria diorama based on the screenshot. Preview/fallback artwork, not a live capture.
- `landing-scene.js`: original procedural Three.js hero and cafeteria. The large lavender character has distinct yellow, coral and green companions. Four camera stages progress through serving, dining, returns and overview. Events: `traycer:chapter` with `{index:0..3,progress?:0..1}`; `traycer:motion` with `{enabled}`. Static artwork survives WebGL failure.
- `cafeteria-routes.js`: deterministic diner routes for the Reimagine chapter. The landing illustration cycles through serving, dining and tray return, with staggered movement and pauses; it is independent of the full simulation service.
- `planning-scene.js`: compact cafeteria model for the menu-rehearsal split. Six capsule diners, two tables, and a serving counter. `traycer:scenario` with `{mode:'baseline'|'adjusted'}` adjusts tray portions; this is an illustrative input preview, not a prediction engine. Shares the motion preference and pauses offscreen.
- `hero-bubble.js`: hero-only glass droplet cursor effect, adapted from [Canvas UI Bubble](https://canvasui.dev/docs/components/bubble). `hero-bubble-capture.js` composites the actual hero lettering, shapes and live Three.js frames into its refraction texture without experimental browser APIs. The overlay ignores input and respects motion preferences, hover capability, and page visibility. If texture capture fails, the component uses its translucent glass fallback.
- `vendor/`: self-hosted Three.js and Canvas UI Bubble modules, with their upstream license notices; no runtime CDN. Bubble's adaptation is distributed as part of this website under `CANVAS-UI-LICENSE.md` (MIT + Commons Clause).
- `brand/`: existing Traycer tray mark and favicon.
- `brand/gemini-wordmark.svg`: Google Gemini wordmark, copied from the header SVG on [Google's Gemini site](https://gemini.google/about/) on October 4, 2026. Used in the dashboard's Insights attribution and served locally.
- `fonts/`: existing Aspekta and Roboto Mono.

The landing follows the sequence and choreography of the user's `at350/mind-robotics` reference with food-specific art and short Traycer copy. Run `python3 frontend/scripts/build.py` after changing assets to copy them into `frontend/dist/assets`.
