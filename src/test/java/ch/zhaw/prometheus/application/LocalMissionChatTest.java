package ch.zhaw.prometheus.application;

import java.util.Map;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class LocalMissionChatTest {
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
}
