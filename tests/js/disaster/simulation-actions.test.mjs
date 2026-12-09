import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRoom,place,startSimulation,act,stepSimulation,executeAction} from '../../../src/main/resources/public/valerian/room-simulation.js';
import {createActionRequest,doorToolKitId,formatActionCall} from '../../../src/main/resources/public/valerian/simulation-actions.js';
import {runDocument} from '../../../src/main/resources/public/valerian/room-artifacts.js';
const spec={task:'inspect_room_for_printed_fire_indicator',specificationStatus:'reviewable',missionRevision:3,
  savedMission:{id:'mission-a',name:'Test',configuredRevision:3}};
function finish(run){for(let i=0;i<514&&run.phase==='running';i++)stepSimulation(run);return run;}

test('move and turn are correlated function calls with compass direction, distance and actual poses',()=>{
  const room=createRoom();room.robot={x:2,y:2,heading:1};const run=startSimulation(room,spec);
  for(const direction of ['east','south','west','north']){
    const moved=act(run,'move');
    assert.equal(moved.call.function,'move');assert.equal(moved.call.parameters.direction,direction);
    assert.equal(moved.call.parameters.distanceMeters,1);
    assert.deepEqual(moved.call.parameters.from,{x:moved.response.poseBefore.x,y:moved.response.poseBefore.y});
    assert.deepEqual(moved.call.parameters.to,{x:moved.pose.x,y:moved.pose.y});
    assert.equal(moved.response.requestId,moved.call.id);assert.equal(moved.response.status,'succeeded');
    assert.equal(moved.response.code,'OK');assert.equal(moved.response.mode,'simulation');
    assert.match(formatActionCall(moved.call),new RegExp(`move\\(direction="${direction}", distanceMeters=1`));
    const turned=act(run,'turn');assert.equal(turned.call.parameters.angleDegrees,90);assert.equal(turned.call.parameters.direction,'clockwise');
  }
  assert.deepEqual(room.robot,{x:2,y:2,heading:1});
});

test('door, wall and furniture failures are typed results with no movement',()=>{
  const room=createRoom();place(room,'door',1,0,{locked:true});const run=startSimulation(room,spec);
  const door=act(run,'open_door',room.objects[0].id);
  assert.deepEqual(door.call.parameters,{doorId:'object-1',position:{x:1,y:0},force:false});
  assert.equal(door.response.code,'DOOR_LOCKED');assert.equal(door.response.status,'blocked');
  const move=act(run,'move');assert.equal(move.response.code,'DOOR_CLOSED');assert.equal(move.response.data.distanceMovedMeters,0);
  assert.deepEqual(move.response.poseBefore,move.response.poseAfter);
  const wall=createRoom();wall.robot.heading=0;
  assert.equal(act(startSimulation(wall,spec),'move').response.code,'WALL_BLOCKED');
  const furniture=createRoom();place(furniture,'chair',1,0);
  assert.equal(act(startSimulation(furniture,spec),'move').response.code,'OBSTACLE_BLOCKED');
});

test('oriented doors reverse push and pull on opposite sides and allow a corrected attempt',()=>{
  for(const [x,heading,wrong,required] of [[1,1,'pull','push'],[3,3,'push','pull']]){
    const room=createRoom();room.robot={x,y:2,heading};place(room,'door',2,2,{opensToward:'east'});
    const run=startSimulation(room,spec),door=room.objects[0];
    const attempt=act(run,'open_door',door.id,'operator',{method:wrong});
    assert.equal(attempt.response.code,'DOOR_WRONG_METHOD');
    assert.equal(attempt.response.retryable,true);
    assert.deepEqual(attempt.response.data,{doorId:door.id,open:false,attemptedMethod:wrong,requiredMethod:required});
    assert.equal(run.room.objects[0].open,false);
    assert.equal(act(run,'move').response.code,'DOOR_CLOSED');
    const retry=act(run,'open_door',door.id,'operator',{method:required});
    assert.equal(retry.response.data.method,required);
    assert.equal(act(run,'move').success,true);
  }
});

test('a perpendicular approach returns a retryable door-side result',()=>{
  const room=createRoom();room.robot={x:2,y:1,heading:2};place(room,'door',2,2,{opensToward:'east'});
  const run=startSimulation(room,spec);
  const attempt=act(run,'open_door',room.objects[0].id,'operator',{method:'push'});
  assert.equal(attempt.response.code,'DOOR_WRONG_SIDE');
  assert.equal(attempt.response.retryable,true);
  assert.equal(run.room.objects[0].open,false);
});

test('report findings consumes captured evidence positions and includes mission and recipient parameters',()=>{
  const room=createRoom();place(room,'fire_picture',1,0);const run=startSimulation(room,spec);
  const photo=act(run,'take_photo','object-1');assert.equal(photo.response.data.photoId,'simulated-photo:object-1');
  run.room.objects[0].x=5;run.room.objects[0].y=5; // Later world movement cannot rewrite the captured evidence.
  const request=createActionRequest(run,'report_findings',null,'test');
  request.parameters.findings=request.parameters.findings.map(({objectId,type,position,evidence})=>({position,evidence,type,objectId}));
  const report=executeAction(run,request);
  assert.equal(report.call.parameters.missionId,'mission-a');assert.equal(report.call.parameters.missionRevision,3);
  assert.equal(report.call.parameters.recipient,'supervisor');
  assert.deepEqual(report.call.parameters.findings[0].position,{x:1,y:0});
  assert.equal(report.call.parameters.findings[0].evidence.type,'simulated_photo');
  assert.deepEqual(report.response.data.findings,report.call.parameters.findings);
  assert.match(formatActionCall(report.call),/report_findings\(missionId="mission-a"/);
});

test('an obstacle moving into the path between planning and execution blocks that move and causes replanning',()=>{
  const room=createRoom();place(room,'chair',3,3);place(room,'fire_picture',5,0);place(room,'picture',1,1);
  let inserted=false;
  const run=startSimulation(room,spec,{beforeAction:({request,world})=>{
    if(request.function==='move'&&!inserted){inserted=true;Object.assign(world.objects[0],{x:1,y:0});}
  }});
  const first=stepSimulation(run);
  assert.equal(first.response.code,'OBSTACLE_BLOCKED');assert.equal(first.response.retryable,true);
  assert.deepEqual(first.call.parameters.to,{x:1,y:0});assert.deepEqual(first.pose,{x:0,y:0,heading:1});
  assert.ok(first.perceptionAfter.objects.some(object=>object.type==='chair'&&object.x===1&&object.y===0));
  finish(run);assert.equal(run.phase,'completed');
  const replanned=run.events[1].decision;
  assert.deepEqual(replanned.replan,{afterSequence:1,feedback:'OBSTACLE_BLOCKED',previousStep:{heading:1}});
  assert.notEqual(replanned.selected.step.heading,1);
  const report=runDocument(run);
  assert.deepEqual(report.events[1].decision,replanned);
  assert.equal(report.summary.replanCount,1);
  report.events[1].decision.selected.time=999;
  assert.notEqual(replanned.selected.time,999);
  assert.ok(run.events.some(event=>event.action==='move'&&event.success&&event.pose.y>0));
  assert.deepEqual(room.objects[0],{id:'object-1',type:'chair',x:3,y:3});
});

test('injected action faults are recorded and a non-retryable actuator failure stops the run',()=>{
  const room=createRoom();place(room,'fire_picture',5,0);
  const run=startSimulation(room,spec,{beforeAction:({request})=>request.function==='move'?{status:'failed',code:'ACTUATOR_FAULT',message:'Simulated wheel fault.',retryable:false}:null});
  const event=stepSimulation(run);assert.equal(event.response.code,'ACTUATOR_FAULT');
  assert.equal(event.response.status,'failed');assert.equal(run.phase,'failed');assert.equal(event.response.phaseAfter,'failed');
  assert.deepEqual(run.room.robot,room.robot);assert.throws(()=>stepSimulation(run),/finished/);
});

test('terminal step limit results are complete before logging and exports retain isolated request/result data',()=>{
  const room=createRoom();place(room,'fire_picture',1,0);
  const run=startSimulation(room,{...spec,simulationOptions:{version:1,searchGoal:'all',evidence:'observation',doors:'open_unlocked',stepLimit:1}});
  stepSimulation(run);const stopped=stepSimulation(run);
  assert.deepEqual(stopped.call.parameters,{reason:'step_limit'});assert.equal(stopped.response.code,'STEP_LIMIT');
  assert.equal(stopped.response.phaseAfter,'partial');assert.equal(stopped.response.data.findings.length,1);
  assert.equal(stopped.response.message,stopped.reason);assert.deepEqual(stopped.result,stopped.response.data);
  const report=runDocument(run);assert.equal(report.actionProtocolVersion,1);
  report.events[0].call.parameters.targetId='changed';assert.equal(run.events[0].call.parameters.targetId,'object-1');
});

test('invalid, replayed or fabricated calls cannot execute unreported movement or invented findings',()=>{
  const room=createRoom(),run=startSimulation(room,spec);
  const valid=createActionRequest(run,'move',null,'test');executeAction(run,valid);
  assert.throws(()=>executeAction(run,valid),/out-of-sequence/);
  const before={...run.room.robot},invalid=createActionRequest(run,'move',null,'test');invalid.parameters.distanceMeters=2;
  const rejected=executeAction(run,invalid);assert.equal(rejected.response.code,'INVALID_ARGUMENT');assert.deepEqual(run.room.robot,before);
  const other=startSimulation(room,spec),fake=createActionRequest(other,'report_findings',null,'test');fake.parameters.findings=[{objectId:'invented'}];
  assert.equal(executeAction(other,fake).response.code,'INVALID_ARGUMENT');
  const all=startSimulation(room,{...spec,simulationOptions:{version:1,searchGoal:'all',evidence:'photo',doors:'open_unlocked',stepLimit:512}});
  const badSchema=createActionRequest(all,'move',null,'test');badSchema.schemaVersion=2;
  assert.throws(()=>executeAction(all,badSchema),/Invalid or out-of-sequence/);assert.equal(all.sequence,0);
  place(all.room,'fire_picture',1,0);act(all,'take_photo','object-1');
  const falseComplete=createActionRequest(all,'report_findings',null,'test');falseComplete.parameters.coverage='first_finding';falseComplete.parameters.partial=false;
  assert.equal(executeAction(all,falseComplete).response.code,'INVALID_ARGUMENT');assert.notEqual(all.phase,'completed');
});

test('manipulation placeholders are explicit not-implemented functions, without pretend world effects',()=>{
  const room=createRoom();place(room,'chair',1,0);const run=startSimulation(room,spec);
  for(const name of ['fetch','pick_up']){
    const event=act(run,name,'object-1');assert.equal(event.call.parameters.objectId,'object-1');
    assert.equal(event.response.status,'not_implemented');assert.equal(event.response.data.worldChanged,false);assert.equal(event.success,false);
  }
  assert.deepEqual(run.room,room);
});

test('door tool pickup requires the original starting tile and resets with each run',()=>{
  const room=createRoom();place(room,'robot',2,2);
  const run=startSimulation(room,spec);
  assert.deepEqual(run.inventory,{doorTools:false});
  act(run,'move');
  const unreachable=act(run,'pick_up',doorToolKitId);
  assert.equal(unreachable.response.code,'OUT_OF_REACH');
  assert.deepEqual(unreachable.call.parameters,{objectId:doorToolKitId,position:{x:2,y:2}});
  assert.deepEqual(run.inventory,{doorTools:false});
  act(run,'turn');act(run,'turn');act(run,'move');
  const pickup=act(run,'pick_up',doorToolKitId);
  assert.equal(pickup.success,true);
  assert.deepEqual(pickup.response.data.inventory,{doorTools:true});
  assert.equal(act(run,'pick_up',doorToolKitId).response.code,'ALREADY_CARRYING_TOOLS');
  assert.deepEqual(runDocument(run).finalState.inventory,{doorTools:true});
  assert.deepEqual(startSimulation(room,spec).inventory,{doorTools:false});
  assert.equal(Object.hasOwn(room,'inventory'),false);
});

test('tool-openable and resistant locks have identical observations until a valid tool attempt',()=>{
  const results=[true,false,undefined].map(toolsCanOpen=>{
    const room=createRoom();place(room,'door',1,0,{locked:true,toolsCanOpen,opensToward:'east'});
    const run=startSimulation(room,spec),doorId=room.objects[0].id;
    act(run,'observe');
    assert.equal(act(run,'open_door',doorId).response.code,'DOOR_LOCKED');
    assert.equal(act(run,'use_door_tools',doorId).response.code,'TOOLS_REQUIRED');
    act(run,'pick_up',doorToolKitId);
    assert.equal(act(run,'use_door_tools',doorId,'operator',{method:'pull'}).response.code,'DOOR_WRONG_METHOD');
    const before=structuredClone(run.events);
    const attempt=act(run,'use_door_tools',doorId);
    assert.equal(attempt.call.parameters.method,'push');
    assert.equal(attempt.response.code,toolsCanOpen?'OK':'DOOR_TOOL_RESISTED');
    assert.deepEqual(run.failedDoors,toolsCanOpen?[]:[doorId]);
    assert.equal(run.room.objects[0].open,!!toolsCanOpen);
    assert.equal(run.room.objects[0].locked,!toolsCanOpen);
    assert.equal(run.inventory.doorTools,true);
    assert.equal(act(run,'move').success,!!toolsCanOpen);
    assert.doesNotMatch(JSON.stringify(run.events),/toolsCanOpen/);
    return before;
  });
  assert.deepEqual(results[0],results[1]);
  assert.deepEqual(results[0],results[2]);
});

test('door tools require a reachable lock and obey the mission door policy',()=>{
  const room=createRoom();place(room,'door',3,0,{locked:true,toolsCanOpen:true});
  const run=startSimulation(room,spec);
  act(run,'pick_up',doorToolKitId);
  assert.equal(act(run,'use_door_tools',room.objects[0].id).response.code,'OUT_OF_REACH');
  const options={version:1,searchGoal:'first',evidence:'photo',doors:'avoid_closed',stepLimit:512};
  const adjacent=createRoom();place(adjacent,'door',1,0,{locked:true,toolsCanOpen:true});
  const avoiding=startSimulation(adjacent,{...spec,simulationOptions:options});
  act(avoiding,'pick_up',doorToolKitId);
  assert.equal(act(avoiding,'use_door_tools',adjacent.objects[0].id).response.code,'DOOR_POLICY');
  assert.equal(avoiding.room.objects[0].open,false);
});

test('relocating light obstacles updates their pose and exports the elapsed time',()=>{
  for(const type of ['chair','bin']){
    const room=createRoom();place(room,type,1,0);place(room,'door',2,0,{open:true});
    const run=startSimulation(room,spec),objectId=room.objects[0].id;
    const event=act(run,'relocate_obstacle',objectId,'operator',{destination:{x:1,y:1}});
    assert.deepEqual(event.call.parameters,{objectId,position:{x:1,y:0},destination:{x:1,y:1}});
    assert.equal(event.response.requestId,event.call.id);
    assert.deepEqual(event.response.data,{objectId,type,from:{x:1,y:0},to:{x:1,y:1},elapsedSeconds:2});
    assert.deepEqual(event.response.poseBefore,event.response.poseAfter);
    assert.ok(event.perceptionAfter.objects.some(object=>object.id===objectId&&object.y===1));
    assert.equal(act(run,'move').success,true);
    const report=runDocument(run);
    assert.deepEqual(report.events[0].response.data,event.response.data);
    assert.equal(report.initialRoom.objects[0].y,0);
    assert.equal(report.finalState.objects[0].y,1);
    assert.equal(room.objects[0].y,0);
  }
});

test('relocation rejects occupied, nonadjacent and out-of-reach destinations or obstacles',()=>{
  const room=createRoom();place(room,'bin',1,0);place(room,'cabinet',1,1);place(room,'chair',3,0);
  const run=startSimulation(room,spec);
  const relocate=(id,x,y)=>act(run,'relocate_obstacle',id,'operator',{destination:{x,y}}).response.code;
  assert.equal(relocate('object-1',1,1),'DESTINATION_OCCUPIED');
  assert.equal(relocate('object-1',0,0),'DESTINATION_OCCUPIED');
  assert.equal(relocate('object-1',1,2),'INVALID_DESTINATION');
  assert.equal(relocate('object-1',1,-1),'INVALID_DESTINATION');
  assert.equal(relocate('object-3',3,1),'OUT_OF_REACH');
  assert.deepEqual(run.room,room);
});

test('a scheduled move can take a relocation destination before the robot clears the doorway approach',()=>{
  const room=createRoom();place(room,'robot',0,1);
  place(room,'bin',1,1);place(room,'door',1,2,{open:true});place(room,'chair',4,4);
  const [bin,door,chair]=room.objects;
  room.obstacleMoves=[{action:1,objectId:chair.id,x:1,y:0}];
  const run=startSimulation(room,spec);
  const relocate=(x,y)=>act(run,'relocate_obstacle',bin.id,'operator',{destination:{x,y}});
  const conflict=relocate(1,0);
  assert.equal(conflict.response.code,'DESTINATION_OCCUPIED');
  assert.equal(conflict.response.retryable,true);
  assert.deepEqual(conflict.worldChanges,[{
    objectId:chair.id,action:1,from:{x:4,y:4},to:{x:1,y:0},status:'applied',reason:'Scheduled obstacle move applied.',
  }]);
  assert.deepEqual(run.room.objects[0],bin);
  assert.equal(act(run,'move').response.code,'OBSTACLE_BLOCKED');
  assert.equal(relocate(2,1).response.code,'OK');
  assert.equal(act(run,'move').success,true);
  act(run,'turn');
  assert.equal(act(run,'move').success,true);
  assert.deepEqual(run.room.robot,{x:door.x,y:door.y,heading:2});
  const report=runDocument(run);
  assert.equal(report.events[0].response.code,'DESTINATION_OCCUPIED');
  assert.equal(report.events[0].perceptionAfter.objects.find(object=>object.id===bin.id).x,1);
  assert.equal(report.finalState.objects[0].x,2);
});

test('heavy relocation models immovable, slow and rare damage outcomes',()=>{
  const scenarios=[
    {draws:[0.1],code:'OBSTACLE_IMMOVABLE',time:3},
    {draws:[0.5,0.5],code:'OK',time:6,damage:{object:false,robot:false}},
    {draws:[0.5,0.01],code:'OK',time:6,damage:{object:true,robot:false}},
    {draws:[0.5,0.025],code:'OK',time:6,damage:{object:false,robot:true}},
  ];
  for(const type of ['table','cabinet'])for(const {draws,code,time,damage} of scenarios){
    const room=createRoom();place(room,type,1,0);
    const remaining=[...draws],run=startSimulation(room,spec,{random:()=>remaining.shift()});
    const relocate=()=>act(run,'relocate_obstacle','object-1','operator',{destination:{x:1,y:1}});
    const event=relocate();
    assert.equal(event.response.code,code);
    assert.equal(event.response.data.elapsedSeconds,time);
    assert.equal(run.room.objects[0].y,damage?1:0);
    assert.deepEqual(event.response.data.damage,damage);
    assert.deepEqual(run.room.robot,room.robot);
    if(!damage)assert.equal(relocate().response.data.elapsedSeconds,0);
    assert.equal(remaining.length,0);
    assert.deepEqual(runDocument(run).finalState.damage,{
      robot:damage?.robot?1:0,objects:damage?.object?{'object-1':1}:{},
    });
    assert.deepEqual(runDocument(run).finalState.immovableObstacleIds,damage?[]:['object-1']);
    assert.deepEqual(startSimulation(room,spec).damage,{robot:0,objects:{}});
    assert.equal(room.objects[0].y,0);
  }
});

test('a target moving after planning rejects the stale call and permits a fresh observed call',()=>{
  const room=createRoom();place(room,'door',1,0);let moved=false;
  const run=startSimulation(room,spec,{beforeAction:({request,world})=>{
    if(request.function==='open_door'&&!moved){world.objects[0].x=0;world.objects[0].y=1;moved=true;}
  }});
  const stale=act(run,'open_door','object-1');
  assert.equal(stale.response.code,'TARGET_MOVED');assert.equal(stale.response.retryable,true);
  assert.equal(run.room.objects[0].open,false);assert.deepEqual(stale.call.parameters.position,{x:1,y:0});
  const fresh=act(run,'open_door','object-1');assert.equal(fresh.response.status,'succeeded');
  assert.deepEqual(fresh.call.parameters.position,{x:0,y:1});assert.equal(room.objects[0].open,false);
});

test('a throwing scenario hook produces a terminal auditable executor failure',()=>{
  const room=createRoom();const run=startSimulation(room,spec,{beforeAction(){throw new Error('Scenario fault');}});
  const event=act(run,'move');assert.equal(event.response.code,'EXECUTOR_ERROR');assert.equal(run.phase,'failed');
  assert.deepEqual(event.response.poseBefore,event.response.poseAfter);
  const report=runDocument(run);assert.equal(report.phase,'failed');assert.equal(report.events[0].response.requestId,event.call.id);
  assert.equal(report.events[0].response.message,'Simulation executor failed: Scenario fault');
});
