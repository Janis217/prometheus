#!/usr/bin/env bash
set -euo pipefail

if [[ ! -f pom.xml || ! -d src/main/resources/public/valerian ]]; then
  printf '%s\n' 'Run this script from the Prometheus repository root.' >&2
  exit 1
fi

if ! command -v codex >/dev/null 2>&1; then
  printf '%s\n' 'Codex CLI must be installed and available on PATH.' >&2
  exit 1
fi

exec codex exec --sandbox workspace-write - <<'PROMPT'
# Prometheus implementation setup

Prepare the shared implementation queue and stop after setup. This run permits
planning, read-only source inspection, safe baseline checks, and edits to the
project log and the root AGENTS.md guidance only. Do not implement features,
write tests, change application configuration, commit, or push.

Read applicable repository instructions, the opening engineering status of
PROJECT.md, and relevant parts of .doc/testing.md, .doc/valerian-room-simulation.md,
and .doc/simulation-action-contract.md if present. Inspect the relevant current
code and tests before sizing tasks. Preserve any local edits and historical
records. Prefer targeted searches over reading the entire historical audit trail.

Use PROJECT.md as the sole queue if it is the existing project log. If a
different project log already serves that purpose, use it. Create TASKS.md only
if no such log exists. Add or update a clearly delimited active section near
the top. Reruns must preserve completed tasks, claims and handoffs and avoid
duplicate sections. Add a short instruction to the existing root AGENTS.md
(or create it if absent) pointing fresh Codex sessions to that section when
asked "do the next task". Keep full workflow instructions in the project log.

Keep all 11 milestone headings below. Reconcile the 25 draft items with the
current checkout and break larger items into small, independently verifiable
tasks for one CLI prompt each. IDs below are starting points. Preserve existing
active IDs when rerunning. Record already satisfied requirements with evidence
from current code and tests. Queue remaining work only. Give every queued task
an ID, status, prerequisites, relevant code or test entry points, an observable
acceptance check, and room for a short handoff. Order dependencies explicitly.
Aim to make several small tasks feasible in one session. Avoid assumptions
about usage allowances.

## Milestones

1. Room objects and visibility
   - 1A Allow fire and non-fire images on valid interior tiles away from walls.
   - 1B Add placeable interior walls and make chairs and tables transparent to
     robot line of sight while retaining their movement collision behaviour.
2. Door placement and starting states
   - 2A Allow freestanding doors on valid room tiles, including mid-room.
   - 2B Support manual open, closed and unlocked, and locked. For manual locks,
     choose whether simulated tools can open them. Randomise independently at
     each run start among the three states, with random locks always openable
     with tools. Keep saved settings intact and allow repeated draws.
3. Fire-image placement
   - 3A Save multiple candidate positions and spawn exactly one instance of
     that fire image at a valid candidate per run. Reset without altering the
     saved candidates and preserve fixed placement for existing rooms.
4. Simulated commands and observable feedback
   - 4A Verify and reuse existing movement commands, collisions and feedback.
     Close any gaps along the normal simulator path. Keep the action contract
     usable by a future adapter. Physical robot integration stays deferred.
   - 4B Resolve door push/pull relative to the approach side. A wrong attempt
     leaves the door closed and returns feedback the controller can act on.
   - 4C Simulate tool-assisted opening. Report locked state and attempt
     outcomes without revealing hidden tool-openability ahead of evidence.
5. Robot planning and replanning
   - 5A Reuse planning and observed state. Take a known open detour when
     clearly quicker. Respect limits and replan after new feedback.
   - 5B Compare exploring unknown routes with returning to the start, picking
     up tools and retrying the door. Estimate travel time and uncertainty
     using available observations.
   - 5C Allow bounded variation among reasonable choices under identical
     starting conditions. Log major decisions, observations and tradeoffs.
6. Fixed and random obstacles
   - 6A Support fixed chairs, bins and cabinets, and configurable random tiles
     that can start empty or contain a supported obstacle, including tiles in
     front of doors. Preserve the saved setup across runs.
7. Simulate obstacle relocation
   - 7A Extend existing scheduled world changes with a robot action that
     relocates light objects and reports simulated elapsed time and results.
   - 7B Check destination space, update collision state and keep doorways
     blocked until the obstruction has actually moved.
   - 7C Model heavier objects as potentially immovable or slower, with a small
     simulated chance of object or robot damage. Expose outcomes in feedback.
8. Decide whether to relocate obstacles
   - 8A Compare estimated relocation time and risk with available detours,
     for obstacles in open rooms and at doors.
   - 8B Choose a legal destination that keeps the intended route clear.
     Replan when relocation fails or no suitable place exists. Furniture
     climbing and stepping onto objects are out of scope.
9. Adaptive Valerian mission chat
   - 9A Audit all current guided questions (the user expects 15). Trace
     effects on the mission, behaviour and feedback. Inspect and verify the
     existing AI integration without assuming the model or provider.
   - 9B Replace the guided mission form with a plain-language chat backed by
     the selected room. Remove room suitability, robot suitability and robot
     selection questions from this workflow.
   - 9C Reuse the AI integration for multi-turn extraction. Infer supported
     details from text and context, retain previous answers, and ask focused
     questions only when an essential omission, ambiguity or conflict would
     materially change the mission. For unsupported requests, explain what
     the simulator can do and offer actionable alternatives.
10. Structured mission handoff
    - 10A Reuse or extend the mission contract with room, objective, target,
      preferences and hard constraints. Validate and resolve missing essentials
      or conflicts through chat.
    - 10B Hand off the validated mission from Valerian to the robot agent
      using the existing scoped integration where possible. Preserve applicable
      review, save and explicit run semantics.
11. Observable search preferences
    - 11A Verify or extend skip-locked-door policy. Once the door is known
      locked, skip tool retrieval and further opening attempts, and route
      around or report the blockage.
    - 11B Make speed and thoroughness change search time priorities and
      coverage. Reuse working first/all and evidence settings where relevant.
    - 11C Make carefulness affect risk tradeoffs. Compare routes, actions,
      coverage and reports across mission settings in identical scenarios.

## Testing and task workflow

Run an offline baseline using the available documented unit and smoke commands.
The uploaded snapshot passed 195 JavaScript tests with npm test. Record fresh
results separately. Log unavailable checks and prerequisites. Use documented
isolated fixtures for backend/browser work and avoid live credentials or shared
databases.

Include focused unit tests and a smoke check through the normal entry point in
each future implementation task. Add standalone verification tasks after
milestones 1–3 (room save/reopen, visibility and run setup), 4–5 (commands,
feedback and planning), 6–8 (obstacles, relocation and replanning), and 9–11
(chat, payload and observable settings). Add a final separate regression task
for the full applicable JS, Java and Playwright suites and representative
end-to-end room-to-mission scenarios. Use controlled seeds or fixtures for
random branches, including random locks, planning variation and rare damage.
Record commands and results. When verification finds a failure, record the
reproduction, insert a focused fix task and require retesting the failing and
affected checks before completing the checkpoint.

Record this procedure for fresh CLI sessions. On "do the next task", consult
the active section, choose the earliest unfinished ready task in order whose
prerequisites are complete and that is not claimed by someone else. Record the
claim and work on that one task. Collaborators should sync the shared Git-backed
log and publish or coordinate claims before parallel work. Complete a task only
after required checks pass. Record status, changed files, verification results,
and what remains or blocks it. Stop after the one task. If nothing is ready,
report blockers or claims. For an explicitly named task, check prerequisites
and claims the same way.

Before stopping setup, review the documentation diff, verify the queue has all
milestones and five verification entries, and report where it lives, the first
ready task, and baseline checks or blockers. Do not start the first task.
PROMPT
