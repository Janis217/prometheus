# Valerian robot map — developer TODO

Implementation authorized and completed on 2026-12-18. The active queue is unchanged.

## Implementation order

- [x] Start with the knowledge-boundary tests below. Preserve existing navigation changes in the working tree.
- [x] Add a pure projection in public/valerian/robot-map.js. Supply only grid dimensions, permitted room outline, start coordinates, pose, latest event perceptionAfter.visible, known, visited and observedObjects. Use existing x,y keys. Before the first observation show an empty state.
- [x] Render current sight in green, remembered tiles in blue and unknown space in dark grey. Distinguish outside the room from unknown interior walls. Draw last observed objects and door states. Never read world objects, saved layout contents, candidate locations or scheduled changes from the map renderer.
- [x] Mark entry, visited tiles and current heading. Keep entry identifiable on return. Provide a legend and text equivalents. Label the operator overview separately.
- [x] In simulation.html, simulation-player.js and mission-flow.css align both grids side by side on desktop and stack on mobile. Preserve controls and timeline. Reuse the projection in room-workspace.js during runs only.
- [x] Refresh both maps from the same completed action in both pilots, including manual steps and blocked actions. Freeze while paused, preserve the final map and clear on invalidation, reload, edit or restart. Rendering must never initiate sensing, planning, random draws, timers, storage writes or model requests.
- [x] Implement the dashed route overlay as a separate step. The planner stores a first step and goal. Track predecessors to recover an actual selected path before drawing one. Never infer a straight line through unknown cells. Clear stale paths on replanning.

## Test plan

- [x] Add tests/js/disaster/robot-map.test.mjs. Compare worlds with identical observations and different hidden targets, locks or furniture. Expect identical projected cells and robot-map DOM including titles, accessible names and data attributes. Freeze inputs to detect mutation.
- [x] Cover a left turn, wall occlusion, smoke, a door opening and a chair moving out of sight. Keep the old location until a new observation corrects it. Distinguish seen-but-unvisited cells from visited ones.
- [ ] Run a seeded 2×2 entry with two doors in clear air and smoke. Check departure, evidence and return to a custom start. Compare actions, elapsed time, random draws and pilot request counts with and without rendering.
- [ ] Extend Playwright room-workspace and saved-player coverage. Check pause, step, resume, stop, restart, mission switch and final state. Inspect desktop and 390px mobile layouts, keyboard access, grid alignment, L-shaped rooms and overflow.
- [ ] Run npm test and the offline room browser suite. Follow .doc/testing.md for scoped saved-player checks with a disposable schema and stubbed provider. Record results only after execution.

Done when the operator can distinguish what the robot sees, remembers, has visited and has yet to discover without changing navigation or token usage.


## Verification on 2026-12-18

- All 248 JavaScript tests and 26 offline room browser tests passed. The saved-player test used a stubbed review and local source assets. Inspected desktop and 390px mobile screenshots in target/robot-map-*.png.
- Compared both pilots with and without projection on a detour, including serialized pilot inputs, event histories, random draws and simulated time. Separate tests covered the two-door entry in smoke and clear air, return to entry, and blocked route clearing.
- Verified six local server assets against source. No live model or database-backed integration test was run. Remaining optional checks include the disposable-schema suite and keyboard-only review.
