import {test} from 'node:test';
import assert from 'node:assert/strict';
import {act,createRoom,place,startSimulation,stepSimulation} from '../../../src/main/resources/public/valerian/room-simulation.js';
import {validatedRoom,scenarioDocument,parseScenario,saveRoom,loadRoom,runDocument} from '../../../src/main/resources/public/valerian/room-artifacts.js';

test('portable scenarios preserve all template geometry, states and starting pose without binding a task',()=>{
  for(const shape of ['square','rectangle','l_shaped']){
    const room=createRoom(shape);room.smoke=true;place(room,'robot',0,1);room.robot.heading=3;
    place(room,'door',1,0,{locked:true,open:false});place(room,'door',2,0,{locked:false,open:true});
    place(room,'window',3,0);place(room,'picture',4,0);place(room,'fire_picture',5,0);place(room,'table',2,2);place(room,'chair',3,2);
    place(room,'fire_picture',1,2);place(room,'picture',2,3);
    place(room,'wall',3,3);
    place(room,'door',2,1,{locked:true,toolsCanOpen:true});place(room,'door',3,1,{locked:true,toolsCanOpen:false});
    place(room,'door',2,4,{randomizeOnStart:true,opensToward:'north'});
    place(room,'door',3,4,{opensToward:'south'});
    place(room,'bin',1,4);place(room,'cabinet',1,3);
    assert.throws(()=>place(room,'window',1,3),/wall slot/);
    const document=scenarioDocument(room),restored=parseScenario(JSON.stringify(document));
    assert.deepEqual(restored,room);
    restored.objects[0].locked=false;
    assert.equal(room.objects[0].locked,true);
    assert.equal(document.specification,undefined);
  }
});

test('imports reject invalid geometry, collisions, IDs, states and unsupported schema',()=>{
  const original=createRoom();place(original,'door',1,0);place(original,'fire_picture',5,0);place(original,'window',3,0);
  const mutations=[r=>r.width=999,r=>r.revision=-1,r=>r.shape='constructor',r=>r.shape=['square'],r=>r.smoke='true',
    r=>r.robot.heading=9,r=>r.robot.x=-1,r=>r.objects[0].locked='false',r=>r.objects[0].toolsCanOpen='true',
    r=>r.objects[0].randomizeOnStart='true',r=>r.objects[0].opensToward='up',r=>r.objects[0].type='unknown',
    r=>r.objects[0].x=0,r=>r.objects[0].id='object-900',r=>r.objects[1].id=r.objects[0].id,
    r=>{r.objects[2].x=3;r.objects[2].y=1;},
    r=>r.schemaVersion=9,r=>r.objects.push(null)];
  for(const mutate of mutations){const bad=structuredClone(original);mutate(bad);assert.throws(()=>validatedRoom(bad));}
  assert.throws(()=>parseScenario('broken JSON'));
  assert.throws(()=>parseScenario(JSON.stringify({...scenarioDocument(original),version:2})));
  assert.throws(()=>parseScenario(' '.repeat(65537)));
});

test('import reconstructs only known room fields and cannot load run or approval data',()=>{
  const room=createRoom();room.ready=true;room.accessCode='not-a-real-code';room.robot.secret='ignored';
  const document=scenarioDocument(room);document.supervisorToken='ignored';
  const restored=parseScenario(JSON.stringify(document));
  assert.deepEqual(restored,createRoom());
  assert.throws(()=>parseScenario(JSON.stringify({format:'prometheus.room-run',version:1,room})));
});

test('fire picture candidates round-trip and reserve distinct free room slots',()=>{
  const room=createRoom('l_shaped');
  place(room,'fire_picture',1,1);place(room,'fire_picture',2,1);place(room,'chair',3,1);
  room.objects[0].candidatePositions=[{x:1,y:1},{x:1,y:2},{x:1,y:3}];
  room.objects[1].candidatePositions=[{x:2,y:1},{x:2,y:2}];
  assert.deepEqual(parseScenario(JSON.stringify(scenarioDocument(room))),room);
  assert.throws(()=>place(room,'robot',1,2),/reserved/);
  assert.throws(()=>place(room,'chair',1,2),/reserved/);
  for(const position of [{x:4,y:4},{x:1,y:1},{x:2,y:2},{x:3,y:1},{x:0,y:0},{x:1.5,y:2}]){
    const invalid=structuredClone(room);
    invalid.objects[0].candidatePositions.push(position);
    assert.throws(()=>validatedRoom(invalid));
  }
  const invalid=structuredClone(room);
  invalid.objects[0].candidatePositions.shift();
  assert.throws(()=>validatedRoom(invalid),/original slot/);
});

test('run exports record one chosen slot per picture and leave the saved candidates intact',()=>{
  const room=createRoom();
  place(room,'fire_picture',1,1);place(room,'fire_picture',2,1);place(room,'fire_picture',3,1);
  room.objects[0].candidatePositions=[{x:1,y:1},{x:1,y:2}];
  room.objects[1].candidatePositions=[{x:2,y:1},{x:2,y:2}];
  const saved=scenarioDocument(room);
  const spec={task:'inspect_room_for_printed_fire_indicator',specificationStatus:'reviewable'};
  for(const [draw,expectedY] of [[0,1],[0.99,2]]){
    const run=startSimulation(room,spec,{random:()=>draw});
    const report=runDocument(run);
    assert.deepEqual(report.initialRoom.objects,[
      {id:'object-1',type:'fire_picture',x:1,y:expectedY},
      {id:'object-2',type:'fire_picture',x:2,y:expectedY},
      {id:'object-3',type:'fire_picture',x:3,y:1},
    ]);
    assert.deepEqual(report.finalState.objects,report.initialRoom.objects);
  }
  assert.deepEqual(scenarioDocument(room),saved);
});

test('run start skips occupied and invalid candidates and rejects a picture with no eligible slot',()=>{
  const room=createRoom('l_shaped');
  place(room,'fire_picture',1,1);place(room,'fire_picture',2,1);place(room,'chair',3,1);
  // Direct callers can supply a room that has bypassed scenario validation.
  room.objects[0].candidatePositions=[{x:1,y:1},{x:1,y:2}];
  const blocked=[{x:0,y:0},{x:3,y:1},{x:4,y:4},{x:1,y:2}];
  room.objects[1].candidatePositions=[{x:2,y:1},...blocked];
  const spec={task:'inspect_room_for_printed_fire_indicator',specificationStatus:'reviewable'};
  const run=startSimulation(room,spec,{random:()=>0.99});
  assert.equal(run.room.objects[0].y,2);
  assert.equal(run.room.objects[1].y,1);
  room.objects[1].candidatePositions=blocked;
  assert.throws(()=>startSimulation(room,spec,{random:()=>0.99}),/no eligible candidate/);
});

test('random obstacle tiles round-trip and resolve every configured outcome on a door approach',()=>{
  const room=createRoom();place(room,'door',2,0,{open:true});
  const outcomes=['empty','chair','table','bin','cabinet'];
  place(room,'random_obstacle',1,0,{outcomes});
  const document=scenarioDocument(room);
  assert.deepEqual(parseScenario(JSON.stringify(document)),room);
  assert.throws(()=>place(room,'robot',1,0),/occupied/);
  for(const invalid of [['empty'],['empty','empty'],['empty','door'],['empty',null]]){
    const bad=structuredClone(room);bad.objects[1].outcomes=invalid;
    assert.throws(()=>validatedRoom(bad),/distinct outcomes/);
  }
  const spec={task:'inspect_room_for_printed_fire_indicator',specificationStatus:'reviewable'};
  for(const [index,type] of outcomes.entries()){
    const run=startSimulation(room,spec,{random:()=>(index+0.5)/outcomes.length});
    const report=runDocument(run);
    assert.equal(report.roomRevision,room.revision);
    const obstacle=report.initialRoom.objects.find(object=>object.x===1&&object.y===0);
    assert.deepEqual(obstacle,type==='empty'?undefined:{id:room.objects[1].id,type,x:1,y:0});
    const move=act(run,'move');
    assert.equal(move.response.code,type==='empty'?'OK':'OBSTACLE_BLOCKED');
    if(type!=='empty')assert.equal(move.response.data.obstacle.type,type);
  }
  assert.deepEqual(scenarioDocument(room),document);
});

test('browser drafts are isolated by mission instance and fail clearly without storage',()=>{
  const records=new Map(),storage={setItem:(k,v)=>records.set(k,v),getItem:k=>records.get(k)??null};
  const room=createRoom('rectangle');place(room,'fire_picture',5,0);
  saveRoom(storage,'agent-A',room);
  assert.deepEqual(loadRoom(storage,'agent-A'),room);
  assert.throws(()=>loadRoom(storage,'agent-B'),/No room/);
  assert.throws(()=>saveRoom(storage,null,room),/Connect/);
  assert.throws(()=>saveRoom({setItem(){throw new Error('quota');}},'agent-A',room),/Export/);
  assert.throws(()=>loadRoom({getItem(){throw new Error('denied');}},'agent-A'),/Import/);
});

test('run exports retain immutable initial layout, final state and perception/action outcomes',()=>{
  const room=createRoom();place(room,'door',1,0);place(room,'chair',0,1);place(room,'fire_picture',5,0);
  const spec={task:'inspect_room_for_printed_fire_indicator',specificationStatus:'reviewable',missionRevision:4};
  const run=startSimulation(room,spec);
  const ongoing=runDocument(run,{paused:true});assert.equal(ongoing.paused,true);assert.equal(ongoing.finished,false);
  for(let i=0;i<512&&run.phase==='running';i++)stepSimulation(run);
  const report=runDocument(run);
  assert.equal(report.phase,'completed');assert.equal(report.finished,true);assert.equal(report.operationalReady,false);
  assert.equal(report.initialRoom.objects[0].open,false);assert.equal(report.finalState.objects[0].open,true);
  assert.equal(report.summary.eventCount,run.events.length);assert.equal(report.summary.photos.length,1);
  assert.ok(report.events.some(e=>e.action==='open_door'&&e.success&&e.perception.objects.some(o=>o.type==='door')));
  const repeated=startSimulation(parseScenario(JSON.stringify(scenarioDocument(room))),spec);
  for(let i=0;i<512&&repeated.phase==='running';i++)stepSimulation(repeated);
  assert.deepEqual(repeated.events,run.events);
  report.events[0].pose.x=99;assert.notEqual(run.events[0].pose.x,99);
  assert.throws(()=>parseScenario(JSON.stringify(report)),/room scenario/);
});
