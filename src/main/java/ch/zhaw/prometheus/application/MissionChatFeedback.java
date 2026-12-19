package ch.zhaw.prometheus.application;

import java.util.List;
import java.util.Map;
import java.util.Set;

import ch.zhaw.prometheus.model.disaster.SavedMissionDetails;
import ch.zhaw.prometheus.model.disaster.SavedMissionDetails.HardConstraints;
import ch.zhaw.prometheus.model.disaster.SavedMissionDetails.IntentIssue;
import ch.zhaw.prometheus.model.disaster.SavedMissionDetails.MissionIntent;
import ch.zhaw.prometheus.model.disaster.SavedMissionDetails.Preferences;
import ch.zhaw.prometheus.model.disaster.SavedMissionDetails.SimulationOptions;

record MissionChatFeedback(String status, String message, List<IntentIssue> issues, SavedMissionDetails.Input review) {
    private static final String UNSUPPORTED = "The simulator can inspect equipment, signs, furniture, doors, windows and pictures. Try “Photograph all exit signs and fire extinguishers.”";

    static MissionChatFeedback evaluate(Map<String, String> draft, SavedMissionDetails.Input selection) {
        var room = selection.room();
        var defaults = selection.simulationOptions();
        var stopOnSmoke = bool(draft.getOrDefault("stopOnSmoke", "false"));
        if (stopOnSmoke == null) return clarify(new IntentIssue("stopOnSmoke", "conflict".equals(draft.get("stopOnSmoke")) ? "conflict" : "ambiguous"));
        var avoid = bool(draft.getOrDefault("avoidClosedDoors", Boolean.toString("avoid_closed".equals(defaults.doors()))));
        var target = value(draft, "target");
        var targets = target == null ? List.<String>of() : List.of(target.split(",", -1));
        String radius = draft.get("nearbyRadius");
        var intent = new MissionIntent(1d, room.id(), (double) room.revision(), value(draft, "objective"),
                targets.isEmpty() ? null : targets.getFirst(), new Preferences(draft.getOrDefault("speed", "high"),
                        draft.getOrDefault("thoroughness", "balanced"), draft.getOrDefault("carefulness", "balanced")),
                new HardConstraints(avoid, bool(draft.getOrDefault("skipLockedDoors", "false")), stopOnSmoke),
                value(draft, "instructions"), targets.size() < 2 ? null : List.copyOf(targets.subList(1, targets.size())),
                radius == null ? null : Integer.valueOf(radius.matches("[0-9]{1,2}") ? radius : "0"),
                draft.containsKey("nearbyTypes") ? List.of(draft.get("nearbyTypes").split(",", -1)) : null);
        String doorDefault = avoid == null ? defaults.doors() : avoid ? "avoid_closed" : "open_unlocked";
        var carry = bool(draft.getOrDefault("startWithDoorTools", Boolean.toString(defaults.startWithDoorTools())));
        if (carry == null) return clarify(new IntentIssue("startWithDoorTools", "ambiguous"));
        var options = new SimulationOptions(1, draft.getOrDefault("searchGoal", defaults.searchGoal()),
                draft.getOrDefault("evidence", defaults.evidence()), draft.getOrDefault("doors", doorDefault),
                stepLimit(draft.get("stepLimit"), defaults.stepLimit()), carry);

        List<IntentIssue> issues = List.of();
        try {
            SavedMissionDetails.validateIntent(intent, room, options);
        } catch (SavedMissionDetails.InvalidIntent invalid) {
            issues = invalid.issues();
        }
        if (value(draft, "unsupportedAction") != null)
            return unsupported(List.of(new IntentIssue("unsupportedAction", "unsupported")));
        if (issues.stream().anyMatch(issue -> Set.of("objective", "target").contains(issue.field())
                && issue.code().equals("unsupported"))) return unsupported(issues);
        // An explicit contradiction or ambiguity takes priority over filling in another field.
        for (var field : List.of("objective", "target", "doors", "avoidClosedDoors", "skipLockedDoors",
                "searchGoal", "evidence", "speed", "thoroughness", "carefulness", "stepLimit", "instructions")) {
            String answer = draft.get(field);
            if ("ambiguous".equals(answer) || "conflict".equals(answer))
                return clarify(new IntentIssue(field, answer));
        }
        for (var issue : issues) if ("door_policy_conflict".equals(issue.code())) return clarify(issue);
        if (!issues.isEmpty()) return clarify(issues.getFirst());

        try {
            SavedMissionDetails.validateOptions(options);
        } catch (IllegalArgumentException invalid) {
            String field = !Set.of("first", "all").contains(options.searchGoal()) ? "searchGoal"
                    : !Set.of("photo", "observation").contains(options.evidence()) ? "evidence"
                    : !Set.of("open_unlocked", "avoid_closed").contains(options.doors()) ? "doors" : "stepLimit";
            return clarify(new IntentIssue(field, "invalid"));
        }
        return new MissionChatFeedback("review", "Your mission is ready to review.", List.of(),
                new SavedMissionDetails.Input(selection.name(), room, options, intent));
    }

    private static String value(Map<String, String> draft, String field) {
        String answer = draft.get(field);
        return "ambiguous".equals(answer) || "conflict".equals(answer) ? null : answer;
    }

    private static Boolean bool(String value) {
        if ("true".equals(value)) return true;
        if ("false".equals(value)) return false;
        return null;
    }

    private static double stepLimit(String value, double fallback) {
        if (value == null) return fallback;
        if (!value.matches("[0-9]{1,3}")) return Double.NaN;
        return Double.parseDouble(value);
    }

    private static MissionChatFeedback unsupported(List<IntentIssue> issues) {
        return new MissionChatFeedback("unsupported", UNSUPPORTED, issues, null);
    }

    private static MissionChatFeedback clarify(IntentIssue issue) {
        String question = switch (issue.field()) {
            case "objective" -> "What should the robot do in this room?";
            case "target" -> "Which objects should I look for?";
            case "doors", "avoidClosedDoors", "hardConstraints.avoidClosedDoors" ->
                    "Should the robot avoid all closed doors or try opening unlocked doors?";
            case "skipLockedDoors", "hardConstraints.skipLockedDoors" ->
                    "Should the robot skip locked doors if it encounters them?";
            case "startWithDoorTools" -> "Should the robot carry door tools from the start or fetch them if needed?";
            case "stopOnSmoke" -> "Should I stop in place or continue searching in smoke?";
            case "speed", "preferences.speed" -> "Should the robot use low, balanced, or high speed?";
            case "thoroughness", "preferences.thoroughness" -> "Should search thoroughness be low, balanced, or high?";
            case "carefulness", "preferences.carefulness" -> "Should carefulness near obstacles be low, balanced, or high?";
            case "searchGoal" -> "Should I stop after the first finding or search for all reachable matches?";
            case "nearbyRadius" -> "How far around each finding should I check, from 1 to 16 tiles?";
            case "nearbyTypes" -> "Which nearby objects should I check for, such as windows or doors?";
            case "instructions" -> "Which movement rule should I follow?";
            case "evidence" -> "Should the robot take simulated photos or report observations only?";
            case "stepLimit" -> "What step limit should the run use, from 1 to 512?";
            default -> "Which saved room revision should the robot search?";
        };
        return new MissionChatFeedback("clarify", question, List.of(issue), null);
    }
}
