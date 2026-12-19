import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRoom,place,removeObject,visibleCells,applyObstacleMoves} from '../../../src/main/resources/public/valerian/room-world.js';
import {validatedRoom,runDocument} from '../../../src/main/resources/public/valerian/room-artifacts.js';
import {validateMissionIntent} from '../../../src/main/resources/public/valerian/task-specification.js';
import {startSimulation,act,stepSimulation,simulationPilotTurn,applyPilotChoice,robotMapSnapshot,defaultSimulationOptions} from '../../../src/main/resources/public/valerian/room-simulation.js';

const spec={task:'inspect_room_for_printed_fire_indicator',specificationStatus:'reviewable',
  intent:{target:'window',additionalTargets:['first_aid_kit','extinguisher']},
  simulationOptions:{...defaultSimulationOptions,searchGoal:'all'}};

test('window faces share corners, robot starts and furniture destinations without displacing solids',()=>{
  const room=createRoom();
  place(room,'window',0,0,{side:'north'});place(room,'window',0,0,{side:'west'});
  place(room,'window',1,0);place(room,'chair',1,1);
  room.obstacleMoves=[{action:1,objectId:'object-4',x:1,y:0}];
  const run=startSimulation(validatedRoom(room),spec);
  assert.equal(act(run,'move').response.code,'OBSTACLE_BLOCKED');
  assert.equal(robotMapSnapshot(run).cells[1].symbol,'chair');
  assert.deepEqual(robotMapSnapshot(run).cells[0].windows,['north','west']);
  const map=simulationPilotTurn(run).observation.map;
  assert.equal(map.objectsByCell['1,0'].type,'chair');
  assert.equal(map.windows.length,3);
  assert.equal(applyObstacleMoves(room,1)[0].status,'applied');
  assert.throws(()=>place(room,'window',0,0,{side:'west'}));
  delete room.objects[0].side;
  assert.equal(validatedRoom(room).objects[0].side,'north');
  room.objects[0].side='west';
  assert.throws(()=>validatedRoom(room),/one window/);
});

test('windows require physical support on the selected side, including L-shaped and interior walls',()=>{
  const room=createRoom('l_shaped');
  place(room,'window',3,5,{side:'east'});
  place(room,'wall',2,2);
  place(room,'window',1,2,{side:'east'});
  assert.throws(()=>place(room,'window',1,2,{side:'south'}));
  assert.throws(()=>place(room,'window',2,2,{side:'west'}));
  room.objects.reverse();
  assert.deepEqual(validatedRoom(room),room);
  const unsupported=structuredClone(room);
  unsupported.objects.splice(1,1);
  assert.throws(()=>validatedRoom(unsupported),/wall slot/);
  removeObject(room,room.objects[1]);
  assert.deepEqual(room.objects.map(o=>o.id),['object-1']);
});

test('custom geometry, range, equipment and debris are validated and resolved per run',()=>{
  const room=createRoom('custom',{width:10,height:4});
  room.sightRange=2;
  place(room,'extinguisher',1,0);
  place(room,'window',4,0);
  room.objects[0].candidatePositions=[{x:1,y:0},{x:4,y:0}];
  for(const [x,type] of ['alarm','exit_sign','debris','first_aid_kit'].entries())place(room,type,x,3);
  const saved=validatedRoom(room);
  for(const change of [{sightRange:17},{sightRange:1.5},{width:13},{height:2}])assert.throws(()=>validatedRoom({...room,...change}));
  const near=startSimulation(saved,spec,{random:()=>0}),far=startSimulation(saved,spec,{random:()=>0.99});
  assert.equal(act(near,'move').response.code,'OBSTACLE_BLOCKED');
  assert.equal(act(far,'observe').perception.objects.length,0);
  assert.equal(act(far,'move').success,true);
  assert.equal(visibleCells(far.room).has('4,0'),false);
  act(far,'move');
  assert.equal(visibleCells(far.room).has('4,0'),true);
  assert.equal(runDocument(far).initialRoom.objects[0].x,4);
  assert.deepEqual(saved,room);
});

for(const pilot of [false,true])test('mixed searches record actual target types and wall faces with pilot='+pilot,()=>{
  const room=createRoom('custom',{width:5,height:4});
  place(room,'window',0,0,{side:'north'});place(room,'window',0,0,{side:'west'});
  place(room,'first_aid_kit',1,0);place(room,'extinguisher',3,2);place(room,'chair',2,1);
  for(const searchGoal of ['first','all']){
    const run=startSimulation(room,{...spec,simulationOptions:{...spec.simulationOptions,searchGoal}},{random:()=>0});
    for(let i=0;i<80&&run.phase==='running';i++){
      if(pilot)applyPilotChoice(run,simulationPilotTurn(run).candidates[0]);
      else stepSimulation(run);
    }
    assert.equal(run.phase,'completed');
    const findings=run.events.at(-1).call.parameters.findings;
    if(searchGoal==='first')assert.equal(findings.length,1);
    else{
      assert.deepEqual(findings.map(f=>f.type).sort(),['extinguisher','first_aid_kit','window','window']);
      assert.deepEqual(findings.filter(f=>f.type==='window').map(f=>f.position.side).sort(),['north','west']);
    }
    for(const f of findings)assert.equal(run.events.find(e=>e.targetId===f.objectId&&e.action==='take_photo').call.parameters.subject,f.type);
  }
});

test('extra targets cannot introduce unknown or duplicate types',()=>{
  for(const additionalTargets of [['window'],['rescue'],['alarm','alarm'],'chair']){
    const issues=validateMissionIntent({...spec.intent,additionalTargets},{savedRoom:{}});
    assert.ok(issues.some(i=>i.field==='target'&&i.code==='unsupported'));
  }
});
