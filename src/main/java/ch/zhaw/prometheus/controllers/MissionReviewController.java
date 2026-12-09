package ch.zhaw.prometheus.controllers;

import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import ch.zhaw.prometheus.application.MissionReviewService;
import ch.zhaw.prometheus.application.MissionChatService;
import ch.zhaw.prometheus.application.SimulationPilotService;
import ch.zhaw.prometheus.model.disaster.SavedMissionDetails;

@RestController
public class MissionReviewController {
    public static final String SUPERVISOR_HEADER = "X-Prometheus-Supervisor-Token";
    private final MissionReviewService service;
    private final MissionChatService chat;
    private final SimulationPilotService pilot;
    private final String adminToken;
    public MissionReviewController(MissionReviewService service, MissionChatService chat, SimulationPilotService pilot,
            @Value("${prometheus.admin.token:}") String adminToken) {
        this.service = service; this.chat = chat; this.pilot = pilot; this.adminToken = adminToken;
    }
    @PostMapping("/admin/disaster/supervisors") @ResponseStatus(HttpStatus.CREATED)
    public MissionReviewService.Credential provision(
            @RequestHeader(value = AdminAccessCodeController.ADMIN_TOKEN_HEADER, required = false) String token,
            @RequestBody MissionReviewService.Provision input) {
        admin(token); return service.provision(input);
    }
    @DeleteMapping("/admin/disaster/supervisors/{id}") @ResponseStatus(HttpStatus.NO_CONTENT)
    public void revoke(@PathVariable UUID id,
            @RequestHeader(value = AdminAccessCodeController.ADMIN_TOKEN_HEADER, required = false) String token) {
        admin(token); service.revokeCredential(id);
    }
    @GetMapping("/demo/agents/{id}/mission-review")
    public MissionReviewService.Review read(@PathVariable UUID id,
            @RequestHeader(value = ScopedDemoController.ACCESS_CODE_HEADER, required = false) String code) {
        return service.read(id, code).withAiSimulation(pilot.enabled());
    }
    @PostMapping("/demo/agents/{id}/simulation-pilot")
    public SimulationPilotService.Decision pilot(@PathVariable UUID id,
            @RequestHeader(value = ScopedDemoController.ACCESS_CODE_HEADER, required = false) String code,
            @RequestBody SimulationPilotService.Turn turn) {
        return pilot.choose(id, code, turn);
    }
    @PostMapping("/demo/agents/{id}/mission-chat")
    public MissionChatService.Result chat(@PathVariable UUID id,
            @RequestHeader(value = ScopedDemoController.ACCESS_CODE_HEADER, required = false) String code,
            @RequestBody MissionChatService.Turn turn) {
        return chat.submit(id, code, turn);
    }
    @PutMapping("/demo/agents/{id}/mission-chat/review")
    public MissionReviewService.Review saveChat(@PathVariable UUID id,
            @RequestHeader(value = ScopedDemoController.ACCESS_CODE_HEADER, required = false) String code,
            @RequestBody MissionReviewService.ChatConfiguration input) {
        return service.saveChat(id, code, input);
    }
    @PostMapping("/demo/agents/{id}/mission-review")
    public MissionReviewService.Review decide(@PathVariable UUID id,
            @RequestHeader(value = ScopedDemoController.ACCESS_CODE_HEADER, required = false) String code,
            @RequestHeader(value = SUPERVISOR_HEADER, required = false) String token,
            @RequestBody MissionReviewService.Decision input) {
        return service.decide(id, code, token, input);
    }
    @PutMapping("/demo/agents/{id}/mission-configuration")
    public MissionReviewService.Review configure(@PathVariable UUID id,
            @RequestHeader(value = ScopedDemoController.ACCESS_CODE_HEADER, required = false) String code,
            @RequestBody MissionReviewService.Configuration input) {
        return service.configure(id, code, input);
    }
    @ExceptionHandler(SavedMissionDetails.InvalidIntent.class)
    public ProblemDetail invalidIntent(SavedMissionDetails.InvalidIntent invalid) {
        var problem = ProblemDetail.forStatusAndDetail(HttpStatus.UNPROCESSABLE_ENTITY, invalid.getMessage());
        problem.setProperty("issues", invalid.issues());
        return problem;
    }
    private void admin(String token) {
        if (adminToken == null || adminToken.isBlank() || !adminToken.equals(token))
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
    }
}
