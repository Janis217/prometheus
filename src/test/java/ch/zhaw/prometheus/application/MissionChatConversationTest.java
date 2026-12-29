package ch.zhaw.prometheus.application;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import ch.zhaw.prometheus.model.disaster.SavedMissionDetails;
import ch.zhaw.prometheus.spi.OpenAILanguageModelGateway;
import ch.zhaw.prometheus.spi.OpenAIProperties;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** Whole conversations without model credentials, sent the way the browser sends them. */
class MissionChatConversationTest {
    @Test void rejectedKeyRetriesTheSameTurnLocallyAndKeepsThePilotOffline() throws Exception {
        var server = com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        var requests = new java.util.concurrent.atomic.AtomicInteger();
        server.createContext("/", exchange -> {
            requests.incrementAndGet();
            exchange.getRequestBody().readAllBytes();
            exchange.sendResponseHeaders(401, -1);
            exchange.close();
        });
        server.start();
        try {
            var properties = new OpenAIProperties();
            properties.setOpenaivsazureopenai("openai");
            properties.setUrl("http://127.0.0.1:" + server.getAddress().getPort());
            properties.setModel("fixture");
            properties.setKey("invalid-test-credential");
            var gateway = new OpenAILanguageModelGateway(properties);
            var chat = new Chat();
            when(chat.review.read(any(), any())).thenReturn(new MissionReviewService.Review("{\"revision\":4}", 0, "", false, null, false));
            var service = new MissionChatService(chat.review, gateway);
            var agent = UUID.randomUUID();
            var first = service.submit(agent,"test",new MissionChatService.Turn(chat.room,"Find the fire.",Map.of(),"Test",null,List.of()));
            assertTrue(first.localMode());
            assertEquals("first",first.baseline().simulationOptions().searchGoal());
            assertEquals("clarify",first.feedback().status());
            assertFalse(new SimulationPilotService(chat.review,gateway).enabled());
            var next = service.submit(agent,"test",new MissionChatService.Turn(chat.room,"Photograph all fire indicators. Use the defaults.",
                    first.draft(),"Test",null,List.of()));
            assertEquals("all",next.feedback().review().simulationOptions().searchGoal());
            assertEquals(1,requests.get());
        } finally {
            server.stop(0);
        }
    }
    private static final String ROOM = """
            {"format":"prometheus.room-scenario","version":1,"room":{"schemaVersion":1,"revision":3,"shape":"square","width":6,"height":6,
             "smoke":false,"smokeAfter":9,"robot":{"x":0,"y":0,"heading":1},"objects":[
             {"id":"object-1","type":"door","x":2,"y":2,"locked":true,"open":false},
             {"id":"object-2","type":"fire_picture","x":5,"y":5},{"id":"object-3","type":"chair","x":1,"y":4}]}}
            """;

    private static final class Chat {
        final MissionReviewService review = mock(MissionReviewService.class);
        final MissionChatService service = new MissionChatService(review, new OpenAILanguageModelGateway(new OpenAIProperties()));
        final SavedMissionDetails.Room room = new SavedMissionDetails.Room(UUID.randomUUID().toString(), 1, "Test", ROOM);
        final List<MissionChatService.Message> history = new ArrayList<>();
        Map<String, String> draft = Map.of();
        List<String> suggestions = List.of();
        List<MissionChoice> choices = List.of();
        MissionChatService.Result last;

        MissionChatService.Result say(String text) {
            when(review.read(any(), any())).thenReturn(new MissionReviewService.Review("{\"revision\":4}", 0, "", false, null, false));
            last = service.submit(UUID.randomUUID(), "code", new MissionChatService.Turn(room, text, draft, "Mission", null,
                    history.subList(Math.max(0, history.size() - 12), history.size()), suggestions, choices));
            history.add(new MissionChatService.Message("operator", text));
            history.add(new MissionChatService.Message("robot", last.feedback().message()));
            draft = last.draft();
            choices = last.choices();
            suggestions = new ArrayList<>(last.suggestions());
            if ("clarify".equals(last.feedback().status()) && !suggestions.isEmpty() && !draft.containsValue("conflict")) suggestions.add("Use the defaults");
            return last;
        }
        MissionChoice choice(String field) {
            return last.choices().stream().filter(item -> item.field().equals(field)).findFirst().orElseThrow();
        }
        SavedMissionDetails.Input mission() {
            assertEquals("review", last.feedback().status(), last.feedback()::message);
            return last.feedback().review();
        }
    }

    @Test void aShortRequestIsRefinedOneQuestionAtATimeWhileItsBaselineStaysUnchanged() {
        var chat = new Chat();
        var first = chat.say("Find the fire.");
        assertEquals("I'll look for fire pictures. Should I return after the first one, or search for all I can reach?", first.feedback().message());
        assertEquals(List.of("Stop at the first", "Search for all reachable matches"), first.suggestions());
        assertEquals(1, first.clarificationCount());
        var baseline = first.baseline();
        assertNull(first.baselineNote());
        assertEquals("printed_fire_indicator", baseline.intent().target());
        assertEquals("first", baseline.simulationOptions().searchGoal());
        assertEquals("photo", baseline.simulationOptions().evidence());
        assertNull(baseline.intent().nearbyRadius());
        assertEquals(baseline, SavedMissionDetails.validate(baseline));
        // Defaults in the baseline are not answers in the draft.
        assertFalse(first.draft().containsKey("searchGoal"));

        assertTrue(chat.say("All of them.").feedback().message().startsWith("What should I record for each one"));
        assertNull(chat.last.baseline());
        assertNull(chat.last.baselineNote());
        chat.say("Take photos and check for nearby windows.");
        var mission = chat.mission();
        assertEquals("all", mission.simulationOptions().searchGoal());
        assertEquals("photo", mission.simulationOptions().evidence());
        assertEquals(List.of("window"), mission.intent().nearbyTypes());
        assertEquals("I'll search for all reachable fire pictures, photograph each one and report windows within 2 tiles."
                + " Then I return to the start with the results.", chat.last.feedback().message());
        assertEquals(2, chat.last.clarificationCount());

        assertEquals("prompt", chat.choice("target").source());
        assertEquals("Find the fire.", chat.choice("target").message());
        assertNull(chat.choice("target").question());
        var scope = chat.choice("searchGoal");
        assertEquals("answer", scope.source());
        assertEquals("All of them.", scope.message());
        assertTrue(scope.question().contains("return after the first one"));
        // The operator asked for windows, the application chose the distance.
        assertEquals("answer", chat.choice("nearbyTypes").source());
        assertEquals("implied", chat.choice("nearbyRadius").source());
        assertEquals(new MissionChoice("speed", "high", "default", null, null, null), chat.choice("speed"));
        assertEquals("512", chat.choice("stepLimit").value());
    }

    @Test void theClosingQuestionIsAskedOnceAndOnlyAfterAnIncompleteOpening() {
        var chat = new Chat();
        chat.say("Look for a chair");
        chat.say("the first one");
        chat.say("Observation only");
        assertEquals(MissionChatFeedback.LAST_QUESTION, chat.last.feedback().message());
        chat.say("Take the tools with you and skip locked doors");
        assertTrue(chat.mission().simulationOptions().startWithDoorTools());
        assertTrue(chat.mission().intent().hardConstraints().skipLockedDoors());
        assertEquals(3, chat.last.clarificationCount());

        chat = new Chat();
        chat.say("Look for a chair");
        chat.say("the first one");
        chat.say("Observation only");
        chat.say("No");
        assertEquals("first", chat.mission().simulationOptions().searchGoal());
        chat.say("Actually, search for all of them");
        assertEquals("all", chat.mission().simulationOptions().searchGoal());
        assertTrue(chat.last.feedback().message().startsWith("Changed the search scope from the first match to all reachable matches."));
        assertEquals("correction", chat.choice("searchGoal").source());
        assertEquals("first", chat.choice("searchGoal").previous());
        assertEquals("answer", chat.choice("evidence").source());
    }

    @Test void completeOpeningsGoStraightToTheReviewAndEqualTheirBaseline() {
        for (String opening : List.of(
                "Photograph all accessible fire indicators, skip locked doors and return to the starting position.",
                "Photograph the first ordinary picture and come back to the start.",
                "Note every bin without photos. Bring door tools from the start.",
                "Photograph all exit signs and first aid kits. Avoid closed doors. Stop if smoke appears.",
                "Find all fire pictures. Report what’s around each one and check for windows within 2 tiles.",
                "Observe the first fire extinguisher. Use high thoroughness, follow the left wall, and stop after 80 steps.")) {
            var chat = new Chat();
            chat.say(opening);
            assertEquals(chat.mission(), chat.last.baseline(), opening);
            assertEquals(0, chat.last.clarificationCount(), opening);
            assertTrue(chat.last.suggestions().isEmpty(), opening);
        }
    }

    @Test void aBaselineIsNeverInventedForAMissingImpossibleOrContradictoryRequest() {
        for (String opening : List.of("Check the room.", "Look for anything dangerous.", "Inspect the room", "go search")) {
            var chat = new Chat();
            chat.say(opening);
            assertNull(chat.last.baseline(), opening);
            assertEquals("The first request doesn't say what to look for.", chat.last.baselineNote());
            assertEquals(MissionChatFeedback.answers("target"), chat.last.suggestions(), opening);
            assertEquals("open", chat.choice("target").source());
            assertNull(chat.choice("target").value());
            chat.say("A fire picture");
            assertNull(chat.last.baseline(), "an answer is no opening");
            assertEquals("answer", chat.choice("target").source());
        }
        var impossible = new Chat().say("Find every bin and carry them outside.");
        assertEquals("unsupported", impossible.feedback().status());
        assertNull(impossible.baseline());
        assertTrue(impossible.baselineNote().contains("carry them outside"));
        var contradictory = new Chat().say("Photograph the first bin. Open closed doors and leave all closed doors shut.");
        assertNull(contradictory.baseline());
        assertEquals("clarify", contradictory.feedback().status());
        var tooLong = new Chat().say("Photograph the first bin. Stop after 900 steps.");
        assertNull(tooLong.baseline());
        assertTrue(tooLong.baselineNote().contains("step limit"));
    }

    @Test void delegationKeepsExplicitChoicesAndNamesTheDefaults() {
        var chat = new Chat();
        chat.say("Find the fire and skip locked doors");
        chat.say("Use the defaults");
        assertTrue(chat.mission().intent().hardConstraints().skipLockedDoors());
        assertTrue(chat.last.feedback().message().contains("defaults: take a photo, return after the first finding"));
        assertEquals("default", chat.choice("evidence").source());
        assertEquals("default", chat.choice("searchGoal").source());
        assertEquals("prompt", chat.choice("skipLockedDoors").source());

        chat = new Chat();
        chat.say("Check the room");
        chat.say("you decide");
        assertEquals("printed_fire_indicator", chat.mission().intent().target());
        assertEquals("default", chat.choice("target").source(), "an assumed target is not the operator's choice");
    }

    @Test void contradictionsAreResolvedByTheAnswerAndTheRestSurvives() {
        var chat = new Chat();
        chat.say("Photograph the first bin. Open closed doors and leave all closed doors shut.");
        assertEquals(List.of("Leave closed doors shut", "Open unlocked doors"), chat.last.suggestions());
        assertEquals("conflict", chat.choice("avoidClosedDoors").source());
        assertNull(chat.choice("avoidClosedDoors").value());
        chat.say("Leave them shut.");
        var mission = chat.mission();
        assertTrue(mission.intent().hardConstraints().avoidClosedDoors());
        assertEquals("bin", mission.intent().target());
        assertEquals("photo", mission.simulationOptions().evidence());
        assertEquals("answer", chat.choice("avoidClosedDoors").source());
        assertEquals("prompt", chat.choice("target").source());
    }

    @Test void impossibleWishesBlockUntilTheyAreDroppedAndNeverHideEachOther() {
        for (String withdrawal : List.of("Just photograph it, skip opening it.", "Continue without that part", "Forget that")) {
            var chat = new Chat();
            chat.say("Photograph the first window and open it.");
            assertEquals("unsupported", chat.last.feedback().status());
            assertEquals(List.of("Continue without that part"), chat.last.suggestions());
            chat.say("Use high speed");
            assertNull(chat.last.feedback().review(), "an unrelated answer drops nothing");
            chat.say(withdrawal);
            assertEquals("window", chat.mission().intent().target(), withdrawal);
            assertEquals("high", chat.mission().intent().preferences().speed());
            assertFalse(chat.last.draft().containsKey("unsupportedAction"));
        }
        var chat = new Chat();
        chat.say("Find every chair and carry them out");
        chat.say("Rescue the people");
        assertTrue(chat.last.draft().get("unsupportedAction").contains("carry them out"));
        assertTrue(chat.last.draft().get("unsupportedAction").contains("rescue the people"));
    }

    @Test void unclearPartsAreNamedAndNothingElseIsLost() {
        var chat = new Chat();
        chat.say("Photograph every chair and dance the tango");
        assertEquals("clarify", chat.last.feedback().status());
        assertTrue(chat.last.feedback().message().contains("“dance the tango”"));
        assertNull(chat.last.baseline());
        assertNull(chat.last.feedback().review());
        chat.say("Continue without that part");
        assertEquals("chair", chat.mission().intent().target());
        assertEquals("all", chat.mission().simulationOptions().searchGoal());
    }

    @Test void helpKeepsTheDraftTheOpenQuestionAndTheBaseline() {
        var chat = new Chat();
        chat.say("What can you do?");
        assertTrue(chat.last.feedback().message().startsWith(MissionChatService.HELP));
        assertEquals(Map.of(), chat.last.draft());
        assertEquals(0, chat.last.clarificationCount());
        chat.say("Find the fire");
        assertNotNull(chat.last.baseline(), "help is not the first request");
        assertEquals("prompt", chat.choice("target").source());
        var asked = chat.last;
        chat.say("what are your limits");
        assertEquals(asked.draft(), chat.last.draft());
        assertEquals(asked.choices(), chat.last.choices());
        assertEquals(asked.suggestions(), chat.last.suggestions());
        assertTrue(chat.last.feedback().message().endsWith(asked.feedback().message()));
        chat.say("the second one");
        assertEquals("all", chat.last.draft().get("searchGoal"));
        assertEquals(asked.feedback().message(), chat.choice("searchGoal").question(), "the help text is not part of the question");
        chat.say("Take a photo and report what's nearby");
        var review = chat.mission();
        chat.say("Help");
        assertEquals(review, chat.mission());
        assertFalse(MissionChatService.HELP.contains("locked"), "help is fixed text and tells nothing about this room");
    }

    @Test void movementRulesAreVisibleAndNamedAsAiPilotOnly() {
        var chat = new Chat();
        chat.say("Photograph every chair and follow the wall");
        assertEquals(MissionChatFeedback.answers("instructions"), chat.last.suggestions());
        chat.say("Follow the right wall");
        assertEquals("Take the first available direction in this order: right, ahead, left, back.", chat.mission().intent().instructions());
        assertTrue(chat.last.feedback().message().contains("only takes effect with the AI pilot"));
        assertEquals("Follow the right wall", chat.choice("instructions").message());
        chat.say("Choose your own way");
        assertNull(chat.mission().intent().instructions());
        assertTrue(chat.last.feedback().message().startsWith("Removed the movement rule."));
    }

    @Test void everyOfferedAnswerWorksOffline() {
        for (String field : List.of("searchGoal", "evidence", "avoidClosedDoors", "skipLockedDoors", "startWithDoorTools", "stopOnSmoke",
                "speed", "thoroughness", "carefulness", "nearbyRadius", "nearbyTypes", "stepLimit"))
            for (String answer : MissionChatFeedback.answers(field)) {
                var patch = LocalMissionChat.extract(answer, Map.of("target", "chair", field, "conflict"));
                assertTrue(patch.has(field), field + ": " + answer + " " + patch);
                if (field.equals("nearbyTypes") && answer.equals("Report what's nearby")) {
                    assertTrue(patch.get(field).isJsonNull(), "A general report clears the conflicting type filter");
                    assertEquals(2, patch.get("nearbyRadius").getAsInt());
                } else assertNotEquals("conflict", patch.get(field).getAsString(), answer);
                assertFalse(patch.has("unsupportedAction"), answer);
            }
        for (String answer : MissionChatFeedback.answers("target"))
            assertTrue(LocalMissionChat.extract(answer, Map.of()).has("target"), answer);
        for (String answer : MissionChatFeedback.LAST_ANSWERS)
            assertFalse(LocalMissionChat.extract(answer, Map.of("target", "chair")).has("unsupportedAction"), answer);
        for (String opening : new Chat().say("help").suggestions()) assertNotNull(new Chat().say(opening).baseline(), opening);
    }

    @Test void clientCopiesOfChoicesAreCheckedAndNeverBecomeSettings() {
        var chat = new Chat();
        chat.say("Photograph every chair");
        chat.choices = List.of(new MissionChoice("stopOnSmoke", "true", "prompt", null, "Stop", null));
        chat.say("Use low speed");
        assertFalse(chat.mission().intent().hardConstraints().stopOnSmoke());
        assertEquals("default", chat.choice("stopOnSmoke").source());
        assertEquals("saved", chat.choice("target").source());
        chat.choices = List.of(new MissionChoice("target", "chair", "someone", null, null, null));
        assertThrows(org.springframework.web.server.ResponseStatusException.class, () -> chat.say("Use high speed"));
    }
}
