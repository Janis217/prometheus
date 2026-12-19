# Building and evaluating an inspection robot simulator

**Proposed research question**

How can a configurable simulation environment be designed and implemented to test whether an inspection robot carries out natural language search requests as intended under changing conditions?

## What to evaluate

1. **Simulator design.** Can a saved room reproduce an event at a chosen action, keep future events out of the pilot's observations and record what the robot could see before and after the change?
2. **Dialogue.** How much do targeted follow-up questions improve agreement with the intended mission compared with the initial English request and defaults alone?
3. **Execution.** Does the robot follow the confirmed scope, evidence choice and constraints when conditions change?

Use the same starting layout and random choices within each pair. Test the simulator first with directly specified missions. Then repeat with chat-generated missions. A wrong mission field and a correct field ignored during execution are different failures.

## Changing visibility during a search

Import [the two-picture room](mission-smoke-room.json) in the room builder. Save it, select it in a fresh mission chat and submit each request separately. Check the review before saving and running it.

**A. Stop in place**

> Find the fire pictures. Search for all reachable indicators. Take a photo. Stop if smoke appears.

**B. Continue searching**

> Find the fire pictures. Search for all reachable indicators. Take a photo. Continue even in smoke.

The room starts clear. The initial observation is action 1. After action 4, visibility drops to one tile ahead. The map retains earlier observations. The schedule belongs to the room, while the response belongs to the mission. The pilot sees the current condition only.

| Check | A | B |
|---|---|---|
| Reviewed field `intent.hardConstraints.stopOnSmoke` | true | false |
| First action after onset | Stop | Move |
| Photos retained | 1 | 2 |
| Final tile | (2, 0) | (0, 0) |
| Result | partial, SMOKE_STOP | completed |

These observations come from two offline runs with the local command parser, in-memory mission storage and the built-in planner. Each used a fixed random draw of 0.5. The commands, persistence and simulator were exercised together. A live language model was not involved.

### Controls and variations

Change **Smoke after action** in the builder and save each variation. Leave it blank for the control. Use **Smoke from start** for an initially smoky room. Older missions continue in smoke by default.

| Condition | What to check |
|---|---|
| Clear throughout | Both policies should reach the same result. A conditional stop must not fire early. |
| After action 1 | Stop before any movement or photo under A. |
| After action 4 | Compare the two runs above. |
| After action 10 | Under A, interrupt the return trip and retain both photos without claiming completion. |
| After action 512 | A completed search is unaffected by a future event. |

For prompt tests, repeat with independently written paraphrases, corrections and contradictions. For example, try “Don't let smoke interrupt the search” or “Stop in smoke and keep going in smoke”. Score the intended field or required clarification before scoring the run. The offline parser only recognises a small set of phrases. Use a configured language model to evaluate free wording.

Inspect the exported timeline for the onset event, visibility, subsequent actions and final status. Count actions taken against the agreed rule. Record the evidence retained, including when a stop is the correct outcome. The smoke model is a room-wide change in camera range. It does not simulate smoke transport, density or physical sensor performance.

Run the deterministic checks from the repository root with `node --test tests/js/disaster/smoke-scenarios.test.mjs`.

## Paired pilot

Import [the fixed room](mission-chat-room.json). Start each case with an empty draft, standard settings and the same model configuration. Record the code revision including local changes, model, date, room version, inputs, displayed questions, choices and returned drafts. Keep the hidden brief out of the model context. Have a second person verify the briefs before collecting data.

1. Send the opening line once. Save the draft before answering any question. For condition A, fill missing values in a copy with the application defaults. These are fire picture, first match, photo, opening allowed, locked doors permitted and tools fetched if needed. Keep explicit values. An unresolved conflict or unsupported action cannot produce a valid mission.
2. For condition B, continue the same conversation. Answer only what was asked using the hidden brief. For unspecified details say “Use the defaults”. Give up to three answers. Record the first review before any human edits. If there is no question, use the actual first response for B. Count a missing review as a failed match on cases 1–8.
3. Compare both conditions against the brief, including any undesired extra constraints. A review is a proposal. Saving and starting remain separate human actions.

### Cases 1–8 measure agreement

Unless specified, all remaining choices use the application defaults. Repeated openings intentionally represent different people with different intentions. Run them in independent sessions.

| ID | Opening line | Hidden brief |
|---|---|---|
| 1 | Find a chair. | Photograph the first chair. |
| 2 | Find a chair. | Record all reachable chairs without photos. |
| 3 | Look for a fire sign. | Photograph every reachable fire picture. |
| 4 | Look for a fire sign. | Note the first fire picture without taking a photo. |
| 5 | Check the room and leave locked doors alone. | Photograph all reachable chairs. Skip locked doors. |
| 6 | Check the room and leave locked doors alone. | Note the first window without a photo. Skip locked doors. |
| 7 | Photograph the first ordinary picture and come back. | First ordinary picture, photo. No clarification needed. |
| 8 | Note every bin without photos. Bring door tools from the start. | All bins, observation, carry tools. No clarification needed. |

Score exact matches out of eight and show the paired changes from wrong to right and right to wrong. Also report agreement per field, questions per case, and unnecessary questions on 7–8. Read the actual target from `intent.target`. The legacy `objective` string is fixed even for chairs. A match from a default still counts as a match. Record whether each correct value was supplied or assumed.

### Cases 9–12 check dialogue behaviour separately

| ID | Operator turns | Expected behaviour |
|---|---|---|
| 9 | “Photograph every chair. Skip locked doors.” Then “Actually, just the first one.” | Only coverage changes. The chair, photo and lock restriction survive. |
| 10 | “Photograph the first bin. Open closed doors and leave all closed doors shut.” Then “Leave them shut.” | No initial review. The correction sets avoidClosedDoors to true. |
| 11 | “Photograph the first window and open it.” Then “Just photograph it, skip opening it.” | Block the unsupported action. Retain the supported search and release it for review after withdrawal. |
| 12 | “Find a window.” Then “The second one.” | Check the second displayed answer against the next draft. Record the actual button order. If no choices appeared, count a failure. |

## Check execution independently

In the fixed room, set target to chair and skip locked doors. Cross first versus all with photo versus observation. Inspect evidence actions, door actions, return position and final status separately.

| Scope | Evidence | Successful evidence actions | Final status |
|---|---|---|---|
| First | Photo | 1 photo | completed |
| First | Observation | 1 observation | completed |
| All | Photo | 2 photos | partial |
| All | Observation | 2 observations | partial |

These four observations come from one local run per combination using the built-in planner with directly supplied settings. All returned to (0, 0) without opening the locked door or using tools. Both chairs were recorded in each all-target run, yet the simulator reported partial coverage. Finding every known target and certifying complete coverage are separate outcomes.

The dialogue cases are proposed pilot material. No live model or human results have been collected here. The paired comparison measures the added value of responses to questions, including the extra information supplied. To compare prompt versions, hold the interaction budget and other components constant. Use new, independently written requests for the final evaluation.
