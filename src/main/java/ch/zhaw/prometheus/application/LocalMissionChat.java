package ch.zhaw.prometheus.application;

import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;

/** Recognizes supported room simulator commands when no model credentials are configured. */
final class LocalMissionChat {
    private static final Pattern SEARCH = Pattern.compile(
            "(?:please )?(?:find|look for|search for|search (?:the|this) room for) (?:a |the )?"
            + "(?:(?:printed )?fire (?:indicator|picture|image)s?|(?:printed )?pictures? of (?:a )?fire)"
            + "(?: and report (?:what you observe|your observations))?");
    private static final Pattern RETURN = Pattern.compile(
            "(?:please )?(?:then )?(?:return|go back|come back|walk back) to (?:the |your |its )?"
            + "(?:start(?:ing)?(?: point| position| location| tile)?|entry(?: point)?|entrance)(?: afterwards?)?");
    private static final Pattern CARRY_TOOLS = Pattern.compile(
            "(?:please )?(?:(?:the )?robot (?:should |shall |must )?)?"
            + "(?:carry|bring|take|start with|have) (?:the |your |its )?(?:door )?tools"
            + "(?: with (?:you|him|it))?(?: from the start| at the start| from the beginning)?");
    private static final Pattern FETCH_TOOLS = Pattern.compile(
            "(?:please )?(?:(?:fetch|pick up|get) (?:the )?(?:door )?tools (?:only )?(?:if|when) needed"
            + "|leave (?:the )?(?:door )?tools at (?:the )?(?:start|entry)|start without (?:door )?tools)");
    private static final Pattern PREFERENCE = Pattern.compile(
            "(?:use )?(low|balanced|high) (speed|thoroughness|carefulness)");
    private static final Pattern COVERAGE = Pattern.compile(
            "(?:but )?(?:everything|the whole room|the entire room) (?:must|should) be searched(?: at the end)?");

    private LocalMissionChat() {}

    static JsonObject extract(String message, Map<String, String> draft) {
        var result = new JsonObject();
        if ("unrecognized local command".equals(draft.get("unsupportedAction")))
            result.add("unsupportedAction", JsonNull.INSTANCE);
        String unsupported = null;
        for (String clause : message.toLowerCase(Locale.ROOT).strip().split("[.!?;\\n]+")) {
            clause = clause.strip();
            if (clause.isEmpty()) continue;
            // The simulation already returns with evidence. Accept that instruction
            // independently or after a search without swallowing unrelated actions.
            if (RETURN.matcher(clause).matches()) continue;
            var parts = clause.split(",? (?:and |then )(?=(?:then )?(?:return|go back|come back|walk back) to )", 2);
            if (parts.length == 2 && RETURN.matcher(parts[1]).matches()) clause = parts[0];
            var tools = clause.split(",? (?:and |then )(?=(?:carry|bring|take|start|have|fetch|pick up|get|leave) )", 2);
            String instruction = tools[tools.length - 1];
            if (CARRY_TOOLS.matcher(instruction).matches() || FETCH_TOOLS.matcher(instruction).matches()) {
                result.addProperty("startWithDoorTools", Boolean.toString(CARRY_TOOLS.matcher(instruction).matches()));
                if (tools.length == 1) continue;
                clause = tools[0];
            }
            var preference = PREFERENCE.matcher(clause);
            if (SEARCH.matcher(clause).matches()) {
                result.addProperty("objective", "Find printed fire indicator");
                result.addProperty("target", "printed_fire_indicator");
                result.add("unsupportedAction", JsonNull.INSTANCE);
                if (clause.contains(" and report ")) result.addProperty("evidence", "observation");
            } else if (clause.matches("(?:be )?(?:exact and )?thorough(?: in your(?:e)? search)?")) {
                result.addProperty("thoroughness", "high");
                if (clause.contains("exact")) result.addProperty("carefulness", "high");
            } else if (preference.matches()) {
                result.addProperty(preference.group(2), preference.group(1));
            } else if (COVERAGE.matcher(clause).matches()) {
                result.addProperty("searchGoal", "all");
            } else switch (clause) {
                case "use defaults", "use default settings", "decide on your own", "descide on your own",
                        "you decide", "your choice" -> {
                    for (String field : new String[]{"speed","thoroughness","carefulness"})
                        if (!draft.containsKey(field) && !result.has(field)) result.addProperty(field, field.equals("speed") ? "high" : "balanced");
                    if (!draft.containsKey("avoidClosedDoors") && !result.has("avoidClosedDoors"))
                        result.addProperty("avoidClosedDoors", "false");
                    if (!draft.containsKey("skipLockedDoors") && !result.has("skipLockedDoors"))
                        result.addProperty("skipLockedDoors", "false");
                }
                case "avoid closed doors", "avoid all closed doors" -> result.addProperty("avoidClosedDoors", "true");
                case "try opening unlocked doors", "open unlocked doors" -> result.addProperty("avoidClosedDoors", "false");
                case "skip locked doors" -> result.addProperty("skipLockedDoors", "true");
                case "allow tools for locked doors" -> result.addProperty("skipLockedDoors", "false");
                case "take a photo", "take simulated photos" -> result.addProperty("evidence", "photo");
                case "observation only", "report what you observe" -> result.addProperty("evidence", "observation");
                case "search for all reachable indicators" -> result.addProperty("searchGoal", "all");
                case "stop after the first indicator" -> result.addProperty("searchGoal", "first");
                default -> unsupported = "unrecognized local command";
            }
        }
        if (unsupported != null) result.addProperty("unsupportedAction", unsupported);
        return result;
    }
}
