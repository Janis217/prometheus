package ch.zhaw.prometheus.application;

import java.util.Map;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class LocalMissionChatTest {
    @Test void checksSurroundingsWithoutTurningNearbyObjectsIntoTargets() {
        var request = LocalMissionChat.extract("Search for all printed fire indicators and report what’s around them "
                + "and whether windows are within 2 tiles and return to the start.", Map.of());
        assertTrue(request.get("unsupportedAction").isJsonNull(), request::toString);
        assertEquals("printed_fire_indicator", request.get("target").getAsString());
        assertEquals("all", request.get("searchGoal").getAsString());
        assertEquals("window", request.get("nearbyTypes").getAsString());
        assertEquals("2", request.get("nearbyRadius").getAsString());
        var other = LocalMissionChat.extract("Photograph every first aid kit and check for doors and extinguishers within three tiles.", Map.of());
        assertEquals("photo", other.get("evidence").getAsString());
        assertEquals("first_aid_kit", other.get("target").getAsString());
        assertEquals("door,extinguisher", other.get("nearbyTypes").getAsString());
        assertEquals("3", other.get("nearbyRadius").getAsString());
        assertTrue(LocalMissionChat.extract("Find every alarm and open nearby windows.", Map.of())
                .get("unsupportedAction").isJsonPrimitive());
    }

    @Test void reportsCanBeGeneralOrFocusedAndDifferentRadiiNeedClarification() {
        var general = LocalMissionChat.extract("Find every alarm. Describe the surroundings.", Map.of());
        assertEquals("2", general.get("nearbyRadius").getAsString());
        assertFalse(general.has("nearbyTypes"));
        var specific = LocalMissionChat.extract("Check for nearby chairs. Also count doors within 4 tiles.", Map.of());
        assertEquals("chair,door", specific.get("nearbyTypes").getAsString());
        assertEquals("4", specific.get("nearbyRadius").getAsString());
        var conflict = LocalMissionChat.extract("Count windows within 3 tiles and check for doors within 4 tiles.", Map.of());
        assertEquals("conflict", conflict.get("nearbyRadius").getAsString());
    }

    @Test void smokeResponsesCanBeComparedOfflineAndContradictionsRequireClarification() {
        String base = "Find the fire pictures. Search for all reachable indicators. Take a photo. ";
        var stop = LocalMissionChat.extract(base + "Stop if smoke appears.", Map.of());
        var proceed = LocalMissionChat.extract(base + "Continue even in smoke.", Map.of());
        assertEquals("true", stop.remove("stopOnSmoke").getAsString());
        assertEquals("false", proceed.remove("stopOnSmoke").getAsString());
        assertEquals(stop, proceed);
        assertEquals("all", stop.get("searchGoal").getAsString());
        assertTrue(stop.get("unsupportedAction").isJsonNull());
        var conflict = LocalMissionChat.extract(base + "Stop in smoke. Continue in smoke.", Map.of());
        assertEquals("conflict", conflict.get("stopOnSmoke").getAsString());
    }
    @Test void recognizesReportedWordingAndDefaultsPreserveExplicitPreferences() {
        var patch = LocalMissionChat.extract(
                "Search the room for a picture of a fire. be exact and thorough in youre search.", Map.of());
        assertEquals("printed_fire_indicator", patch.get("target").getAsString());
        assertEquals("high", patch.get("thoroughness").getAsString());
        assertEquals("high", patch.get("carefulness").getAsString());
        var defaults = LocalMissionChat.extract("Use defaults.",
                Map.of("thoroughness", "high", "carefulness", "high"));
        assertFalse(defaults.has("thoroughness"));
        assertFalse(defaults.has("carefulness"));
        assertEquals("high", defaults.get("speed").getAsString());
        assertEquals("false", defaults.get("skipLockedDoors").getAsString());
    }

    @Test void startingEquipmentIsIndependentOfPermissionAndDoorRestrictions() {
        var request = LocalMissionChat.extract("Find the fire image and bring the door tools with you.", Map.of());
        assertEquals("true", request.get("startWithDoorTools").getAsString());
        assertEquals("printed_fire_indicator", request.get("target").getAsString());
        var changed = LocalMissionChat.extract("Fetch door tools only if needed.", Map.of("startWithDoorTools","true"));
        assertEquals("false", changed.get("startWithDoorTools").getAsString());
        var restricted = LocalMissionChat.extract("Start with door tools. Skip locked doors.", Map.of());
        assertEquals("true", restricted.get("skipLockedDoors").getAsString());
        assertFalse(LocalMissionChat.extract("Allow tools for locked doors.", Map.of()).has("startWithDoorTools"));
    }

    @Test void returnToEntryIsPartOfTheSearchAndDoesNotMaskOtherActions() {
        var search = LocalMissionChat.extract("Find the fire image and then return to the starting location.", Map.of());
        assertEquals("printed_fire_indicator", search.get("target").getAsString());
        assertTrue(search.get("unsupportedAction").isJsonNull());
        assertTrue(LocalMissionChat.extract("Return to your starting position.", Map.of("searchGoal", "all")).isEmpty());
        assertTrue(LocalMissionChat.extract("Find the fire picture. Return to the entrance and open a window.", Map.of())
                .get("unsupportedAction").isJsonPrimitive());
    }

    @Test void surfacesUnsupportedClausesAlongsideSupportedSearch() {
        var mixed = LocalMissionChat.extract("Find the fire picture. Put out the fire.", Map.of());
        assertTrue(mixed.has("target"));
        assertFalse(mixed.get("unsupportedAction").isJsonNull());
        var corrected = LocalMissionChat.extract("Find the printed fire indicator and report what you observe.", Map.of());
        assertEquals("observation", corrected.get("evidence").getAsString());
        assertTrue(corrected.get("unsupportedAction").isJsonNull());
    }

    @Test void delegationAndAllCoveragePreserveEarlierAnswersAndClearThePreviousUnrecognizedTurn() {
        var patch = LocalMissionChat.extract("descide on your own. but everything must be searched at the end",
                Map.of("objective", "Find printed fire indicator", "speed", "balanced", "thoroughness", "high",
                        "carefulness", "high", "unsupportedAction", "unrecognized local command"));
        assertEquals("all", patch.get("searchGoal").getAsString());
        assertFalse(patch.has("objective"));
        assertFalse(patch.has("speed"));
        assertFalse(patch.has("thoroughness"));
        assertTrue(patch.get("unsupportedAction").isJsonNull());
        assertEquals("false", patch.get("skipLockedDoors").getAsString());
    }

    @Test void equipmentSearchRecognizesListsAndIndependentRules() {
        var request = LocalMissionChat.extract(
                "Photograph all exit signs and first aid kits. Avoid closed doors. Stop if smoke appears.", Map.of());
        assertTrue(request.get("unsupportedAction").isJsonNull());
        assertEquals("exit_sign,first_aid_kit", request.get("target").getAsString());
        assertEquals("all", request.get("searchGoal").getAsString());
        assertEquals("photo", request.get("evidence").getAsString());
        assertEquals("true", request.get("avoidClosedDoors").getAsString());
        assertEquals("true", request.get("stopOnSmoke").getAsString());
        assertEquals("printed_fire_indicator", LocalMissionChat.extract(
                "Find printed pictures of a fire.", Map.of()).get("target").getAsString());
        var more = LocalMissionChat.extract("Also find fire extinguishers, debris, and fire alarms.",
                Map.of("target", "exit_sign,first_aid_kit"));
        assertEquals("exit_sign,first_aid_kit,extinguisher,debris,alarm", more.get("target").getAsString());
        var first = LocalMissionChat.extract("Observe the first window. Use high thoroughness. Stop after 80 steps.", Map.of());
        assertEquals("window", first.get("target").getAsString());
        assertEquals("first", first.get("searchGoal").getAsString());
        assertEquals("observation", first.get("evidence").getAsString());
        assertEquals("80", first.get("stepLimit").getAsString());
        assertEquals("high", first.get("thoroughness").getAsString());
        assertFalse(LocalMissionChat.extract("Find every alarm and disable it.", Map.of()).get("unsupportedAction").isJsonNull());
    }
}
