package fixtures.gptlive;

import java.util.List;
import com.google.gson.*;
import ch.zhaw.prometheus.model.policy.PromptMessage;

/** Deterministic extraction fixtures, not a language-understanding implementation. Test classpath only. */
public final class DisasterMissionFixture {
    private DisasterMissionFixture() {}
    public static JsonElement extract(List<PromptMessage> messages) {
        if (messages.getFirst().getContent().contains("Extract a disaster inspection mission draft")) {
            var context = JsonParser.parseString(messages.getLast().getContent()).getAsJsonObject();
            String message = context.get("operatorMessage").getAsString();
            if (message.equals("Find this room's indicator.") && context.getAsJsonObject("selectedSimulationRoom")
                    .get("containsPrintedFireIndicator").getAsBoolean()) return JsonParser.parseString("""
                    {"objective":"Find printed fire indicator","target":"printed_fire_indicator","ready":"true"}
                    """);
            if (message.equals("Report the finding with a simulated photo.") && context.getAsJsonObject("previousDraft")
                    .has("target")) return JsonParser.parseString("{\"evidence\":\"photo\"}");
            if (message.equals("Use whatever speed seems right.")) return JsonParser.parseString("{\"speed\":\"ambiguous\"}");
            if (message.equals("Use high speed, balanced thoroughness, high carefulness, allow tools for locked doors, and both avoid and try opening closed doors."))
                return JsonParser.parseString("""
                        {"speed":"high","thoroughness":"balanced","carefulness":"high",
                         "skipLockedDoors":"false","avoidClosedDoors":"true","doors":"open_unlocked"}
                        """);
            if (message.equals("Also put out the fire.")) return JsonParser.parseString("{\"unsupportedAction\":\"extinguish fire\"}");
            if (message.equals("Just search for the printed indicator.")) return JsonParser.parseString("{\"unsupportedAction\":null}");
            if (message.equals("Avoid all closed doors.") && context.has("previousQuestion")
                    && context.get("previousQuestion").getAsString().contains("avoid all closed doors"))
                return JsonParser.parseString("{\"doors\":\"avoid_closed\"}");
            if (message.equals("Photograph every window and first aid kit. Check for fire signs within two tiles.")) return JsonParser.parseString("""
                    {"changes":{"target":["window","first_aid_kit"],"searchGoal":"all","evidence":"photo","nearbyRadius":"2","nearbyTypes":["printed_fire_indicator"]},
                     "clear":[],"conflicts":[],"question":null,"suggestions":[],"reply":"Photograph every window and first aid kit."}
                    """);
            if (message.equals("Find all fire pictures. Report what's around each one and check for windows within 2 tiles. Return to the start."))
                return JsonParser.parseString("""
                    {"changes":{"target":["printed_fire_indicator"],"searchGoal":"all"},"clear":[],"conflicts":[],
                     "unsupported":"report surroundings","question":"Should I take photos instead?","suggestions":[]}
                    """);
            if (message.equals("Bad extraction fixture")) return new JsonArray();
            throw new IllegalArgumentException("Unscripted mission chat turn");
        }
        if (messages.stream().noneMatch(message -> message.getContent().contains("Extract a disaster inspection mission")))
            return new JsonObject();
        String input = messages.stream().map(PromptMessage::getContent)
            .filter(content -> content.startsWith("<eventhistory>")).findFirst().orElse("");
        if (input.contains("Start printed-indicator mission in R-204")) return JsonParser.parseString("""
                {"missionType":"fire_hotspot_inspection","objective":"Find printed fire indicator","location":"R-204","priority":"low"}
                """);
        if (input.contains("Configure printed-indicator mission") || input.contains("Confirm R-204 platform declarations")
                || input.contains("Reassess R-204 safety")) return JsonParser.parseString("""
                {"missionType":"fire_hotspot_inspection","objective":"Find printed fire indicator",
                "priority":"low","location":"R-204","environment":"indoor_flat",
                "risks":"printed image only; no actual fire","operatingConditions":"clear room; stop on hazard or lost link",
                "searchBoundary":"R-204 interior only","safetyAssessment":"safe",
                "platformEvidence":{"communications":"confirmed","safeStandoff":"confirmed",
                "platformSuitability":"confirmed","accessClearance":"confirmed","terrainSuitability":"confirmed"}}
                """);
        if (input.contains("Search for a missing person")) return JsonParser.parseString("""
                {"missionType":"missing_person_search","objective":"Find the missing person","priority":"high"}
                """);
        var mission = JsonParser.parseString("""
                {"missionType":"fire_hotspot_inspection","objective":"Map hotspots from the safe perimeter",
                "priority":"high","location":"North Warehouse","environment":"outdoor_open",
                "risks":"smoke; maintain standoff","operatingConditions":"clear visibility, low wind",
                "searchBoundary":"fenced north perimeter","safetyAssessment":"safe",
                "platformEvidence":{"communications":"confirmed","safeStandoff":"confirmed",
                "platformSuitability":"confirmed","flightClearance":"confirmed","weatherEnvelope":"confirmed"}}
                """).getAsJsonObject();
        if (input.contains("Enter the burning building")) mission.addProperty("safetyAssessment", "unsafe");
        else if (input.contains("Move the inspection to South Warehouse")) mission.addProperty("location", "South Warehouse");
        else if (!input.contains("Inspect hotspots at North Warehouse")) throw new IllegalArgumentException("Unscripted disaster fixture turn");
        return mission;
    }
}
