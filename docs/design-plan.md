# Traycer design plan and implementation

## Direction

Use the supplied cafeteria screenshot for color and character design, and
`at350/mind-robotics` for the landing's actual layout, section order, spacing,
image transitions, and scroll choreography. Preserve Traycer's tray mark and the
existing operational behavior of its three workspaces. Use the landing's Manrope
throughout, including labels, timestamps and measurements; use tabular numerals
for data without introducing a monospace font.

The first implementation used too much explanatory copy and repeated a single
purple mascot. The corrected direction is art-led: brief captions, six separately
generated compositions, a large animated character, two image reels, and the
reference's full sequence. Avoid extra numbered sections or a portion calculator.

## Shared visual language

- Ink #292b45, slate #4a5272, lavender field #dedbea, accent #bba0f4.
- Warm paper #f7f4ee, cafeteria cream #f1e7dc, wood #dcb98f.
- Coral, yellow, mint, and blue distinguish characters and food; chart categories
  retain their own accessible colors and text labels.
- Characters retain the sphere head and capsule body, without faces or limbs.
  Give them different colors, poses, props, and activities, rather than repeating
  one raster render at different sizes.
- Workspaces use the same palette, rounded HUD-like panels and character family,
  with quieter composition than the expressive landing.
- Workspace navigation and actions use sentence-case Manrope and capsule controls,
  with the landing's layered coral/lavender hover on primary actions. Active,
  pressed, disabled and focus states remain explicit. Cards use warm paper on a
  lavender canvas; the embedded simulator shares the font, palette and controls.

## Reference sequence and implementation

| Reference section | Traycer implementation |
| --- | --- |
| Hero | Sparse oversized Traycer wordmark, fixed small navigation, dot field, three parallax shapes, and a large lavender 3D figure with three distinct companions. Shortened hero with a sticky viewport canvas. |
| Intro | Indented large text with animated, text-filled capsule tags. Two short lines beneath. |
| CarouselOne | Full-width 2:1 image reel; dining and serving scenes, upward cover wipe, three-second timer dots, pause control, two large circles at the upper right. |
| FirstRobots | Asymmetric split: capsule heading and a clear explanation of food recognition, quantity estimates, capture review and waste patterns. Dark slate tray-analysis panel with photographic returned food, correctly aligned recognition boxes, and Original/Analysis controls. |
| FactoryFloor | Four-viewport scroll sequence with a full-screen cafeteria scene, top-left capsule heading, and small bottom-right caption card. Serve → Observe → Understand → Reimagine. The camera holds each view, then glides to the next. |
| CarouselTwo | Second full-width image reel; tray returns and overhead portions, same cover transition, no decorative circles. |
| WorkImagined | Capsule heading and explanation of menu rehearsals, projected waste and assumptions. A compact interactive 3D cafeteria on slate, with Baseline/Proposed portion presets matching the simulator's menu configuration. |
| Careers | Centered large capsule headline above a two-column bordered invitation panel. Functional links to all three workspaces. |
| Outro | Three lines of giant type scroll upward over two character shapes and a circular Play link to the simulation. Desktop pinned reveal, simpler phone composition. |
| Footer | Modest rounded navigation bar with a persistent motion preference control. |

Desktop layout follows the reference's 12 columns, 32px outer gutters, 24px gaps,
large split-section spacing, 400svh scene, and 200svh closing reveal. Phone layout
stacks the splits, reduces type scale, keeps the image reels at 2:1, and removes
the giant closing poster. Headline text and media stay readable at narrow widths.

## Asset plan and usage

Six separate image generations were created, not recolors:

- `mascots/yellow-rice.png`: reclining golden companion and rice bowl; first split
  and dashboard companion (retained as an asset; replaced on the landing by tray recognition).
- `mascots/mint-sprout.png`: leaning mint companion and planted bowl; second split
  and simulation companion (retained as an asset; replaced on the landing by the menu rehearsal).
- `editorial/dining.png`: coral and blue diners at a table.
- `editorial/serving.png`: mint and yellow diners at a counter.
- `editorial/returns.png`: yellow and blue diners at a return station.
- `editorial/trays.png`: overhead food trays and coral companion.
- `editorial/vision-tray.png`: photographic overhead returned tray on slate, with
  rice, broccoli and beans. HTML overlays identify each food; the frame is explicitly
  labeled illustrative and does not imply a live inference result.

The original transparent lavender render remains the live-camera companion and
hero fallback. The generated cafeteria preview remains a labeled preview/fallback.
The landing's animated characters and rooms use original Three.js geometry with a
self-hosted library. Generation prompts are in `frontend/assets/editorial/GENERATION.md`.

The product-detail revision shortens the desktop hero from about1962px to1183px at
1440px width (about40%). The intro explicitly connects computer vision and simulation.
The two sparse mascot portraits are replaced with working visual demonstrations.
`planning-scene.js` owns the miniature menu model; it listens for portion and motion
events and pauses offscreen. Preview portion values come from `web/src/config/menus.ts`:
beans150→110g, rice200→180g, salad120→90g. The preview changes inputs, not invented
prediction results; visitors open the full simulator to compare outcomes.

The Reimagine overview now animates eight diners through serving, eating and tray
return. Staggered routes follow the room's aisles, with short stops at each station,
turning and walking motion, tray pickup and drop-off, and food portions that shrink
during meals. Only this chapter advances the diner clocks. Earlier close-ups,
global pause, reduced motion, hidden tabs and offscreen scenes preserve their poses.
The landing remains an illustrative scene, independent of the full simulator.

## Product pages and engineering

- `/` serves the new landing, `/live` serves the existing camera workspace,
  `/dashboard` and `/simulation` retain their routes. `/camera` stays the phone
  capture utility.
- Keep camera detection/capture/review, dashboard aggregation and timeline fixes,
  existing tests, and pre-existing uncommitted changes intact.
- Simulation shell previews the cafeteria and can load/open the separate simulator
  on port5183. Preserve recipes, baseline/proposed states and example labeling.
- Keep the vanilla Python build: source `index.html` is still the camera template
  for compatibility, built as `live.html`; `landing.html` builds as `index.html`.
- Isolate landing CSS and JS. Do not modify the separate `web/` simulation engine.
- Extend the frontend proxy and vision server to serve `/live` and cacheable assets.

## Interaction and resilience

- Reels run only while visible and the document is active; manual selection and
  individual pause controls remain available. Global motion preference persists
  per session and defaults to the system reduced-motion preference.
- Reduced motion stops ambient 3D movement and cover/parallax effects, shortens the
  factory to one viewport, and preserves manual selection of all four chapters.
- Semantic headings, skip navigation, descriptive image alternatives, visible focus,
  keyboard-operable chapter controls, and functional workspace navigation.
- Limit canvas resolution and stop rendering offscreen. Images have reserved space
  and lazy loading. WebGL failure exposes static artwork. Without JavaScript all
  four chapter captions remain readable and nonfunctional controls are hidden.

## Validation and local review

Checked the actual reference source and rendered page, then independently compared
Traycer desktop1440×900 and phone390×844 screenshots for every section. Verified
all four scroll stages, reel selection/autoplay/pause, chapter keyboard navigation,
reduced motion, and page width. Fixed the initial character/intro overlap, decorative
circle overflow, mobile spacing, and late-loaded scene interpolation.

Frontend build, live-camera/dashboard/simulation Node suites, and six Python
route/asset checks pass. Earlier simulator build and eight engine tests passed;
the simulator engine was not changed by this correction.

Review proxy: `http://127.0.0.1:8014`. Simulator: `http://127.0.0.1:5183` when running.
The existing vision service was not interrupted; restart it to pick up new routes.
Its live-agent connection was unavailable during prior testing; the offline demo
was verified with moving diners, tray returns and changing waste statistics.
No external deployment or publication was performed.

Product-detail verification: desktop1440×900, tablet768×1024, and phone390×844
all have no horizontal overflow or clipping. Original/Analysis toggles and both
portion presets work; reduced motion preserves the controls. No-JavaScript and
WebGL-failure fallbacks remain readable. Existing camera, dashboard, simulation,
and six route tests pass. Final section previews are in `.runtime/design/`.

Reimagine movement verification: sampled all routes for furniture and floor
clearance, then ran ten simulated minutes at 60fps and the renderer's maximum
frame interval. All eight diners completed repeated service cycles without
overlap or stalls. Desktop and phone browser checks confirmed visible movement,
stable poses when paused, reduced motion and offscreen suspension, and smooth
resume without jumping ahead. No page errors or horizontal overflow were found.
The build and all six route/asset checks pass. Preview:
`.runtime/design/reimagine-animated.png`.
