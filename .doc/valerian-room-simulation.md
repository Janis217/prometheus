# Task specification and room simulation

For the current player, start with the [first mission tutorial](../README.md#run-your-first-mission)
and the [room and object reference](../README.md#build-a-room). This document
also covers the developer cockpit and older task workflows.

## Check the surroundings of each finding

Import [the two-picture example](nearby-windows.json) in the room builder,
save it and select it in Mission chat. Try this request.

> Find all fire pictures. Report what's around each one and check for windows within 2 tiles. Return to the start.

In **Surroundings by finding**, the picture at (1, 0) has an alarm nearby and
a window two tiles east, on the north wall. The picture at (3, 3) has a first
aid kit nearby and no window in range. Only the pictures are search targets.
You can also ask to “Photograph every first aid kit and count nearby doors
and windows.” Photos and surroundings reports work together.

The radius is shared by all findings and can be 1–16 tiles. “Nearby” defaults
to 2 and “adjacent” means 1. Distances are straight-line distances between tile
centres, including the boundary. A window uses the adjoining tile and retains
its wall side. Two windows on different walls of one tile count separately.

The robot uses its last observations and can seek another viewpoint before
returning. It lists mapped objects, their directions and distances, and the
last observed state of doors. A positive check gives the number seen and
the nearest distance. If any in-room tiles in range remain unseen and there
is no match, the answer is **Unknown**. **No** requires full coverage.
The HTML report includes the displayed results. The JSON run export keeps
them under `summary.findingDetails`, including for an interrupted run.

## Try a mixed search

Import [the supply room](supply-room.json) with **Import room JSON**, name it and
save it. This 9 × 6 metre room has two areas, four wall windows and a four-metre
sight range. The extinguisher and first aid kit each have two possible locations.
Select the room in Mission chat and try one of these requests.

- “Photograph all windows, fire extinguishers and first aid kits.”
- “Observe the first exit sign. Avoid closed doors. Stop after 80 steps.”
- “Find every fire alarm and report what you observe. Stop if smoke appears.”

The first request searches for six items. The second keeps the connecting door
closed, so the robot cannot reach the sign. To try the third with changing
visibility, set **Smoke after action** in the builder and save a new revision.
Select that revision before sending the prompt.

Each search shares one evidence rule and one coverage rule. **First match**
stops at the first requested object of any type. **All reachable matches**
continues the search after each finding. A report identifies the type and
position of each finding, including the wall side for windows. The robot can
inspect safety equipment but cannot operate it.

## Local AI control

Put the OpenAI key in the ignored `apikey` file in the project root and restart
the server from that directory. The file supplies credentials when the server
has no configured key. With this file and no explicit model or routes, all text
inference uses `gpt-6-luna`: the AI pilot with `high` reasoning effort, mission
chat and everything else with `low`. Set `openai.routes.simulation` to configure
the AI pilot. Without that route it follows the extraction route.
Without credentials, a local parser accepts the [example prompts](../README.md#example-prompts)
and the browser plans the route.

An AI pilot starts only after you press **Start**. Each turn receives the
robot's current observations, memory of observed and visited cells, recent
action results, and the allowed actions. The saved layout, hidden targets,
and hidden lock mechanics stay in the simulator. The existing action executor
enforces door constraints and evidence requirements. If inference fails, the
player pauses. **Resume** retries the turn.

The pilot's in-run map includes the last observed location of each object,
observed door states, scanned headings and a count of directed crossings
between tiles. An immediate reversal is available when the observed map gives
the robot a reason to go back, such as reaching another unexplored path.
The map resets with each new run.

The model makes the navigation decisions in every mission, including the
return to the entry. At each tile it chooses among all possible directions,
useful furniture moves and door tools. The route planner's next step comes
first and is marked as a suggestion in `guidance`, which the model may turn
down. A chosen direction is carried out as a turn and a step. The model is
asked again as soon as the robot sees something new.

The simulator acts without the model only when one action is possible, to
capture requested evidence, to report at the entry, and to enforce door and
smoke rules. If the robot is back in the same pose, or 24 actions pass, without
new observations, newly visited cells or a successful task action, the planner's
suggestion is the only choice until the robot makes progress. The limit of 24
halves each time it is needed. For a lock that needs tools, the goal given to
the model is the tool kit at the entry, and picking it up needs no model call. With a movement instruction, the choices are limited to
directions that follow the rule into something new (`ruleActive`). The run log
records which actions came from the model and which were local continuations.

## Main workflow

Open `/` or `/valerian/`. The home screen has two choices:

1. **Create simulation room** opens the room builder in a new tab. Name and save
   a layout, then return to the first tab.
2. **Start a mission** opens the cockpit with a room-backed chat draft.
   Enter an access code if requested. The cockpit reuses an existing session.
3. Select a saved room and describe the task in plain language. **Send** uses
   the local parser or the configured model to extract mission details.
   Follow-up messages update the draft in the current tab. If extraction fails,
   the last draft and unsent message stay available for retry. The chat asks
   one question at a time when details need clarification and suggests a
   supported request when needed. A complete draft opens a review with the
   exact room revision and effective simulation settings. Choose **Save mission**
   to keep that reviewed simulation configuration.
4. After saving, or after opening a previously saved mission, select **Run simulation** to open
   `simulation.html` in a new tab. The Developer Cockpit also retains guided
   task configuration and the existing review workflow.
5. **Start** begins execution there. The room and step output share the same
   simulation events. Pause/resume, Stop, repeat and export are available.

Opening or reloading the simulation tab never starts movement automatically.
Changing its saved mission in another tab invalidates the old simulation until
Reload mission. Export a report before replacing a run. Access stays in session
storage; URLs contain only the mission ID. A separately opened simulation link
may ask for its access code. Missing or incompatible data never uses another room.

Mission setup uses `/valerian/cockpit.html?setup=mission&agentId=...`, preserving
the original Valerian interface without an embedded room builder/player. The
full development cockpit remains at `/valerian/developer-cockpit.html`. The cockpit
sections below describe that separate surface and its existing compatibility flow.

## Function-call output (VT-13)

Every step is a simulated function call with parameters, followed by its actual
result. For example, move includes compass direction, one-metre distance and
from/to coordinates; open_door includes door ID, position and force=false.
Report_findings includes mission identity/revision, recipient, captured findings
and evidence, coverage and partial-result status.

The result line distinguishes succeeded, blocked, failed and not_implemented,
with a stable code such as OK, DOOR_LOCKED or OBSTACLE_BLOCKED. Expand **Result**
to inspect returned data and actual pose. Calls/results are also retained in the
exported report. The displayed function text is not evaluated as program code.

Actions execute against the current simulated world, so an obstacle appearing
between planning and execution can block a move. A deterministic scenario hook
supports this and simulated actuator faults; the planner can then replan from
updated observations. Use **Scheduled obstacle moves** in the builder to
move a chair or table before a chosen action. See [function contracts and extension points](simulation-action-contract.md).

## Independent room library

Open `/valerian/rooms.html` on your current running server, or choose
**Create simulation room** on the Valerian home screen. This page
does not need an access code, agent instance or mission.

1. Choose a shape and place room objects and the robot using the existing grid.
2. Enter a **Room name**, then click **Save new room**.
3. Click **New room** to build and save another layout. Save/export current
   changes first; New room starts a blank layout.
4. Select a room from **Saved rooms** and click **Open saved room** to review or
   edit it. This also replaces the current working layout.
5. **Save new revision** retains the room identity and appends a version without
   overwriting its older layouts. **Save as new room** creates a separate identity.

The list opens the latest saved revision. Prior revisions remain stored for
explicit mission bindings. If another tab saves first,
reopen that room or save your own layout as a new room instead of overwriting it.

Rooms persist in this browser profile at this exact server address, independently
of login and access code. Ports 49679 and 8080 have separate libraries; so do
`localhost` and `127.0.0.1`. Export/import room JSON to transfer a layout to your
friend or another address. Clearing browser data removes saved rooms. No backend
room synchronization or per-access-code library privacy is provided.

Mission creation with a selected saved room is available (VT-08), as described
below. Saved-mission Run is available (VT-09). The mission-local simulator
walkthrough remains available for tasks without saved rooms; its old
**Save room in browser** stores a separate per-instance draft.

## Save and reopen a mission with a room

1. Build and save a named room on the Rooms page at the same browser/server
   address you will use for mission creation.
2. Return to Valerian, enter the access code and connect a Disaster Mission
   Configuration instance. To keep an existing mission, use **Start a new
   mission** to create a separate instance before entering the next task.
3. Use **Create task** and the existing dropdown/text questions, or **Load R-204
   demo**. On **Review your answers**, enter a **Mission name** and choose a
   **Saved room**. Review its read-only layout and saved revision. **Refresh
   rooms** discovers rooms saved in another tab without changing your selection.
4. Confirm the declarations after selecting the room, then **Save task for
   supervisor review**. Task configuration, mission name and a validated copy of
   the selected room are saved in one database transaction. Saving does not
   approve the mission or start simulation.
5. Use **Saved missions → Refresh missions**, select a named mission and
   **Open saved mission**. The task and its room preview reopen together; reload
   reconnects to that selected mission. This list is limited to the access code's
   visible agents and requires a mission-agent connection.
6. To change a mission's room, reopen its task review, explicitly select the
   desired saved revision, reconfirm and save. This increments the task revision
   and invalidates earlier approval. Saving a newer room in the browser library
   alone never changes an existing mission.

Mission identity is its agent instance ID; room identity/revision and its full
layout are saved with the task. Names need not be unique. Saved missions use the
server database and access scope, while the room library is browser-local. An
already saved mission still shows its room if the local library is cleared or
the mission is opened from another browser with the same server/access scope.
The demo database remains disposable when its harness is cleaned up.

Click **Run saved mission** in the simulation workspace. The saved layout and
robot pose appear before execution. Each run starts from the saved initial state,
including doors and smoke. Pause/resume, Stop, synchronized grid/timeline and
**Export run report** remain available. Run again after completion or Stop, or
use **Reset to saved room** to clear the previous local timeline. Export before
resetting to retain evidence. Reports include mission identity/task revision,
saved room identity/revision, initial world and actual results.

Runs are browser-local demonstrations using existing supported-task, completeness
and blocked-safety checks. Runtime changes never update saved definitions.
Reload/disconnect discards the run. Changed task revisions require resaving;
malformed room snapshots disable Run with feedback. The room editor and legacy
scripted Start remain disabled for saved-room missions. Tasks saved without a
room retain their existing demo controls. Physical execution is not triggered.

## Room creation and playback stay separate

The mission workspace never mounts or imports the room builder, in either
cockpit mode. Use **Create simulation room** to open the independent room editor
in a new tab, then return and select that saved room when reviewing the mission.
The selected-room preview is read-only. **Run simulation** opens the separate
player; press **Start** there. A task without a saved room must select one before
it can use this room simulation. The development cockpit retains its separate
legacy R-204 diagnostic controls, which do not create rooms.

## Simulation instructions (VT-10)

Select a saved room, then open **Simulation settings** to set the five defaults.
Check the final values in **Review mission**. Use **Edit mission** to change a
saved mission. The developer cockpit also offers **Create task** and **Load R-204 demo**.
Mission name and saved room remain required for this saved-mission workflow.

| Instruction | Values and default | Observable effect |
|---|---|---|
| Search goal | First (default), all reachable | First reports after one finding; all continues exploring reachable observed cells. |
| Evidence | Photo (default), observation only | Collects simulated photos or records findings without any photo action. |
| Doors | Open unlocked (default), avoid closed | Attempts doors without forcing locks, or routes around closed doors without opening them. |
| Door tools | Fetch from entry if needed (default), carry from start | Determines whether a permitted lock attempt needs a trip back to the entry for tools. |
| Autonomous step limit | Integer 1–512, default 512 | At most this many autonomous actions, then stop with retained partial findings. |

Smoke, geometry, objects, door states and robot starting pose come from the room.
Priority, location, free-text search boundary, risks and operating conditions are
mission context; their prose does not alter the route, speed or stopping policy.
Supported task/terrain, completeness and blocked-safety checks still apply.
These controls extend the existing review form rather than removing its safety
and capability declarations.

An all-goal run searches reachable observed space; it never uses unseen target
coordinates. Closed/locked doors or inaccessible known findings yield a partial
report when evidence exists, or a blocked result without evidence. Exhausting
an empty reachable room reports not found. A step limit with no findings reports
blocked; with findings it reports partial. Neither claims full completion.
The initial perception refresh and final limit-stop event are outside the
autonomous action budget; manual demo injections are also outside that budget.

Review text, bound task JSON and run exports show the effective instructions.
Reports retain finding IDs independently from photo IDs. Export before reset.
Older records without instructions resolve to the original defaults; loading
alone does not rewrite them. Task-only older clients preserve existing saved
controls. Explicit unsupported versions/values and fractional/out-of-range
limits are rejected before storage or simulation replacement.

Repeatable paired example: square room, robot at (0,0) facing east, fire pictures
at (1,0) and (5,5). First/photo produces one photo. All/observation produces two
findings and zero photos. All/photo with step limit 1 captures the adjacent
picture then stops partial. Put a closed unlocked door at (1,0), a chair at
(0,1), and a picture at (5,0). Open-unlocked can take the only exit.
Avoid-closed reports that the mission policy blocks the route.

Technical persistence: `PUT /demo/agents/{id}/mission-configuration` optionally
accepts `savedMission: {name, room: {id, revision, name, configuration}, simulationOptions: {version: 1, searchGoal, evidence, doors, stepLimit, startWithDoorTools}}`.
`configuration` is a version-1 room-scenario JSON string. The scoped
`mission-review` response includes `savedMission` and its `configuredRevision`.
Structured clients can include `savedMission.intent`. Set `nearbyRadius` to an
integer from 1 to 16 for a surroundings report and optionally list specific
checks in `nearbyTypes`, such as `["window","door"]`. Version 1 binds
`roomId` and `roomRevision` to the selected snapshot. The version 1 storage objective
remains `Find printed fire indicator` for compatibility. The simulator searches
for `intent.target` and the optional list `intent.additionalTargets`. Each type
must be unique. Available types are `printed_fire_indicator`, `picture`, `chair`,
`table`, `bin`, `cabinet`, `door`, `window`, `extinguisher`, `first_aid_kit`,
`exit_sign`, `alarm` and `debris`. Preferences include
`speed`, `thoroughness` and `carefulness`. Each preference
accepts `low`, `balanced`, or `high`. The `avoidClosedDoors` and
`skipLockedDoors` hard constraints are explicit booleans.

When supplied, `simulationOptions.doors` must agree with
`hardConstraints.avoidClosedDoors`. When omitted, the server derives the
door policy from the constraint. Missing and conflicting intent fields return
HTTP 422 with an `issues` array of `field` and `code` pairs. A failed update
leaves the saved revision intact. Existing records may omit `intent`.

The simulator skips closed doors as soon as it has evidence they are locked
when `skipLockedDoors` is enabled. It searches for a detour and reports a
blockage if the lock cuts off the search. The run report records skipped door
IDs.

Low, balanced and high speed assign 2, 1 and 0.5 simulated seconds to movement
and quarter turns respectively. Route estimates use those movement costs. Door,
tool and evidence actions keep their fixed costs. The browser playback interval
stays fixed. In smoke, low thoroughness scans at least two headings during
exploration, balanced scans all four during exploration, and high finishes the
local scan before pursuing a sighting. Search-all reports incomplete coverage
when smoke headings remain unchecked at the end. First/all, evidence, step
limits and door constraints still apply. Run exports include elapsed time and
the count of visited cells, observed cells and scanned headings.

Carefulness changes the penalties in route estimates. Low, balanced and high
assign 2, 4 and 8 units to an uncertain lock attempt, 0, 0 and 4 to a light
relocation, and 1, 4 and 8 to a heavy relocation. The timeline and export show
the selected preference and the penalties for each candidate. These penalties
affect route selection. Action duration, damage probabilities, and door
constraints retain their own rules.

Room layouts are validated server-side and stripped to known fields. Metadata
and bounded JSON-string chunks use existing agent Storage entries under
`saved_mission` / `saved_mission.room.*`, avoiding the 2048-character entry limit.
Legacy configuration requests without this field preserve an existing binding;
agent reset removes the saved-mission metadata and room snapshot with the task.

The browser simulates indoor searches. Perception, movement and photos are
synthetic. With no model credentials, Mission chat understands a limited set
of English search commands. Use separate sentences as in the examples above.

## Walkthrough

1. Open Valerian and choose **Create simulation room**. The room editor opens in
   another tab. Choose a preset or a custom rectangle, place objects, set door
   states, robot pose and optional smoke, then name and save the room.
2. Return to the first tab and choose **Start a mission**. Enter the access code
   if requested.
3. Select a saved room and send a plain-language description. Answer any
   clarification questions, then review and save the mission.
4. For a previously saved mission, select it under **Saved missions** and
   choose **Open saved mission**, then **Run simulation**.
5. The separate simulation tab shows the saved starting world. Press **Start**.
   The robot searches, approaches each selected target and executes the selected
   evidence/report functions automatically. Room and text output use the same events.
6. Use **Pause**, **Resume** or **Stop** in that tab. Export its run report before
   starting again; repeating resets to the saved initial room. Reload never auto-runs.

## Save, reuse and export

- On the separate Rooms page, named saves retain immutable revisions. Open or
  save another revision there; mission workspaces only select/preview saved rooms.
- Export/import room JSON transfers layouts between browser origins. Imports
  validate geometry, IDs, placement, door state, pose, revision and the 64 KB limit.
- Saved mission snapshots remain independent from later room-library edits.
- The player exports mission/task and room revisions, initial/final state,
  function calls, actual results and observations. Reports cannot be imported as
  rooms or resumed runs. Active runs are local to their simulation tab.
- Expand **Route decision** in the player timeline for the observed objects, the
  chosen route, and estimates for the alternatives. After a blockage or obstacle
  move, the decision links back to the feedback step. The run JSON includes
  these decisions with the events and counts them in its summary.
- The old per-mission inline room-draft buttons are no longer exposed in a cockpit.

## Challenging variants

- Place a closed door immediately east of the east-facing robot. The robot
  automatically attempts `open_door` when its route reaches that door. Unlocked
  doors open; a lock triggers replanning. The robot replans or ends
  with `blocked` if the remaining search is inaccessible. A no-target search
  ends with `not_found`; neither outcome reports a successful photo.
- Known routes are compared using one estimated time unit per move or
  clockwise quarter turn and three per door attempt. An open detour can win
  even when it covers more tiles. The planner recalculates after each action.
- When multiple viable choices are within one estimated time unit of the
  best, the simulator can draw among them. A viable choice is held through
  turns on the same tile. Reusing the same draws reproduces the route.
- When a lock blocks progress, the planner compares the time to the next
  exploration tile plus eight uncertainty units with the route to the kit and
  back to a lock. The tool estimate includes one pickup unit, three attempt
  units and four units for uncertainty about the lock. A known route to a
  target takes priority. A resistant lock is remembered and skipped on later
  automatic attempts during that run.
- Enable smoke. Only the robot cell and one field directly ahead are perceived.
  Rotate to change that field; the grey overview cells are not robot perception.
  Hidden picture IDs cannot be used to take photos.
- Use an L-shaped room and put a target around the corner. Clear-air rays
  stop at walls and cannot see through the cutout. Furniture and closed doors
  also occlude rays. Search explores observed reachable cells; no-target or
  blocked searches stop without inventing evidence.
- Edit the mission in another window: after the next refresh, its revision
  invalidates the local run. Return to the builder and review the new task.

## Original verbal examples (superseded)

The table below preserves the original intake examples. The user subsequently
specified dropdown/text task definition, with no verbal interpretation. These
examples are historical and do not define current acceptance gates.

| Operator brief | Expected specification interaction | Evidence status |
| --- | --- | --- |
| “Find something in a room.” | Clarify target, room, boundary and capabilities; do not invent a printed-fire task | Unsupported/incomplete projection fixtures; real-model trial pending |
| “Find a printed fire indicator.” | Capture the task; ask for location, priority, terrain, hazards, boundary and declarations | Missing-information tests and existing mocked extraction tests |
| “Find a printed fire indicator in R-204, flat indoor terrain, low priority, within R-204 only; printed image, no actual fire; stop on hazards or lost link.” | Produce JSON plus readable review; ask for each missing explicit platform/safety declaration | Complete fixture and guided demo path; real spoken interpretation pending |

Current interaction evaluation checks required-field completion, supported task
selection, capability matching and preservation of entered room/boundary values.
The real-backend browser journey saves a dropdown/text task, verifies its persisted
record, then observes automatic door opening, photo and completion without further
instructions. Simulation consistency remains supporting evidence. No speech/model
quality claim is made or required. Human usability review remains separate.

## Boundaries

- Unsaved layouts and active timelines reset on reload/disconnect. Explicitly
  saved layouts persist per mission instance in that browser; portable room files
  and downloaded run reports retain the exported data. They grant no backend
  approval and do not synchronize or resume active execution.
- This simulator requires a complete, nonblocked specification; it does not
  confer or require operational supervisor authority. The previous authenticated
  R-204 adapter remains separate under **Legacy R-204 scripted simulation**.
- **Custom rectangle** accepts widths and heights of 3–12 metres. Resizing
  preserves the layout and rejects changes that would invalidate placements.
- Select **Window** and click a dashed segment on the perimeter or an interior
  wall. Click the glass to remove it. Removing an interior wall removes its
  windows. A window uses the adjoining square’s coordinates and a cardinal
  `side`. Furniture and the robot can still use that square. Old boundary
  windows use the first exterior side clockwise from north. Interior walls
  still block sight and movement.
- Doors and pictures can use boundary or interior slots. Closed doors block
  movement through their slot.
- Set a door to open, closed and unlocked, or locked before placing it. Locked
  doors save the **Tools can open this lock** choice. The robot learns whether
  a lock accepts tools from the attempt result.
- **Door opens toward** records the side the door swings into. For example,
  a northward swing opens toward someone standing north of the door and away
  from someone standing south. Pull from the swing side or push from the
  opposite side. A wrong attempt leaves the door closed and reports the
  required method. A side approach requires repositioning.
- **Random at run start** gives each door an independent, equally likely draw
  among those three states on every Start. A random lock is tool-openable.
  The room keeps its random setting, and the run report records the drawn state.
- **Random starting positions** reserves extra squares for pictures, safety
  equipment, signs and debris. The player shows question marks before Start
  and draws one location per object each run. The original square remains a
  candidate. Run reports record the chosen positions.
- **Clear-air sight** limits the forward half of the camera view to a radius
  of 1–16 metres. Leave it blank for unlimited range. Walls, closed doors and
  tall cabinets block sight. Smoke limits the view to one square ahead.
- Furniture, debris, extinguishers and first aid kits block movement. The
  robot can pass over picture, alarm and exit sign markers.
- Pause next to an obstacle to use **Move obstacle** in the player. Select a
  free adjoining tile. Chairs and bins take two simulated seconds to move.
  Tables and cabinets have a 25% chance of being immovable for the run. A
  successful heavy move takes six simulated seconds and has a 2% chance of
  obstacle damage or a separate 1% chance of robot damage. The run report
  records the effects. Damage counts reset on each Start.
  A scheduled move can occupy the destination just before relocation. The
  original obstacle stays in place, and the player refreshes the available tiles.
  Destination choices use the robot’s observed layout. A tile on the planned
  route can be reserved so relocation leaves the route clear.
  The planner compares a route through the cleared tile with available
  detours. It adds the move time and the relocation risk penalty for the
  selected carefulness level. An equally scored detour takes priority. The timeline shows the
  estimates and relocation destination.
  After a failed attempt, the robot can pick a different destination or take
  a detour. A destination observed occupied becomes eligible again when the
  robot sees it clear. If an obstacle still blocks progress and no viable
  route remains, the player reports a blockage.
- A **Random obstacle tile** reserves a free slot, including door approaches.
  Choose two or more outcomes from empty, chair, table, bin and cabinet.
  Each run draws one equally likely outcome per tile. The saved choices stay
  intact, and the run report records the resulting layout.
- Use **Pick up door tools** in the player while the robot is on its starting
  tile. The player and run report show inventory. Each run starts without tools.
  Use **Use door tools** next to a perceived locked door. The result appears in
  the timeline. Furniture pickup and fetch remain explicit NOT_IMPLEMENTED actions.
- Fixed initial layouts and planner draws reproduce autonomous execution for
  a saved search.
  Search uses perceived and remembered objects, scans headings under smoke and
  stops after at most 512 autonomous steps. Timers stop on completion, pause,
  stop, task invalidation, disconnect or return to the builder.
- No real camera, autonomous robot, thermal detection, or hardware integration
  is claimed. The extraction prompt change takes effect after a server restart;
  static UI assets are available from the running local server after compilation.

## Verification

Run `node --test tests/js/disaster/*.test.mjs` and the Playwright
`tests/playwright/room-workspace.spec.mjs` suite. The browser suite serves current
source modules and uses fixture mission responses; it is not real-provider or
database acceptance. Existing `DisasterMissionConfigurationUnitTest` checks
backend capture, missing information, revocation and unsafe paths with a mocked
gateway. Results: `.agents/VT_RESULTS.md`.

For opt-in real-backend acceptance, set `PROMETHEUS_ROOM_ACCESS_CODE` to an
existing demo scope, `PROMETHEUS_BASE_URL` to its loopback server URL,
`PROMETHEUS_SKIP_WEBSERVER=true`, and run
`npx playwright test --config=playwright.config.mjs tests/playwright/room-autonomous-integration.spec.mjs`.
The test creates and removes only its own new mission instance; it does not
require administrator credentials or any model provider.
