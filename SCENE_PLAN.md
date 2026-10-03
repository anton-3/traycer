# Traycer cafeteria scene implementation plan

## Purpose and relationship to PLAN.md

Build the configurable, animated cafeteria scene described in section 4 of `PLAN.md`. Use the supplied cafeteria image as a visual reference for composition, detail, lighting, and characters. The scene supports the baseline-versus-proposed menu demonstration and clickable fictional conversations; it is an extension of the core observation-to-recommendation workflow.

This document proposes implementation choices. The repository currently has no application implementation. It does not change the priority order in `PLAN.md`: the scene must not block camera observations, impact calculations, recommendations, or chat.

The target is a polished interpretation of the image, not an exact reconstruction of unseen geometry. Image labels and sample percentages are visual reference content, not application requirements or real data. Dashboard values must come from the appropriate observed or simulated dataset.

## Recommended approach

Use React, TypeScript, Three.js, React Three Fiber, and Drei. Build a real 3D room viewed through a constrained orthographic camera, with React HTML overlays for controls and metrics.

Generate the environment from reusable code-defined assets and a declarative layout. Start with direct Three.js geometry; use Codex-authored Blender Python scripts for assets that benefit from beveling, UV preparation, or lighting baking. The user never needs to model or operate Blender manually. Blender is an optional build-time tool, not a browser dependency or a prerequisite for the first scene.

Keep detailed decorative assets separate from layout and behavior. A table, plant, or serving station can later switch from procedural geometry to a GLB without changing navigation or simulation rules.

Avoid generating the whole cafeteria as one opaque image-to-3D mesh. The application needs reliable floor coordinates, seats, queues, interaction anchors, and reusable objects. Those are easier to create and validate explicitly.

## Visual target

Reproduce these characteristics from the reference:

- An open-roof cafeteria diorama with cutaway front walls and a diagonal overhead view.
- Cream walls, tiled floors, warm wooden tables, blue chairs, metallic counters, and glass perimeter panels.
- A serving counter along one rear wall and a tray-return/waste station along the other.
- Four dining tables, a queue lane, planters, readable signs, trays, and varied food details.
- Small brightly colored characters with rounded heads and simple bodies.
- Soft contact shadows, warm fixtures, subtle surface variation, and restrained character glow.

The reference's polish depends on rounded edges, coherent materials, lighting, and small details. Layout-only boxes are a blockout milestone, not the finished visual target. Use ordinary React elements for dashboard cards and controls, rather than embedding the reference image's UI into textures.

Default camera rotation is disabled. Pan and zoom preserve the composed view; a limited alternate angle can be added later if requested. Detail must hold up at the maximum supported zoom, which should be bounded rather than unlimited.

## What Codex will build

### 1. Reusable environment assets

Create parameterized asset builders/components for:

- Room shell: floor, partial walls, door frames, window frames, and glass.
- Serving station: counter, food pans, sneeze guard, shelves, fixtures, and signage.
- Seating: beveled tables, chairs, legs, and seat attachment points.
- Return station: tray landing area, food-specific bins, mixed-waste bin, and signs.
- Decoration: planters, clustered leaves, queue posts/ropes, wall lights, trays, plates, and food portions.
- Characters: head, torso, arms, legs, and tray-carrying attachment point.

Use consistent world units and a small shared material palette. Reuse geometry and instance repeated decoration where practical. Food and foliage should have varied shapes and seeded placement, rather than identical copies aligned in rows.

For each asset, define a footprint and semantic anchors separately from visible geometry. Examples: `queueSlot`, `pickupPoint`, `seat`, `tabletopTrayPoint`, `returnPoint`, and `conversationPoint`. Decorative geometry must not silently determine behavior.

### 2. Optional scripted asset pipeline

When a procedural asset falls short visually, Codex can:

1. Write a Blender Python generator for the asset or static room section.
2. Run it in background mode on a machine with Blender available.
3. Add bevels, materials, UVs, and optional baked lighting.
4. Render a preview and inspect it against the reference.
5. Export optimized GLB assets and load them in the web scene.

Retain generator scripts and source assets so the result can be regenerated. Check the exported model in the actual browser: offline Blender renders alone do not establish that browser materials and lighting match.

If Blender is unavailable, continue with direct geometry and runtime lighting. Do not make a missing optional tool block the simulation. Before accepting externally sourced models, record their source, license, attribution requirements, scale, and modifications.

### 3. Lighting and visual finishing

First establish the camera, color palette, warm key lighting, and soft shadows. Then add bevels, floor seams, roughness variation, signage, plants, and food. Use transparent glass sparingly and check sorting artifacts.

Use a small number of shadow-casting lights. Character glow should primarily use emissive materials plus modest bloom, not a real light per person. Avoid excessive blur that hides details or makes UI unreadable.

For a fixed layout, baking static ambient occlusion or lighting can improve quality and runtime cost. Moving furniture invalidates baked contact shadows: bake per supported preset, bake individual assets where appropriate, or use runtime shadows for configurable placements. Dynamic characters still need live contact/shadow treatment.

## Configuration contract

Support named layout presets and a validated configuration, without building a drag-and-drop editor.

Proposed configuration sections:

- `layout`: preset ID/version, room dimensions, serving and return station transforms, table placements, plant placements, entrance/exit points.
- `appearance`: material palette, signage, food display mappings, lighting preset.
- `scenario`: menu ID, population/arrival settings, portion choices, preference assumptions, duration, and random seed.
- `presentation`: simulation playback speed, camera limits, and quality tier.

Start with one complete cafeteria preset and one alternate table arrangement. Validate footprints, walkable paths, queue space, seat clearance, and anchor references before starting a run. Reject invalid configurations with a readable explanation rather than letting characters walk through objects.

Apply structural layout changes between runs. Small presentation changes, such as camera zoom or playback speed, may apply during playback. Store layout and simulation versions with run records so results can be interpreted and reproduced.

## Camera, scrolling, and selection

- Use an orthographic camera with an initial framing that fits the complete room.
- Drag or touch gestures pan over the floor plane; wheel/pinch zoom within defined limits.
- Provide visible zoom and reset-view controls for discoverability and keyboard access.
- Clamp panning to a margin around the venue and recompute framing on resize.
- On a scrolling page, require an explicit scene interaction mode before wheel input captures zoom. Provide an obvious way to leave it; page scrolling must remain usable on mobile.
- Treat a pointer movement beyond a small threshold as a drag, not a character/group click.
- Selecting a group opens a React panel with its fictional conversation transcript and a play button. Highlight the corresponding characters in the scene.

On phones, show compact controls and collapsible panels. Test actual touch behavior rather than relying only on desktop emulation.

## Character behavior and environment interactions

Keep the simulation independent of React rendering. Advance a fixed-step simulation clock, then interpolate visual positions between updates. React should handle selection and summary updates, not every character transform on every frame.

Initial state sequence:

`enter -> walk to queue -> wait -> collect food -> reserve seat -> walk to seat -> sit/eat -> carry tray to return -> deposit leftovers -> exit`

Implement a 2D navigation grid or waypoint graph on the floor, with obstacle footprints, queue slot reservations, and seat reservations. Start with simple spacing/local avoidance, not a full physics engine. Handle unavailable seats, occupied destinations, and blocked routes explicitly; waiting agents should not deadlock the room.

Animate heading, walking limb motion, sitting, and small idle movements procedurally. Keep characters' simple reference style; elaborate human rigs are unnecessary initially.

Interactions must be visible:

- Food appears on a tray at pickup.
- A carried tray follows the character's hand/body anchor.
- The tray moves to its reserved table position while eating.
- Remaining portions change according to the scenario's assumptions.
- The character returns the tray and deposits leftovers at a relevant station.
- A waste event is emitted once, at the defined simulation action.

Use an accelerated cafeteria day for the demo. Playback speed changes presentation time without changing random outcomes or calculation rules. Menu comparisons use the same scenario assumptions and seeded diner inputs; document which differences the menu introduces. Do not infer validated diner behavior from fictional conversations.

## Integration with the main application

### SpacetimeDB

Follow the data-layer choice in `PLAN.md`. Store simulation run inputs, seed, menu, assumptions, versions, status, and results as simulated records. Subscribe the UI to run summaries through the application's shared data adapter.

For the first demo, let one designated run owner execute the simulation; other clients consume snapshots/events or summaries. Do not synchronize every mesh transform through the database every animation frame. If synchronized playback across devices is needed, add timestamped snapshots and interpolation as a later milestone.

Validate run submissions through the server-side application contract. The exact SDK and reducer implementation belongs to the main application's data-layer work.

Never write simulated waste into accepted camera observations. Show a persistent simulation label and the active run/menu in the scene UI. A scene heatmap, if included, represents simulated event locations; camera data does not establish spatial hotspots throughout this room.

### Recipes and chat

A proposed-menu recommendation can populate scenario inputs through a shared `startSimulation` application tool. Chat invokes that same tool and links to the run. Scene controls and chat must use the same validated configuration rather than separate behavior paths.

### ElevenLabs conversations

Map stable group IDs to short fictional transcripts and cached audio clips. Generate/cache audio outside the render loop. Playback is user-triggered, with loading, failure, mute, and transcript states. Only one conversation plays at a time. The scene remains usable if audio generation or playback fails.

## Proposed file organization

Adapt these paths to the frontend structure chosen for the main application:

```text
src/features/simulation/
  CafeteriaView.tsx
  scene/                 # Camera, lighting, environment, selection
  assets/                # Procedural asset builders and shared materials
  characters/            # Character visuals and procedural animation
  engine/                # Fixed-step simulation, navigation, behaviors
  config/                # Types, validation, layout presets
  integration/           # SpacetimeDB adapter and shared tool adapter
  ui/                    # Controls, summaries, conversation panel
public/scene/             # Optimized GLBs, textures, cached demo audio
scripts/scene/            # Optional Blender generators and export helpers
```

Keep browser assets independent of temporary files. The attached reference currently lives in `/tmp`; preserve a project reference copy when implementation starts if it is still available. Do not depend on that temporary attachment path for builds.

## Implementation milestones and gates

### A. Blockout and camera

Build the room shell, counter, four tables, return station, and navigation footprints. Add pan, zoom, reset, resize, and a placeholder character.

**Gate:** the layout reads like the reference, camera interaction works on desktop and touch, and paths between stations are feasible. No visual polish claims yet.

### B. Polished representative slice

Finish one table/chair set, one counter section with food, a planter, a return bin, and two characters under the intended lighting. Include close-up and full-room screenshots in browser review. Introduce scripted Blender assets only if the direct-geometry approach needs them.

**Gate:** bevels, materials, shadows, foliage, food, and character glow meet the agreed visual target at supported zoom. This is the checkpoint before duplicating assets across the room.

### C. Complete static environment

Populate the full preset, add signage, windows, floor details, and varied decoration. Implement the alternate layout and configuration validation. Profile rendering before adding a crowd.

**Gate:** the complete scene preserves the polished slice's appearance, both presets remain navigable, and the browser loads all assets reliably.

### D. One complete character journey

Implement navigation, reservations, walking/sitting, tray attachment, food changes, and one waste event. Add pause, resume, speed, and reset.

**Gate:** a character completes the full sequence repeatedly without clipping through furniture, duplicate events, or leaked reservations. Reset restores the same seeded initial state.

### E. Crowd and scenario comparison

Add seeded arrivals/preferences, queues, group selection, run summaries, and baseline/proposed menu comparison. Connect simulation records to SpacetimeDB.

**Gate:** a crowd completes the scenario without deadlocks; identical versioned inputs reproduce results; simulated totals never enter observed dashboard totals.

### F. Audio and demo hardening

Attach cached ElevenLabs conversations, transcripts, loading/failure states, mobile controls, and quality presets. Rehearse both menu scenarios on actual demo devices.

**Gate:** the demonstration works repeatedly, including with audio unavailable, a lost database connection, or reduced graphics quality.

## Performance and verification

Provisional target: smooth interaction around 60 fps on the demo laptop and at least 30 fps on the demo phone for a representative 30-character scene. These are targets to verify on selected hardware, not guaranteed performance claims. Cap pixel ratio and reduce shadows, bloom, foliage density, and character count in a low-quality preset.

Share geometry/materials, instance repeated decoration, avoid per-frame allocations, and update transforms outside React state. Inspect draw calls, loading time, frame time, and memory with the complete room and crowd. If instanced characters complicate selectable groups, begin with individually rendered characters and optimize based on profiling.

Required checks:

- Screenshot review at full-room framing and maximum supported zoom.
- Desktop pan/zoom, touch gestures, page scrolling, selection after dragging, and resize.
- Navigation around every footprint, queue progression, seat release, and no-seat handling.
- Deterministic simulation results, exactly-once waste events, pause/resume, and complete reset.
- Comparison inputs held consistent, and observed/simulated provenance preserved end to end.
- Audio playback only after user action, matching transcript/group, and failure recovery.
- Actual device performance and useful WebGL/asset-loading failure states.

Write focused tests for simulation determinism, reservations, configuration validation, and event accounting. Use visual/browser checks for aesthetic quality; component snapshots alone cannot verify the scene's appearance.

## Scope cutoff

The minimum scene extension is one polished layout, bounded pan/zoom, a complete character journey repeated across a small crowd, a seeded scenario with labeled results, and clickable cached conversations. Configuration may initially expose only population, menu, seed, speed, and predefined layouts.

Defer free camera rotation, arbitrary floor-plan generation, a visual editor, complex character rigs, full physics, multiplayer editing, and dynamic global illumination. If time is short, reduce crowd size and the number of configurable presets before sacrificing the representative slice's visual quality or the core Traycer workflow.

## First implementation task

After the main frontend scaffold exists, build milestones A and B as an isolated simulation route using local fixture inputs. Produce browser screenshots and a short interaction recording. That makes the chosen scene-generation approach concrete and reviewable before investing in the full environment, database integration, or crowd behavior.
