import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRoom,place,startSimulation,stepSimulation,act,simulationPilotTurn,applyPilotChoice,defaultSimulationOptions} from '../../../src/main/resources/public/valerian/room-simulation.js';
import {runDocument} from '../../../src/main/resources/public/valerian/room-artifacts.js';
import {findingParameters} from '../../../src/main/resources/public/valerian/simulation-actions.js';
import {validateMissionIntent} from '../../../src/main/resources/public/valerian/task-specification.js';

function setup(room,intent={},options={}){
  return startSimulation(room,{task:'inspect_room_for_objects',specificationStatus:'reviewable',
    intent:{target:'printed_fire_indicator',nearbyRadius:2,nearbyTypes:['window'],...intent},
    simulationOptions:{...defaultSimulationOptions,evidence:'observation',...options}},{random:()=>0});
}
function finish(run,pilot){
  while(run.phase==='running'&&run.events.length<150){
    if(pilot)applyPilotChoice(run,simulationPilotTurn(run).candidates[0]);
    else stepSimulation(run);
  }
  assert.equal(run.events.at(-1).action,'report_findings',run.events.slice(-8).map(e=>e.reason).join(' '));
  assert.equal(run.room.robot.x,0);
  assert.equal(run.room.robot.y,0);
  return run.events.at(-1).response.data.findings;
}
for(const pilot of [false,true]){
  test('window check is independent for every fire picture, pilot='+pilot,()=>{
    const room=createRoom();
    place(room,'fire_picture',1,0);
    place(room,'fire_picture',4,4);
    place(room,'window',3,0,{side:'north'});
    place(room,'alarm',2,1);
    place(room,'chair',3,1);
    const run=setup(room,{}, {searchGoal:'all'});
    const findings=finish(run,pilot);
    assert.equal(run.phase,'completed');
    assert.equal(findings.length,2);
    assert.deepEqual(run.photographed,[]);
    const a=findings.find(f=>f.position.x===1),b=findings.find(f=>f.position.x===4);
    assert.equal(a.nearby.checks[0].status,'yes');
    assert.deepEqual(a.nearby.objects.map(o=>[o.type,o.distance,o.direction,o.position.side]),
      [['alarm',1.41,'southeast',undefined],['window',2,'east','north']]);
    assert.equal(b.nearby.checks[0].status,'no');
    assert.deepEqual(runDocument(run).summary.findingDetails,findings);
  });

  test('a first-match photo triggers further observation before returning, pilot='+pilot,()=>{
    const room=createRoom();room.sightRange=1;
    place(room,'exit_sign',1,0);
    place(room,'window',3,0,{side:'north'});
    place(room,'exit_sign',2,1);
    const run=setup(room,{target:'exit_sign',nearbyTypes:['window','printed_fire_indicator']},{evidence:'photo'});
    const findings=finish(run,pilot);
    assert.equal(findings.length,1);
    assert.equal(run.phase,'completed');
    assert.equal(run.photographed.length,1);
    assert.ok(!run.events.find(e=>e.action==='take_photo').perception.objects.some(o=>o.type==='window'));
    assert.deepEqual(findings[0].nearby.checks.map(c=>c.status),['yes','no']);
    assert.ok(findings[0].nearby.objects.some(o=>o.type==='exit_sign'));
  });

  test('a wall hides a window, so absence stays unknown even at the entry, pilot='+pilot,()=>{
    const room=createRoom();
    place(room,'fire_picture',1,0);
    for(let y=0;y<6;y++)place(room,'wall',2,y);
    place(room,'window',3,0,{side:'west'});
    const run=setup(room,{nearbyTypes:['wall','window']});
    const [finding]=finish(run,pilot);
    assert.equal(run.phase,'partial');
    assert.equal(finding.nearby.complete,false);
    assert.deepEqual(finding.nearby.checks.map(c=>c.status),['yes','unknown']);
    assert.ok(!finding.nearby.objects.some(o=>o.type==='window'));
  });
}

test('corner windows share a tile with a finding and count separately, and doors keep only observable state',()=>{
  const room=createRoom();
  place(room,'alarm',5,0);
  place(room,'window',5,0,{side:'north'});
  place(room,'window',5,0,{side:'east'});
  place(room,'door',5,1,{locked:true,toolsCanOpen:false});
  const run=setup(room,{target:'alarm',nearbyTypes:['door','window']});
  act(run,'record_observation','object-1');
  const [finding]=findingParameters(run);
  assert.deepEqual(finding.nearby.checks.map(c=>c.observedCount),[1,2]);
  assert.deepEqual(finding.nearby.objects.map(o=>o.position.side),['north','east',undefined]);
  assert.equal(finding.nearby.objects[2].state,'locked');
  assert.equal(finding.nearby.checks[1].nearestDistance,0);
  assert.ok(!JSON.stringify(finding).includes('toolsCanOpen'));
});

test('step limits keep incomplete evidence and never expose unseen objects',()=>{
  const room=createRoom();room.smoke=true;
  place(room,'fire_picture',1,0);place(room,'window',3,0);
  const run=setup(room,{}, {stepLimit:1});
  stepSimulation(run);stepSimulation(run);
  assert.equal(run.phase,'partial');
  assert.equal(run.events.at(-1).response.code,'STEP_LIMIT');
  const [finding]=runDocument(run).summary.findingDetails;
  assert.equal(finding.nearby.checks[0].status,'unknown');
  assert.deepEqual(finding.nearby.objects,[]);
});

test('the exported report preserves the last observation when a chair moves during reporting',()=>{
  const room=createRoom();
  place(room,'fire_picture',1,0);place(room,'chair',2,0);
  room.obstacleMoves=[{action:2,objectId:'object-2',x:4,y:0}];
  const run=setup(room,{nearbyTypes:null});
  act(run,'record_observation','object-1');
  const event=act(run,'report_findings');
  assert.equal(run.room.objects[1].x,4);
  const details=runDocument(run).summary.findingDetails;
  assert.deepEqual(details,event.response.data.findings);
  assert.equal(details[0].nearby.objects[0].position.x,2);
  assert.deepEqual(details[0].nearby.checks,[]);
});

test('reject invalid nearby settings, allow old missions without them',()=>{
  const errors=intent=>validateMissionIntent(intent,{savedRoom:{}}).filter(i=>i.field.startsWith('nearby'));
  assert.deepEqual(errors({}),[]);
  for(const nearbyRadius of [0,17,1.5,'2',null])assert.ok(errors({nearbyRadius,nearbyTypes:['window']}).length);
  for(const nearbyTypes of [['vehicle'],['window','window'],'door'])assert.ok(errors({nearbyRadius:2,nearbyTypes}).length);
});
