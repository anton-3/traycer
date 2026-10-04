# Core loop: plan brief

Status: core loop implemented and measured, 2026-10-04. Cloud camera module publishing and physical rehearsal remain outstanding. The original proposal and open questions below are retained. Current commands, agreed boundaries, saved-results workflow and verification are in [core-loop operations](core_loop_operations.md). That workflow supersedes the original taste-panel, accelerated quick-test, bagel-target and two-minute-demo proposals.

## The idea in one paragraph

The tray camera is the ground truth. It measures what real diners leave. Lebron reads that and names the food to fix. Gordon writes a recipe or portion change for that food. The agent simulation, tuned to match the camera, predicts whether the change cuts leftovers. The camera then measures the next real service, which is the actual answer. Every surface in the project gets one job in that loop.

## The loop


| Step        | Surface                                | What happens                                                                                                            | Output                                                         |
| ----------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| 1. Measure  | Tray camera, waste dashboard           | Returned trays are observed and totalled per service and per food in the cloud database `traycer-camera`.               | Leftover grams per food, share of trays with half or more left |
| 2. Diagnose | Lebron (Relay)                         | Reads the camera totals, picks the food to fix and the number to beat, saves the finding.                               | A brief for Gordon: food, figures, service                     |
| 3. Propose  | Gordon (Relay)                         | Writes a recipe or portion change for that food. The brief says what to fix; the simulated students' words suggest why. | A saved recipe version with a one-line menu description        |
| 4. Test     | Agent simulation, simulation dashboard | A baseline run is tuned so its per-food leftovers match the camera. The same students then get Gordon's dish.           | A test record: baseline against candidate, with a verdict      |
| 5. Verify   | Tray camera                            | The next real service is measured. Lebron compares it with the number in his finding.                                   | "It held" or "it did not", then back to step 2                 |


The menu needs no change: the simulation serves rice, pizza and bagels, the same foods the camera is seeing.

## What exists today

- **Camera data in the cloud.** One open "Lunch" service: 5 trays counted, 3 awaiting review, 427 g left over. Bagel is the largest at 245 g on 3 trays, all three with half or more left. 8 of 13 observations were rejected.
- **Lebron reads the camera.** The new shared dispatcher provides accepted camera evidence, individual observations, simulation reports and saved findings. These tools were absent before this implementation; the private conversation log stays separate.
- **Gordon reads the simulation.** The new dispatcher provides reports and retained student quotes, alongside shared immutable recommendation versions. These tools were absent before this implementation.
- **Both now use the same dispatcher in texts and on calls.** Tools were added to both pipelines in this implementation; failures return explicit unavailable-data instructions. Actual Relay call timing remains a rehearsal check.
- **A live simulation run** (`cafeteria`, 20 students at a time) on the cloud database, with its 3D dashboard.



## To build

In this order. Items 1 and 2 depend on nobody else.

1. **A shared record.** One store both agents read and write: Lebron's finding, Gordon's recipe version, the test result. Today each keeps private notes, so there is no handoff.
2. **Gordon reads the camera brief.** His primary evidence becomes Lebron's finding; the simulation becomes his source for why.
3. **A liking shift in the simulation.** A student's liking for each food is a seeded random number fixed before they read the menu, so today a new recipe changes nothing but the wording. A per-food shift in the run's config fixes that. It is a small change to the shared simulation core.
4. **Fit the baseline to the camera.** Set the shift per food so the baseline run's leftovers match the camera's pattern. The camera sees what is left, not what was served, so the comparison uses leftover grams per tray and the share of trays with half or more left.
5. **The taste panel.** One cheap model call per student: given their persona, how much do they like the current description against Gordon's. That sets the shift for the candidate run.
6. **The paired test.** Baseline and candidate with the same seed, so the same students walk in. Chat off and the clock sped up for the quick mode. The baseline is run twice once, to measure how far two identical runs differ; a reduction counts only if it clears that gap.
7. **The test record and Lebron's verdict.** Recipe version, both run ids, the figures, the noise gap, the verdict and a few student quotes. The quotes are copied in because the database drops student visits about an hour after a run.
8. **One start script.** Brings up both agents, the dashboards and the worker from a cold start. A reboot already killed everything once.

Two sizes of the same test: quick (about 12 students, for a live bonus) and full (40 or more, chat on, for the result that gets quoted).

## The demo, under two minutes

The simulation test is run before judging and saved. Everything said on stage is a live lookup of real stored results.

1. Put a tray with a leftover bagel under the camera; the waste dashboard updates.
2. In one Relay group chat with both agents, ask Lebron what is being wasted. He cites the camera, including the tray just shown.
3. Ask Gordon to fix the bagels. He answers with a recipe aimed at that number.
4. Ask Lebron whether it works. He gives the verdict from the saved test, with both runs side by side on the simulation dashboard.
5. Close on "the camera tells us next service whether it held".

The agents say when the test was run. A judge who asks gets a straight answer.

## Known limits

- **Thin camera data.** 5 counted trays is too few to fit a simulation to with any confidence.
- **The simulation is a prediction.** Its students are language-model personas. Only step 5 is evidence that a change worked.
- **Model quality.** On `gpt-4.1-mini` the lookups work but recipes have arithmetic slips and the agents sometimes skip a step.
- **A group chat is untested.** The agents answer in a group only when named, and neither sees what the other said.
- **Phone calls are untested** with the tools; only the call pipeline's model stage was exercised.



## Open questions



### Blocking

1. Who owns the simulation core, and do they agree to the liking shift (item 3)?
2. Which process starts test runs, and who grants it operator access on the cloud simulation database?
3. When is judging? That decides whether there is time for a full-size test or only the quick one.



### Will the demo survive the room

1. What is the fallback at each step if the venue network, OpenAI, Relay or SpacetimeDB Maincloud is slow or down? Is there a recorded run-through to cut to?
2. How long does each agent reply take, measured, with the tool lookups? If a reply takes 20 seconds, three replies do not fit in two minutes.
3. Does the camera recognise the demo tray reliably under the venue's lighting, and how long from tray to dashboard? What happens if the observation lands as "pending" or is rejected?
4. Who drives which surface during the demo, and on which machine? Does one laptop run everything, and has it been rehearsed from a cold start?
5. If the agents are asked in a group chat, do they answer in the right order and stay out of each other's turns?
6. Is the token spend for the pre-run tests and the always-on worker within budget? The current run has used about 3.3 million tokens.
7. What happens if a judge texts or calls an agent with an off-script question mid-demo?



### Is the result true

1. How many reviewed trays are needed before fitting the simulation to the camera is defensible, and can they be recorded before judging?
2. How do camera foods map to simulation menu items when the labels differ ("bagel" against "bagels"), and what happens to a food the camera sees that is not on the menu?
3. Is the camera's gram estimate good enough to rank foods? Has it been checked against a weighed tray even once?
4. Does the taste panel favour whatever sounds nicer on a menu, so that any rewritten description "wins"? What would a recipe that should fail look like, and does the test fail it?
5. If the saved test shows no clear reduction, is that the demo, or do we iterate until one does? If we iterate, how is that disclosed?
6. Is "tested earlier today" stated on stage, or only if asked?



### Is it impressive enough

1. What is the single number a judge should remember? Leftover grams per tray, cost per service, or carbon?
2. Is one food and one recipe enough, or does the story need the second pass (Gordon revises after a failed or weak test) to show it is a loop and not a one-off?
3. Can step 5 be shown for real: a second camera service after a change, even a staged one, so the loop visibly closes?
4. What does this do that a kitchen manager with a dashboard could not do alone? That is the answer to "why the agents".
5. Does the cost, carbon and water translation appear anywhere a judge sees it, scaled to a real cafeteria and a real term?
6. Which surfaces must be on screen, and which only confuse the story? There are two dashboards, a 3D simulation and a chat.

