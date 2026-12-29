package ch.zhaw.prometheus.application;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * One mission setting and where it came from.
 * prompt, answer and correction are the operator's own words. implied is derived from them. default is chosen by the application.
 * saved was already in the draft and its origin is unknown. conflict and open still need an answer and have no value.
 */
public record MissionChoice(String field, String value, String source, String question, String message, String previous) {
    private static final List<String> FIELDS = List.of("target", "searchGoal", "evidence", "nearbyRadius", "nearbyTypes",
            "avoidClosedDoors", "skipLockedDoors", "startWithDoorTools", "stopOnSmoke", "stepLimit", "speed", "thoroughness",
            "carefulness", "instructions");
    private static final Set<String> SOURCES = Set.of("prompt", "answer", "correction", "implied", "default", "saved", "conflict", "open");
    private static final Set<String> UNRESOLVED = Set.of("conflict", "ambiguous");

    /** What happened in one turn. The first turn has no question. */
    record Turn(String message, String question, boolean opening, Set<String> stated, Set<String> assumed) {}

    static List<MissionChoice> track(List<MissionChoice> earlier, Map<String, String> before, Map<String, String> after,
            Map<String, String> defaults, Turn turn) {
        var result = new ArrayList<MissionChoice>();
        for (String field : FIELDS) {
            String value = after.get(field), old = before.get(field);
            var known = earlier == null ? null : earlier.stream().filter(choice -> field.equals(choice.field())).findFirst().orElse(null);
            if (value == null) {
                if ("target".equals(field)) result.add(new MissionChoice(field, null, "open", null, null, null));
                else if (defaults.containsKey(field)) result.add(new MissionChoice(field, defaults.get(field), "default", null, null, null));
            } else if (turn.assumed().contains(field)) {
                result.add(new MissionChoice(field, value, "default", null, null, null));
            } else if (UNRESOLVED.contains(value)) {
                result.add(value.equals(old) && known != null && "conflict".equals(known.source()) ? known
                        : new MissionChoice(field, null, "conflict", turn.question(), turn.message(), settled(old)));
            } else if (value.equals(old) && !(turn.stated().contains(field) && automatic(known))) {
                result.add(known != null && value.equals(known.value()) ? known
                        : new MissionChoice(field, value, "saved", null, null, null));
            } else if (!turn.stated().contains(field)) {
                result.add(new MissionChoice(field, value, "implied", turn.question(), turn.message(), settled(old)));
            } else {
                // Without a question a later value replaces the default that was shown before.
                String previous = settled(old) != null ? old : turn.question() == null && !UNRESOLVED.contains(String.valueOf(old))
                        ? defaults.get(field) : null;
                boolean correction = !turn.opening() && previous != null && !previous.equals(value);
                result.add(new MissionChoice(field, value, turn.opening() ? "prompt" : correction ? "correction" : "answer",
                        turn.question(), turn.message(), correction ? previous : null));
            }
        }
        return List.copyOf(result);
    }

    /** Client copies are only echoed for display. They never change the draft. */
    static List<MissionChoice> validate(List<MissionChoice> choices) {
        if (choices == null) return List.of();
        if (choices.size() > FIELDS.size()) throw new IllegalArgumentException();
        for (var choice : choices)
            if (choice == null || !FIELDS.contains(String.valueOf(choice.field())) || !SOURCES.contains(String.valueOf(choice.source()))
                    || tooLong(choice.value(), 400) || tooLong(choice.previous(), 400)
                    || tooLong(choice.question(), 1500) || tooLong(choice.message(), 2000)) throw new IllegalArgumentException();
        return choices;
    }

    private static boolean automatic(MissionChoice known) {
        return known != null && Set.of("default", "implied").contains(known.source());
    }

    private static boolean tooLong(String text, int limit) { return text != null && text.length() > limit; }

    private static String settled(String value) { return value == null || UNRESOLVED.contains(value) ? null : value; }
}
