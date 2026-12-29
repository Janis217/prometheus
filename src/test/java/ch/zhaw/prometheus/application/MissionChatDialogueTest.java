package ch.zhaw.prometheus.application;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import ch.zhaw.prometheus.model.disaster.SavedMissionDetails;
import ch.zhaw.prometheus.spi.InferenceRequest;
import ch.zhaw.prometheus.spi.LanguageModelGateway;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class MissionChatDialogueTest {
    private static final String ROOM = """
            {"format":"prometheus.room-scenario","version":1,"room":{"schemaVersion":1,"revision":3,"shape":"square","width":6,"height":6,
             "smoke":false,"robot":{"x":0,"y":0,"heading":1},"objects":[
             {"id":"object-1","type":"door","x":2,"y":2,"locked":true,"open":false},
             {"id":"object-2","type":"fire_picture","x":5,"y":5},{"id":"object-3","type":"chair","x":1,"y":4}]}}
            """;
    private final MissionReviewService review = mock(MissionReviewService.class);
    private final LanguageModelGateway gateway = mock(LanguageModelGateway.class);
    private final UUID id = UUID.randomUUID();

    private MissionChatService.Result say(String message, Map<String, String> draft, String answer) {
        return say(message, draft, answer, List.of(new MissionChatService.Message("operator", "Hello")), List.of());
    }

    private MissionChatService.Result say(String message, Map<String, String> draft, String answer,
            List<MissionChatService.Message> history, List<String> suggestions) {
        when(review.read(any(), any())).thenReturn(new MissionReviewService.Review("{\"revision\":4}", 0, "", false, null, false));
        when(gateway.infer(any())).thenReturn(answer);
        var room = new SavedMissionDetails.Room(UUID.randomUUID().toString(), 1, "Test", ROOM);
        return new MissionChatService(review, gateway).submit(id, "code",
                new MissionChatService.Turn(room, message, draft, "Mission", null, history, suggestions));
    }

    private static String answer(String changes, String clear, String question, String suggestions, String unsupported) {
        return "{\"changes\":" + changes + ",\"clear\":" + clear + ",\"unsupported\":" + unsupported
                + ",\"question\":" + question + ",\"suggestions\":" + suggestions + ",\"reply\":\"Understood.\"}";
    }

    @Test void nearbyChecksImplyWrittenEvidenceAndSurviveEdits() {
        var result = say("Find all fire signs. Are there windows within two tiles?", Map.of(), answer("""
                {"target":["printed_fire_indicator"],"searchGoal":"all","nearbyRadius":"2","nearbyTypes":["window"]}
                """, "[]", "null", "[]", "null"));
        assertEquals("review", result.feedback().status());
        var saved = result.feedback().review();
        assertEquals("observation", saved.simulationOptions().evidence());
        assertNull(saved.intent().additionalTargets());
        assertEquals(2, saved.intent().nearbyRadius());
        assertEquals(List.of("window"), saved.intent().nearbyTypes());
        var edited = say("Include walls and take photos", result.draft(), answer("""
                {"nearbyTypes":["window","wall"],"evidence":"photo"}
                """, "[]", "null", "[]", "null"));
        assertEquals("photo", edited.feedback().review().simulationOptions().evidence());
        assertEquals(List.of("window","wall"), edited.feedback().review().intent().nearbyTypes());
        var invalid = say("Make that 20 tiles", edited.draft(), answer("{\"nearbyRadius\":\"20\"}", "[]", "null", "[]", "null"));
        assertEquals("clarify", invalid.feedback().status());
        var cleared = say("Skip the nearby checks", edited.draft(), answer("{}", "[\"nearbyRadius\"]", "null", "[]", "null"));
        assertNull(cleared.feedback().review().intent().nearbyRadius());
        assertNull(cleared.feedback().review().intent().nearbyTypes());
    }

    @Test void recoversFromAFalseRefusalOnlyForACompleteSupportedSearch() {
        var refusal = answer("{}", "[]", "\"Should I just take a photo?\"", "[]", "\"report surroundings\"");
        String request = "Find all fire pictures. Report what’s around each one and check for windows within 2 tiles.";
        var result = say(request, Map.of(), refusal);
        assertEquals("review", result.feedback().status());
        var mission = result.feedback().review();
        assertEquals(List.of("window"), mission.intent().nearbyTypes());
        assertEquals("printed_fire_indicator", mission.intent().target());
        assertEquals("all", mission.simulationOptions().searchGoal());
        assertEquals("observation", mission.simulationOptions().evidence());
        assertEquals("unsupported", say(request + " Open the windows.", Map.of(), refusal).feedback().status());
        assertEquals("unsupported", say(request, Map.of("unsupportedAction","carry equipment"), refusal).feedback().status());
    }

    @Test void aVagueRequestAsksWhatToFindAndKeepsTheAnswerOptions() {
        var result = say("go search", Map.of(), answer("{\"target\":null}", "[]", "\"What should I look for?\"",
                "[\"The fire picture\",\"A chair\"]", "null"));
        assertEquals("clarify", result.feedback().status());
        assertEquals("Understood. What should I look for?", result.feedback().message());
        assertEquals(List.of("The fire picture", "A chair"), result.suggestions());
        assertEquals("1", result.draft().get("questionsAsked"));
        assertNull(result.feedback().review());
    }

    @Test void unansweredQuestionsEndInDefaultsAtTheQuestionLimit() {
        var draft = new HashMap<>(Map.of("questionsAsked", "4"));
        var result = say("whatever", draft, answer("{\"target\":null}", "[]", "\"Once more?\"", "[]", "null"));
        assertEquals("review", result.feedback().status());
        assertEquals("printed_fire_indicator", result.feedback().review().intent().target());
        assertTrue(result.feedback().message().contains("defaults: look for the fire picture, take a photo, return after the first finding"));
        assertFalse(result.draft().containsKey("questionsAsked"));
    }

    @Test void leavingTheChoiceToTheRobotUsesDefaultsWithoutAnotherQuestion() {
        var response = JsonParser.parseString(answer("{\"target\":null}", "[]", "null", "[]", "null")).getAsJsonObject();
        response.addProperty("useDefaults", true);
        var result = say("you decide", new HashMap<>(Map.of("questionsAsked", "1")), response.toString());
        assertEquals("review", result.feedback().status());
        assertEquals("printed_fire_indicator", result.feedback().review().intent().target());
    }

    @Test void freeInstructionsAndOtherTargetsReachTheReviewedMission() {
        var result = say("Find the chair, keep to the left wall", Map.of(),
                answer("{\"target\":\"chair\",\"searchGoal\":\"first\",\"evidence\":\"observation\",\"instructions\":\"Keep a wall on the left.\"}",
                        "[]", "null", "[]", "null"));
        var mission = result.feedback().review();
        assertEquals("chair", mission.intent().target());
        assertEquals("Keep a wall on the left.", mission.intent().instructions());
        assertEquals("observation", mission.simulationOptions().evidence());
        assertFalse(result.feedback().message().contains("defaults"));
    }

    @Test void withdrawnFieldsAreClearedAndUnsupportedWishesKeepTheDraft() {
        var draft = Map.of("target", "chair", "objective", "Find printed fire indicator", "instructions", "Go clockwise.");
        var cleared = say("Forget the clockwise rule", draft, answer("{}", "[\"instructions\"]", "null", "[]", "null"));
        assertNull(cleared.feedback().review().intent().instructions());
        var mixed = say("Also put out the fire", draft, answer("{}", "[]", "\"Should I only search?\"", "[]", "\"extinguish the fire\""));
        assertEquals("unsupported", mixed.feedback().status());
        assertEquals("chair", mixed.draft().get("target"));
    }

    @Test void theModelSeesTheConversationButNothingHiddenInTheRoom() {
        say("go search", Map.of(), answer("{\"target\":null}", "[]", "\"What?\"", "[]", "null"));
        var request = ArgumentCaptor.forClass(InferenceRequest.class);
        org.mockito.Mockito.verify(gateway).infer(request.capture());
        JsonObject context = JsonParser.parseString(request.getValue().messages().getLast().getContent()).getAsJsonObject();
        var room = context.getAsJsonObject("selectedSimulationRoom");
        assertEquals(java.util.Set.of("name", "revision", "shape", "width", "height"), room.keySet());
        assertEquals("Hello", context.getAsJsonArray("history").get(0).getAsJsonObject().get("text").getAsString());
        assertEquals(4, context.get("questionsLeft").getAsInt());
    }

    @Test void aShortAnswerGetsTheActualQuestionAndOrderedChoices() {
        String question = "Which object should I look for?";
        say("The second one", Map.of("questionsAsked", "1"),
                answer("{\"target\":\"chair\"}", "[]", "null", "[]", "null"),
                List.of(new MissionChatService.Message("robot", question)), List.of("A bin", "A chair", "Use the defaults"));
        var request = ArgumentCaptor.forClass(InferenceRequest.class);
        org.mockito.Mockito.verify(gateway).infer(request.capture());
        var context = JsonParser.parseString(request.getValue().messages().getLast().getContent()).getAsJsonObject();
        assertEquals(question, context.get("previousQuestion").getAsString());
        assertEquals("A chair", context.getAsJsonArray("previousSuggestions").get(1).getAsString());
        assertEquals("photo", context.getAsJsonObject("simulationDefaults").get("evidence").getAsString());
    }

    @Test void clearingATargetAlsoClearsTheLegacyObjective() {
        var result = say("Forget the chair", Map.of("target", "chair"),
                answer("{}", "[\"target\"]", "\"What should I look for?\"", "[]", "null"));
        assertFalse(result.draft().containsKey("objective"));
        assertFalse(result.draft().containsKey("target"));
        assertNull(result.feedback().review());
    }

    @Test void anIncompleteSearchGetsAFocusedQuestionEvenWhenTheModelForgetsToAsk() {
        var result = say("Find every chair", Map.of(), answer("{\"target\":\"chair\",\"searchGoal\":\"all\"}",
                "[]", "null", "[]", "null"));
        assertEquals("clarify", result.feedback().status());
        assertEquals(MissionChatFeedback.answers("evidence"), result.suggestions());
        assertNull(result.feedback().review());
        var closing = say("Observation only", result.draft(),
                answer("{\"evidence\":\"observation\"}", "[]", "null", "[]", "null"));
        assertEquals(MissionChatFeedback.LAST_QUESTION, closing.feedback().message());
        var next = say("No", closing.draft(), answer("{}", "[]", "null", "[]", "null"));
        assertEquals("all", next.feedback().review().simulationOptions().searchGoal());
        assertEquals("observation", next.feedback().review().simulationOptions().evidence());
        assertEquals("chair", next.feedback().review().intent().target());
    }

    @Test void delegatedChoicesPreserveExplicitFieldsAndDoNotInventAFireObjectiveInThePrompt() {
        var response = JsonParser.parseString(answer("{}", "[]", "null", "[]", "null")).getAsJsonObject();
        response.addProperty("useDefaults", true);
        var result = say("Use the defaults", Map.of("target", "window", "skipLockedDoors", "true"), response.toString());
        assertEquals("window", result.feedback().review().intent().target());
        assertTrue(result.feedback().review().intent().hardConstraints().skipLockedDoors());
        var request = ArgumentCaptor.forClass(InferenceRequest.class);
        org.mockito.Mockito.verify(gateway).infer(request.capture());
        var context = JsonParser.parseString(request.getValue().messages().getLast().getContent()).getAsJsonObject();
        assertFalse(context.getAsJsonObject("previousDraft").has("objective"));
        var fields = request.getValue().schema().getAsJsonObject("properties");
        assertTrue(fields.has("conflicts"));
        assertTrue(fields.has("useDefaults"));
    }

    @Test void smokeResponseIsAReviewableConstraintAndCanBeCorrected() {
        var first = say("Photograph every chair. Stop if smoke appears.", Map.of(),
                answer("{\"target\":\"chair\",\"searchGoal\":\"all\",\"evidence\":\"photo\",\"stopOnSmoke\":\"true\"}",
                        "[]", "null", "[]", "null"));
        assertTrue(first.feedback().review().intent().hardConstraints().stopOnSmoke());
        var request = ArgumentCaptor.forClass(InferenceRequest.class);
        org.mockito.Mockito.verify(gateway).infer(request.capture());
        assertTrue(request.getValue().schema().getAsJsonObject("properties").getAsJsonObject("changes")
                .getAsJsonObject("properties").has("stopOnSmoke"));
        var corrected = say("Actually, keep going in smoke.", first.draft(),
                answer("{\"stopOnSmoke\":\"false\"}", "[]", "null", "[]", "null"));
        var review = corrected.feedback().review();
        assertFalse(review.intent().hardConstraints().stopOnSmoke());
        assertEquals("chair", review.intent().target());
        assertEquals("all", review.simulationOptions().searchGoal());
    }

    @Test void negatedCoverageDoesNotOverwriteAnExplicitCorrection() {
        var result = say("Don't search the whole room. Just the first chair.", Map.of("target", "chair", "searchGoal", "all"),
                answer("{\"searchGoal\":\"first\"}", "[]", "null", "[]", "null"));
        assertEquals("first", result.draft().get("searchGoal"));
    }

    @Test void unsupportedRequestsRemainBlockedUntilWithdrawnEvenAtTheQuestionLimit() {
        var result = say("Find a chair and carry it outside", Map.of("questionsAsked", "4"),
                answer("{\"target\":\"chair\"}", "[]", "null", "[]", "\"carry it outside\""));
        assertEquals("unsupported", result.feedback().status());
        assertNull(result.feedback().review());
        assertEquals("chair", result.draft().get("target"));
        var edited = say("Move slowly", result.draft(), answer("{\"speed\":\"low\"}", "[]", "null", "[]", "null"));
        assertNull(edited.feedback().review());
        var fixed = say("Only photograph the first chair", edited.draft(),
                answer("{\"evidence\":\"photo\",\"searchGoal\":\"first\"}", "[\"unsupportedAction\"]", "null", "[]", "null"));
        assertEquals("chair", fixed.feedback().review().intent().target());
        assertEquals("low", fixed.feedback().review().intent().preferences().speed());
    }

    @Test void aConflictCannotTurnIntoADefaultOrAnOldValueAtTheLimit() {
        var response = JsonParser.parseString(answer("{}", "[]", "null", "[]", "null")).getAsJsonObject();
        response.add("conflicts", JsonParser.parseString("[\"evidence\"]"));
        var result = say("Take photos but do not take any photos",
                Map.of("target", "chair", "evidence", "photo", "questionsAsked", "4"), response.toString());
        assertEquals("clarify", result.feedback().status());
        assertNull(result.feedback().review());
        var fixed = say("Observation only", result.draft(), answer("{\"evidence\":\"observation\"}", "[]", "null", "[]", "null"));
        assertEquals("observation", fixed.feedback().review().simulationOptions().evidence());
    }

    @Test void multipleTargetsRemainDistinctThroughReviewSaveAndCorrection() {
        var result = say("Photograph every exit sign and fire extinguisher", Map.of(),
                answer("{\"target\":[\"exit_sign\",\"extinguisher\"],\"evidence\":\"photo\"}", "[]", "null", "[]", "null"));
        var mission = result.feedback().review();
        assertEquals("exit_sign", mission.intent().target());
        assertEquals(List.of("extinguisher"), mission.intent().additionalTargets());
        assertEquals("all", mission.simulationOptions().searchGoal());
        var storage = new ch.zhaw.prometheus.model.Storage();
        SavedMissionDetails.write(storage, mission, 1);
        assertEquals(mission.intent(), SavedMissionDetails.read(storage.toMap()).intent());
        var corrected = say("Only the first alarm", result.draft(),
                answer("{\"target\":[\"alarm\"],\"searchGoal\":\"first\"}", "[]", "null", "[]", "null"));
        assertEquals("alarm", corrected.feedback().review().intent().target());
        assertNull(corrected.feedback().review().intent().additionalTargets());
    }

    @Test void theFirstExtractionGivesTheBaselineWithoutASecondModelCall() {
        var result = say("Find the fire. Skip locked doors.", Map.of(), answer("""
                {"target":["printed_fire_indicator"],"skipLockedDoors":"true"}
                """, "[]", "\"First or all?\"", "[\"Stop at the first\",\"Search for all\"]", "null"), List.of(), List.of());
        org.mockito.Mockito.verify(gateway, org.mockito.Mockito.times(1)).infer(any());
        assertEquals("clarify", result.feedback().status());
        assertNull(result.feedback().review());
        assertEquals(1, result.clarificationCount());
        var baseline = result.baseline();
        assertTrue(baseline.intent().hardConstraints().skipLockedDoors(), "explicit parts of the prompt are kept");
        assertEquals("first", baseline.simulationOptions().searchGoal());
        var next = say("Note all without photos", result.draft(), answer("{\"evidence\":\"observation\",\"searchGoal\":\"all\"}",
                "[]", "null", "[]", "null"), List.of(new MissionChatService.Message("operator", "Find the fire. Skip locked doors."),
                new MissionChatService.Message("robot", result.feedback().message())), result.suggestions());
        assertEquals("all", next.feedback().review().simulationOptions().searchGoal());
        assertNull(next.baseline());
        assertEquals(1, next.clarificationCount());
    }

    @Test void aCompleteRequestIsNotHeldUpByAnUnnecessaryModelQuestion() {
        var result = say("Photograph every chair", Map.of(), answer("{\"target\":[\"chair\"],\"searchGoal\":\"all\",\"evidence\":\"photo\"}",
                "[]", "\"How fast should I go?\"", "[\"Slow\",\"Fast\"]", "null"), List.of(), List.of());
        assertEquals("review", result.feedback().status());
        assertEquals(result.feedback().review(), result.baseline());
        assertEquals(0, result.clarificationCount());
    }

    @Test void valuesTheModelDerivedAreNotShownAsOperatorStatements() {
        var response = JsonParser.parseString(answer("{\"target\":[\"chair\"],\"searchGoal\":\"all\",\"evidence\":\"photo\"}",
                "[]", "null", "[]", "null")).getAsJsonObject();
        response.add("implied", JsonParser.parseString("[\"searchGoal\"]"));
        var sources = new HashMap<String, String>();
        say("Photograph chairs", Map.of(), response.toString(), List.of(), List.of()).choices()
                .forEach(choice -> sources.put(choice.field(), choice.source()));
        assertEquals("prompt", sources.get("evidence"));
        assertEquals("implied", sources.get("searchGoal"));
        assertEquals("default", sources.get("carefulness"));
    }

    @Test void anUnsupportedOrContradictoryFirstExtractionHasNoBaseline() {
        var unsupported = say("Find a chair and carry it out", Map.of(), answer("{\"target\":[\"chair\"]}", "[]", "null", "[]",
                "\"carry it out\""), List.of(), List.of());
        assertNull(unsupported.baseline());
        assertTrue(unsupported.baselineNote().contains("carry it out"));
        var response = JsonParser.parseString(answer("{\"target\":[\"chair\"]}", "[]", "null", "[]", "null")).getAsJsonObject();
        response.add("conflicts", JsonParser.parseString("[\"evidence\"]"));
        var conflict = say("Photograph a chair without photos", Map.of(), response.toString(), List.of(), List.of());
        assertNull(conflict.baseline());
        assertEquals(MissionChatFeedback.answers("evidence"), conflict.suggestions());
    }
}
