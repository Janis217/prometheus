package ch.zhaw.prometheus.application;

import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;

/** Recognizes supported room simulator commands when no model credentials are configured. */
final class LocalMissionChat {
    private static final Pattern SEARCH = Pattern.compile(
            "(?:please )?(also )?(find|locate|inspect|look for|search for|search (?:the|this) room for|photograph|"
            + "take (?:a )?photos? of|note|observe|record observations of|find and photograph) "
            + "(?:(?:the )?(first|all|every|each|both) )?(.+?)"
            + "(?: and (report what you observe|report your observations|take photos|take a photo))?");
    private static final Pattern LIMIT = Pattern.compile("(?:use (?:a )?(?:step )?limit of|stop after|limit to) ([0-9]+)(?: steps?)?");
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
        String normalized = message.toLowerCase(Locale.ROOT).replace("’", "'")
                .replaceAll("[ \\t]+", " ").strip();
        for (String clause : normalized.split("[.!?;\\n]+")) {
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
            // Split only at reporting verbs. A list like "doors and windows" stays together.
            var clauses = clause.split("(?:, ?(?:and )?| and )(?=(?:also )?(?:report (?!what you observe|your observations)"
                    + "|tell me |describe |check |count |list |whether |if |are there |what[' ]))");
            for (int i = 1; i < clauses.length; i++)
                if (!nearby(result, clauses[i], draft)) unsupported = "unrecognized local command";
            clause = clauses[0];
            var preference = PREFERENCE.matcher(clause);
            var limit = LIMIT.matcher(clause);
            if (search(result, clause, draft) || nearby(result, clause, draft)) {
                result.add("unsupportedAction", JsonNull.INSTANCE);
            } else if (limit.matches()) {
                result.addProperty("stepLimit", limit.group(1));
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
                case "stop if smoke appears", "stop in smoke", "stop on smoke", "stop in place if smoke appears" ->
                    smokeRule(result, "true");
                case "continue even in smoke", "continue in smoke", "continue searching in smoke", "don't stop for smoke" ->
                    smokeRule(result, "false");
                case "allow tools for locked doors" -> result.addProperty("skipLockedDoors", "false");
                case "take a photo", "take photos", "take simulated photos" -> result.addProperty("evidence", "photo");
                case "observation only", "report what you observe" -> result.addProperty("evidence", "observation");
                case "search for all reachable matches", "search for all reachable indicators" -> result.addProperty("searchGoal", "all");
                case "stop after the first indicator" -> result.addProperty("searchGoal", "first");
                default -> unsupported = "unrecognized local command";
            }
        }
        if (result.has("nearbyRequested")) {
            result.remove("nearbyRequested");
            if (!result.has("nearbyRadius")) result.addProperty("nearbyRadius", draft.getOrDefault("nearbyRadius", "2"));
        }
        if (unsupported != null) result.addProperty("unsupportedAction", unsupported);
        return result;
    }

    private static boolean search(JsonObject result, String clause, Map<String, String> draft) {
        var match = SEARCH.matcher(clause);
        if (!match.matches()) return false;
        var targets = new java.util.LinkedHashSet<String>();
        if (result.has("target")) targets.addAll(java.util.List.of(result.get("target").getAsString().split(",")));
        else if (match.group(1) != null && draft.containsKey("target"))
            targets.addAll(java.util.List.of(draft.get("target").split(",")));
        boolean plural = false;
        for (String part : match.group(4).split(", *(?:and )?| and ", -1)) {
            String noun = part.replaceFirst("^(?:all |every |each )?(?:the |an? )?(?:reachable )?", "");
            String type = objectType(noun);
            if (type == null) return false;
            targets.add(type);
            plural |= noun.contains("picture") ? noun.contains("pictures") : noun.endsWith("s") && !noun.equals("debris");
        }
        result.addProperty("objective", "Find printed fire indicator");
        result.addProperty("target", String.join(",", targets));
        if ("first".equals(match.group(3))) result.addProperty("searchGoal", "first");
        else if (match.group(3) != null || targets.size() > 1 || plural) result.addProperty("searchGoal", "all");
        String verb = match.group(2), tail = match.group(5);
        if (verb.contains("photo") || (tail != null && tail.startsWith("take"))) result.addProperty("evidence", "photo");
        else if (verb.matches("note|observe|record observations of") || tail != null) result.addProperty("evidence", "observation");
        return true;
    }

    private static final Pattern DISTANCE = Pattern.compile(
            "(?:within|in a radius of|use|make (?:it|the radius)|change the radius to) "
            + "([0-9]+|one|two|three|four|five|six|seven|eight|nine|ten) (?:tiles?|squares?|metres?|meters?)"
            + "(?: (?:of|around|from) (?:it|them|each(?: one| finding| target| fire picture)?))?$");

    private static boolean nearby(JsonObject result, String clause, Map<String, String> draft) {
        if (clause.matches("(?:drop|remove|skip) (?:the )?(?:nearby|surroundings) (?:report|check)")) {
            result.add("nearbyRadius", JsonNull.INSTANCE);
            result.add("nearbyTypes", JsonNull.INSTANCE);
            return true;
        }
        var distance = DISTANCE.matcher(clause);
        boolean explicit = distance.find();
        String request = (explicit ? clause.substring(0, distance.start()).strip() : clause)
                .replaceFirst("^for each (?:one|of them|target|finding|fire picture),? ", "")
                .replaceFirst("^(?:also )?(?:report(?: on)?|tell me|describe|check(?: for)?|count|list) ", "")
                .replaceFirst("^(?:whether |if |how many )?(?:there (?:are|is) |are there |is there )?(?:any |a |an )?", "");
        boolean adjacent = request.contains("adjacent") || request.contains("next to");
        boolean general = request.matches("(?:(?:what's|what is|what objects are|everything|the objects) "
                + "(?:nearby|(?:around|near|next to) (?:them|it|each(?: one| of them| target| finding| fire picture)?))"
                + "|(?:the |their |its )?surroundings|nearby objects)")
                || (explicit && request.matches("what's|what is|everything|what objects are"));
        if (!explicit && !adjacent && !general && !request.contains("nearby") && !request.contains("near ")
                && !request.contains("around ")) return false;
        String types = request.replaceFirst("^(?:nearby|adjacent) ", "")
                .replaceFirst(" (?:nearby|(?:adjacent to|next to|around|near) (?:it|them|each(?: one| target| finding)?))$", "")
                .replaceFirst(" (?:are|is)$", "");
        var wanted = new java.util.LinkedHashSet<String>();
        if (result.has("nearbyTypes") && !result.get("nearbyTypes").isJsonNull())
            wanted.addAll(java.util.List.of(result.get("nearbyTypes").getAsString().split(",")));
        else if (clause.startsWith("also ") && draft.containsKey("nearbyTypes"))
            wanted.addAll(java.util.List.of(draft.get("nearbyTypes").split(",")));
        if (!general && !types.isEmpty()) {
            for (String part : types.split(", *(?:and )?| (?:and|or) ", -1)) {
                String type = part.matches("walls?") ? "wall" : objectType(part);
                if (type == null) return false;
                wanted.add(type);
            }
        }
        result.addProperty("nearbyRequested", true);
        if (!wanted.isEmpty()) result.addProperty("nearbyTypes", String.join(",", wanted));
        if (explicit || adjacent) {
            String radius = explicit ? distance.group(1) : "1";
            int number = java.util.List.of("", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten").indexOf(radius);
            if (number >= 0) radius = Integer.toString(number);
            if (result.has("nearbyRadius") && !result.get("nearbyRadius").isJsonNull()
                    && !radius.equals(result.get("nearbyRadius").getAsString())) radius = "conflict";
            result.addProperty("nearbyRadius", radius);
        }
        return true;
    }

    private static String objectType(String noun) {
        boolean fireImage = noun.matches("(?:printed )?pictures? of (?:a )?fire");
        String singular = fireImage ? "fire picture" : noun.equals("debris") ? noun : noun.replaceFirst("s$", "");
        return switch (singular) {
            case "fire indicator", "printed fire indicator", "fire image", "fire picture", "printed fire picture",
                    "printed fire image", "fire sign" -> "printed_fire_indicator";
            case "picture", "ordinary picture", "non-fire picture" -> "picture";
            case "fire extinguisher", "extinguisher" -> "extinguisher";
            case "first aid kit", "first-aid kit", "medical kit" -> "first_aid_kit";
            case "exit sign", "emergency exit sign" -> "exit_sign";
            case "alarm", "fire alarm" -> "alarm";
            case "debris" -> "debris";
            case "chair", "table", "bin", "cabinet", "door", "window" -> singular;
            default -> null;
        };
    }

    private static void smokeRule(JsonObject result, String choice) {
        boolean conflict = result.has("stopOnSmoke") && !choice.equals(result.get("stopOnSmoke").getAsString());
        result.addProperty("stopOnSmoke", conflict ? "conflict" : choice);
    }
}
