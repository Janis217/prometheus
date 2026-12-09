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
        assertEquals("balanced", defaults.get("speed").getAsString());
        assertEquals("true", defaults.get("skipLockedDoors").getAsString());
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
        assertEquals("true", patch.get("skipLockedDoors").getAsString());
    }
}
