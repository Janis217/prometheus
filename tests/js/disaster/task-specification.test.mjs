import { test } from 'node:test';
import assert from 'node:assert/strict';
import { taskSpecification, taskSpecificationText, validateMissionIntent } from '../../../src/main/resources/public/valerian/task-specification.js';
import { createRoom } from '../../../src/main/resources/public/valerian/room-world.js';
import { scenarioDocument } from '../../../src/main/resources/public/valerian/room-artifacts.js';

const mission = {missionType:'fire_hotspot_inspection', objective:'Find printed fire indicator',
  environment:'indoor_flat', revision:3, location:'R-204', searchBoundary:'R-204 interior only',
  missingInformation:[], constraints:['Stop on lost link'], operatingConditions:'No actual fire',
  approvalState:'supervisor_approved', ready:true};

test('structured intent binds the saved room and preserves explicit preferences and constraints',()=>{
  const savedRoom={id:'00000000-0000-0000-0000-000000000001',revision:4,name:'Room A',configuration:JSON.stringify(scenarioDocument(createRoom()))};
  const intent={version:1,roomId:savedRoom.id,roomRevision:4,objective:mission.objective,target:'printed_fire_indicator',
    preferences:{speed:'high',thoroughness:'balanced',carefulness:'low'},
    hardConstraints:{avoidClosedDoors:true,skipLockedDoors:true}};
  const spec=taskSpecification(mission,{savedRoom,intent});
  assert.deepEqual(spec.intent,intent);
  assert.equal(spec.simulationOptions.doors,'avoid_closed');
  assert.equal(spec.specificationStatus,'reviewable');
  assert.equal(spec.execution.started,false);
  assert.equal(Object.hasOwn(taskSpecification(mission,{savedRoom}),'intent'),false);
  assert.deepEqual(validateMissionIntent({...intent,roomRevision:5,target:null},{savedRoom,options:{doors:'open_unlocked'}}),[
    {field:'roomRevision',code:'room_mismatch'},{field:'target',code:'missing'},
    {field:'hardConstraints.avoidClosedDoors',code:'door_policy_conflict'},
  ]);
  assert.equal(taskSpecification(mission,{savedRoom,intent:{...intent,version:1.5}}).specificationStatus,'needs_clarification');
});

test('complete task remains a revision-bound specification, without invented room or execution authority', () => {
  const original = structuredClone(mission);
  const spec = taskSpecification(mission);
  assert.equal(spec.specificationStatus, 'reviewable');
  assert.equal(spec.missionRevision, 3);
  assert.equal(spec.room.configuration, null);
  assert.equal(spec.room.binding, 'not_bound');
  assert.deepEqual(spec.execution, {mode:'simulation_only', started:false, roomSimulatorReady:false});
  assert.ok(spec.requiredSensing.includes('visibility_observation'));
  assert.ok(spec.requiredBehaviour.includes('open_door'));
  assert.match(taskSpecificationText(spec), /Room: R-204/);
  spec.constraints.push('edit');
  assert.deepEqual(mission, original);
});

test('incomplete task identifies clarification rather than claiming readiness', () => {
  const spec = taskSpecification({...mission, location:'', missingInformation:['location','platformSafety'],
    question:'Which room and platform declarations?', approvalState:'not_requested', ready:false});
  assert.equal(spec.specificationStatus, 'needs_clarification');
  assert.match(taskSpecificationText(spec), /Clarify: location, platformSafety/);
  assert.equal(spec.clarification, 'Which room and platform declarations?');
});

test('ambiguous or unsupported task cannot silently become the fire-image task', () => {
  for (const changes of [{objective:'Find something'}, {missionType:'missing_person_search'}, {environment:'outdoor_open'}]) {
    const spec = taskSpecification({...mission, ...changes});
    assert.equal(spec.specificationStatus, 'unsupported');
    assert.match(taskSpecificationText(spec), /supports one task/);
    assert.equal(spec.execution.roomSimulatorReady, false);
  }
  assert.equal(taskSpecification(null), null);
});

test('blocked safety state cannot become a reviewable simulation specification', () => {
  const spec = taskSpecification({...mission, approvalState:'blocked'});
  assert.equal(spec.specificationStatus, 'blocked');
  assert.match(taskSpecificationText(spec), /resolve hazards/);
});
