import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  WORKFLOW_STAGES,
  CAPABILITIES_GUIDE,
  deriveWorkflowState,
  normalizeBaselinePayload,
  baselineMatchesRoom,
  hasCompletedSimulationRun,
  compareBaselineAndGuided,
  buildTransparentReview,
  buildPairedExportJson,
  buildMissionReviewJson,
  saveMissionCoordinationMeta,
  loadMissionCoordinationMeta,
} from '../../../src/main/resources/public/valerian/mission-coordination.js';
import { createRoom, place } from '../../../src/main/resources/public/valerian/room-simulation.js';
import { scenarioDocument } from '../../../src/main/resources/public/valerian/room-artifacts.js';
import { evaluate } from '../../disaster/evaluate-missions.mjs';

function makeSavedRoom(id = '00000000-0000-0000-0000-000000000011', revision = 2, name = 'Lab room') {
  const room = createRoom();
  place(room, 'fire_picture', 1, 0);
  place(room, 'fire_picture', 5, 0);
  return {
    id,
    revision,
    name,
    configuration: JSON.stringify(scenarioDocument(room)),
  };
}

function makeMission(room, {
  searchGoal = 'first',
  evidence = 'photo',
  doors = 'open_unlocked',
  startWithDoorTools = false,
  stepLimit = 512,
  target = 'printed_fire_indicator',
  additionalTargets = null,
  nearbyRadius = null,
  nearbyTypes = null,
  instructions = null,
  preferences = { speed: 'high', thoroughness: 'balanced', carefulness: 'balanced' },
  hardConstraints = { avoidClosedDoors: false, skipLockedDoors: false, stopOnSmoke: false },
} = {}) {
  return {
    name: 'Fire inspection',
    room,
    simulationOptions: { version: 1, searchGoal, evidence, doors, stepLimit, startWithDoorTools },
    intent: {
      version: 1,
      roomId: room.id,
      roomRevision: room.revision,
      objective: 'Find printed fire indicator',
      target,
      ...(additionalTargets ? { additionalTargets } : {}),
      ...(nearbyRadius != null ? { nearbyRadius } : {}),
      ...(nearbyTypes ? { nearbyTypes } : {}),
      ...(instructions ? { instructions } : {}),
      preferences,
      hardConstraints,
    },
  };
}

test('workflow indicator progresses cleanly across Opening, Alignment, Planning, Execution and Reflection', () => {
  assert.deepEqual(WORKFLOW_STAGES.map(s => s.id), ['opening', 'alignment', 'planning', 'execution', 'reflection']);

  const opening = deriveWorkflowState({ chatOpen: true, turnCount: 0, hasDraft: false });
  assert.equal(opening.active, 'opening');
  assert.deepEqual(opening.stages.map(s => s.status), ['active', 'upcoming', 'upcoming', 'upcoming', 'upcoming']);

  const alignment = deriveWorkflowState({ chatOpen: true, turnCount: 1, feedbackStatus: 'clarify', hasDraft: true });
  assert.equal(alignment.active, 'alignment');
  assert.deepEqual(alignment.stages.map(s => s.status), ['completed', 'active', 'upcoming', 'upcoming', 'upcoming']);

  const planning = deriveWorkflowState({ chatOpen: true, turnCount: 2, feedbackStatus: 'review', hasReview: true, hasDraft: true });
  assert.equal(planning.active, 'planning');
  assert.deepEqual(planning.stages.map(s => s.status), ['completed', 'completed', 'active', 'upcoming', 'upcoming']);

  const execution = deriveWorkflowState({ chatOpen: false, hasSavedMission: true, simulationLaunched: true });
  assert.equal(execution.active, 'execution');
  assert.deepEqual(execution.stages.map(s => s.status), ['completed', 'completed', 'completed', 'active', 'upcoming']);

  const reflection = deriveWorkflowState({ chatOpen: false, hasSavedMission: true, hasCompletedRun: true });
  assert.equal(reflection.active, 'reflection');
  assert.deepEqual(reflection.stages.map(s => s.status), ['completed', 'completed', 'completed', 'completed', 'active']);

  const revising = deriveWorkflowState({
    chatOpen: true,
    hasSavedMission: true,
    hasDraft: true,
    revisingFromReflection: true,
  });
  assert.equal(revising.active, 'alignment');
  assert.deepEqual(revising.stages.map(s => s.status), ['completed', 'active', 'upcoming', 'visited', 'visited']);
});

test('capabilities guide covers capabilities, planner vs AI pilot, limitations and examples without legacy wizard wording', () => {
  assert.ok(CAPABILITIES_GUIDE.capabilities.some(c => /Local planner vs\. AI pilot/i.test(c.heading)));
  assert.ok(CAPABILITIES_GUIDE.limitations.length >= 4);
  assert.ok(CAPABILITIES_GUIDE.examples.length >= 4);
  const fullText = JSON.stringify(CAPABILITIES_GUIDE);
  assert.equal(/Which supported robot|robot suitability|room suitability/i.test(fullText), false);
});

test('baseline normalization retains valid room-matched payload, truncates message to 2000 chars and rejects invalid or mismatched rooms', () => {
  const room = makeSavedRoom();
  const raw = makeMission(room);
  const longMessage = 'Find the fire. '.repeat(200);
  const normalized = normalizeBaselinePayload(raw, longMessage, room);
  assert.ok(normalized);
  assert.equal(normalized.initialMessage.length, 2000);
  assert.deepEqual(normalized.intent, raw.intent);
  assert.deepEqual(normalized.simulationOptions, raw.simulationOptions);
  assert.equal(baselineMatchesRoom(normalized, room), true);
  assert.equal(baselineMatchesRoom(normalized, { ...room, revision: 3 }), false);

  assert.equal(normalizeBaselinePayload(null, 'Find the fire', room), null);
  assert.equal(normalizeBaselinePayload(raw, '   ', room), null);
  assert.equal(normalizeBaselinePayload(raw, 'Find the fire', { ...room, revision: 9 }), null);
});

test('transparent review separates explicit choices, defaults, follow-up answers, movement rules and baseline differences', () => {
  const room = makeSavedRoom();
  const baseMission = makeMission(room, { searchGoal: 'first', evidence: 'photo', startWithDoorTools: false });
  const guidedMission = makeMission(room, {
    searchGoal: 'all',
    evidence: 'photo',
    startWithDoorTools: true,
    nearbyRadius: 2,
    nearbyTypes: ['window'],
    instructions: 'Follow the left wall.',
    hardConstraints: { avoidClosedDoors: false, skipLockedDoors: false, stopOnSmoke: true },
  });
  const baseline = normalizeBaselinePayload(baseMission, 'Find the fire.', room);
  const choices = [
    { field: 'target', value: 'printed_fire_indicator', source: 'prompt', question: null, message: 'Find the fire.', previous: null },
    { field: 'searchGoal', value: 'all', source: 'answer', question: 'First finding or all reachable?', message: 'All of them', previous: null },
    { field: 'evidence', value: 'photo', source: 'correction', question: 'Photo or observation?', message: 'Take photos instead', previous: 'observation' },
    { field: 'startWithDoorTools', value: 'true', source: 'answer', question: 'Carry door tools?', message: 'Carry them from the start', previous: null },
    { field: 'stopOnSmoke', value: 'true', source: 'prompt', question: null, message: 'Stop on smoke', previous: null },
    { field: 'speed', value: 'high', source: 'default', question: null, message: null, previous: null },
    { field: 'stepLimit', value: '512', source: 'default', question: null, message: null, previous: null },
  ];

  const transparent = buildTransparentReview(guidedMission, { choices, baseline });
  assert.equal(transparent.explicitChoices.length, 5);
  assert.equal(transparent.defaults.length, 2);
  assert.equal(transparent.followUps.length, 3);
  assert.equal(transparent.movement.instructions, 'Follow the left wall.');
  assert.match(transparent.movement.smoke, /Stop in place/);
  assert.equal(transparent.comparison.available, true);
  assert.equal(transparent.comparison.identical, false);
  assert.equal(transparent.comparison.differenceCount, 6);
  const changedFields = transparent.comparison.rows.filter(r => r.changed).map(r => r.field);
  assert.deepEqual(changedFields, ['searchGoal', 'nearbyRadius', 'nearbyTypes', 'startWithDoorTools', 'stopOnSmoke', 'instructions']);

  // Fallback without backend choices still separates draft fields vs defaults faithfully.
  const fallback = buildTransparentReview(baseMission, {
    choices: [],
    draft: { target: 'printed_fire_indicator' },
    history: [
      { role: 'operator', text: 'Find the fire.' },
      { role: 'robot', text: 'Photo or observation?' },
      { role: 'operator', text: 'Take a photo.' },
      { role: 'robot', text: 'Ready to review.' },
    ],
    baseline: null,
    baselineNote: 'Unsupported initial request.',
  });
  assert.deepEqual(fallback.explicitChoices.map(c => c.field), ['target']);
  assert.ok(fallback.defaults.some(d => d.field === 'speed'));
  assert.equal(fallback.followUps.length, 1);
  assert.equal(fallback.comparison.available, false);
  assert.equal(fallback.comparison.note, 'Unsupported initial request.');
});

test('paired export matches Section 16 exactly and executes directly in evaluate-missions.mjs', () => {
  const room = makeSavedRoom();
  const baseMission = makeMission(room, { searchGoal: 'first', evidence: 'photo' });
  const guidedMission = makeMission(room, { searchGoal: 'all', evidence: 'photo' });
  const baseline = normalizeBaselinePayload(baseMission, 'Find the fire.', room);

  const pair = buildPairedExportJson(baseline, guidedMission, {
    opening: 'Find the fire.',
    clarificationCount: 2,
  });

  assert.deepEqual(Object.keys(pair), ['baseline', 'guided', 'opening', 'clarificationCount']);
  assert.equal(pair.opening, 'Find the fire.');
  assert.equal(pair.clarificationCount, 2);
  assert.equal(pair.baseline.name, 'Fire inspection');
  assert.equal(pair.guided.name, 'Fire inspection');
  assert.deepEqual(pair.baseline.room, room);
  assert.deepEqual(pair.guided.room, room);
  assert.equal(typeof pair.baseline.room.configuration, 'string');
  assert.deepEqual(pair.baseline.intent, baseMission.intent);
  assert.deepEqual(pair.guided.intent, guidedMission.intent);

  // Directly run the exported pair through the A/B evaluation runner!
  const brief = { target: 'printed_fire_indicator', searchGoal: 'all', evidence: 'photo' };
  const result = evaluate(pair, brief, 2, 42);
  assert.equal(result.summary.count, 2);
  assert.equal(result.summary.metrics.fulfilled.A.mean, 0);
  assert.equal(result.summary.metrics.fulfilled.B.mean, 1);

  const fullDoc = buildMissionReviewJson(guidedMission, {
    expectedRevision: 3,
    workflowStage: 'planning',
    baseline,
    clarificationCount: 2,
  });
  assert.equal(fullDoc.format, 'prometheus.mission-specification-review');
  assert.deepEqual(fullDoc.evaluationPair, pair);
});

test('compareBaselineAndGuided reports identical specifications accurately', () => {
  const room = makeSavedRoom();
  const mission = makeMission(room, { searchGoal: 'all', evidence: 'photo' });
  const baseline = normalizeBaselinePayload(mission, 'Photograph all fire pictures.', room);
  const comp = compareBaselineAndGuided(baseline, mission);
  assert.equal(comp.available, true);
  assert.equal(comp.identical, true);
  assert.equal(comp.differenceCount, 0);
});

test('storage helpers handle completed run detection and session metadata safely', () => {
  const store = new Map();
  const mockStorage = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, val) => store.set(key, String(val)),
  };
  assert.equal(hasCompletedSimulationRun('agent-1', mockStorage), false);
  store.set('prometheus.valerian.last-thinking', JSON.stringify({ mission: 'agent-1', state: { finished: true } }));
  assert.equal(hasCompletedSimulationRun('agent-1', mockStorage), true);
  assert.equal(hasCompletedSimulationRun('agent-2', mockStorage), false);

  saveMissionCoordinationMeta('agent-1', { clarificationCount: 3, choices: [] }, mockStorage);
  assert.deepEqual(loadMissionCoordinationMeta('agent-1', mockStorage), { clarificationCount: 3, choices: [] });
});
