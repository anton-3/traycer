# Traycer: MHacks 2026 Plan

## Project goal

Build food-waste intelligence for food operations: identify what gets wasted, estimate its cost and environmental impact, and help operators adjust purchasing, preparation, portions, and menus. The product vision spans restaurants, hotels, catering, cafeterias, and institutional kitchens. Focus on the sustainability track, with cost and nutrition as secondary motivations.

The hackathon demonstrates this workflow in a cafeteria-style setting, using a small set of known foods and tray observations. That setting is the first demonstration of the broader product vision. Applicability to other operations remains to be validated.

The core demo story is: **show a half-eaten tray, identify what was wasted, explain its estimated impact, and recommend a better menu for the next service.**

## Pitch framing

**One-line pitch:** Traycer turns food waste into operational intelligence, helping food businesses see what gets thrown away and make better purchasing, preparation, and menu decisions.

**Demo introduction:** "We're building Traycer to help food operations understand and reduce their waste. Today, we're demonstrating it in a cafeteria: a camera identifies leftover food, the dashboard estimates its impact, and an agent recommends changes for the next service. Our vision is to bring that feedback loop to restaurants, hotels, catering, and other food operations."

| Operation | Potential observation point | Potential action informed by the data |
| --- | --- | --- |
| Cafeterias and institutional kitchens | Returned trays and leftover serving pans. | Adjust portions, menus, and preparation quantities. |
| Restaurants | Returned plates and kitchen discard stations. | Revisit sides, portion sizes, preparation, and purchasing. |
| Hotels and buffets | Returned plates and unserved buffet food. | Adjust batch sizes, replenishment, and menu mix. |
| Catering and events | Unserved food after service and returned plates. | Improve quantities and menu planning for comparable events. |
| Grocery retail and food production, longer-term exploration | Unsold stock, spoilage records, or production discards. | Explore inventory and production decisions with additional data sources. |

These are proposed applications, not supported integrations. Different waste streams need their own observation setup, calibration, and context. Tray images alone cannot establish inventory spoilage or explain every cause of waste. Retail and production would need additional workflows beyond this hackathon demo.

## Source and planning status

This plan is based on the two-page **MHacks 2026** PDF supplied by the team on October 3, 2026, with the team's subsequent direction to frame Traycer around food waste across a variety of operations. The repository currently contains this plan and no application implementation. Features below reflect the brief; priorities, implementation details, and acceptance criteria are proposed planning additions, not existing functionality or settled team decisions.

The brief cites roughly one billion meals wasted daily, 645 million people experiencing hunger, and 8-10% of global emissions associated with food waste. Verify the original sources, dates, and definitions before using those figures in a pitch. They are motivation from the brief, not inputs to the app's calculations.

## Audience and experience

Primary proposed user: an operations manager, chef, or sustainability lead deciding what to purchase, prepare, and serve. The demo follows a cafeteria operator through those decisions. Judges should be able to follow the workflow from a phone or laptop.

| Area | User experience | Required information |
| --- | --- | --- |
| Live camera | Watch the tray feed and see food detections overlaid on it. | Food class, estimated leftover quantity, confidence, capture time. |
| Impact dashboard | Watch totals update as new trays are processed. | Waste by food, total estimated mass, estimated emissions impact, tray count. |
| Recipes and suppliers | Browse scrollable recipe cards and understand why each menu change was suggested. | Supporting waste observations, ingredients, portions, preparation steps, supplier references. |
| Service simulation (cafeteria demo) | Watch people move through a 3D cafeteria and make food choices. Click groups to hear food conversations. | Scenario assumptions, simulated choices, scenario results, ElevenLabs audio. |
| Chat agent | Ask questions and invoke the same capabilities through chat. | Latest camera observations, dashboard data, recipe generation, supplier research, simulation tools. |

## Scope and priorities

### Proposed minimum demo

- A responsive dashboard with a live camera feed viewable on a phone.
- Detection for a small, predetermined set of demo foods, as allowed by the brief.
- Estimated leftover quantity for each supported food, with units and an uncertainty label.
- Real-time dashboard updates from accepted tray observations.
- Waste totals and an estimated emissions metric with visible calculation assumptions.
- Scrollable recipe recommendations tied to observed waste patterns.
- A chat interface that can summarize waste and request menu recommendations through shared tools.

### Full brief extensions

- A research agent that finds local suppliers for proposed ingredients and returns source links.
- A 3D cafeteria simulation with moving agents and food-choice behavior.
- Clickable groups with ElevenLabs-generated conversations about the food.
- Chat access to supplier research and simulation, in addition to camera data and recipes.
- Prepare one recommended recipe if feasible, to complete the physical demo described in the brief.

Build the observation-to-recommendation workflow first. Add the simulation and audio after that workflow runs reliably. This ordering is a proposal for managing hackathon time; the full product vision includes all five areas. Use broad product language in the pitch and main navigation, while labeling the active dataset and simulation as the cafeteria demo. Supporting additional operating environments is future validation and development, not a hackathon completion requirement.

## End-to-end flow

```mermaid
flowchart LR
    A[Camera feed] --> B[Frame sampling and food detection]
    B --> C[Quantity estimate and tray deduplication]
    C --> D[Accepted waste observations]
    D --> E[Live impact dashboard]
    D --> F[Menu and recipe recommendations]
    F --> G[Local supplier research]
    F --> H[Service simulation: cafeteria demo]
    H --> I[Clickable conversations]
    J[Chat agent] --> K[Shared application tools]
    K --> D
    K --> F
    K --> G
    K --> H
```

## Feature implementation plan

### 1. Live feed and food detection

- Choose the camera source: phone, webcam, or an existing stream. Confirm that the feed can be displayed on the demo phone early.
- Use OpenCV for frame handling and preprocessing, as requested in the brief. Select a separate recognition approach for food classification; OpenCV alone does not provide the trained food detector.
- Start with a fixed camera angle and a short list of known foods. Record examples under the actual lighting and tray setup.
- Match the PDF's visual reference with readable bounding boxes and labels for trays, plates, cups, and food where the detector supports them. Display actual confidence values when available.
- Calibrate leftover estimates against known portions or weighed examples. Do not claim precise mass from image area alone.
- Track tray identity or use an explicit capture action so a tray visible across many frames counts once.
- Keep low-confidence or unknown detections visible for review; do not silently add them to totals.
- Provide a clearly labeled recorded-feed fallback for the demo and a camera-disconnected state.

**Done when:** a supported tray appears in the feed, yields one accepted observation, and updates the dashboard without repeated counting.

### 2. Real-time impact dashboard

Proposed metrics, beyond the emissions metric requested in the brief:

| Metric | Calculation or source | Display rule |
| --- | --- | --- |
| Trays analyzed | Count of accepted unique tray observations. | Show the selected time window. |
| Estimated food wasted | Sum of estimated leftover mass, grouped by food. | Label as estimated and use consistent units. |
| Estimated emissions associated with waste | Sum of food mass in kg multiplied by a documented food-specific factor in kg CO2e/kg. | Show factor source and scope; this is an estimate, not measured or avoided emissions. |
| Most-wasted foods | Rank foods by estimated mass within the selected window. | Include amounts so rankings have context. |
| Estimated food cost lost, optional | Food mass multiplied by a configured cost per kg. | Use a stated currency and label assumed prices. |

Do not show a waste percentage unless the amount served is also known. Do not present recipe recommendations as achieved savings; compare future observed results or explicitly labeled scenarios instead.

**Done when:** a new accepted observation updates the totals and food breakdown, with consistent units and inspectable assumptions.

### 3. Recipes, menus, and supplier research

- Feed aggregated waste patterns and the available menu into recipe generation.
- Suggest changes to future preparation: smaller portions, adjusted quantities, substitutions, or alternative recipes for foods frequently left uneaten.
- Explain each suggestion using actual observations. Example: a frequently discarded side dish motivates a different preparation or a smaller serving.
- Produce recipe cards with ingredients, serving count, preparation steps, dietary constraints, and a short rationale.
- Use a scrollable recipe interface. The brief includes [this interface reference](https://x.com/rammcodes/status/2097058126189281499); its contents have not been reviewed for this plan.
- Research suppliers using a configured location and search radius. Return source links and distinguish verified details from unknown availability or prices.
- Treat locality as one consideration; distance alone does not establish lower lifecycle emissions.
- Recommendations concern future food preparation and unused inventory. Discarded food from customers' trays is observation data, not an ingredient source.

**Done when:** the user can open a recommendation, see the waste pattern behind it, and read a usable recipe. For the supplier extension, each result has a source and a clear location match.

### 4. Cafeteria simulation and ElevenLabs conversations

- Build a compact 3D venue with a food counter, seating, and agents moving through a cafeteria day.
- Give agents simple food preferences and portion choices. Expose the assumptions rather than implying the behavior has been validated against real diners.
- Run a baseline menu and a proposed menu under the same scenario settings, including a fixed random seed where possible.
- Show simulated choices and waste totals separately from observed camera data.
- Generate short fictional conversations with ElevenLabs and attach them to clickable groups. Cache clips for predictable demo playback.
- Make audio user-triggered and include text transcripts.

**Done when:** agents move and choose food, a scenario produces labeled results, and clicking a group plays the matching conversation.

### 5. Chat agent

- Implement the brief's relay agent as a chat interface over shared application tools.
- Start with tools to retrieve the latest camera snapshot or observations, summarize waste, and generate recipes.
- Add supplier-search and simulation tools when those features exist.
- Display tool activity and results so users can understand where an answer came from.
- Ground answers in the current dataset and time window. Explain missing data instead of inventing observations.
- Link recommendations and simulation results back to their dashboard views.

**Done when:** a question such as "What are we wasting most, and what should we serve tomorrow?" produces a data-grounded answer and recipe cards from the same workflow used by the dashboard.

## Proposed technical structure

Technology choices remain open apart from OpenCV and ElevenLabs, which the brief names, and **SpacetimeDB**, which the team has chosen for the data layer. A workable starting structure is a responsive web frontend, a Python vision service, SpacetimeDB for shared state, and backend tools for AI features.

**SpacetimeDB as the data layer.** SpacetimeDB is a database that runs application logic inside it and pushes live query results to subscribed clients. Here it holds accepted observations, impact factors, recommendations, supplier results, and simulation runs. The dashboard, recipe views, and chat subscribe to it, so a new accepted observation reaches every connected screen without separate polling or a hand-built WebSocket layer. Validation and aggregation that must be consistent (for example, accepting an observation, deduplicating a tray, or computing totals) can live in its server-side functions, so every client sees the same numbers. Treat this as the proposed way to meet the real-time requirement; it has not been prototyped yet.

| Component | Responsibility | Decision still needed |
| --- | --- | --- |
| Web application | Phone-compatible feed, dashboard, recipes, chat, and simulation views. Subscribes to SpacetimeDB for live data. | Frontend framework and 3D library. |
| Vision service | Frame sampling, food recognition, quantity estimation, tray deduplication. Submits observations to SpacetimeDB. | Camera transport, recognition model, calibration method, how the Python service connects to SpacetimeDB (SDK or HTTP API). |
| Data/API layer (SpacetimeDB) | Store accepted observations, enforce acceptance and deduplication rules, serve live summaries to subscribers. | Module language, table and reducer design, hosting (local, SpacetimeDB cloud, or both) and access control for the demo. |
| AI tools | Generate recipes, research suppliers, route chat requests. Read from and write results to SpacetimeDB. | Model provider, search access, structured output contracts. |
| Simulation/audio | Scenario execution, 3D agents, cached ElevenLabs clips. Run records stored in SpacetimeDB. | Simulation rules and voice selections. |

### Minimum data contracts

- **Operating context:** operation type, site ID, observation point, and waste stream (for example, returned food, unserved food, or preparation waste). Configure the demo as a cafeteria with returned-tray observations; other contexts remain future extensions.
- **Waste observation:** event ID, operating context, item or batch ID (tray ID in the demo), timestamp, camera ID, food class, estimated mass in grams, confidence if available, estimation method, observed/demo provenance, review status.
- **Impact factor:** food class, kg CO2e per kg of food, source, scope, date or version.
- **Recommendation:** ID, supporting observation IDs or summary window, rationale, recipe, servings, constraints, optional supplier references.
- **Supplier result:** name, location, relevant ingredients, source URL, retrieval time, unverified fields.
- **Simulation run:** ID, baseline/proposed menu, assumptions, seed, results, explicit simulated provenance.

These contracts map to SpacetimeDB tables, with changes made through server-side functions rather than direct client writes where practical.

Only accepted observations enter real-data totals. Keep simulated results and prerecorded demo observations labeled throughout the UI. Store keys in environment variables and provide an `.env.example` when implementation begins.

## Build sequence

| Phase | Deliverable | Completion gate |
| --- | --- | --- |
| 1. Lock the demo inputs | Food shortlist, camera setup, calibrated sample trays, factor assumptions. | One sample can be captured and its expected output described. |
| 2. Build the vertical slice | SpacetimeDB schema, then feed -> observation -> dashboard update. | A tray counts once, the totals are explainable, and a second open screen updates live. |
| 3. Add actionable recommendations | Recipe cards and shared generation tools. | A waste pattern leads to a concrete menu change. |
| 4. Add chat | Agent uses observation and recipe tools. | Chat and dashboard agree on the same data. |
| 5. Extend the demo | Supplier research, 3D simulation, clickable audio. | Extensions run without blocking the core workflow. |
| 6. Rehearse | Resettable dataset, fallback feed, prepared demo script. | The full story runs repeatedly on the actual demo devices. |

Assign owners and time limits after team size and remaining hackathon hours are known.

## Demo script

1. Introduce Traycer as food-waste intelligence for food operations, then show judges a tray of half-eaten food as a concrete example, as specified in the brief. Explain that today's demo uses a cafeteria setting.
2. Put the tray in the camera view and show the phone's live feed and detection overlay.
3. Accept the observation and show waste and estimated emissions totals updating.
4. Open a recipe recommendation and explain how the observed waste motivated it.
5. Ask the chat agent what to change for the next service.
6. If ready, show sourced local suppliers, then compare menu scenarios in the 3D cafeteria and click a group to hear its conversation.
7. If feasible, show the prepared recommended recipe. Close with the broader vision: apply the observation-to-decision workflow to other food operations, adapting the capture setup and recommendations to each context. Distinguish the working cafeteria demonstration from future applications, and observed data from estimates or simulations.

## Validation and demo resilience

- Check known-food recognition and quantity estimates against the prepared sample trays.
- Verify that a stationary tray is counted once and a new tray produces a new event.
- Verify that a new observation appears on the phone and laptop at the same time, and that clients recover after a dropped connection.
- Verify metric calculations with known masses and factors, including unit conversions.
- Verify that low-confidence detections, camera loss, and AI request failures have useful UI states.
- Check that recipe and chat outputs reference the same observations and respect configured dietary constraints.
- Check supplier links and label unsupported claims or missing fields.
- Keep simulation results out of measured totals; verify repeatability for a fixed scenario.
- Test the feed and dashboard on the actual phone and laptop used for judging.
- Rehearse both the live demo and a labeled prerecorded fallback; make session reset straightforward.

## Open decisions before implementation

- [ ] Confirm the demo food classes, initial menu, and known portion sizes.
- [ ] Choose the camera device, capture location, lighting, and phone viewing setup.
- [ ] Select the recognition model and quantity-calibration approach.
- [ ] Select and document food-specific emissions factors and their calculation scope.
- [ ] Decide which additional dashboard metrics are worth implementing.
- [ ] Choose the frontend, backend language for the SpacetimeDB module, model provider, and where SpacetimeDB is hosted for the demo. (Persistence and real-time transport are covered by SpacetimeDB.)
- [ ] Confirm the Python vision service can submit observations to SpacetimeDB reliably, and test this early in phase 2.
- [ ] Set dietary constraints and the location/radius for supplier research.
- [ ] Confirm API access and budget for recipe generation, supplier research, and ElevenLabs.
- [ ] Define simulation assumptions and the expected baseline-versus-proposed comparison.
- [ ] Assign team owners, available hours, and a feature cutoff before demo rehearsal.
