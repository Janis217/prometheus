package ch.zhaw.prometheus.application;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import com.google.gson.JsonArray;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;

/** Recognizes supported room simulator commands when no model credentials are configured. */
final class LocalMissionChat {
    static final String UNRECOGNIZED = "unrecognized local command";
    private static final String PHOTOS = "(?:photos?|photographs?|pictures?)";
    private static final String WITHOUT_PHOTOS = "without(?: taking)? (?:a |any )?" + PHOTOS;
    private static final Pattern SEARCH = Pattern.compile(
            "(also )?(find and photograph|find|locate|inspect|look for|search for|(?:search|check|inspect|scan|explore) (?:the|this) (?:(?:whole|entire) )?room for|photograph|"
            + "take (?:a )?" + PHOTOS + " of|note|observe|record observations of) "
            + "(?:(?:just |only )?(?:the )?(first|all|every|each|both) )?(.+?)"
            + "(?:(?:,? and |, )(report what you observe|report your observations"
            + "|take (?:a )?(?:simulated )?" + PHOTOS + "(?: of (?:it|them|each(?: one)?))?|photograph (?:it|them|each(?: one)?)|note (?:it|them))"
            + "| (with (?:a )?" + PHOTOS + "|" + WITHOUT_PHOTOS + "))?(?: only)?");
    /** Answers about coverage and evidence that refer to the target chosen earlier. */
    private static final Pattern CHOICE = Pattern.compile(
            "(?:(photograph|take (?:a )?" + PHOTOS + " of|note|observe|record|find|search for|look for|(?:stop|return|finish) (?:at|after|with)) )?"
            + "(?:just |only )?(?:the )?(first|all|every|each)"
            + "(?: (?:of them|(?:(?:reachable|accessible) )?(?:one|match|finding|indicator|target)(?:e?s)?))?"
            + "(?: (with (?:a )?" + PHOTOS + "|" + WITHOUT_PHOTOS + "))?(?: only)?");
    private static final Pattern LIMIT = Pattern.compile("(?:use (?:a )?(?:step )?limit of|stop after|limit to) ([0-9]+)(?: steps?)?");
    private static final Pattern RETURN = Pattern.compile(
            "(?:return|go back|come back|walk back) to (?:the |your |its )?"
            + "(?:start(?:ing)?(?: point| position| location| tile)?|entry(?: point)?|entrance)(?: afterwards?)?");
    private static final Pattern CARRY_TOOLS = Pattern.compile(
            "(?:(?:the )?robot (?:should |shall |must )?)?"
            + "(?:carry|bring|take|start with|have) (?:the |your |its )?(?:door )?tools"
            + "(?: with (?:you|him|it))?(?: from the start| at the start| from the beginning)?");
    private static final Pattern FETCH_TOOLS = Pattern.compile(
            "(?:fetch|pick up|get) (?:the )?(?:door )?tools (?:only )?(?:if|when) needed"
            + "|leave (?:the )?(?:door )?tools at (?:the )?(?:start|entry)|start without (?:door )?tools");
    private static final Pattern PREFERENCE = Pattern.compile(
            "(?:use )?(low|balanced|high) (speed|thoroughness|carefulness)");
    private static final Pattern COVERAGE = Pattern.compile(
            "(?:everything|the whole room|the entire room) (?:must|should) be searched(?: at the end)?"
            + "|(?:search|cover|check) (?:everything|all of the room|the (?:whole|entire) room)");
    private static final Pattern NOT_ALL = Pattern.compile(
            "(?:don't|do not) (?:search|cover|check) (?:for )?(?:everything|all of them|all of the room|the (?:whole|entire) room)");
    private static final Pattern PHOTO = Pattern.compile("(?:(?:take|include) )?(?:a )?(?:simulated )?(?:photos?|photographs?)(?: of (?:it|them|each(?: one)?))?"
            + "|take (?:a )?(?:simulated )?pictures?(?: of (?:it|them|each(?: one)?))?|photograph (?:it|them|each(?: one)?)");
    private static final Pattern NO_PHOTO = Pattern.compile("(?:(?:just |only )?(?:record|write down|note) )?(?:an |your )?observations?(?: only)?|(?:just )?note (?:it|them)(?: down)?|(?:no|don't take|do not take) (?:a |any )?" + PHOTOS
            + "|" + WITHOUT_PHOTOS);
    private static final Pattern VAGUE_SEARCH = Pattern.compile(
            "(?:(?:go|start|do) )?(?:(?:the|a) )?(?:search(?:ing)?|explore|look around|inspect|check|scan)(?: (?:the|this) (?:(?:whole|entire) )?room)?(?: only)?"
            + "|(?:find|look for|search for|check for) (?:anything|something|things|objects|(?:any )?(?:hazards?|dangers?))"
            + "(?: (?:dangerous|unusual|suspicious|interesting|important))?(?: in (?:the|this) room)?");
    /** Known requests the simulated robot cannot carry out. They stay in force until the operator drops them. */
    private static final Pattern IMPOSSIBLE = Pattern.compile(
            "(?:put (?:it |them |(?:the |any )?(?:fires?|flames) )?out|extinguish|rescue|evacuate|carry|bring|pick up|fly|push|disable|deactivate"
            + "|move (?:it|them|the|all|every|any|an?)|open (?:.* )?windows?|open (?:it|them)|leave the room)\\b.*");
    /** Nothing has to happen for these. Moving furniture is left out, because the robot may push it aside. */
    private static final Pattern NOT_NEEDED = Pattern.compile(
            "(?:don't|do not|never|no need to|you don't have to) (?:put (?:it |them |(?:the |any )?(?:fires?|flames) )?out|extinguish|rescue|evacuate"
            + "|carry|bring|pick up|fly|disable|deactivate|open (?:it|them|(?:the |any )?windows?)|leave the room)\\b.*"
            + "|(?:skip|no|stop|forget(?: about)?) (?:putting|extinguishing|rescuing|evacuating|carrying|bringing|picking up|flying"
            + "|disabling|deactivating|opening (?:it|them|(?:the |any )?windows?))\\b.*");
    private static final Pattern AVOID_CLOSED = Pattern.compile("(?:avoid|skip) (?:all |the |any )?closed doors"
            + "|leave (?:all |the |any )?closed doors (?:shut|closed|alone)|(?:don't|do not) open (?:any |the )?(?:closed )?doors");
    private static final Pattern OPEN_CLOSED = Pattern.compile(
            "(?:(?:try|you (?:may|can)) )?open(?:ing)? (?:all |any |every |the )?(?:unlocked|closed) doors?");
    private static final Pattern SKIP_LOCKED = Pattern.compile("(?:skip|avoid) (?:all |the |any )?locked doors"
            + "|leave (?:all |the |any )?locked doors (?:alone|shut|closed|locked)"
            + "|(?:don't|do not) (?:open|unlock|use (?:the )?(?:door )?tools (?:on|for)) (?:any |the )?locked doors");
    private static final Pattern USE_TOOLS = Pattern.compile("(?:allow|use) (?:the )?(?:door )?tools (?:for|on) (?:the |any |all )?locked doors"
            + "|(?:open|unlock) (?:all |any |the )?locked doors(?: with (?:the )?(?:door )?tools)?|search behind locked doors(?: as well| too)?");
    private static final Pattern STOP_ON_SMOKE = Pattern.compile("stop in place(?: (?:if|when) (?:there is |there's )?smoke(?: appears)?)?"
            + "|stop (?:immediately |at once )?(?:(?:if|when) (?:simulated )?(?:smoke appears|there is smoke|there's smoke|you see smoke)|in smoke|on smoke)");
    private static final Pattern IGNORE_SMOKE = Pattern.compile("(?:continue|keep going|keep searching|go on)(?: searching)?(?: even)? (?:in|through|despite) (?:the )?smoke"
            + "|(?:don't|do not) stop (?:for|in|because of) (?:the )?smoke");
    private static final Pattern DEFAULTS = Pattern.compile("(?:use|take|go with) (?:the )?(?:defaults?|default settings|standard settings)"
            + "(?: for (?:the rest|everything(?: else)?))?|(?:decide|descide) on your own|you (?:can )?(?:decide|choose)|your choice|up to you"
            + "|i don't (?:care|mind)|(?:it )?doesn't matter|whatever(?: you (?:want|think))?");
    private static final Pattern WALL = Pattern.compile("(?:always )?(?:(?:follow|hug|keep to|stick to|stay (?:close )?(?:to|along|near|by)) (?:the |your )?(left|right) wall"
            + "|(?:keep|have) (?:a|the) wall on (?:the|your) (left|right)(?: side)?"
            + "|(?:go|turn|keep|try) (left|right) first|prefer (?:going |turning |to go |to turn )?(?:the )?(left|right)(?: side)?)(?: whe(?:re|n)ever possible| (?:if|when|where) possible)?");
    private static final Pattern STRAIGHT = Pattern.compile("(?:always )?(?:go|keep|move|prefer)(?: going)? straight(?: ahead| on)?(?: first)?(?: whe(?:re|n)ever possible| (?:if|when|where) possible)?");
    private static final Pattern FREE_WAY = Pattern.compile("(?:choose|find|pick) (?:the|your)(?: own)? way(?: yourself)?"
            + "|(?:drop|remove|forget|ignore) the (?:movement|wall|direction|navigation) (?:rule|instructions?)|(?:don't|do not) follow (?:the|any) (?:(?:left|right) )?wall");
    private static final Pattern EXCLUDE = Pattern.compile(
            "(?:(?:don't|do not) (?:find|look for|search for|include|inspect)|remove|drop|leave out|exclude|forget(?: about)?|skip|ignore|not|no(?: more)?) (.+)");
    private static final Pattern NOTHING_ELSE = Pattern.compile("no|nope|nothing(?: else)?|none|no thanks|that's (?:all|it)|that is (?:all|it)");
    private static final Pattern WITHDRAW = Pattern.compile("(?:forget|drop|cancel|skip) (?:that|it|about (?:that|it))(?: part)?|never ?mind(?: that)?"
            + "|(?:continue|go on|proceed) without (?:that|it|this)(?: part)?");
    /** Questions whose answer can be a bare number. */
    private static final Pattern NUMBER = Pattern.compile("tiles\\?|step limit");
    private static final Pattern ORDINAL = Pattern.compile(
            "(?:the )?(first|second|third|fourth|fifth|last)(?: (?:one|option|answer|choice))?|(?:(?:option|answer|number) )?([1-9])");
    private static final Pattern POLITE = Pattern.compile(
            "^(?:(?:please|then|now|but|and|(?:can|could|would|will) you|i (?:want|need) you to|i'd like you to),? )+");
    private static final Pattern CORRECTION = Pattern.compile("^(?:(?:no,|actually,?|sorry,?|wait,?|rather,?|instead,?|i meant?,?) )+");
    private static final Pattern REPORT = Pattern.compile(
            "(?:also )?(?:report|tell me|describe|check|count|list|whether|if|how many|are there|is there|for each|what)\\b.*");
    private static final Pattern CONNECTOR = Pattern.compile(",? (?:and|then|but) (?:then )?|, *");

    private final Map<String, String> draft;
    private final JsonObject result = new JsonObject();
    /** Weak readings such as a plural noun. An explicit choice in the message or an earlier answer wins. */
    private final Map<String, String> implied = new LinkedHashMap<>();
    private final Set<String> stated = new HashSet<>();
    private final List<String> impossible = new ArrayList<>();
    /** The question this message answers, if there is one. */
    private final String question;
    /** Targets that remain after the operator excluded one. A following search adds to them. */
    private LinkedHashSet<String> remaining;
    private String unclear;

    private LocalMissionChat(Map<String, String> draft, String question) {
        this.draft = draft;
        this.question = question == null ? "" : question;
    }

    static JsonObject extract(String message, Map<String, String> draft) {
        return new LocalMissionChat(draft, null).parse(message);
    }

    /** Presents a local reading like a structured model answer, so both share questions, limits and defaults. */
    static JsonObject dialogue(String message, Map<String, String> draft, String question, List<String> suggestions) {
        var parser = new LocalMissionChat(draft, question);
        var patch = parser.parse(chosen(message, parser.question, suggestions));
        var dialogue = new JsonObject();
        var changes = new JsonObject();
        var clear = new JsonArray();
        var implied = new JsonArray();
        for (var entry : patch.entrySet()) {
            if (entry.getValue().isJsonNull()) clear.add(entry.getKey());
            else if (!"useDefaults".equals(entry.getKey())) changes.add(entry.getKey(), entry.getValue());
        }
        parser.implied.forEach((field, value) -> {
            if (changes.has(field) && !parser.stated.contains(field)) implied.add(field);
        });
        dialogue.add("changes", changes);
        dialogue.add("clear", clear);
        dialogue.add("implied", implied);
        dialogue.addProperty("useDefaults", patch.has("useDefaults"));
        dialogue.add("suggestions", new JsonArray());
        if (parser.unclear != null) dialogue.addProperty("unclear", parser.unclear);
        return dialogue;
    }

    /** "The second one" refers to the answers on screen. "The first one" can also mean the first match. */
    private static String chosen(String message, String question, List<String> suggestions) {
        if (suggestions == null || suggestions.isEmpty()) return message;
        if (NUMBER.matcher(question).find() && message.strip().matches("[0-9]+[.]?")) return message;
        var match = ORDINAL.matcher(message.strip().toLowerCase(Locale.ROOT).replaceAll("[.!]+$", ""));
        if (!match.matches()) return message;
        String word = match.group(1) == null ? match.group(2) : match.group(1);
        int index = "last".equals(word) ? suggestions.size() - 1
                : word.matches("[1-9]") ? Integer.parseInt(word) - 1 : List.of("first", "second", "third", "fourth", "fifth").indexOf(word);
        boolean coverage = suggestions.stream().anyMatch(text -> text.toLowerCase(Locale.ROOT).contains("first"));
        return index >= suggestions.size() || index == 0 && coverage && "first".equals(word) ? message : suggestions.get(index);
    }

    private JsonObject parse(String message) {
        if (UNRECOGNIZED.equals(draft.get("unsupportedAction"))) result.add("unsupportedAction", JsonNull.INSTANCE);
        var clauses = new ArrayList<String>();
        for (String clause : message.toLowerCase(Locale.ROOT).replace("’", "'").replaceAll("[\"“”]", "")
                .replaceAll("[ \\t]+", " ").split("[.!?;\\n]+"))
            if (!clause.isBlank()) clauses.add(clause.strip());
        boolean correction = false;
        for (String clause : clauses) {
            // "No. Actually. Find the chair." The next sentence replaces what came before.
            if (clauses.size() > 1 && clause.matches("no|actually|sorry|wait")) {
                correction = true;
                continue;
            }
            clause(clause, correction, clauses.size() == 1, false);
            correction = false;
        }
        implied.forEach((field, value) -> {
            if (!result.has(field) || result.get(field).isJsonNull()) result.addProperty(field, value);
        });
        if (result.has("nearbyRequested")) {
            result.remove("nearbyRequested");
            if (!result.has("nearbyRadius")) {
                var radius = draft.getOrDefault("nearbyRadius", "2");
                result.addProperty("nearbyRadius", radius);
                implied.put("nearbyRadius", radius);
            }
        }
        if (!impossible.isEmpty()) {
            // A second impossible wish must not hide the first one.
            if (concreteLimit() && !impossible.contains(draft.get("unsupportedAction"))) impossible.addFirst(draft.get("unsupportedAction"));
            String text = String.join("; ", impossible);
            result.addProperty("unsupportedAction", text.substring(0, Math.min(text.length(), 300)));
        } else if (unclear != null && !concreteLimit()) result.addProperty("unsupportedAction", UNRECOGNIZED);
        return result;
    }

    /** An earlier impossible request must not be replaced by a merely unclear sentence. */
    private boolean concreteLimit() {
        return draft.containsKey("unsupportedAction") && !UNRECOGNIZED.equals(draft.get("unsupportedAction"))
                && !result.has("unsupportedAction");
    }

    private void clause(String text, boolean correction, boolean alone, boolean continued) {
        String clause = POLITE.matcher(text).replaceFirst("");
        var corrected = CORRECTION.matcher(clause);
        if (corrected.find()) {
            correction = true;
            clause = POLITE.matcher(corrected.replaceFirst("")).replaceFirst("");
        }
        if (clause.endsWith(" instead")) {
            correction = true;
            clause = clause.substring(0, clause.length() - " instead".length());
        }
        boolean limited = clause.matches("(?:just|only) .*");
        if (limited) clause = clause.replaceFirst("^(?:just|only) ", "");
        if (accept(clause, correction, limited, alone, continued)) return;
        // Read the longest supported beginning, then the rest. Never skip a part that was not understood.
        var connectors = CONNECTOR.matcher(clause).results().toList();
        if (connectors.size() <= 12)
            for (int i = connectors.size() - 1; i >= 0; i--) {
                String head = clause.substring(0, connectors.get(i).start());
                if (head.isBlank() || !accept(head, correction, limited, false, continued)) continue;
                String rest = clause.substring(connectors.get(i).end());
                // "Not the chair but the table" replaces only what was excluded.
                if (!rest.isBlank()) clause(rest, remaining != null, false, true);
                return;
            }
        if (IMPOSSIBLE.matcher(clause).matches()) impossible.add(clause);
        else if (unclear == null) unclear = clause.length() > 120 ? clause.substring(0, 120) : clause;
    }

    private boolean accept(String clause, boolean correction, boolean limited, boolean alone, boolean continued) {
        // The simulation already returns with evidence.
        if (RETURN.matcher(clause).matches()) return true;
        if (question.contains("tools") && clause.matches("(?:take|carry|bring) them(?: with you)?(?: from the (?:start|beginning))?"))
            return choose("startWithDoorTools", "true", correction);
        if (CARRY_TOOLS.matcher(clause).matches()) return choose("startWithDoorTools", "true", correction);
        if (FETCH_TOOLS.matcher(clause).matches()) return choose("startWithDoorTools", "false", correction);
        if (search(clause, correction)) return true;
        // "chairs and windows within 2 tiles" does not say whether windows are targets or a nearby check.
        if ((!continued || REPORT.matcher(clause).matches()) && nearby(clause)) return true;
        var choice = CHOICE.matcher(clause);
        if (choice.matches()) {
            choose("searchGoal", "first".equals(choice.group(2)) ? "first" : "all", correction);
            evidence(choice.group(1), choice.group(3), correction);
            return true;
        }
        var limit = LIMIT.matcher(clause);
        if (limit.matches()) return choose("stepLimit", limit.group(1), correction);
        if (clause.matches("[0-9]{1,3}") && NUMBER.matcher(question).find())
            return choose(question.contains("step limit") ? "stepLimit" : "nearbyRadius", clause, correction);
        var preference = PREFERENCE.matcher(clause);
        if (preference.matches()) return choose(preference.group(2), preference.group(1), correction);
        if (clause.matches("(?:be )?(?:exact and )?thorough(?: in your(?:e)? search)?")) {
            choose("thoroughness", "high", correction);
            if (clause.contains("exact")) choose("carefulness", "high", correction);
            return true;
        }
        if (COVERAGE.matcher(clause).matches()) return choose("searchGoal", "all", correction);
        if (NOT_ALL.matcher(clause).matches()) {
            // This withdraws full coverage without saying what replaces it.
            if (!result.has("searchGoal")) result.add("searchGoal", JsonNull.INSTANCE);
            else if (!result.get("searchGoal").isJsonNull() && !"first".equals(result.get("searchGoal").getAsString()))
                result.addProperty("searchGoal", "conflict");
            return true;
        }
        if (PHOTO.matcher(clause).matches()) return choose("evidence", "photo", correction);
        if (NO_PHOTO.matcher(clause).matches()) return choose("evidence", "observation", correction);
        if (clause.matches("(?:return|go back|come back|turn back|leave) (?:if|when) .*smoke.*|avoid (?:the |any )?smoke")) {
            result.addProperty("stopOnSmoke", "conflict");
            return true;
        }
        if (draft.containsKey("unsupportedAction") && (WITHDRAW.matcher(clause).matches()
                || (limited || clause.endsWith(" only")) && VAGUE_SEARCH.matcher(clause).matches())) {
            result.add("unsupportedAction", JsonNull.INSTANCE);
            return true;
        }
        if (NOT_NEEDED.matcher(clause).matches()) {
            if (draft.containsKey("unsupportedAction")) result.add("unsupportedAction", JsonNull.INSTANCE);
            return true;
        }
        if (VAGUE_SEARCH.matcher(clause).matches()) return true;
        if (DEFAULTS.matcher(clause).matches()) {
            result.addProperty("useDefaults", true);
            return true;
        }
        if (AVOID_CLOSED.matcher(clause).matches()) return choose("avoidClosedDoors", "true", correction);
        if (OPEN_CLOSED.matcher(clause).matches()) return choose("avoidClosedDoors", "false", correction);
        if ("conflict".equals(draft.get("avoidClosedDoors")) && clause.matches("(?:leave|keep) (?:them|it) (?:shut|closed|alone)"))
            return choose("avoidClosedDoors", "true", correction);
        if (SKIP_LOCKED.matcher(clause).matches()) return choose("skipLockedDoors", "true", correction);
        if (USE_TOOLS.matcher(clause).matches()) return choose("skipLockedDoors", "false", correction);
        if (STOP_ON_SMOKE.matcher(clause).matches()) return choose("stopOnSmoke", "true", correction);
        if (IGNORE_SMOKE.matcher(clause).matches()) return choose("stopOnSmoke", "false", correction);
        var wall = WALL.matcher(clause);
        if (wall.matches()) {
            boolean left = "left".equals(java.util.stream.IntStream.rangeClosed(1, 4).mapToObj(wall::group)
                    .filter(java.util.Objects::nonNull).findFirst().orElseThrow());
            return choose("instructions", order(left ? "left, ahead, right, back" : "right, ahead, left, back"), correction);
        }
        if (STRAIGHT.matcher(clause).matches()) return choose("instructions", order("ahead, left, right, back"), correction);
        if (clause.matches("(?:follow|hug|keep to|stay (?:close )?(?:to|along|near)) (?:the|a) walls?")) return choose("instructions", "conflict", true);
        if (FREE_WAY.matcher(clause).matches()) {
            result.add("instructions", JsonNull.INSTANCE);
            return true;
        }
        if (question.contains(MissionChatFeedback.LAST_QUESTION) && NOTHING_ELSE.matcher(clause).matches()) return true;
        if (exclude(clause)) return true;
        if (clause.matches("report (?:what you observe|your observations)")) {
            implied.put("evidence", "observation");
            return true;
        }
        // A bare noun answers "What should I look for?". Elsewhere its role is unclear.
        boolean open = !draft.containsKey("target") && !result.has("target");
        return (alone && open || limited || correction) && search("find " + clause, correction || limited);
    }

    private static String order(String directions) {
        return "Take the first available direction in this order: " + directions + ".";
    }

    /** Removes targets the operator no longer wants. Anything that was never a target stays unclear. */
    private boolean exclude(String clause) {
        var match = EXCLUDE.matcher(clause);
        if (!match.matches()) return false;
        var current = new LinkedHashSet<String>();
        if (result.has("target") && !result.get("target").isJsonNull()) current.addAll(List.of(result.get("target").getAsString().split(",")));
        else if (draft.containsKey("target") && !"conflict".equals(draft.get("target"))) current.addAll(List.of(draft.get("target").split(",")));
        var unwanted = new LinkedHashSet<String>();
        for (String part : match.group(1).split(", *(?:and |or )?| (?:and|or) ", -1)) {
            String type = objectType(part.replaceFirst("^(?:any |all )?(?:the |an? )?", ""));
            if (type == null) return false;
            unwanted.add(type);
        }
        // "Find the table, not the chair" already replaced the chair.
        if (java.util.Collections.disjoint(current, unwanted)) return result.has("target");
        current.removeAll(unwanted);
        remaining = current;
        if (current.isEmpty()) {
            result.remove("objective");
            result.add("target", JsonNull.INSTANCE);
        } else result.addProperty("target", String.join(",", current));
        return true;
    }

    private boolean choose(String field, String value, boolean correction) {
        var earlier = result.get(field);
        stated.add(field);
        boolean conflict = !correction && earlier != null && !earlier.isJsonNull() && !value.equals(earlier.getAsString());
        result.addProperty(field, conflict ? "conflict" : value);
        return true;
    }

    private void evidence(String verb, String suffix, boolean correction) {
        if (verb != null && (verb.contains("photo") || verb.startsWith("take"))) choose("evidence", "photo", correction);
        else if (verb != null && verb.matches("note|observe|record.*")) implied.put("evidence", "observation");
        if (suffix != null) choose("evidence", suffix.startsWith("without") ? "observation" : "photo", false);
    }

    private boolean search(String clause, boolean correction) {
        boolean wholeRoom = clause.matches(".* in the (?:whole|entire) room|search (?:the|this) (?:whole|entire) room for .*");
        var match = SEARCH.matcher(clause.replaceFirst(" in (?:the|this) (?:(?:whole|entire) )?room$", ""));
        if (!match.matches()) return false;
        var targets = new LinkedHashSet<String>();
        boolean also = match.group(1) != null;
        if (remaining != null) targets.addAll(remaining);
        if (!correction && result.has("target") && !result.get("target").isJsonNull()) targets.addAll(List.of(result.get("target").getAsString().split(",")));
        else if (also && draft.containsKey("target") && !"conflict".equals(draft.get("target")))
            targets.addAll(List.of(draft.get("target").split(",")));
        boolean plural = false;
        for (String part : match.group(4).split(", *(?:and )?| and ", -1)) {
            String noun = part.replaceFirst("^(?:all |every |each )?(?:the |an? |any )?(?:(?:reachable|accessible) )?", "");
            String type = objectType(noun);
            if (type == null) return false;
            targets.add(type);
            plural |= noun.contains("picture") ? noun.contains("pictures") : noun.endsWith("s") && !noun.matches("debris|flames");
        }
        result.addProperty("objective", "Find printed fire indicator");
        result.addProperty("target", String.join(",", targets));
        // A new search replaces an impossible request. Adding a target to the old search does not.
        if (!also || !draft.containsKey("unsupportedAction")) result.add("unsupportedAction", JsonNull.INSTANCE);
        if ("first".equals(match.group(3))) choose("searchGoal", "first", correction);
        else if (match.group(3) != null || wholeRoom) choose("searchGoal", "all", correction);
        else if ((targets.size() > 1 || plural) && !(also && draft.containsKey("searchGoal"))) implied.put("searchGoal", "all");
        if (match.group(5) != null) evidence(match.group(5), null, correction);
        if (match.group(5) != null && match.group(5).startsWith("report")) implied.put("evidence", "observation");
        evidence(match.group(2), match.group(6), correction);
        return true;
    }

    private static final Pattern DISTANCE = Pattern.compile(
            "(?:within|in a radius of|use|make (?:it|the radius)|change the radius to) "
            + "([0-9]+|one|two|three|four|five|six|seven|eight|nine|ten) (?:tiles?|squares?|metres?|meters?)"
            + "(?: (?:of|around|from) (?:it|them|each(?: one| finding| target| fire picture)?))?$");

    private boolean nearby(String clause) {
        if (clause.matches("(?:drop|remove|skip) (?:the )?(?:nearby|surroundings) (?:report|check)")) {
            result.add("nearbyRadius", JsonNull.INSTANCE);
            result.add("nearbyTypes", JsonNull.INSTANCE);
            return true;
        }
        var distance = DISTANCE.matcher(clause);
        boolean explicit = distance.find();
        String request = (explicit ? clause.substring(0, distance.start()).strip() : clause)
                .replaceFirst("^for each (?:one|of them|target|finding|fire picture),? ", "")
                .replaceFirst("^(?:also )?(?:report(?: on)?|tell me|describe|include|check(?: for)?|count|list) ", "")
                .replaceFirst("^(?:whether |if |how many )?(?:there (?:are|is) |are there |is there )?(?:any |a |an )?", "");
        boolean adjacent = request.contains("adjacent") || request.contains("next to");
        boolean general = request.matches("(?:(?:what's|what is|what objects are|everything|the objects) "
                + "(?:nearby|(?:around|near|next to) (?:them|it|each(?: one| of them| target| finding| fire picture)?))"
                + "|(?:the |their |its )?surroundings|(?:the )?(?:nearby|surrounding) objects)")
                || (explicit && request.matches("what's|what is|everything|what objects are"));
        if (!explicit && !adjacent && !general && !request.contains("nearby") && !request.contains("near ")
                && !request.contains("around ")) return false;
        String types = request.replaceFirst("^(?:nearby|adjacent) ", "")
                .replaceFirst(" (?:nearby|(?:adjacent to|next to|around|near) (?:it|them|each(?: one| target| finding)?))$", "")
                .replaceFirst(" (?:are|is)$", "");
        var wanted = new LinkedHashSet<String>();
        if (result.has("nearbyTypes") && !result.get("nearbyTypes").isJsonNull())
            wanted.addAll(List.of(result.get("nearbyTypes").getAsString().split(",")));
        else if (clause.startsWith("also ") && !general && draft.containsKey("nearbyTypes"))
            wanted.addAll(List.of(draft.get("nearbyTypes").split(",")));
        if (!general && !types.isEmpty()) {
            for (String part : types.split(", *(?:and )?| (?:and|or) ", -1)) {
                String type = part.matches("walls?") ? "wall" : objectType(part);
                if (type == null) return false;
                wanted.add(type);
            }
        }
        result.addProperty("nearbyRequested", true);
        if (!wanted.isEmpty()) result.addProperty("nearbyTypes", String.join(",", wanted));
        else if (general && draft.containsKey("nearbyTypes")) result.add("nearbyTypes", JsonNull.INSTANCE);
        if (explicit || adjacent) {
            String radius = explicit ? distance.group(1) : "1";
            int number = List.of("", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten").indexOf(radius);
            if (number >= 0) radius = Integer.toString(number);
            choose("nearbyRadius", radius, false);
        }
        return true;
    }

    private static String objectType(String noun) {
        boolean fireImage = noun.matches("(?:printed )?pictures? of (?:a |the )?fire");
        String singular = fireImage ? "fire picture" : noun.equals("debris") ? noun : noun.replaceFirst("s$", "");
        return switch (singular) {
            // The simulator has no real fires. A fire always means its printed indicator.
            case "fire", "flame", "fire indicator", "printed fire indicator", "fire image", "fire picture", "printed fire picture",
                    "printed fire image", "fire sign", "simulated fire", "simulated fire indicator" -> "printed_fire_indicator";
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
}
