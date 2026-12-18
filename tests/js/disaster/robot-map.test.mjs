import {test} from 'node:test';
import assert from 'node:assert/strict';
import {projectMap} from '../../../src/main/resources/public/valerian/robot-map.js';
import {robotMapSnapshot as snapshot,createRoom,place,startSimulation,act,stepSimulation,simulationPilotTurn,applyPilotChoice} from '../../../src/main/resources/public/valerian/room-simulation.js';

const spec={task:'inspect_room_for_printed_fire_indicator',specificationStatus:'reviewable'};
test('unknown layouts and lock mechanics cannot change the robot map',()=>{
  const room=createRoom();room.smoke=true;
  place(room,'door',1,0,{locked:true,toolsCanOpen:true});
  const other=structuredClone(room);other.objects[0].toolsCanOpen=false;
  place(other,'fire_picture',4,0);place(other,'wall',2,1);
  const maps=[room,other].map(world=>{
    const run=startSimulation(world,spec);
    assert.equal(snapshot(run),null);
    act(run,'observe');return snapshot(run);
  });
  assert.deepEqual(...maps);
  assert.equal(maps[0].cells[4].state,'unknown');
  assert.match(maps[0].cells[1].label,/locked/);
  assert.doesNotMatch(JSON.stringify(maps),/toolsCanOpen|object-1/);
});
test('memory separates sight from visits, retains doors, and respects the room outline',()=>{
  const room=createRoom('l_shaped');room.smoke=true;place(room,'door',1,0);
  const run=startSimulation(room,spec);act(run,'observe');
  assert.equal(snapshot(run).cells[1].visited,false);
  act(run,'open_door',room.objects[0].id);act(run,'turn');
  const map=snapshot(run);
  assert.equal(map.cells[1].state,'remembered');
  assert.match(map.cells[1].label,/open/);
  assert.equal(map.cells[63].state,'outside');
  assert.ok(map.cells[0].entry&&map.cells[0].visited);
});
test('unseen furniture stays at its last observed location until the camera corrects it',()=>{
  const room=createRoom();room.smoke=true;place(room,'chair',1,0);
  const run=startSimulation(room,spec);act(run,'observe');act(run,'turn');
  run.room.objects[0].x=4;act(run,'observe');
  assert.match(snapshot(run).cells[1].label,/chair/);
  act(run,'turn',null,'operator',{direction:'counterclockwise'});
  assert.doesNotMatch(snapshot(run).cells[1].label,/chair/);
  assert.equal(snapshot(run).cells[4].state,'unknown');
});
test('both pilots expose a connected remaining route without changing requests or actions',()=>{
  for(const pilot of [false,true]){
    const room=createRoom();place(room,'wall',2,0);place(room,'fire_picture',5,1);
    function play(render){
      let draws=0,paths=0;
      const run=startSimulation(room,spec,{random:()=>{draws++;return 0;}});
      const requests=[];
      for(let i=0;i<60&&run.phase==='running';i++){
        if(pilot){
          const input=simulationPilotTurn(run);
          requests.push(JSON.stringify(input));
          applyPilotChoice(run,input.candidates[0]);
        }else stepSimulation(run);
        if(render){
          const map=snapshot(run);
          if(map.path.length>1)paths++;
          for(const [i,tile] of map.path.entries()){
            assert.notEqual(tile.state,'unknown');assert.notEqual(tile.symbol,'wall');
            if(i)assert.equal(Math.abs(tile.x-map.path[i-1].x)+Math.abs(tile.y-map.path[i-1].y),1);
          }
        }
      }
      if(render)assert.ok(paths>0);
      assert.equal(run.phase,'completed');
      assert.deepEqual(snapshot(run).path,[]);
      return {events:run.events,requests,draws,time:run.elapsedSeconds};
    }
    assert.deepEqual(play(true),play(false));
  }
});

test('projection reads frozen memory and refuses routes crossing an unknown tile',()=>{
  const pose=Object.freeze({x:0,y:0,heading:1});
  const input=Object.freeze({shape:'square',width:6,height:6,pose,start:pose,
    visible:Object.freeze(['0,0']),known:Object.freeze(['0,0','2,0']),visited:Object.freeze(['0,0']),
    observedObjects:Object.freeze([]),path:Object.freeze(['0,0','1,0','2,0'])});
  assert.deepEqual(projectMap(input).path,[]);
});

test('both controllers clear the previous route after a scheduled obstruction',()=>{
  for(const pilot of [false,true]){
    const room=createRoom();place(room,'fire_picture',5,0);place(room,'chair',3,3);
    room.obstacleMoves=[{action:2,objectId:room.objects[1].id,x:2,y:0}];
    const run=startSimulation(room,spec);
    const step=()=>pilot?applyPilotChoice(run,simulationPilotTurn(run).candidates[0]):stepSimulation(run);
    step();assert.ok(snapshot(run).path.length>1);
    assert.equal(step().response.code,'OBSTACLE_BLOCKED');
    assert.deepEqual(snapshot(run).path,[]);
  }
});
