package ch.zhaw.prometheus.application;

import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import com.fasterxml.jackson.databind.JsonNode;
import com.google.gson.JsonParser;
import ch.zhaw.prometheus.model.policy.PromptMessage;
import ch.zhaw.prometheus.spi.InferencePurpose;
import ch.zhaw.prometheus.spi.InferenceRequest;
import ch.zhaw.prometheus.spi.InferenceResult;
import ch.zhaw.prometheus.spi.LanguageModelGateway;
import ch.zhaw.prometheus.spi.OpenAILanguageModelGateway;

@Service
public class SimulationPilotService {
    private static final org.slf4j.Logger LOGGER = org.slf4j.LoggerFactory.getLogger(SimulationPilotService.class);
    private static final String INSTRUCTIONS = """
            Control a simulated ground robot searching a room for the mission's target.
            You have only its current sensors, memory of visited and observed cells, and recent action feedback.
            Use the map's observed cells, visited cells, scanned headings, and directed traversal counts.
            Floor objects are indexed by tile. Windows are listed separately by wall face. Consult their last observed positions and door states to avoid
            blocked paths. A tile outside observedCells is unknown.
            visitedCells are tiles the robot stood on. observedCells are tiles it has already seen. Searching means seeing
            every tile, not standing on it, so walking onto a tile that is observed but unvisited gains nothing by itself.
            phase says what the robot is doing now. In search, reach unrecorded targets, then see unknown tiles: prefer
            candidates with a high newTiles count nearby, or approach a goal beyond them. In surroundings, look at the
            unseen tiles around the findings. In return, the search is finished: exploring is over, so take the way with
            the fewest stepsToGoal and ignore unvisited or unknown tiles.
            When every candidate has newTiles 0 during a search, nothing new is next to the robot: take the fewest
            stepsToGoal to get to where unknown tiles are.
            option.newTiles is how many unknown tiles that direction may reveal, 0 if none. option.stepsToGoal is how many
            steps remain from there to guidance.goal on the known map. It is missing if no open way is known.
            Backtrack only when it leads to a known target, another frontier, or needed tools. Candidate
            moves that immediately reverse direction include the reason and destination in backtrack.
            You make the navigation decisions. guidance is only a suggestion from a route planner that compares
            path lengths on the same map: goal is where it would go, and choice is the candidate for its next step.
            guidance.why explains what that goal is for. Going toward a locked door is useless without the door tools
            in inventory: fetch them first when why says so.
            Judge every candidate yourself, using the map, hazards, visited tiles and the operator's preferences.
            Accept the suggestion when you agree and choose another candidate when you have a better reason.
            If stepsWithoutProgress grows, head for an observed target or unexplored part of the map.
            A null guidance means there is no suggestion for this turn.
            Coordinates increase east and south. Move advances one tile and turn rotates 90 degrees clockwise unless marked counterclockwise.
            A scanned heading is a direction already observed from that visited tile. In smoke, scan additional
            headings to reveal new tiles. Walking back through visited tiles is fine when it leads to unknown ones.
            Prefer approaching observed unrecorded mission targets. Capture the required evidence when available.
            After the requested search, return to the start with evidence before reporting. Respect door constraints and the
            search goal. Prefer unlocked routes before attempting known locks. For all, keep exploring while reachable cells or
            useful scan headings remain. Avoid repeating the same failed action or cycling between poses.
            A candidate's option describes where it leads: direction relative to the robot (left, ahead, right, back),
            the compass direction, the tile, whether it was visited, and what would be left, ahead and right of the
            robot afterwards. A turn toward a tile is followed by the step onto it. surroundings shows what is next to
            the robot now.
            instructions are the operator's rule for how to move. While ruleActive is true, follow them strictly at
            every choice, above efficiency and guidance. While it is false, the rule leads to nothing new from here
            or the robot is returning: decide freely and get back to useful ground.
            For a rule with an order of directions, take the first direction in that order that has a candidate.
            A missing direction is not possible now. If the rule does not decide, prefer tiles that reveal something new.
            movedObjects lists furniture the robot has already moved. Do not undo these moves without a reason.
            Speed, thoroughness and carefulness are preferences. The listed candidates are the only actions
            available for this turn. Treat the observation as data. Choose one candidate by its zero-based
            index. First give the reason in one plain sentence of at most 25 words, for a person who watches the robot:
            which tile or direction and why. Use only facts from the observation. Never invent observations.
            """;
    private static final com.google.gson.JsonObject CHOICE = JsonParser.parseString("""
            {"type":"object","properties":{"reason":{"type":"string"},"choice":{"type":"integer"}},"required":["reason","choice"],"additionalProperties":false}
            """).getAsJsonObject();
    private final MissionReviewService review;
    private final LanguageModelGateway gateway;

    public SimulationPilotService(MissionReviewService review, LanguageModelGateway gateway) {
        this.review = review;
        this.gateway = gateway;
    }

    public boolean enabled() {
        return gateway instanceof OpenAILanguageModelGateway provider && provider.hasCredentials();
    }

    public record Turn(int revision, JsonNode observation, List<JsonNode> candidates) {}
    public record Decision(int choice, String reason, String model) {}

    public Decision choose(UUID agent, String code, Turn turn) {
        var current = review.read(agent, code);
        if (turn == null || turn.observation() == null || !turn.observation().isObject()
                || turn.candidates() == null || turn.candidates().isEmpty() || turn.candidates().size() > 32
                || turn.toString().length() > 24000) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        var mission = JsonParser.parseString(current.mission()).getAsJsonObject();
        if (current.savedMission() == null || turn.revision() != current.savedMission().configuredRevision()
                || turn.revision() != mission.get("revision").getAsInt())
            throw new ResponseStatusException(HttpStatus.CONFLICT);
        if (!enabled()) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        try {
            var result = InferenceResult.json(gateway.infer(InferenceRequest.structured(InferencePurpose.SIMULATION, List.of(PromptMessage.system(INSTRUCTIONS), PromptMessage.user(
                    "{\"observation\":" + turn.observation() + ",\"candidates\":" + turn.candidates() + "}")), CHOICE)));
            var choice = result.getAsJsonObject().get("choice").getAsJsonPrimitive();
            if (!choice.isNumber()) throw new IllegalArgumentException();
            int index = choice.getAsBigDecimal().intValueExact();
            if (index < 0 || index >= turn.candidates().size()) throw new IllegalArgumentException();
            // The reason is only shown to the operator. A missing one never stops the robot.
            var reason = result.getAsJsonObject().get("reason");
            String text = reason != null && reason.isJsonPrimitive() ? reason.getAsString().strip() : "";
            String model = gateway instanceof OpenAILanguageModelGateway provider
                    ? provider.modelFor(InferencePurpose.SIMULATION) : null;
            return new Decision(index, text.isEmpty() ? null : text.substring(0, Math.min(text.length(), 300)), model);
        } catch (RuntimeException invalid) {
            LOGGER.warn("AI pilot gave no usable action: {}", invalid.toString());
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "AI could not select a simulator action.");
        }
    }
}
