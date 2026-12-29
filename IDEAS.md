# Ideas

Notes for later. Nothing here is implemented or decided, and this is not part of
the implementation queue in [PROJECT.md](PROJECT.md).

## 1. Realistic fire simulation

**Goal:** move from simple rules to a simulation close to a real room, with
simulated fire that the robot's AI has to deal with.

**Today:** "fire" is a printed picture on a tile. Smoke is on or off for the
whole room, optionally from a set action onwards, and limits sight to one tile.

**Ideas**

- Fire that starts somewhere, spreads over time and can block a way back.
- Heat the robot can sense before it sees the fire, and that can damage it.
- Smoke that spreads and thickens from the fire instead of filling the room at once.
- The AI weighs these risks when it chooses a way: detour, wait, turn back or go on.

**Keep in mind:** the AI only knows what the simulator tells it. Each new hazard
has to appear in the robot's observations before the AI can react to it.

## 2. Free-form mission prompts

**Goal:** whatever the operator types ends up in the mission. If the chat AI
cannot work out what a part means, it puts that part in a field of its own, so
the robot's AI can try to work it out during the mission.

### Example that does not work

> Find all fire pictures and photograph them. Report what's around each one and
> check for windows within 2 tiles. once you found all return to the starting
> locations nearest window to finish the mission

Tested on 2026-12-23 with `gpt-5.2` in the `nearby-windows.json` room:

| Part of the prompt | Result |
| --- | --- |
| Find all fire pictures | Understood |
| Photograph them | Understood |
| Report surroundings, windows within 2 tiles | Understood |
| Finish at the window nearest to the start | **Marked as unsupported** |

The chat asked "When finished, should it return to the original start position?"
and offered only variations of returning or stopping. The mission could not be
reviewed or saved, so **one unsupported part blocked everything else**.

### Why it happens

- The mission has a fixed set of fields. There is none for where to finish.
- Anything that does not fit goes into `unsupportedAction`, which blocks the mission.
- Every run ends at the starting tile. This is fixed in the simulator.
- The robot's AI never sees the original prompt. It gets the fields and
  `instructions`, which holds only movement rules of up to 400 characters.

### Idea

1. Save the operator's original text with the mission, unchanged.
2. Fill the known fields as today.
3. Put everything the chat AI cannot place in a new field, for example
   `openInstructions`, instead of blocking the mission.
4. Give the original text and that field to the robot's AI at every decision.
5. Show the operator before the start which parts are understood and which are
   left to the robot.

**A field alone is not enough for the example.** The simulator would also have to
let the robot finish somewhere other than the start. The AI can only choose
among the actions the simulator offers.

## 3. Bachelor thesis: how to handle such prompts

Open question: **can the robot's AI work out unclear instructions itself, or does
it need exact ones?** Idea 2 may turn out not to be possible.

| Approach | For | Against |
| --- | --- | --- |
| Exact instructions in fixed fields (today) | Predictable, easy to check | Anything unforeseen is refused |
| Chat asks until everything is clear | The operator stays in control | Slow, and useless if the simulator cannot do it |
| Unclear parts go to the robot's AI (idea 2) | Flexible, no prompt is lost | Hard to predict and to check |
| Mix: fixed fields for safety, free text for the rest | Flexible within limits | Needs a clear line between the two |

**Questions to answer**

- Who decides what an unclear instruction means: operator, chat AI or robot AI?
- Which rules must never be left to interpretation? For example smoke, doors and evidence.
- What if an open instruction contradicts a fixed field?
- How does the robot show how it understood an instruction, and when should it stop and ask?
- How can the simulator tell whether an open instruction was fulfilled?

**Possible way to test it:** run the same set of prompts (clear, ambiguous,
contradictory, impossible) with each approach. Compare how often the mission does
what the operator meant, how many questions are asked, the number of steps and
any broken safety rules. The example above fits as an ambiguous test case.
