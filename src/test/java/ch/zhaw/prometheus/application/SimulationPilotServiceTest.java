package ch.zhaw.prometheus.application;

import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
import com.fasterxml.jackson.databind.ObjectMapper;
import ch.zhaw.prometheus.model.disaster.SavedMissionDetails;
import ch.zhaw.prometheus.spi.InferencePurpose;
import ch.zhaw.prometheus.spi.InferenceRequest;
import ch.zhaw.prometheus.spi.OpenAILanguageModelGateway;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class SimulationPilotServiceTest {
    @Test void choosesOnlyOfferedActionsForTheSavedRevisionAndReportsTheModel() throws Exception {
        var gateway = mock(OpenAILanguageModelGateway.class);
        when(gateway.hasCredentials()).thenReturn(true);
        when(gateway.modelFor(InferencePurpose.SIMULATION)).thenReturn("fixture-pilot");
        when(gateway.infer(any())).thenReturn("{\"choice\":1,\"reason\":\"Left is clear.\"}", "{\"choice\":2}");
        var review = mock(MissionReviewService.class);
        var agent = UUID.randomUUID();
        var saved = new SavedMissionDetails.Saved("Test", null, 3, null, null, null, 1);
        when(review.read(agent, "test")).thenReturn(new MissionReviewService.Review("{\"revision\":3}", 0, "", false, saved, true));
        var pilot = new SimulationPilotService(review, gateway);
        var json = new ObjectMapper();
        var turn = new SimulationPilotService.Turn(3, json.readTree("{\"instructions\":\"Prefer left\"}"),
                List.of(json.readTree("{\"action\":\"move\"}"), json.readTree("{\"action\":\"turn\"}")));
        var stale = new SimulationPilotService.Turn(2, turn.observation(), turn.candidates());
        assertEquals(409, assertThrows(ResponseStatusException.class, () -> pilot.choose(agent,"test",stale)).getStatusCode().value());
        verify(gateway, never()).infer(any());
        var choice = pilot.choose(agent,"test",turn);
        assertEquals(1, choice.choice());
        assertEquals("Left is clear.", choice.reason());
        assertEquals("fixture-pilot", choice.model());
        verify(gateway).infer(argThat((InferenceRequest request) -> request.purpose() == InferencePurpose.SIMULATION
                && request.messages().getLast().getContent().contains("Prefer left")));
        assertEquals(502, assertThrows(ResponseStatusException.class, () -> pilot.choose(agent,"test",turn)).getStatusCode().value());
    }
}
