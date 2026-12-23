import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRoom,place,inside,visibleCells,startSimulation,act,robotMapSnapshot,stepSimulation,relocationDestinations,simulationPilotTurn,applyPilotChoice} from '../../../src/main/resources/public/valerian/room-simulation.js';
import {announcePlan} from '../../../src/main/resources/public/valerian/room-simulation.js';
import {pilotThought} from '../../../src/main/resources/public/valerian/robot-thinking.js';
import {doorToolKitId} from '../../../src/main/resources/public/valerian/simulation-actions.js';
const specification={task:'inspect_room_for_printed_fire_indicator',specificationStatus:'reviewable',missionRevision:2};

test('AI pilot views are identical for different hidden layouts and exclude hidden lock mechanics',()=>{
  const room=createRoom();room.smoke=true;
  place(room,'door',1,0,{locked:true,toolsCanOpen:true});
  const other=structuredClone(room);
  other.objects[0].toolsCanOpen=false;
  place(other,'fire_picture',5,5);
  const spec={...specification,intent:{hardConstraints:{skipLockedDoors:true}}};
  const run=startSimulation(room,spec),second=startSimulation(other,spec);
  const input=simulationPilotTurn(run);
  assert.deepEqual(input,simulationPilotTurn(second));
  assert.deepEqual(input.candidates.map(choice=>choice.action),['turn']);
  assert.equal(applyPilotChoice(run,input.candidates[0]).trigger,'ai_simulation');
});

test('AI pilot remembers both directions of a loop and offers a route to unexplored space',()=>{
  const room=createRoom();place(room,'wall',2,1);
  const run=startSimulation(room,specification);
  simulationPilotTurn(run);
  for(const action of ['move','turn','turn','move','turn','turn','move','turn','turn','move','turn','turn'])
    applyPilotChoice(run,{action});
  const {observation,candidates}=simulationPilotTurn(run);
  assert.deepEqual(observation.map.visitedCells,['0,0','1,0']);
  assert.deepEqual(observation.map.traversals,{'0,0>1,0':2,'1,0>0,0':2});
  assert.ok(observation.map.stepsWithoutProgress>=8);
  assert.ok(candidates.length>1);
  assert.equal(observation.guidance.choice,0);
  assert.ok(!observation.map.visitedCells.includes(`${observation.guidance.goal.x},${observation.guidance.goal.y}`));
});

test('AI pilot keeps objects beyond its current view and backtracks only toward a route goal',()=>{
  const smoky=createRoom();smoky.smoke=true;
  place(smoky,'door',1,0,{locked:true,toolsCanOpen:true});
  const scout=startSimulation(smoky,specification);
  simulationPilotTurn(scout);
  applyPilotChoice(scout,{action:'turn'});
  const view=simulationPilotTurn(scout).observation;
  assert.ok(!view.visible.includes('1,0'));
  assert.equal(view.map.objectsByCell['1,0'].locked,true);
  assert.equal(Object.hasOwn(view.map.objectsByCell['1,0'],'toolsCanOpen'),false);

  for(const deadEnd of [false,true]){
    const room=createRoom();
    if(deadEnd){place(room,'wall',2,0);place(room,'wall',1,1);}
    const run=startSimulation(room,specification);
    simulationPilotTurn(run);
    for(const action of ['move','turn','turn'])applyPilotChoice(run,{action});
    const move=simulationPilotTurn(run).candidates.find(choice=>choice.action==='move');
    if(deadEnd)assert.deepEqual(move.backtrack,{strategy:'explore',goal:{x:0,y:2}});
    else assert.equal(move,undefined);
  }
});

test('AI pilot continues into a clear frontier and captures evidence before exploring further',()=>{
  const room=createRoom();place(room,'wall',0,1);place(room,'fire_picture',2,0);
  const run=startSimulation(room,specification);
  const approach=simulationPilotTurn(run).candidates;
  assert.deepEqual(approach.map(choice=>[choice.action,choice.option.direction]),[['move','ahead']]);
  applyPilotChoice(run,approach[0]);
  assert.deepEqual(simulationPilotTurn(run).candidates,[{action:'take_photo',targetId:room.objects[1].id}]);
});

test('relocation candidates keep the intended route free and exclude unavailable tiles',()=>{
  const room=createRoom();place(room,'robot',0,1);place(room,'bin',1,1);place(room,'door',2,1,{open:true});
  const run=startSimulation(room,specification),id=room.objects[0].id;
  act(run,'observe');
  assert.deepEqual(relocationDestinations(run,id),[{x:1,y:0},{x:1,y:2}]);
  assert.deepEqual(relocationDestinations(run,id,[{x:1,y:0}]),[{x:1,y:2}]);
  assert.deepEqual(relocationDestinations(run,room.objects[1].id),[]);
  place(room,'chair',1,0);place(room,'wall',1,2);
  const full=startSimulation(room,specification);
  act(full,'observe');
  assert.deepEqual(relocationDestinations(full,id),[]);
});

test('the planner excludes unknown tiles even when they are clear in the world',()=>{
  const room=createRoom();place(room,'bin',1,0);room.smoke=true;
  const run=startSimulation(room,specification);
  act(run,'observe');
  assert.deepEqual(relocationDestinations(run,room.objects[0].id),[]);
});

test('all templates enforce boundaries, wall slots and occupied/robot slots',()=>{
  for(const shape of ['square','rectangle','l_shaped']){
    const room=createRoom(shape);
    assert.throws(()=>place(room,'chair',-1,0));
    assert.throws(()=>place(room,'table',0,0));
    assert.throws(()=>place(room,'window',2,2));
    place(room,'door',1,0,{locked:true});place(room,'door',2,0,{open:true});
    place(room,'window',3,0);place(room,'fire_picture',4,0);place(room,'picture',5,0);
    place(room,'table',2,2);place(room,'chair',1,2);place(room,'robot',0,1);
    assert.equal(room.objects.length,7);
    assert.throws(()=>place(room,'chair',2,2));
    if(shape==='l_shaped')assert.equal(inside(room,6,6),false);
  }
});
test('smoke exposes only the robot cell and one cell ahead, rotated with heading',()=>{
  const room=createRoom();room.smoke=true;
  assert.deepEqual([...visibleCells(room)].sort(),['0,0','1,0']);
  room.robot.heading=2;
  assert.deepEqual([...visibleCells(room)].sort(),['0,0','0,1']);
});
test('L-shaped room boundaries occlude targets in clear air',()=>{
  const room=createRoom('l_shaped');room.robot={x:6,y:2,heading:2};
  assert.equal(visibleCells(room).has('2,6'),false);
});
test('chairs and tables allow sight in clear air and still block movement',()=>{
  for(const type of ['chair','table']){
    const room=createRoom();place(room,type,1,0);place(room,'fire_picture',2,0);place(room,'picture',1,1);
    assert.equal(visibleCells(room).has('2,0'),true,type);
    const run=startSimulation(room,specification);
    const attempt=act(run,'move');
    assert.equal(attempt.response.code,'OBSTACLE_BLOCKED',type);
    assert.equal(attempt.response.data.obstacle.type,type);
    assert.deepEqual(run.room.robot,room.robot);
    for(let step=0;step<40&&run.phase==='running';step++)stepSimulation(run);
    assert.equal(run.phase,'completed',type);
    assert.deepEqual(run.confirmed,[room.objects[1].id]);
    assert.ok(run.events.every(event=>event.pose.x!==1||event.pose.y!==0),type);
    room.smoke=true;
    assert.deepEqual([...visibleCells(room)].sort(),['0,0','1,0'],type);
  }
});
test('an interior wall hides a target, blocks manual moves and makes the planner route around it',()=>{
  const room=createRoom();place(room,'robot',1,2);place(room,'wall',2,2);place(room,'fire_picture',3,2);
  assert.equal(visibleCells(room).has('2,2'),true);
  assert.equal(visibleCells(room).has('3,2'),false);
  const run=startSimulation(room,specification);
  const attempt=act(run,'move');
  assert.equal(attempt.response.code,'WALL_BLOCKED');
  assert.equal(attempt.response.data.obstacle.type,'wall');
  assert.deepEqual(run.room.robot,room.robot);
  for(let step=0;step<80&&run.phase==='running';step++)stepSimulation(run);
  assert.equal(run.phase,'completed');
  assert.deepEqual(run.confirmed,[room.objects[1].id]);
  assert.ok(run.events.every(event=>event.pose.x!==2||event.pose.y!==2));
  assert.equal(run.events.filter(event=>event.response.code==='WALL_BLOCKED').length,1);
});
test('fixed furniture can block a door approach and the planner routes around it',()=>{
  for(const type of ['chair','bin','cabinet']){
    const room=createRoom();place(room,type,1,0);place(room,'door',2,0,{open:true});place(room,'fire_picture',5,0);place(room,'picture',1,1);
    const run=startSimulation(room,specification,{random:()=>0});
    const attempt=act(run,'move');
    assert.equal(attempt.response.code,'OBSTACLE_BLOCKED',type);
    assert.deepEqual(attempt.response.data.obstacle,{id:room.objects[0].id,type,position:{x:1,y:0}});
    assert.deepEqual(run.room.robot,room.robot);
    for(let step=0;step<40&&run.phase==='running';step++)stepSimulation(run);
    assert.equal(run.phase,'completed',type);
    assert.ok(run.events.every(event=>event.pose.x!==1||event.pose.y!==0),type);
  }
});
test('locked-door failure, unlock-free open-door success, and movement share world state',()=>{
  const room=createRoom();place(room,'door',1,0,{locked:true});
  const run=startSimulation(room,specification), id=room.objects[0].id;
  assert.equal(act(run,'open_door',id).success,false);
  assert.match(run.events.at(-1).reason,/locked/);
  assert.equal(act(run,'move').success,false);
  assert.deepEqual(run.room.robot,room.robot);
  const unlocked=createRoom();place(unlocked,'door',1,0);
  const run2=startSimulation(unlocked,specification);
  assert.equal(act(run2,'open_door',unlocked.objects[0].id).success,true);
  assert.equal(act(run2,'move').success,true);
  assert.equal(run2.room.robot.x,1);
  assert.equal(unlocked.objects[0].open,false); // run owns a snapshot
});
test('a freestanding door blocks movement when closed and allows it when open',()=>{
  for(const open of [false,true]){
    const room=createRoom();place(room,'robot',1,2);place(room,'door',2,2,{open});
    const run=startSimulation(room,specification);
    const attempt=act(run,'move');
    assert.equal(attempt.success,open);
    assert.equal(run.room.robot.x,open?2:1);
    if(!open)assert.equal(attempt.response.code,'DOOR_CLOSED');
  }
});
test('a saved lock tool setting stays outside robot perception',()=>{
  const room=createRoom();place(room,'door',1,0,{locked:true,toolsCanOpen:true});
  const run=startSimulation(room,specification);
  const observation=act(run,'observe');
  for(const objects of [observation.perception.objects,observation.response.data.objects,observation.perceptionAfter.objects]){
    assert.equal(objects[0].locked,true);
    assert.equal(Object.hasOwn(objects[0],'toolsCanOpen'),false);
  }
  assert.equal(run.room.objects[0].toolsCanOpen,true);
  assert.equal(act(run,'open_door',room.objects[0].id).response.code,'DOOR_LOCKED');
});
test('random doors draw independently on every start and leave the saved room intact',()=>{
  const room=createRoom();
  for(const x of [1,2,3])place(room,'door',x,2,{randomizeOnStart:true});
  place(room,'door',4,2,{locked:true,toolsCanOpen:false});
  const saved=structuredClone(room);
  const draws=[0.1,0.4,0.9,0.1,0.9,0.4];
  const random=()=>draws.shift();
  const doorStates=run=>run.room.objects.map(({open,locked,toolsCanOpen})=>[open,locked,toolsCanOpen]);
  const open=[true,false,undefined],closed=[false,false,undefined],locked=[false,true,true],manual=[false,true,false];
  const first=startSimulation(room,specification,{random});
  assert.deepEqual(doorStates(first),[open,closed,locked,manual]);
  assert.deepEqual(first.specification.room.configuration.objects,first.room.objects);
  assert.ok(first.room.objects.every(door=>!Object.hasOwn(door,'randomizeOnStart')));
  const second=startSimulation(room,specification,{random});
  assert.deepEqual(doorStates(second),[open,locked,closed,manual]);
  assert.deepEqual(doorStates(first),[open,closed,locked,manual]);
  assert.equal(draws.length,0);
  assert.deepEqual(room,saved);
});
test('unseen targets cannot be photographed or manipulated through supplied ids',()=>{
  const room=createRoom();room.smoke=true;place(room,'fire_picture',5,0);
  const run=startSimulation(room,specification);
  assert.equal(act(run,'take_photo',room.objects[0].id).success,false);
  assert.equal(act(run,'report_findings').success,false);
  assert.equal(run.phase,'running');
});
test('autonomous clear-air run approaches a visible indicator and reports matching evidence',()=>{
  const room=createRoom();place(room,'fire_picture',5,0);
  const run=startSimulation(room,specification);
  for(let i=0;i<80&&run.phase==='running';i++)stepSimulation(run);
  assert.equal(run.phase,'completed');
  assert.ok(run.events.some(e=>e.action==='move'));
  const photo=run.events.find(e=>e.action==='take_photo');
  assert.equal(photo.result.objectId,room.objects[0].id);
  assert.equal(run.events.at(-1).action,'report_findings');
  assert.throws(()=>act(run,'move'));
});
test('smoke search completes within a bounded small room and no-target search stops',()=>{
  const room=createRoom();room.smoke=true;place(room,'fire_picture',5,0);
  const run=startSimulation(room,specification);
  for(let i=0;i<500&&run.phase==='running';i++)stepSimulation(run);
  assert.equal(run.phase,'completed');
  const empty=startSimulation(createRoom(),specification);
  for(let i=0;i<500&&empty.phase==='running';i++)stepSimulation(empty);
  assert.equal(empty.phase,'not_found');
  assert.equal(empty.photographed.length,0);
});

test('autonomous execution opens an unlocked door without manual action',()=>{
  const room=createRoom();place(room,'door',1,0,{opensToward:'east'});place(room,'wall',0,1);place(room,'fire_picture',5,0);
  const run=startSimulation(room,specification);
  for(let i=0;i<512&&run.phase==='running';i++)stepSimulation(run);
  assert.equal(run.phase,'completed');
  assert.ok(run.events.some(e=>e.action==='open_door'&&e.success&&e.trigger==='simulation_tick'&&e.call.parameters.method==='push'));
  assert.equal(room.objects.find(o=>o.type==='door').open,false);
});

test('smoke search finds a target behind the start and terminates when a locked door encloses the robot',()=>{
  const room=createRoom();room.smoke=true;place(room,'robot',4,4);place(room,'fire_picture',0,5);
  const run=startSimulation(room,specification);
  for(let i=0;i<512&&run.phase==='running';i++)stepSimulation(run);
  assert.equal(run.phase,'completed');
  const blocked=createRoom();blocked.smoke=true;
  place(blocked,'door',1,0,{locked:true});place(blocked,'wall',0,1);place(blocked,'fire_picture',5,0);
  const enclosed=startSimulation(blocked,specification);
  for(let i=0;i<512&&enclosed.phase==='running';i++)stepSimulation(enclosed);
  assert.equal(enclosed.phase,'blocked');
  assert.equal(enclosed.photographed.length,0);
  assert.equal(enclosed.events.filter(e=>e.action==='open_door').length,1);
  assert.match(enclosed.events.at(-1).reason,/locked doors/);
});
test('incomplete and unsupported specifications do not start simulation',()=>{
  assert.throws(()=>startSimulation(createRoom(),null));
  assert.throws(()=>startSimulation(createRoom(),{...specification,specificationStatus:'needs_clarification'}));
});

test('mission controls change first/all goal and photo/observation evidence in the same room',()=>{
  const room=createRoom();place(room,'fire_picture',1,0);place(room,'fire_picture',5,5);
  function execute(options){
    const run=startSimulation(room,{...specification,simulationOptions:{version:1,searchGoal:'first',evidence:'photo',doors:'open_unlocked',stepLimit:512,...options}});
    for(let i=0;i<514&&run.phase==='running';i++)stepSimulation(run);
    return run;
  }
  const first=execute({}),all=execute({searchGoal:'all'}),observed=execute({searchGoal:'all',evidence:'observation'});
  assert.equal(first.phase,'completed');assert.equal(first.confirmed.length,1);
  assert.equal(all.phase,'completed');assert.equal(all.confirmed.length,2);assert.equal(all.photographed.length,2);
  assert.equal(observed.phase,'completed');assert.equal(observed.confirmed.length,2);assert.equal(observed.photographed.length,0);
  assert.equal(observed.events.some(e=>e.action==='take_photo'),false);
  assert.ok(observed.events.some(e=>e.action==='record_observation'));
  assert.ok(all.autonomousSteps>first.autonomousSteps);
  assert.deepEqual(room.robot,{x:0,y:0,heading:1});
});

test('a known open detour beats a shorter path through several closed doors',()=>{
  const room=createRoom();place(room,'robot',0,2);
  for(const x of [1,2,3,4])place(room,'door',x,2);
  place(room,'fire_picture',5,2);
  const run=startSimulation(room,specification);
  // Model a robot that has already observed both routes and the target.
  run.known=Array.from({length:36},(_,i)=>`${i%6},${Math.floor(i/6)}`);
  run.observedObjects=structuredClone(room.objects);
  for(let step=0;step<40&&run.phase==='running';step++)stepSimulation(run);
  assert.equal(run.phase,'completed');
  assert.equal(run.events.some(event=>event.action==='open_door'),false);
  assert.equal(run.events.filter(event=>event.action==='move').length,12);
  assert.equal(run.events.filter(event=>event.action==='turn').length,5);
});

test('relocation competes with detours in an open room and at a doorway',()=>{
  for(const [light,heavy,doorway] of [['chair','table',false],['bin','cabinet',true]]){
    for(const type of [light,heavy]){
      const room=createRoom();place(room,type,1,0);
      if(doorway)place(room,'door',2,0,{open:true});
      place(room,'fire_picture',5,0);
      const run=startSimulation(room,{...specification,intent:{preferences:{speed:'balanced'}}},{random:()=>0});
      // Compare both routes with the same prior survey, including behind tall furniture.
      run.known=Array.from({length:36},(_,i)=>`${i%6},${Math.floor(i/6)}`);
      run.observedObjects=structuredClone(room.objects);
      const first=stepSimulation(run),decision=first.decision;
      if(type===light){
        assert.equal(first.action,'relocate_obstacle');
        assert.deepEqual(first.call.parameters.destination,{x:1,y:1});
        assert.equal(decision.selected.time,6);
        assert.equal(decision.alternatives.find(route=>route.strategy==='evidence').time,8);
      }else{
        assert.equal(first.action,'turn');
        assert.equal(decision.selected.time,8);
        assert.ok(decision.alternatives.some(route=>route.strategy==='relocate'&&route.time===14&&route.risk===4));
      }
      for(let step=0;step<40&&run.phase==='running';step++)stepSimulation(run);
      assert.equal(run.phase,'completed');
      assert.equal(room.objects[0].y,0);
    }
  }
});

test('a contested destination changes the next plan and becomes eligible when observed free',()=>{
  const room=createRoom();place(room,'robot',0,1);place(room,'bin',1,1);place(room,'wall',0,2);
  place(room,'chair',4,4);place(room,'fire_picture',5,1);
  room.obstacleMoves=[{action:1,objectId:room.objects[2].id,x:1,y:0},{action:2,objectId:room.objects[2].id,x:4,y:4}];
  const run=startSimulation(room,{...specification,intent:{preferences:{speed:'balanced'}}},{random:()=>0});
  const failed=stepSimulation(run);
  assert.equal(failed.response.code,'DESTINATION_OCCUPIED');assert.deepEqual(failed.call.parameters.destination,{x:1,y:0});
  assert.deepEqual(relocationDestinations(run,room.objects[0].id),[{x:2,y:1}]);
  const alternative=stepSimulation(run);
  assert.equal(alternative.success,true);assert.deepEqual(alternative.call.parameters.destination,{x:2,y:1});
  assert.equal(alternative.decision.replan.feedback,'DESTINATION_OCCUPIED');
  const later=startSimulation(room,{...specification,intent:{preferences:{speed:'balanced'}}},{random:()=>0});
  stepSimulation(later);act(later,'observe');
  assert.ok(relocationDestinations(later,room.objects[0].id).some(tile=>tile.x===1&&tile.y===0));
  assert.deepEqual(later.failedRelocations,[]);
});

test('a stale target position triggers a route based on the new observation',()=>{
  const room=createRoom();place(room,'bin',1,0);place(room,'fire_picture',5,0);
  const run=startSimulation(room,{...specification,intent:{preferences:{speed:'balanced'}}},{random:()=>0,beforeAction:({request,world})=>{
    if(request.function==='relocate_obstacle')world.objects[0].y=1;
  }});
  assert.equal(stepSimulation(run).response.code,'TARGET_MOVED');
  const next=stepSimulation(run);
  assert.equal(next.action,'move');
  assert.equal(next.decision.replan.feedback,'TARGET_MOVED');
  assert.deepEqual(run.failedRelocations,[]);
});

test('a lost relocation destination can make a detour cheaper than another move',()=>{
  const room=createRoom();place(room,'bin',1,0);place(room,'fire_picture',5,0);place(room,'chair',4,4);
  room.obstacleMoves=[{action:1,objectId:room.objects[2].id,x:1,y:1}];
  const run=startSimulation(room,{...specification,intent:{preferences:{speed:'balanced'}}},{random:()=>0});
  assert.equal(stepSimulation(run).response.code,'DESTINATION_OCCUPIED');
  const detour=stepSimulation(run);
  assert.equal(detour.decision.selected.strategy,'evidence');
  assert.equal(detour.decision.selected.step.heading,2);
  assert.equal(detour.decision.replan.feedback,'DESTINATION_OCCUPIED');
});

test('immovable obstacles and unconfirmed repeated failures lead to bounded blockage',()=>{
  for(const type of ['cabinet','bin']){
    const room=createRoom();place(room,type,1,0);place(room,'fire_picture',5,0);place(room,'wall',0,1);
    const beforeAction=type==='bin'?({request})=>request.function==='relocate_obstacle'?{
      status:'blocked',code:'DESTINATION_OCCUPIED',message:'Obstructed destination.',retryable:true,
    }:null:null;
    const run=startSimulation(room,specification,{random:()=>0,beforeAction});
    // The robot has already seen a free space beside the cabinet.
    if(type==='cabinet')run.known.push('1,1');
    const failure=stepSimulation(run);
    assert.equal(failure.response.code,type==='cabinet'?'OBSTACLE_IMMOVABLE':'DESTINATION_OCCUPIED');
    // A failed spot leads to the remaining untried spots, never to a repeat.
    while(run.phase==='running'&&run.events.length<8)stepSimulation(run);
    const stopped=run.events.at(-1);
    assert.equal(stopped.response.code,'RELOCATION_BLOCKED');
    const attempts=run.events.filter(e=>e.action==='relocate_obstacle').map(e=>JSON.stringify(e.call.parameters));
    assert.equal(new Set(attempts).size,attempts.length);
    assert.equal(stopped.decision.replan.feedback,failure.response.code);
    assert.equal(run.phase,'blocked');
    assert.deepEqual(run.room.objects,room.objects);
  }
});

test('a clearly faster frontier keeps the current heading without a draw',()=>{
  const room=createRoom();place(room,'wall',1,1);
  place(room,'table',0,1);
  const run=startSimulation(room,specification,{random:()=>assert.fail('A clear winner needs no draw.')});
  assert.equal(stepSimulation(run).call.parameters.direction,'east');
  assert.deepEqual(run.room.robot,{x:1,y:0,heading:1});
});

test('controlled near-tie draws vary routes, preserve a turn choice and reproduce traces',()=>{
  const room=createRoom();place(room,'wall',1,1);
  const options={...specification,intent:{preferences:{speed:'balanced'}},simulationOptions:{version:1,searchGoal:'all',evidence:'photo',doors:'open_unlocked',stepLimit:6}};
  function execute(draw){
    let draws=0;
    const run=startSimulation(room,options,{random:()=>{draws++;return draw;}});
    stepSimulation(run);stepSimulation(run);
    if(draw===0.99)assert.equal(draws,1);
    while(run.phase==='running')stepSimulation(run);
    assert.equal(run.autonomousSteps,draw===0?5:6);
    assert.equal(run.events.at(-1).response.code,'SEARCH_EXHAUSTED');
    return run.events;
  }
  const east=execute(0),south=execute(0.99);
  assert.deepEqual(execute(0),east);
  assert.deepEqual(execute(0.99),south);
  assert.deepEqual(east[1].pose,{x:2,y:0,heading:1});
  assert.deepEqual(south[1].pose,{x:0,y:1,heading:2});
});

test('the planner compares exploration with a return to the start for tools',()=>{
  for(const [hasDetour,toolsCanOpen] of [[true,true],[false,true],[false,false]]){
    const room=createRoom();
    place(room,'door',2,0,{locked:true,toolsCanOpen});place(room,'wall',0,1);
    if(!hasDetour)place(room,'wall',1,1);
    place(room,'fire_picture',5,0);
    const run=startSimulation(room,specification);
    act(run,'move');act(run,'open_door',room.objects[0].id);
    for(let step=0;step<40&&run.phase==='running';step++)stepSimulation(run);
    const pickups=run.events.filter(event=>event.action==='pick_up');
    const attempts=run.events.filter(event=>event.action==='use_door_tools');
    if(hasDetour){
      assert.equal(pickups.length,0);
      assert.equal(attempts.length,0);
      assert.ok(run.events.some(event=>event.action==='move'&&event.pose.y===1));
    }else{
      assert.equal(pickups.length,1);
      assert.deepEqual(pickups[0].call.parameters.position,{x:0,y:0});
      assert.deepEqual([pickups[0].pose.x,pickups[0].pose.y],[0,0]);
      assert.equal(attempts.length,1);
      assert.equal(attempts[0].response.code,toolsCanOpen?'OK':'DOOR_TOOL_RESISTED');
      assert.deepEqual(run.resistantDoors,toolsCanOpen?[]:[room.objects[0].id]);
    }
    assert.equal(run.phase,toolsCanOpen?'completed':'blocked');
    assert.ok(run.autonomousSteps<40);
  }
});

test('a nearby kit and lock can beat an uncertain detour even when exploration is available',()=>{
  const room=createRoom();place(room,'door',1,0,{locked:true,toolsCanOpen:true});
  const run=startSimulation(room,specification);
  act(run,'open_door',room.objects[0].id);
  assert.equal(stepSimulation(run).action,'pick_up');
  assert.equal(stepSimulation(run).action,'use_door_tools');
  assert.equal(run.room.objects[0].open,true);
});

test('carefulness prices lock uncertainty without changing tool execution time',()=>{
  const room=createRoom();place(room,'door',1,0,{locked:true,toolsCanOpen:true});place(room,'wall',0,1);
  const lock=room.objects[0].id;
  for(const [carefulness,penalty] of [['low',2],['balanced',4],['high',8]]){
    const run=startSimulation(room,{...specification,intent:{preferences:{carefulness}}},{random:()=>0});
    act(run,'open_door',lock);
    const pickup=stepSimulation(run),opening=stepSimulation(run);
    assert.equal(pickup.action,'pick_up');
    assert.equal(pickup.decision.selected.uncertainty,penalty);
    assert.equal(opening.action,'use_door_tools');
    assert.equal(opening.durationSeconds,3);
    assert.equal(opening.success,true);
  }
});

test('skip-locked blocks direct door and tool requests while allowing an unlocked door',()=>{
  const room=createRoom();
  place(room,'door',1,0,{locked:true,toolsCanOpen:true});
  place(room,'door',0,1);
  const run=startSimulation(room,{...specification,intent:{hardConstraints:{skipLockedDoors:true}}});
  const [locked,unlocked]=room.objects;
  for(const [action,target] of [['open_door',locked.id],['use_door_tools',locked.id],['pick_up',doorToolKitId]]){
    const event=act(run,action,target);
    assert.equal(event.response.code,'DOOR_POLICY');
    assert.equal(event.response.retryable,false);
  }
  assert.equal(run.inventory.doorTools,false);
  assert.equal(run.room.objects[0].locked,true);
  assert.equal(act(run,'open_door',unlocked.id).response.code,'OK');
});

test('search-all reports partial coverage when a skipped lock cuts off the rest of the room',()=>{
  const room=createRoom();
  place(room,'door',1,0,{locked:true,toolsCanOpen:true});
  place(room,'fire_picture',0,1);
  place(room,'wall',1,1);
  place(room,'wall',0,2);
  place(room,'fire_picture',5,0);
  const run=startSimulation(room,{...specification,intent:{hardConstraints:{skipLockedDoors:true}},
    simulationOptions:{version:1,searchGoal:'all',evidence:'photo',doors:'open_unlocked',stepLimit:512}});
  for(let step=0;step<30&&run.phase==='running';step++)stepSimulation(run);
  assert.equal(run.phase,'partial');
  assert.deepEqual(run.confirmed,[room.objects[1].id]);
  assert.match(run.events.at(-1).reason,/Locked doors were skipped/);
});

test('door policy changes route/actions while leaving saved room unchanged',()=>{
  const room=createRoom();place(room,'door',1,0);place(room,'wall',0,1);place(room,'fire_picture',5,0);
  const execute=doors=>{
    const run=startSimulation(room,{...specification,simulationOptions:{version:1,searchGoal:'first',evidence:'photo',doors,stepLimit:512}});
    for(let i=0;i<514&&run.phase==='running';i++)stepSimulation(run);
    return run;
  };
  const open=execute('open_unlocked'),avoid=execute('avoid_closed');
  assert.equal(open.phase,'completed');assert.equal(avoid.phase,'blocked');
  assert.ok(open.events.some(e=>e.action==='open_door'));
  assert.equal(avoid.events.some(e=>e.action==='open_door'),false);
  assert.equal(avoid.events.at(-1).call.parameters.reason,'door_policy');
  assert.equal(room.objects[0].open,false);
});

test('step limit reports partial findings and rejects invalid or unsupported instructions',()=>{
  const room=createRoom();place(room,'fire_picture',1,0);place(room,'fire_picture',5,5);
  const options={version:1,searchGoal:'all',evidence:'photo',doors:'open_unlocked',stepLimit:1};
  const run=startSimulation(room,{...specification,simulationOptions:options});
  stepSimulation(run);stepSimulation(run);
  assert.equal(run.autonomousSteps,1);assert.equal(run.phase,'partial');assert.equal(run.confirmed.length,1);
  assert.match(run.events.at(-1).reason,/partial results: 1/);
  for(const change of [{version:2},{searchGoal:'any'},{evidence:'thermal'},{doors:'force'},{stepLimit:0},{stepLimit:513},{stepLimit:1.5},{stepLimit:'20'}])
    assert.throws(()=>startSimulation(room,{...specification,simulationOptions:{...options,...change}}));
});

test('all-goal reports constrained coverage as partial and avoid-door policy can block search',()=>{
  const room=createRoom();place(room,'fire_picture',0,1);place(room,'door',1,0);place(room,'table',1,1);
  const options={version:1,searchGoal:'all',evidence:'observation',doors:'avoid_closed',stepLimit:512};
  const run=startSimulation(room,{...specification,simulationOptions:options});
  for(let i=0;i<514&&run.phase==='running';i++)stepSimulation(run);
  assert.equal(run.phase,'partial');assert.equal(run.confirmed.length,1);assert.match(run.events.at(-1).reason,/partial results/);
  assert.equal(run.events.some(e=>e.action==='open_door'),false);
  const enclosed=createRoom();place(enclosed,'door',1,0);place(enclosed,'table',0,1);
  const blocked=startSimulation(enclosed,{...specification,simulationOptions:options});
  for(let i=0;i<514&&blocked.phase==='running';i++)stepSimulation(blocked);
  assert.equal(blocked.phase,'blocked');assert.match(blocked.events.at(-1).reason,/closed doors avoided/);
});

test('manual early report cannot claim all-goal completion',()=>{
  const room=createRoom();place(room,'fire_picture',1,0);place(room,'fire_picture',5,5);
  const run=startSimulation(room,{...specification,simulationOptions:{version:1,searchGoal:'all',evidence:'photo',doors:'open_unlocked',stepLimit:512}});
  stepSimulation(run);const event=act(run,'report_findings');
  assert.equal(run.phase,'partial');assert.equal(event.result.partial,true);
  assert.equal(event.result.confirmed.length,1);
});

test('first-goal stops after exactly one finding even with two adjacent pictures',()=>{
  const room=createRoom();place(room,'fire_picture',1,0);place(room,'fire_picture',0,1);
  const run=startSimulation(room,specification);
  for(let i=0;i<5&&run.phase==='running';i++)stepSimulation(run);
  assert.equal(run.phase,'completed');assert.equal(run.photographed.length,1);
});

test('both pilots clear an empty room by sight without walking its floor',()=>{
  const run=startSimulation(createRoom(),specification);
  const {observation,candidates}=simulationPilotTurn(run);
  assert.equal(observation.map.observedCells.length,36);
  assert.deepEqual(observation.map.visitedCells,['0,0']);
  assert.deepEqual(candidates,[{action:'stop',reason:'search_exhausted'}]);
  assert.equal(stepSimulation(run).response.code,'SEARCH_EXHAUSTED');
});

test('both pilots turn away from a fully visible hallway to search around a corner',()=>{
  const room=createRoom();
  for(let x=1;x<room.width;x++)place(room,'wall',x,1);
  place(room,'fire_picture',5,2);
  const run=startSimulation(room,specification);
  const {observation,candidates}=simulationPilotTurn(run);
  assert.ok(observation.visible.includes('5,0'));
  assert.ok(!observation.visible.includes('5,2'));
  assert.deepEqual([candidates[0].action,candidates[0].option.compass],['turn','south']);
  assert.deepEqual([observation.guidance.choice,observation.guidance.goal.x],[0,0]);
  assert.equal(stepSimulation(run).action,'turn');
  while(run.phase==='running'&&run.events.length<20)stepSimulation(run);
  assert.equal(run.confirmed.length,1);
  assert.ok(!run.visited.includes('1,0'));
});

test('both pilots return to a custom entry after first or all requested findings',()=>{
  for(const pilot of [false,true])for(const searchGoal of ['first','all']){
    const room=createRoom();place(room,'robot',1,2);
    place(room,'fire_picture',5,5);place(room,'fire_picture',3,2);
    const run=startSimulation(room,{...specification,simulationOptions:{
      version:1,searchGoal,evidence:pilot?'observation':'photo',doors:'open_unlocked',stepLimit:64}});
    for(let i=0;i<64&&run.phase==='running';i++){
      if(pilot){
        const {observation,candidates}=simulationPilotTurn(run);
        applyPilotChoice(run,candidates[observation.guidance?.choice??0]);
      }else stepSimulation(run);
    }
    assert.equal(run.phase,'completed');
    assert.equal(run.confirmed[0],room.objects[1].id);
    assert.equal(run.confirmed.length,searchGoal==='first'?1:2);
    assert.deepEqual([run.room.robot.x,run.room.robot.y],[1,2]);
    assert.equal(run.events.at(-1).action,'report_findings');
    if(searchGoal==='first')assert.equal(run.events.filter(e=>e.action==='move').length,2);
  }
});

test('return failure or a step limit retains evidence without claiming completion',()=>{
  for(const blocked of [true,false]){
    const room=createRoom();place(room,'fire_picture',2,0);
    if(blocked){
      place(room,'chair',0,2);place(room,'wall',0,1);
      room.obstacleMoves=[{action:2,objectId:room.objects[1].id,x:0,y:0}];
    }
    const run=startSimulation(room,{...specification,simulationOptions:{
      version:1,searchGoal:'first',evidence:'photo',doors:'open_unlocked',stepLimit:blocked?32:3}});
    for(let i=0;i<34&&run.phase==='running';i++)stepSimulation(run);
    assert.equal(run.phase,'partial');
    assert.equal(run.events.at(-1).response.code,blocked?'RETURN_BLOCKED':'STEP_LIMIT');
    assert.equal(run.photographed.length,1);
  }
});

test('human eye level clears low furniture but tall cabinets hide evidence',()=>{
  for(const type of ['chair','table','bin','cabinet']){
    const room=createRoom();place(room,type,1,0);place(room,'fire_picture',3,0);
    const run=startSimulation(room,specification);
    assert.equal(simulationPilotTurn(run).observation.unrecordedIndicators.length,type==='cabinet'?0:1);
    assert.equal(act(run,'move').response.code,'OBSTACLE_BLOCKED');
  }
});

test('default travel uses high speed and preserves explicit speed settings',()=>{
  for(const [speed,seconds] of [[undefined,0.5],['low',2],['balanced',1],['high',0.5]]){
    const room=createRoom();place(room,'fire_picture',2,0);
    const run=startSimulation(room,{...specification,intent:{preferences:{speed}}});
    assert.equal(stepSimulation(run).durationSeconds,seconds);
  }
});

test('both pilots take a single left turn to face a target and retain earlier views',()=>{
  for(const pilot of [false,true]){
    const room=createRoom();place(room,'robot',2,3);place(room,'fire_picture',2,0);
    const run=startSimulation(room,specification);
    const view=simulationPilotTurn(run);
    assert.ok(view.observation.visible.includes('5,5'));
    assert.ok(!view.observation.visible.includes('0,0'));
    const turn=pilot?applyPilotChoice(run,view.candidates[0]):stepSimulation(run);
    assert.equal(turn.call.parameters.direction,'counterclockwise');
    assert.equal(turn.pose.heading,0);
    assert.ok(!turn.perceptionAfter.visible.includes('5,5'));
    assert.ok(run.known.includes('5,5'));
    assert.ok(turn.perceptionAfter.visible.includes('0,0'));
    assert.equal(stepSimulation(run).action,'move');
  }
});

test('both pilots leave a two-door entry without touring its four floor tiles',()=>{
  for(const pilot of [false,true])for(const smoke of [false,true]){
    const room=createRoom();room.smoke=smoke;
    place(room,'door',2,0);place(room,'wall',2,1);
    place(room,'wall',0,2);place(room,'door',1,2);
    const run=startSimulation(room,specification,{random:()=>0});
    for(let i=0;i<10&&!run.events.some(e=>e.action==='open_door');i++){
      if(pilot)applyPilotChoice(run,simulationPilotTurn(run).candidates[0]);
      else stepSimulation(run);
    }
    assert.equal(run.events.at(-1).action,'open_door');
    assert.ok(run.events.at(-1).success);
    assert.ok(run.events.filter(e=>e.action==='move').length<=(smoke?2:1));
  }
});

test('both pilots fetch the kit once at the original entry or use the kit they brought',()=>{
  for(const pilot of [false,true])for(const startWithDoorTools of [false,true]){
    const room=createRoom();room.smoke=true;place(room,'robot',1,0);
    for(let x=0;x<6;x++)place(room,'wall',x,1);
    place(room,'door',3,0,{locked:true,toolsCanOpen:true});
    place(room,'door',4,0,{locked:true,toolsCanOpen:true});
    place(room,'fire_picture',5,0);
    const run=startSimulation(room,{...specification,simulationOptions:{
      version:1,searchGoal:'first',doors:'open_unlocked',evidence:'photo',stepLimit:100,startWithDoorTools
    }},{random:()=>0});
    assert.equal(run.inventory.doorTools,startWithDoorTools);
    for(let i=0;i<100&&run.phase==='running';i++){
      if(pilot)applyPilotChoice(run,simulationPilotTurn(run).candidates[0]);
      else stepSimulation(run);
    }
    const pickups=run.events.filter(e=>e.action==='pick_up');
    assert.equal(pickups.length,startWithDoorTools?0:1);
    if(!startWithDoorTools){
      assert.deepEqual(pickups[0].result.position,{x:1,y:0});
      assert.ok(run.events.slice(0,pickups[0].sequence-1).some(e=>e.pose.x===2));
    }else assert.ok(!run.events.some(e=>e.response.code==='DOOR_LOCKED'));
    assert.equal(run.events.filter(e=>e.action==='use_door_tools'&&e.success).length,2);
    assert.equal(run.phase,'completed');
    assert.deepEqual([run.room.robot.x,run.room.robot.y],[1,0]);
  }
});

test('carrying tools does not override a prohibition on locked or closed doors',()=>{
  for(const doors of ['open_unlocked','avoid_closed']){
    const room=createRoom();place(room,'door',1,0,{locked:true,toolsCanOpen:true});place(room,'wall',0,1);
    const run=startSimulation(room,{...specification,intent:{hardConstraints:{skipLockedDoors:doors==='open_unlocked'}},
      simulationOptions:{version:1,searchGoal:'first',evidence:'photo',doors,stepLimit:20,startWithDoorTools:true}});
    assert.equal(run.inventory.doorTools,true);
    assert.equal(stepSimulation(run).response.code,'DOOR_POLICY');
    assert.equal(run.room.objects[0].open,false);
  }
});

test('TestRoom1 run 6 revisits the chair after exploring the other wing and returns with evidence',()=>{
  const room=createRoom('l_shaped');
  for(const [x,y] of [[2,1],[2,2],[0,2],[0,3],[2,3],[2,4],[2,5],[1,5],[5,0],[5,2],[5,3]])place(room,'wall',x,y);
  for(const [x,y] of [[2,0],[5,1],[1,2],[0,5],[3,5]])place(room,'door',x,y,{open:x===0});
  place(room,'fire_picture',6,3);place(room,'chair',4,1);
  for(const [x,y] of [[2,6],[4,2],[1,1]])place(room,'table',x,y);
  for(const pilot of [false,true]){
    const run=startSimulation(room,{...specification,intent:{preferences:{speed:'balanced',thoroughness:'balanced',carefulness:'balanced'}}},{random:()=>0});
    act(run,'observe',null,'simulation_start');
    for(let i=0;i<80&&run.phase==='running';i++){
      if(pilot)applyPilotChoice(run,simulationPilotTurn(run).candidates[0]);
      else stepSimulation(run);
    }
    assert.equal(run.phase,'completed');
    const moves=run.events.filter(e=>e.action==='relocate_obstacle');
    assert.equal(moves.length,1);
    const [move]=moves;
    assert.deepEqual(move.result.from,{x:4,y:1});
    assert.deepEqual(move.result.to,{x:4,y:0});
    assert.equal(move.result.type,'chair');
    assert.ok(move.perception.objects.some(o=>o.id===move.targetId));
    assert.equal(Math.abs(move.pose.x-4)+Math.abs(move.pose.y-1),1);
    assert.ok(run.events.some(e=>e.sequence<move.sequence&&e.pose.y===7));
    assert.ok(run.events.slice(0,move.sequence-1).every(e=>!e.perceptionAfter.objects.some(o=>o.type==='fire_picture')));
    assert.ok(run.events.some(e=>e.action==='open_door'&&e.targetId===room.objects[12].id&&e.success));
    assert.deepEqual(run.photographed,[room.objects[16].id]);
    assert.deepEqual([run.room.robot.x,run.room.robot.y],[0,0]);
  }
});

function drawn(rows){
  const types={'#':'wall',c:'chair',t:'table',K:'cabinet',F:'fire_picture',D:'door'},room=createRoom('rectangle');
  rows.forEach((row,y)=>[...row].forEach((symbol,x)=>{if(types[symbol])place(room,types[symbol],x,y);}));
  return room;
}
function play(run,pilot,limit=200){
  for(let i=0;i<limit&&run.phase==='running';i++){
    if(pilot)applyPilotChoice(run,simulationPilotTurn(run).candidates[0]);else stepSimulation(run);
  }
  return run;
}
test('both pilots plan several furniture moves, remember them and return with evidence',()=>{
  const rooms={
    doorway:[['...#....','...#....','...c...F','...#....','...#....'],2],
    twoDoorways:[['...#.#..','...#.#..','...c.c.F','...#.#..','...#.#..'],4],
    wall:[['...c....','...c....','...c...F','...c....','...c....'],2],
    walledIn:[['.c......','cc......','cc......','........','.......F'],2],
  };
  for(const [name,[rows,moves]] of Object.entries(rooms))for(const pilot of [false,true]){
    const run=play(startSimulation(drawn(rows),specification,{random:()=>0.5}),pilot);
    assert.equal(run.phase,'completed',name);
    assert.equal(run.clearing.history.length,moves,name);
    assert.equal(run.events.filter(e=>e.action==='relocate_obstacle'&&!e.success).length,0,name);
    assert.deepEqual([run.room.robot.x,run.room.robot.y],[0,0]);
    const planned=run.events.find(e=>e.decision?.selected?.clearing)?.decision.selected.clearing;
    assert.ok(planned.moves.length>=1,name);
  }
});

test('the robot pushes a cabinet into a space it cannot see only as a last resort',()=>{
  const run=play(startSimulation(drawn(['.K......','K.......','........','........','.......F']),specification,{random:()=>0.5}),false);
  assert.equal(run.phase,'completed');
  assert.ok(run.clearing.history.length<=2);
});

test('a seen but unreachable target is reported instead of an all-clear',()=>{
  const run=play(startSimulation(drawn(['...cc...','...cc...','...cc..F','...cc...','...cc...']),specification),false);
  const last=run.events.at(-1).response;
  assert.equal(last.code,'RELOCATION_BLOCKED');
  assert.match(last.message,/fire picture was seen at \(7, 2\) but could not be reached/);
});

test('missions can look for other recognisable objects',()=>{
  const room=drawn(['........','.....F..','........','....c...','........']);
  const run=play(startSimulation(room,{...specification,intent:{target:'chair'}}),true);
  assert.equal(run.phase,'completed');
  assert.deepEqual(run.findings.map(finding=>finding.type),['chair']);
});

test('operator instructions give the model real directions and end once the map is complete',()=>{
  // Walls split the room, so every part has to be entered to see it.
  const room=drawn(['...#....','.#.#.##.','.#...#..','.####.#.','........']);
  const run=startSimulation(room,{...specification,intent:{instructions:'Always follow the left wall.'}});
  act(run,'observe');
  let asked=0,again=0,walked=0;
  for(let i=0;i<200&&run.phase==='running';i++){
    const {candidates,observation}=simulationPilotTurn(run);
    assert.equal(observation.instructions,'Always follow the left wall.');
    let choice=candidates[0];
    if(candidates.length>1){
      asked++;
      choice=['left','ahead','right','back'].map(side=>candidates.find(c=>c.option?.direction===side)).find(Boolean);
      assert.ok(choice);
      assert.ok(candidates.every(c=>c.option.tile==='unknown'||!c.option.visited));
    }
    const visited=new Set(run.visited),event=applyPilotChoice(run,choice);
    assert.ok(event.success,event.response.message);
    if(event.action==='move'){walked++;if(visited.has(`${event.pose.x},${event.pose.y}`))again++;}
  }
  assert.ok(asked>0);
  assert.equal(run.phase,'not_found');
  assert.equal(run.events.at(-1).response.code,'SEARCH_EXHAUSTED');
  assert.equal(run.known.length,40);
  assert.ok(again<walked/2,`${again} of ${walked} moves repeat a tile`);
});

test('moved furniture stays on the map at its new spot, even when the robot cannot see it there',()=>{
  // In smoke the camera only reaches the next tile, so the pushed chair leaves the view at once.
  const room=drawn(['.c......','........','........','........','.......F']);
  room.smoke=true;
  const run=startSimulation(room,specification,{random:()=>0.5});
  act(run,'observe');
  const chair=run.observedObjects.find(object=>object.type==='chair');
  const event=act(run,'relocate_obstacle',chair.id,'operator',{destination:{x:2,y:0}});
  assert.ok(event.success,event.response.message);
  assert.ok(!event.perceptionAfter.visible.includes('2,0'));
  const remembered=run.observedObjects.filter(object=>object.id===chair.id);
  assert.deepEqual(remembered.map(({x,y,type})=>({x,y,type})),[{x:2,y:0,type:'chair'}]);
  assert.ok(run.known.includes('2,0'));
  assert.equal(robotMapSnapshot(run).cells.find(cell=>cell.x===2&&cell.y===0).symbol,'chair');
});

test('the remembered position of every moved object matches the room throughout a run',()=>{
  for(const smoke of [false,true])for(const rows of [['...#....','...#....','...c...F','...#....','...#....'],
    ['.K......','K.......','........','........','.......F'],['.c......','cc......','cc......','........','.......F']]){
    const room=drawn(rows);room.smoke=smoke;
    const run=startSimulation(room,specification,{random:()=>0.5});
    for(let i=0;i<200&&run.phase==='running';i++){
      stepSimulation(run);
      for(const {objectId} of run.clearing.history){
        const actual=run.room.objects.find(object=>object.id===objectId),known=run.observedObjects.find(object=>object.id===objectId);
        assert.deepEqual([known?.x,known?.y],[actual.x,actual.y]);
      }
    }
  }
});

const leftWall={...specification,intent:{instructions:'Keep a wall on the left: at each tile take the first possible direction in the order left, ahead, right, back.'}};
// A scripted stand-in for the model that follows the rule strictly.
function followLeft(run,limit=200){
  const poses=[];
  for(let i=0;i<limit&&run.phase==='running';i++){
    const {candidates}=simulationPilotTurn(run);
    const choice=['left','ahead','right','back'].map(side=>candidates.find(c=>c.option?.direction===side)).find(Boolean)??candidates[0];
    applyPilotChoice(run,choice);
    const {x,y,heading}=run.room.robot;poses.push(`${x},${y},${heading},${run.clearing.history.length},${run.known.length},${run.visited.length}`);
  }
  return poses;
}
test('a wall-following robot moves furniture out of its way instead of circling in a pocket',()=>{
  const rooms={
    // Three free tiles in the corner, closed off by a wall and two bins.
    corner:['..b.....','.b......','#.......','........','.......F'],
    aisle:['...b....','...b....','####....','........','.......F'],
    cornerWall:['.b......','.#......','b.......','........','.......F'],
  };
  for(const [name,rows] of Object.entries(rooms)){
    const room=createRoom('rectangle'),types={'#':'wall',b:'bin',F:'fire_picture'};
    rows.forEach((row,y)=>[...row].forEach((symbol,x)=>{if(types[symbol])place(room,types[symbol],x,y);}));
    const run=startSimulation(room,leftWall,{random:()=>0.5});act(run,'observe');
    const poses=followLeft(run);
    assert.equal(run.phase,'completed',name);
    assert.ok(run.clearing.history.length>=1,name);
    const seen={};for(const pose of poses)seen[pose]=(seen[pose]??0)+1;
    assert.ok(Math.max(...Object.values(seen))<=2,`${name} repeats a pose`);
  }
});

test('a cabinet that proves too heavy counts as a wall, and the robot clears the other passage',()=>{
  const room=drawn(['...K....','...#....','...#....','...#....','...K...F']);
  // The first cabinet the robot tries does not move, the other one does.
  let run;
  run=startSimulation(room,leftWall,{random:()=>run?.immovableObstacles.length?0.5:0});
  act(run,'observe');followLeft(run);
  assert.equal(run.phase,'completed');
  assert.equal(run.immovableObstacles.length,1);
  assert.equal(run.events.filter(event=>event.action==='relocate_obstacle'&&event.targetId===run.immovableObstacles[0]).length,1);
});

test('wall following in a fully explored room without a target still ends',()=>{
  const room=createRoom('rectangle');for(const [x,y] of [[3,0],[5,2],[2,3]])place(room,'bin',x,y);
  const run=startSimulation(room,leftWall,{random:()=>0.5});act(run,'observe');followLeft(run,400);
  assert.equal(run.phase,'not_found');
  assert.ok(run.autonomousSteps<150,`${run.autonomousSteps} steps`);
});

test('a wall-following robot leaves furniture alone when its map shows nothing new behind it',()=>{
  // The bins stand in open floor that the robot sees from all sides; only the far room is unexplored.
  const room=drawn(['........','........','####.###','........','.......F']);
  for(const [x,y] of [[2,0],[5,1]])place(room,'bin',x,y);
  const run=startSimulation(room,leftWall,{random:()=>0.5});act(run,'observe');followLeft(run);
  assert.equal(run.phase,'completed');
  assert.equal(run.clearing.history.length,0);
});

test('after a dead end the robot takes the direct way to the next unexplored place',()=>{
  const room=drawn(['....####','.##.....','.##.###.','......#.','#####.#F']);
  const run=startSimulation(room,leftWall,{random:()=>0.5});act(run,'observe');
  const visits={};
  for(let i=0;i<200&&run.phase==='running'&&!run.confirmed.length;i++){
    const {candidates}=simulationPilotTurn(run);
    const choice=['left','ahead','right','back'].map(side=>candidates.find(c=>c.option?.direction===side)).find(Boolean)??candidates[0];
    const event=applyPilotChoice(run,choice);
    if(event.action==='move'){const tile=`${event.pose.x},${event.pose.y}`;visits[tile]=(visits[tile]??0)+1;}
  }
  assert.equal(run.confirmed.length,1);
  assert.ok(Math.max(...Object.values(visits))<=2);
});

test('every move and push is on the map before it happens, with a readable thought',()=>{
  for(const spec of [specification,leftWall])for(const rows of [['..b.....','.b......','#.......','........','.......F'],['...c....','...c....','...c...F','...c....','...c....']]){
    const run=startSimulation(drawn(rows.map(row=>row.replaceAll('b','c'))),spec,{random:()=>0.5});act(run,'observe');
    let moves=0,pushes=0;
    for(let i=0;i<200&&run.phase==='running';i++){
      const input=simulationPilotTurn(run),choice=input.candidates[0];announcePlan(run,choice);
      const map=robotMapSnapshot(run),thought=pilotThought(run,input,0);
      assert.ok(thought.goal&&thought.next&&thought.situation,JSON.stringify(thought));
      assert.ok(!/undefined|null|NaN/.test([thought.goal,thought.next,thought.situation].join()),thought.goal+thought.next);
      const event=applyPilotChoice(run,choice);
      if(event.action==='move'){moves++;assert.deepEqual([map.path[1]?.x,map.path[1]?.y],[event.pose.x,event.pose.y]);}
      if(event.action==='relocate_obstacle'){pushes++;assert.deepEqual(map.pushes[0].to,event.call.parameters.destination);}
    }
    assert.equal(run.phase,'completed');assert.ok(moves>5&&pushes>0);
  }
});

test('thinking twice about the same moment, as after a pause, does not count as a circle',()=>{
  const run=startSimulation(drawn(['...#....','.#.#.##.','.#...#..','.####.#.','........']),leftWall,{random:()=>0.5});act(run,'observe');
  const first=simulationPilotTurn(run);
  assert.deepEqual(simulationPilotTurn(run).candidates,first.candidates);
  assert.equal(run.pilotMemory.detour,false);
});
