package ch.zhaw.prometheus.application;

import java.util.LinkedHashMap;
import java.util.Map;
import ch.zhaw.prometheus.model.disaster.SavedMissionDetails;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

class MissionChatDraftTest {
    @Test void doorToolChoiceSurvivesReviewAndDoesNotOverrideExplicitRestrictions() {
        var room = new SavedMissionDetails.Room("room", 1, "Training", "{}");
        var options = new SavedMissionDetails.SimulationOptions(1, "first", "photo", "open_unlocked", 512, true);
        var selection = new SavedMissionDetails.Input("Training", room, options);
        var draft = new LinkedHashMap<>(Map.of("target", "printed_fire_indicator"));
        MissionChatService.normalizeDraft(draft);
        var review = MissionChatFeedback.evaluate(draft, selection).review();
        assertEquals(true, review.simulationOptions().startWithDoorTools());
        assertFalse(review.intent().hardConstraints().skipLockedDoors());
        draft.put("startWithDoorTools", "false");
        draft.put("skipLockedDoors", "true");
        review = MissionChatFeedback.evaluate(draft, selection).review();
        assertFalse(review.simulationOptions().startWithDoorTools());
        assertEquals(true, review.intent().hardConstraints().skipLockedDoors());
        draft.put("startWithDoorTools", "ambiguous");
        assertEquals("clarify", MissionChatFeedback.evaluate(draft, selection).status());
    }

    @Test void repairsTheObservedDraftWithoutTurningAPathPreferenceIntoABan() {
        var draft = new LinkedHashMap<>(Map.of("target", "printed_fire_indicator", "doors", "avoid_locked"));
        MissionChatService.normalizeDraft(draft);
        assertEquals("Find printed fire indicator", draft.get("objective"));
        assertEquals("false", draft.get("skipLockedDoors"));
        assertFalse(draft.containsKey("doors"));
    }

    @Test void wholeRoomCoverageSurvivesObjectiveRestatementAndAcceptsExplicitChanges() {
        var draft = new LinkedHashMap<>(Map.of("searchGoal", "first"));
        MissionChatService.applyExplicitCoverage(draft, Map.of(), "search thoroughly and all of the room. try a path without locked doors first.");
        assertEquals("all", draft.get("searchGoal"));
        for (var message : new String[]{"search for the fire image", "search for a fire"}) {
            draft.put("searchGoal", "first");
            MissionChatService.applyExplicitCoverage(draft, Map.of("searchGoal", "all"), message);
            assertEquals("all", draft.get("searchGoal"));
        }
        MissionChatService.applyExplicitCoverage(draft, Map.of("searchGoal", "all"), "Stop after the first indicator.");
        assertEquals("first", draft.get("searchGoal"));
    }
}
