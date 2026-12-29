package ch.zhaw.prometheus.model.disaster;

import static org.junit.jupiter.api.Assertions.*;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import com.google.gson.*;
import ch.zhaw.prometheus.model.Storage;

class SavedMissionDetailsTest {
    @Test void pairedMissionKeepsIndependentSettingsAndCleansUpPromptChunks() {
        var input = details(room());
        var intent = new SavedMissionDetails.MissionIntent(1d, input.room().id(), 2d, "Find printed fire indicator",
                "chair", new SavedMissionDetails.Preferences("high","balanced","balanced"),
                new SavedMissionDetails.HardConstraints(false,false,true));
        var baseline = new SavedMissionDetails.Baseline("<&🚒".repeat(500), intent,
                new SavedMissionDetails.SimulationOptions(1,"all","observation","open_unlocked",80));
        var storage = new Storage();
        SavedMissionDetails.write(storage, new SavedMissionDetails.Input(input.name(), input.room(), null, intent, baseline), 1);
        var saved = SavedMissionDetails.read(storage.toMap());
        assertEquals(baseline, saved.baseline());
        assertEquals("photo", saved.simulationOptions().evidence());
        storage.toMap().values().forEach(value -> assertTrue(value.toString().length() <= 2048));
        assertThrows(IllegalArgumentException.class, () -> SavedMissionDetails.validate(
                new SavedMissionDetails.Input(input.name(), details(room()).room(), null, null, baseline)));
        SavedMissionDetails.write(storage, input, 2);
        assertNull(SavedMissionDetails.read(storage.toMap()).baseline());
        assertTrue(storage.toMap().keySet().stream().noneMatch(k -> k.contains(".baseline.")));
    }
    @Test void smokeScheduleAndResponseRoundTripWhileLegacyMissionsContinue() {
        var doc=room();
        var layout=doc.getAsJsonObject("room");
        layout.addProperty("smokeAfter",4);
        assertThrows(IllegalArgumentException.class,()->SavedMissionDetails.validate(details(doc)));
        layout.addProperty("smoke",false);
        var input=details(doc);
        var intent=new SavedMissionDetails.MissionIntent(1d,input.room().id(),2d,"Find printed fire indicator",
                "chair",new SavedMissionDetails.Preferences("high","balanced","balanced"),
                new SavedMissionDetails.HardConstraints(false,false,true));
        var storage=new Storage();
        SavedMissionDetails.write(storage,new SavedMissionDetails.Input(input.name(),input.room(),null,intent),1);
        var saved=SavedMissionDetails.read(storage.toMap());
        assertTrue(saved.intent().hardConstraints().stopOnSmoke());
        assertEquals(doc,JsonParser.parseString(saved.room().configuration()));
        var meta=storage.toMap().get(SavedMissionDetails.KEY).getAsJsonObject().deepCopy();
        meta.getAsJsonObject("intent").getAsJsonObject("hardConstraints").remove("stopOnSmoke");
        storage.put(SavedMissionDetails.KEY,meta);
        assertFalse(SavedMissionDetails.read(storage.toMap()).intent().hardConstraints().stopOnSmoke());
        for(String invalid:new String[]{"0","513","1.5","null","\"2\""}) {
            layout.add("smokeAfter",JsonParser.parseString(invalid));
            assertThrows(IllegalArgumentException.class,()->SavedMissionDetails.validate(details(doc)));
        }
    }
    @Test void startingDoorToolsRoundTripAndLegacyMissionsLeaveThemAtEntry() {
        var input=details(room());var storage=new Storage();
        var options=new SavedMissionDetails.SimulationOptions(1,"first","photo","open_unlocked",100,true);
        SavedMissionDetails.write(storage,new SavedMissionDetails.Input(input.name(),input.room(),options),1);
        assertTrue(SavedMissionDetails.read(storage.toMap()).simulationOptions().startWithDoorTools());
        var meta=storage.toMap().get(SavedMissionDetails.KEY).getAsJsonObject().deepCopy();
        meta.getAsJsonObject("simulationOptions").remove("startWithDoorTools");
        storage.put(SavedMissionDetails.KEY,meta);
        assertFalse(SavedMissionDetails.read(storage.toMap()).simulationOptions().startWithDoorTools());
    }

    @Test void simulationControlsPersistValidateAndDefaultLegacyRecords() {
        var input=details(room());var storage=new Storage();
        var options=new SavedMissionDetails.SimulationOptions(1,"all","observation","avoid_closed",37);
        SavedMissionDetails.write(storage,new SavedMissionDetails.Input(input.name(),input.room(),options),4);
        assertEquals(options,SavedMissionDetails.read(storage.toMap()).simulationOptions());
        var meta=storage.toMap().get(SavedMissionDetails.KEY).getAsJsonObject().deepCopy();
        meta.remove("simulationOptions");storage.put(SavedMissionDetails.KEY,meta);
        assertEquals(new SavedMissionDetails.SimulationOptions(1,"first","photo","open_unlocked",512),SavedMissionDetails.read(storage.toMap()).simulationOptions());
        for(var invalid:new SavedMissionDetails.SimulationOptions[]{
                new SavedMissionDetails.SimulationOptions(2,"all","photo","open_unlocked",10),
                new SavedMissionDetails.SimulationOptions(1,"invalid","photo","open_unlocked",10),
                new SavedMissionDetails.SimulationOptions(1,"all","thermal","open_unlocked",10),
                new SavedMissionDetails.SimulationOptions(1,"all","photo","force",10),
                new SavedMissionDetails.SimulationOptions(1,"all","photo","open_unlocked",0),
                new SavedMissionDetails.SimulationOptions(1,"all","photo","open_unlocked",513),
                new SavedMissionDetails.SimulationOptions(1,"all","photo","open_unlocked",1.5)}) {
            assertThrows(IllegalArgumentException.class,()->SavedMissionDetails.write(storage,new SavedMissionDetails.Input(input.name(),input.room(),invalid),5));
            assertEquals(4,SavedMissionDetails.read(storage.toMap()).configuredRevision());
        }
    }
    private JsonObject room() {
        return JsonParser.parseString("""
          {"format":"prometheus.room-scenario","version":1,"room":{"schemaVersion":1,"shape":"l_shaped",
          "width":8,"height":8,"revision":13,"smoke":true,"robot":{"x":0,"y":1,"heading":3},"objects":[
          {"id":"object-1","type":"door","x":1,"y":0,"locked":true,"open":false},
          {"id":"object-2","type":"fire_picture","x":5,"y":0},
          {"id":"object-3","type":"table","x":2,"y":2},
          {"id":"object-4","type":"fire_picture","x":1,"y":2,"candidatePositions":[{"x":1,"y":2},{"x":1,"y":3}]},
          {"id":"object-5","type":"picture","x":2,"y":3},
          {"id":"object-6","type":"window","x":3,"y":0,"side":"north"},
          {"id":"object-7","type":"wall","x":3,"y":3},
          {"id":"object-8","type":"door","x":2,"y":1,"locked":false,"open":true},
          {"id":"object-9","type":"door","x":3,"y":1,"locked":true,"open":false,"toolsCanOpen":true,"opensToward":"west"},
          {"id":"object-10","type":"door","x":2,"y":4,"locked":false,"open":false,"randomizeOnStart":true,"opensToward":"east"},
          {"id":"object-11","type":"bin","x":3,"y":4},
          {"id":"object-12","type":"cabinet","x":1,"y":5},
          {"id":"object-13","type":"random_obstacle","x":1,"y":4,"outcomes":["empty","bin","cabinet"]}]}}
          """).getAsJsonObject();
    }
    private SavedMissionDetails.Input details(JsonObject document) {
        return new SavedMissionDetails.Input("Mission A",new SavedMissionDetails.Room(UUID.randomUUID().toString(),2,"Room A",document.toString()));
    }
    @Test void savedSnapshotRoundTripsWithinStorageLimitsAndReplacesAllOldChunks() {
        var storage=new Storage();var document=room();var input=details(document);
        document.addProperty("supervisorToken","discard");
        SavedMissionDetails.write(storage,input,4);
        var restored=SavedMissionDetails.read(storage.toMap());
        assertEquals(4,restored.configuredRevision());assertEquals(input.name(),restored.name());
        assertEquals(input.room().id(),restored.room().id());assertEquals(2,restored.room().revision());
        assertEquals(room(),JsonParser.parseString(restored.room().configuration()));
        storage.toMap().values().forEach(value->assertTrue(value.toString().length()<=2048));
        var shorter=room();shorter.getAsJsonObject("room").getAsJsonArray("objects").remove(2);
        SavedMissionDetails.write(storage,details(shorter),5);
        assertEquals(shorter,JsonParser.parseString(SavedMissionDetails.read(storage.toMap()).room().configuration()));
        SavedMissionDetails.clear(storage);assertNull(SavedMissionDetails.read(storage.toMap()));assertTrue(storage.toMap().isEmpty());
    }
    @Test void geometryCollisionsWrongTypesAndInvalidNamesAreRejectedBeforeWriting() {
        for(String field:new String[]{"width","height","schemaVersion","revision"}) {
            var bad=room();bad.getAsJsonObject("room").addProperty(field,-1);
            assertThrows(IllegalArgumentException.class,()->SavedMissionDetails.validate(details(bad)));
        }
        var robotBad=room();robotBad.getAsJsonObject("room").getAsJsonObject("robot").addProperty("heading",4);
        assertThrows(IllegalArgumentException.class,()->SavedMissionDetails.validate(details(robotBad)));
        var bad=room();bad.getAsJsonObject("room").addProperty("smoke","true");
        var wrongType=bad;assertThrows(IllegalArgumentException.class,()->SavedMissionDetails.validate(details(wrongType)));
        var invalidTools=room();
        invalidTools.getAsJsonObject("room").getAsJsonArray("objects").get(8).getAsJsonObject().addProperty("toolsCanOpen","true");
        assertThrows(IllegalArgumentException.class,()->SavedMissionDetails.validate(details(invalidTools)));
        var invalidRandomMode=room();
        invalidRandomMode.getAsJsonObject("room").getAsJsonArray("objects").get(9).getAsJsonObject().addProperty("randomizeOnStart","true");
        assertThrows(IllegalArgumentException.class,()->SavedMissionDetails.validate(details(invalidRandomMode)));
        var invalidSwing=room();
        invalidSwing.getAsJsonObject("room").getAsJsonArray("objects").get(9).getAsJsonObject().addProperty("opensToward","up");
        assertThrows(IllegalArgumentException.class,()->SavedMissionDetails.validate(details(invalidSwing)));
        var collision=room();collision.getAsJsonObject("room").getAsJsonArray("objects").get(0).getAsJsonObject().addProperty("x",0);
        collision.getAsJsonObject("room").getAsJsonArray("objects").get(0).getAsJsonObject().addProperty("y",1);
        assertThrows(IllegalArgumentException.class,()->SavedMissionDetails.validate(details(collision)));
        var input=details(room());
        assertThrows(IllegalArgumentException.class,()->SavedMissionDetails.validate(new SavedMissionDetails.Input(" ",input.room())));
        assertThrows(IllegalArgumentException.class,()->SavedMissionDetails.validateConfiguration(" ".repeat(65537)));
    }
    @Test void unknownAuthorityFieldsAreStrippedAndLShapeWallSlotsAreSupported() {
        var document=room();document.addProperty("supervisorToken","discard");
        document.getAsJsonObject("room").addProperty("ready",true);
        document.getAsJsonObject("room").getAsJsonObject("robot").addProperty("credential","discard");
        assertEquals(room(),JsonParser.parseString(SavedMissionDetails.validateConfiguration(document.toString())));
        var invalidWindow=room();
        var window=invalidWindow.getAsJsonObject("room").getAsJsonArray("objects").get(5).getAsJsonObject();
        window.remove("side"); // Legacy boundary slot on the inner leg of the L.
        window.addProperty("y",5);
        assertDoesNotThrow(()->SavedMissionDetails.validateConfiguration(invalidWindow.toString()));
        window.addProperty("x",2);
        assertThrows(IllegalArgumentException.class,()->SavedMissionDetails.validateConfiguration(invalidWindow.toString()));
    }
    @Test void firePictureCandidatesRejectConflictsAndInvalidPositions() {
        for (String position : new String[]{"{\"x\":4,\"y\":4}", "{\"x\":1,\"y\":2}",
                "{\"x\":2,\"y\":2}", "{\"x\":0,\"y\":1}", "{\"x\":1.5,\"y\":3}"}) {
            var document=room();
            var objects=document.getAsJsonObject("room").getAsJsonArray("objects");
            objects.get(3).getAsJsonObject().getAsJsonArray("candidatePositions").add(JsonParser.parseString(position));
            assertThrows(IllegalArgumentException.class,()->SavedMissionDetails.validate(details(document)));
        }
        var document=room();
        var objects=document.getAsJsonObject("room").getAsJsonArray("objects");
        objects.get(1).getAsJsonObject().add("candidatePositions",JsonParser.parseString("[{\"x\":5,\"y\":0},{\"x\":1,\"y\":3}]"));
        assertThrows(IllegalArgumentException.class,()->SavedMissionDetails.validate(details(document)));
    }
    @Test void rejectsInvalidRandomObstacleOutcomes() {
        for (String outcomes : new String[]{"[\"empty\"]", "[\"empty\",\"empty\"]", "[\"empty\",\"door\"]", "[\"empty\",1]"}) {
            var document=room();
            var objects=document.getAsJsonObject("room").getAsJsonArray("objects");
            objects.get(12).getAsJsonObject().add("outcomes",JsonParser.parseString(outcomes));
            assertThrows(IllegalArgumentException.class,()->SavedMissionDetails.validate(details(document)));
        }
    }
    @Test void scheduledMovesSurviveSaveAndReopenInOrder() {
        var document=room();
        var schedule=JsonParser.parseString("""
            [{"objectId":"object-3","action":2,"x":0,"y":1},
             {"objectId":"object-3","action":3,"x":3,"y":2}]
            """);
        document.getAsJsonObject("room").add("obstacleMoves",schedule);
        var storage=new Storage();
        SavedMissionDetails.write(storage,details(document),4);
        var reopened=JsonParser.parseString(SavedMissionDetails.read(storage.toMap()).room().configuration());
        assertEquals(document,reopened);
    }
    @Test void rejectsMalformedScheduledMoves() {
        for (String schedule : new String[]{"null", "{}",
                "[{\"objectId\":\"object-3\",\"action\":513,\"x\":3,\"y\":2}]",
                "[{\"objectId\":\"object-3\",\"action\":1.5,\"x\":3,\"y\":2}]",
                "[{\"objectId\":\"object-3\",\"action\":1,\"x\":4,\"y\":4}]",
                "[{\"objectId\":\"object-2\",\"action\":1,\"x\":3,\"y\":2}]",
                "[{\"objectId\":\"object-999\",\"action\":1,\"x\":3,\"y\":2}]",
                "[{\"objectId\":\"object-3\",\"action\":1,\"x\":3,\"y\":2},{\"objectId\":\"object-3\",\"action\":1,\"x\":1,\"y\":2}]"}) {
            var document=room();
            document.getAsJsonObject("room").add("obstacleMoves",JsonParser.parseString(schedule));
            assertThrows(IllegalArgumentException.class,()->SavedMissionDetails.validate(details(document)));
        }
    }

    @Test void customRoomPreservesEquipmentAndRejectsFloatingOrDuplicateWindowFaces() {
        var doc = JsonParser.parseString("""
            {"format":"prometheus.room-scenario","version":1,"room":{"schemaVersion":1,"shape":"custom",
            "width":9,"height":4,"revision":4,"smoke":false,"sightRange":3,"robot":{"x":0,"y":0,"heading":1},"objects":[
            {"id":"object-1","type":"window","x":0,"y":0,"side":"north"},
            {"id":"object-2","type":"window","x":1,"y":2,"side":"east"},
            {"id":"object-3","type":"wall","x":2,"y":2},
            {"id":"object-4","type":"extinguisher","x":1,"y":2,"candidatePositions":[{"x":1,"y":2},{"x":8,"y":3}]}]}}
            """).getAsJsonObject();
        assertEquals(doc, JsonParser.parseString(SavedMissionDetails.validateConfiguration(doc.toString())));
        var room = doc.getAsJsonObject("room");
        var objects = room.getAsJsonArray("objects");
        var pane = objects.get(1).getAsJsonObject();
        pane.addProperty("side", "west");
        assertThrows(IllegalArgumentException.class, () -> SavedMissionDetails.validate(details(doc)));
        pane.addProperty("side", "east");
        room.addProperty("sightRange", 17);
        assertThrows(IllegalArgumentException.class, () -> SavedMissionDetails.validate(details(doc)));
        room.addProperty("sightRange", 3);
        room.addProperty("revision", 5);
        var duplicate = pane.deepCopy();
        duplicate.addProperty("id", "object-5");
        objects.add(duplicate);
        assertThrows(IllegalArgumentException.class, () -> SavedMissionDetails.validate(details(doc)));
    }
}
