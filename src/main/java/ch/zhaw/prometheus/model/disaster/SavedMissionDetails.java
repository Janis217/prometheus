package ch.zhaw.prometheus.model.disaster;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import com.google.gson.*;
import ch.zhaw.prometheus.model.Storage;

/** Immutable room snapshot saved with a task; not an execution authorization. */
public final class SavedMissionDetails {
    public static final String KEY = "saved_mission";
    private static final String CHUNK = KEY + ".room.";
    private static final String BASELINE = KEY + ".baseline.";
    public record Room(String id, int revision, String name, String configuration) {}
    public record SimulationOptions(double version, String searchGoal, String evidence, String doors, double stepLimit,
            boolean startWithDoorTools) {
        public SimulationOptions(double version, String searchGoal, String evidence, String doors, double stepLimit) {
            this(version, searchGoal, evidence, doors, stepLimit, false);
        }
    }
    public record Preferences(String speed, String thoroughness, String carefulness) {}
    public record HardConstraints(Boolean avoidClosedDoors, Boolean skipLockedDoors, boolean stopOnSmoke) {
        public HardConstraints(Boolean avoidClosedDoors, Boolean skipLockedDoors) {
            this(avoidClosedDoors, skipLockedDoors, false);
        }
    }
    public record MissionIntent(Double version, String roomId, Double roomRevision, String objective, String target,
            Preferences preferences, HardConstraints hardConstraints, String instructions, List<String> additionalTargets,
            Integer nearbyRadius, List<String> nearbyTypes) {
        public MissionIntent(Double version, String roomId, Double roomRevision, String objective, String target,
                Preferences preferences, HardConstraints hardConstraints, String instructions, List<String> additionalTargets) {
            this(version, roomId, roomRevision, objective, target, preferences, hardConstraints, instructions, additionalTargets, null, null);
        }
        public MissionIntent(Double version, String roomId, Double roomRevision, String objective, String target,
                Preferences preferences, HardConstraints hardConstraints, String instructions) {
            this(version, roomId, roomRevision, objective, target, preferences, hardConstraints, instructions, null);
        }
        public MissionIntent(Double version, String roomId, Double roomRevision, String objective, String target,
                Preferences preferences, HardConstraints hardConstraints) {
            this(version, roomId, roomRevision, objective, target, preferences, hardConstraints, null);
        }
    }
    public record IntentIssue(String field, String code) {}
    public static final class InvalidIntent extends IllegalArgumentException {
        private final List<IntentIssue> issues;
        InvalidIntent(List<IntentIssue> issues) {
            super("The structured mission needs clarification.");
            this.issues = List.copyOf(issues);
        }
        public List<IntentIssue> issues() { return issues; }
    }
    public record Baseline(String initialMessage, MissionIntent intent, SimulationOptions simulationOptions) {}
    public record Input(String name, Room room, SimulationOptions simulationOptions, MissionIntent intent, Baseline baseline, Integer clarificationCount) {
        public Input(String name, Room room, SimulationOptions options, MissionIntent intent, Baseline baseline) {
            this(name, room, options, intent, baseline, null);
        }
        public Input(String name, Room room, SimulationOptions options, MissionIntent intent) { this(name, room, options, intent, null); }
        public Input(String name, Room room) { this(name, room, null); }
        public Input(String name, Room room, SimulationOptions options) { this(name, room, options, null); }
    }
    public record Saved(String name, Room room, int configuredRevision, SimulationOptions simulationOptions, MissionIntent intent, Baseline baseline, Integer clarificationCount) {}
    private static final Set<String> LEVELS = Set.of("low", "balanced", "high");
    /** Everything the simulated camera can recognise. Keep in step with searchTargets in simulation-actions.js. */
    public static final Set<String> TARGETS = Set.of("printed_fire_indicator", "picture", "chair", "table", "bin", "cabinet", "door", "window",
            "extinguisher", "first_aid_kit", "exit_sign", "alarm", "debris");
    private static final Set<String> VARIABLE_TYPES = Set.of("fire_picture", "picture", "extinguisher", "first_aid_kit", "alarm", "exit_sign", "debris");
    private static final List<String> SIDES = List.of("north", "east", "south", "west");
    public static final int MAX_INSTRUCTIONS = 400;
    private static final String PRINTED_OBJECTIVE = "Find printed fire indicator";
    private static void check(List<IntentIssue> issues, String field, Object value, boolean allowed, String invalidCode) {
        if (value == null || value instanceof String text && text.isBlank()) issues.add(new IntentIssue(field, "missing"));
        else if (!allowed) issues.add(new IntentIssue(field, invalidCode));
    }
    public static void validateIntent(MissionIntent intent, Room room, SimulationOptions options) {
        if (intent == null) return;
        var issues = new ArrayList<IntentIssue>();
        check(issues, "version", intent.version(), Double.valueOf(1).equals(intent.version()), "unsupported");
        check(issues, "roomId", intent.roomId(), room != null && room.id().equals(intent.roomId()), "room_mismatch");
        check(issues, "roomRevision", intent.roomRevision(), room != null && Double.valueOf(room.revision()).equals(intent.roomRevision()), "room_mismatch");
        check(issues, "objective", intent.objective(), PRINTED_OBJECTIVE.equals(intent.objective()), "unsupported");
        check(issues, "target", intent.target(), intent.target() != null && TARGETS.contains(intent.target()), "unsupported");
        if (intent.additionalTargets() != null) {
            var unique = new HashSet<String>();
            unique.add(intent.target());
            for (var target : intent.additionalTargets()) {
                if (target == null || !TARGETS.contains(target) || !unique.add(target)) {
                    issues.add(new IntentIssue("target", "unsupported"));
                    break;
                }
            }
        }
        if (intent.nearbyRadius() != null || intent.nearbyTypes() != null)
            check(issues, "nearbyRadius", intent.nearbyRadius(),
                    intent.nearbyRadius() != null && intent.nearbyRadius() >= 1 && intent.nearbyRadius() <= 16, "invalid");
        if (intent.nearbyTypes() != null) {
            var unique = new HashSet<String>();
            for (var type : intent.nearbyTypes()) {
                if (type == null || !(TARGETS.contains(type) || "wall".equals(type)) || !unique.add(type)) {
                    issues.add(new IntentIssue("nearbyTypes", "unsupported"));
                    break;
                }
            }
        }
        if (intent.instructions() != null)
            check(issues, "instructions", intent.instructions(), intent.instructions().length() <= MAX_INSTRUCTIONS, "unsupported");
        var preferences = intent.preferences();
        if (preferences == null) issues.add(new IntentIssue("preferences", "missing"));
        else {
            checkLevel(issues, "preferences.speed", preferences.speed());
            checkLevel(issues, "preferences.thoroughness", preferences.thoroughness());
            checkLevel(issues, "preferences.carefulness", preferences.carefulness());
        }
        var constraints = intent.hardConstraints();
        if (constraints == null) issues.add(new IntentIssue("hardConstraints", "missing"));
        else {
            check(issues, "hardConstraints.avoidClosedDoors", constraints.avoidClosedDoors(), options == null
                    || Boolean.valueOf("avoid_closed".equals(options.doors())).equals(constraints.avoidClosedDoors()), "door_policy_conflict");
            check(issues, "hardConstraints.skipLockedDoors", constraints.skipLockedDoors(), true, "unsupported");
        }
        if (!issues.isEmpty()) throw new InvalidIntent(issues);
    }
    private static void checkLevel(List<IntentIssue> issues, String field, String value) {
        check(issues, field, value, value != null && LEVELS.contains(value), "unsupported");
    }
    public static void validateIntentMission(MissionIntent intent, JsonObject mission) {
        if (intent == null) return;
        var issues = new ArrayList<IntentIssue>();
        if (!intent.objective().equals(DisasterMission.text(mission, "objective")))
            issues.add(new IntentIssue("objective", "mission_conflict"));
        if (!"fire_hotspot_inspection".equals(DisasterMission.text(mission, "missionType"))
                || !"indoor_flat".equals(DisasterMission.text(mission, "environment")))
            issues.add(new IntentIssue("target", "mission_conflict"));
        if (!issues.isEmpty()) throw new InvalidIntent(issues);
    }
    public static SimulationOptions validateOptions(SimulationOptions options) {
        if (options == null) return new SimulationOptions(1,"first","photo","open_unlocked",512);
        if (options.version()!=1 || options.searchGoal()==null || !Set.of("first","all").contains(options.searchGoal())
                || options.evidence()==null || !Set.of("photo","observation").contains(options.evidence())
                || options.doors()==null || !Set.of("open_unlocked","avoid_closed").contains(options.doors())
                || !Double.isFinite(options.stepLimit()) || options.stepLimit()!=Math.rint(options.stepLimit())
                || options.stepLimit()<1 || options.stepLimit()>512)
            throw new IllegalArgumentException("Invalid simulation controls.");
        return options;
    }
    private SavedMissionDetails() {}

    public static Input validate(Input input) {
        if (input != null && input.room() == null && input.intent() != null)
            throw new InvalidIntent(List.of(new IntentIssue("room", "missing")));
        if (input == null || input.room() == null) throw new IllegalArgumentException("Select a saved room.");
        var selected = input.room();
        if (selected.id() == null || !UUID.fromString(selected.id()).toString().equals(selected.id()) || selected.revision() < 1)
            throw new IllegalArgumentException("Invalid saved room identity.");
        var layout = validateConfiguration(selected.configuration());
        var options = validateOptions(input.simulationOptions());
        validateIntent(input.intent(), selected, input.simulationOptions());
        if (input.intent() != null && input.simulationOptions() == null && Boolean.TRUE.equals(input.intent().hardConstraints().avoidClosedDoors()))
            options = new SimulationOptions(1, options.searchGoal(), options.evidence(), "avoid_closed", options.stepLimit());
        var baseline = input.baseline();
        if (baseline != null) {
            if (input.intent() == null || baseline.intent() == null || baseline.simulationOptions() == null
                    || baseline.initialMessage() == null || baseline.initialMessage().isBlank() || baseline.initialMessage().length() > 2000)
                throw new IllegalArgumentException("Incomplete single-prompt mission.");
            validateIntent(baseline.intent(), selected, validateOptions(baseline.simulationOptions()));
        }
        if (input.clarificationCount() != null && input.clarificationCount() < 0)
            throw new IllegalArgumentException("Invalid clarification count.");
        return new Input(name(input.name()), new Room(selected.id(), selected.revision(), name(selected.name()), layout),
                options, input.intent(), baseline, input.clarificationCount());
    }
    private static String name(String value) {
        if (value == null || value.isBlank() || value.strip().length() > 80) throw new IllegalArgumentException("Invalid name.");
        return value.strip();
    }
    public static void write(Storage storage, Input input, int revision) {
        var validated = validate(input);
        // StorageEntry values are limited to 2048 characters. Canonical layout
        // chunks stay below that limit even after JSON string escaping.
        clear(storage);
        String configuration = validated.room().configuration();
        int chunks = (configuration.length() + 799) / 800;
        var metadata = new JsonObject();
        metadata.addProperty("name", validated.name());
        metadata.addProperty("roomId", validated.room().id());
        metadata.addProperty("roomRevision", validated.room().revision());
        metadata.addProperty("roomName", validated.room().name());
        metadata.addProperty("configuredRevision", revision);
        if (validated.clarificationCount() != null) metadata.addProperty("clarificationCount", validated.clarificationCount());
        metadata.addProperty("chunks", chunks);
        metadata.add("simulationOptions", new Gson().toJsonTree(validated.simulationOptions()));
        if (validated.intent() != null) metadata.add("intent", new Gson().toJsonTree(validated.intent()));
        if (validated.baseline() != null) {
            // Arbitrary operator text can expand on escaping or split a surrogate pair.
            var encoded = Base64.getEncoder().encodeToString(new Gson().toJson(validated.baseline()).getBytes(StandardCharsets.UTF_8));
            int count = (encoded.length() + 1999) / 2000;
            metadata.addProperty("baselineChunks", count);
            for (int i = 0; i < count; i++)
                storage.put(BASELINE + i, new JsonPrimitive(encoded.substring(i * 2000, Math.min(encoded.length(), (i + 1) * 2000))));
        }
        storage.put(KEY, metadata);
        for (int i = 0; i < chunks; i++) storage.put(CHUNK + i,
                new JsonPrimitive(configuration.substring(i * 800, Math.min(configuration.length(), (i + 1) * 800))));
    }
    public static Saved read(Map<String, JsonElement> storage) {
        if (!storage.containsKey(KEY)) return null;
        var meta = storage.get(KEY).getAsJsonObject();
        var text = new StringBuilder();
        int chunks = integer(meta, "chunks");
        if (chunks < 1 || chunks > 82) throw new IllegalArgumentException("Invalid saved room chunks.");
        for (int i = 0; i < chunks; i++) text.append(storage.get(CHUNK + i).getAsString());
        var input = validate(new Input(string(meta, "name"), new Room(string(meta, "roomId"),
                integer(meta, "roomRevision"), string(meta, "roomName"), text.toString()),
                meta.has("simulationOptions") ? readOptions(meta.getAsJsonObject("simulationOptions")) : null,
                meta.has("intent") ? new Gson().fromJson(meta.get("intent"), MissionIntent.class) : null, readBaseline(storage, meta),
                meta.has("clarificationCount") ? integer(meta, "clarificationCount") : null));
        return new Saved(input.name(), input.room(), integer(meta, "configuredRevision"), input.simulationOptions(), input.intent(),
                input.baseline(), input.clarificationCount());
    }
    private static Baseline readBaseline(Map<String, JsonElement> storage, JsonObject meta) {
        if (!meta.has("baselineChunks")) return null;
        int count = integer(meta, "baselineChunks");
        if (count < 1 || count > 16) throw new IllegalArgumentException("Invalid single-prompt mission chunks.");
        var data = new StringBuilder();
        for (int i = 0; i < count; i++) data.append(storage.get(BASELINE + i).getAsString());
        return new Gson().fromJson(new String(Base64.getDecoder().decode(data.toString()), StandardCharsets.UTF_8), Baseline.class);
    }
    private static SimulationOptions readOptions(JsonObject value) {
        return validateOptions(new SimulationOptions(integer(value,"version"),string(value,"searchGoal"),
                string(value,"evidence"),string(value,"doors"),integer(value,"stepLimit"),
                value.has("startWithDoorTools") && bool(value,"startWithDoorTools")));
    }
    public static void clear(Storage storage) {
        for (String key : storage.toMap().keySet())
            if (key.equals(KEY) || key.startsWith(CHUNK) || key.startsWith(BASELINE)) storage.remove(key);
    }
    public static String validateConfiguration(String text) {
        if (text == null || text.getBytes(StandardCharsets.UTF_8).length > 65536) throw new IllegalArgumentException("Room exceeds 64 KB.");
        try {
            var document = JsonParser.parseString(text).getAsJsonObject();
            if (!string(document, "format").equals("prometheus.room-scenario") || integer(document, "version") != 1)
                throw new IllegalArgumentException("Unsupported room file.");
            var room = document.getAsJsonObject("room");
            String shape = string(room, "shape");
            int width = switch (shape) { case "custom" -> integer(room, "width"); case "square" -> 6; case "rectangle", "l_shaped" -> 8; default -> 0; };
            int height = switch (shape) { case "custom" -> integer(room, "height"); case "square" -> 6; case "rectangle" -> 5; case "l_shaped" -> 8; default -> 0; };
            if (width < 3 || width > 12 || height < 3 || height > 12 || integer(room, "schemaVersion") != 1 || integer(room, "width") != width || integer(room, "height") != height)
                throw new IllegalArgumentException("Invalid room geometry.");
            int revision = integer(room, "revision");
            if (revision < 0 || revision > 1000000) throw new IllegalArgumentException("Invalid layout revision.");
            var result = new JsonObject();
            result.addProperty("schemaVersion", 1); result.addProperty("shape", shape);
            result.addProperty("width", width); result.addProperty("height", height);
            result.addProperty("revision", revision); result.addProperty("smoke", bool(room, "smoke"));
            if (room.has("sightRange")) {
                int range = integer(room, "sightRange");
                if (range < 1 || range > 16) throw new IllegalArgumentException("Invalid sight range.");
                result.addProperty("sightRange", range);
            }
            if (room.has("smokeAfter")) {
                int action = integer(room, "smokeAfter");
                if (bool(room, "smoke") || action < 1 || action > 512)
                    throw new IllegalArgumentException("Schedule smoke after action 1–512 in an initially clear room.");
                result.addProperty("smokeAfter", action);
            }
            var robot = room.getAsJsonObject("robot");
            int rx = integer(robot, "x"), ry = integer(robot, "y"), heading = integer(robot, "heading");
            if (!inside(shape, width, height, rx, ry) || heading < 0 || heading > 3) throw new IllegalArgumentException("Invalid robot pose.");
            var pose = new JsonObject(); pose.addProperty("x", rx); pose.addProperty("y", ry); pose.addProperty("heading", heading);
            result.add("robot", pose);
            var objects = room.getAsJsonArray("objects");
            if (objects.size() > 5 * width * height) throw new IllegalArgumentException("Too many objects.");
            var ids = new HashSet<String>(); var slots = new HashSet<String>(); slots.add(rx + "," + ry);
            var walls = new HashSet<String>();
            var edges = new HashSet<String>();
            var scheduledFurniture = new HashSet<String>();
            var clean = new JsonArray();
            for (var element : objects) {
                var object = element.getAsJsonObject();
                String type = string(object, "type"), id = string(object, "id");
                int x = integer(object, "x"), y = integer(object, "y");
                if ((!TARGETS.contains(type) && !Set.of("fire_picture", "wall", "random_obstacle").contains(type))
                        || type.equals("printed_fire_indicator") || !inside(shape, width, height, x, y)
                        || (!type.equals("window") && !slots.add(x + "," + y))
                        || !id.matches("object-[1-9][0-9]{0,6}") || Integer.parseInt(id.substring(7)) > revision || !ids.add(id))
                    throw new IllegalArgumentException("Invalid room object.");
                if (type.equals("wall")) walls.add(x + "," + y);
                var item = new JsonObject(); item.addProperty("id", id); item.addProperty("type", type);
                if (type.equals("chair") || type.equals("table")) scheduledFurniture.add(id);
                item.addProperty("x", x); item.addProperty("y", y);
                if (type.equals("random_obstacle")) {
                    var allowedOutcomes = Set.of("empty", "chair", "table", "bin", "cabinet");
                    var outcomes = object.getAsJsonArray("outcomes");
                    if (outcomes.size() < 2 || outcomes.size() > allowedOutcomes.size())
                        throw new IllegalArgumentException("Invalid random obstacle outcomes.");
                    var seen = new HashSet<String>();
                    var normalized = new JsonArray();
                    for (var outcome : outcomes) {
                        if (!outcome.isJsonPrimitive() || !outcome.getAsJsonPrimitive().isString()
                                || !allowedOutcomes.contains(outcome.getAsString()) || !seen.add(outcome.getAsString()))
                            throw new IllegalArgumentException("Invalid random obstacle outcome.");
                        normalized.add(outcome.getAsString());
                    }
                    item.add("outcomes", normalized);
                }
                if (type.equals("door")) {
                    item.addProperty("locked", bool(object,"locked"));
                    item.addProperty("open", bool(object,"open"));
                    if (object.has("opensToward")) {
                        String direction = string(object, "opensToward");
                        if (!Set.of("north", "east", "south", "west").contains(direction))
                            throw new IllegalArgumentException("Invalid door swing direction.");
                        item.addProperty("opensToward", direction);
                    }
                    if (object.has("randomizeOnStart")) item.addProperty("randomizeOnStart", bool(object,"randomizeOnStart"));
                    if (object.has("toolsCanOpen")) item.addProperty("toolsCanOpen", bool(object,"toolsCanOpen"));
                }
                clean.add(item);
            }
            for (int index = 0; index < objects.size(); index++) {
                var object = objects.get(index).getAsJsonObject();
                // Resolve faces after collecting all interior walls, independent of file order.
                if (string(object, "type").equals("window")) {
                    int x = integer(object, "x"), y = integer(object, "y");
                    int[] xs = {x, x+1, x, x-1}, ys = {y-1, y, y+1, y};
                    int side = 0;
                    if (object.has("side")) side = SIDES.indexOf(string(object, "side"));
                    else while (side < 4 && inside(shape, width, height, xs[side], ys[side])) side++;
                    if (side < 0 || side > 3 || walls.contains(x + "," + y)
                            || (inside(shape, width, height, xs[side], ys[side]) && !walls.contains(xs[side] + "," + ys[side]))
                            || !edges.add(x + "," + y + "," + side))
                        throw new IllegalArgumentException("Window needs a free wall face.");
                    clean.get(index).getAsJsonObject().addProperty("side", SIDES.get(side));
                }
                if (!object.has("candidatePositions")) continue;
                var candidates = object.getAsJsonArray("candidatePositions");
                if (!VARIABLE_TYPES.contains(string(object, "type")) || candidates.size() < 2 || candidates.size() > width * height)
                    throw new IllegalArgumentException("Invalid candidate positions.");
                var anchor = integer(object, "x") + "," + integer(object, "y");
                var seen = new HashSet<String>();
                var positions = new JsonArray();
                for (var candidate : candidates) {
                    var position = candidate.getAsJsonObject();
                    int x = integer(position, "x"), y = integer(position, "y");
                    var slot = x + "," + y;
                    if (!inside(shape, width, height, x, y) || !seen.add(slot) || (!slot.equals(anchor) && !slots.add(slot)))
                        throw new IllegalArgumentException("Invalid or occupied candidate position.");
                    var normalizedPosition = new JsonObject();
                    normalizedPosition.addProperty("x", x);
                    normalizedPosition.addProperty("y", y);
                    positions.add(normalizedPosition);
                }
                if (!seen.contains(anchor)) throw new IllegalArgumentException("Candidate positions must include the original slot.");
                clean.get(index).getAsJsonObject().add("candidatePositions", positions);
            }
            result.add("objects", clean);
            if (room.has("obstacleMoves")) {
                var moves = validateObstacleMoves(room.getAsJsonArray("obstacleMoves"), scheduledFurniture, shape, width, height);
                if (!moves.isEmpty()) result.add("obstacleMoves", moves);
            }
            var normalized = new JsonObject(); normalized.addProperty("format", "prometheus.room-scenario");
            normalized.addProperty("version", 1); normalized.add("room", result);
            return normalized.toString();
        } catch (RuntimeException invalid) { throw new IllegalArgumentException("Invalid room configuration.", invalid); }
    }
    private static JsonArray validateObstacleMoves(JsonArray moves, Set<String> furniture, String shape, int width, int height) {
        if (moves.size() > 32) throw new IllegalArgumentException("Too many scheduled obstacle moves.");
        var seen = new HashSet<String>();
        var normalized = new JsonArray();
        for (var entry : moves) {
            var move = entry.getAsJsonObject();
            String objectId = string(move, "objectId");
            int action = integer(move, "action"), x = integer(move, "x"), y = integer(move, "y");
            if (!furniture.contains(objectId) || action < 1 || action > 512 || !inside(shape, width, height, x, y)
                    || !seen.add(action + ":" + objectId)) {
                throw new IllegalArgumentException("Invalid scheduled obstacle move.");
            }
            var item = new JsonObject();
            item.addProperty("action", action);
            item.addProperty("objectId", objectId);
            item.addProperty("x", x);
            item.addProperty("y", y);
            normalized.add(item);
        }
        return normalized;
    }
    private static boolean inside(String shape, int width, int height, int x, int y) {
        return x >= 0 && y >= 0 && x < width && y < height && !(shape.equals("l_shaped") && x >= 4 && y >= 4);
    }
    private static String string(JsonObject object, String key) {
        var value = object.getAsJsonPrimitive(key);
        if (value == null || !value.isString()) throw new IllegalArgumentException("Expected string.");
        return value.getAsString();
    }
    private static int integer(JsonObject object, String key) {
        var value = object.getAsJsonPrimitive(key);
        if (value == null || !value.isNumber()) throw new IllegalArgumentException("Expected integer.");
        return value.getAsBigDecimal().intValueExact();
    }
    private static boolean bool(JsonObject object, String key) {
        var value = object.getAsJsonPrimitive(key);
        if (value == null || !value.isBoolean()) throw new IllegalArgumentException("Expected boolean.");
        return value.getAsBoolean();
    }
}
