import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as simulation from '../../../src/main/resources/public/valerian/room-simulation.js';
import {createRoom,place,startSimulation,act,simulationPilotTurn,applyPilotChoice} from '../../../src/main/resources/public/valerian/room-simulation.js';
import {pilotThought} from '../../../src/main/resources/public/valerian/robot-thinking.js';
const specification={task:'inspect_room_for_printed_fire_indicator',specificationStatus:'reviewable',missionRevision:2};
const types={'#':'wall',c:'chair',b:'bin',D:'door',F:'fire_picture'};
function start(rows,spec=specification,options={}){
  const room=createRoom('rectangle');
  rows.forEach((row,y)=>[...row].forEach((symbol,x)=>{if(types[symbol])place(room,types[symbol],x,y,options[symbol]??{});}));
  const run=startSimulation(room,spec,{random:()=>0.5});act(run,'observe');
  return run;
}
const branching=['...#....','.#.#.##.','.#...#..','.####.#.','.......F'];
const side=(input,name)=>input.candidates.find(choice=>choice.option?.direction===name);
function drive(run,pick,limit=512){
  let asked=0,local=0;
  for(let i=0;i<limit&&run.phase==='running';i++){
    const input=simulationPilotTurn(run);
    const choice=input.candidates.length>1?(asked++,pick(input)):(local++,input.candidates[0]);
    const event=applyPilotChoice(run,choice);
    assert.ok(event.success||event.action==='stop'||event.action==='relocate_obstacle'||event.action==='use_door_tools',`${event.action}: ${event.response.message}`);
  }
  return {asked,local};
}

test('without instructions the AI gets every possible direction, with the planned one first',()=>{
  const run=start(branching),input=simulationPilotTurn(run);
  assert.deepEqual(input.candidates.map(choice=>choice.option.direction).sort(),['ahead','right']);
  assert.equal(input.observation.guidance.choice,0);
  assert.equal(input.observation.ruleActive,false);
  assert.equal(input.observation.facing,'east');
  assert.equal(input.observation.surroundings.left,'room edge');
});

test('the AI can turn down the suggested route, and its choice is carried out before it is asked again',()=>{
  const run=start(branching);
  const {candidates,observation}=simulationPilotTurn(run),other=candidates[1];
  assert.equal(observation.guidance.choice,0);
  applyPilotChoice(run,other);
  let guard=0;
  while(run.events.at(-1).action==='turn'&&guard++<3){
    const input=simulationPilotTurn(run);
    applyPilotChoice(run,input.candidates.length>1?side(input,'ahead'):input.candidates[0]);
  }
  assert.deepEqual([run.room.robot.x,run.room.robot.y],[other.option.to.x,other.option.to.y]);
});

test('the AI makes most decisions of a run, also on the way back',()=>{
  const run=start(branching);let returning=0;
  const {asked,local}=drive(run,input=>{if(run.returning)returning++;return input.candidates[0];});
  assert.equal(run.phase,'completed');
  assert.ok(asked>local,`${asked} asked, ${local} local`);
  assert.ok(returning>0);
});

test('poor AI choices cannot trap the robot: every run still finds the target and returns',()=>{
  let seed=7;const random=()=>(seed=(seed*16807)%2147483647)/2147483647;
  const pickers={last:input=>input.candidates.at(-1),random:input=>input.candidates[Math.floor(random()*input.candidates.length)],
    back:input=>side(input,'back')??input.candidates.at(-1)};
  const rooms={branching,furniture:['..b.....','.b......','#.......','........','.......F'],door:['...#....','...D....','...#....','...#....','...#...F']};
  for(const [room,rows] of Object.entries(rooms))for(const [name,pick] of Object.entries(pickers))for(const smoke of [false,true]){
    const run=start(rows);if(smoke){run.room.smoke=true;run.specification.room.configuration.smoke=true;}
    drive(run,pick);
    assert.equal(run.phase,'completed',`${room} ${name} smoke=${smoke}: ${run.events.at(-1).response.code} after ${run.autonomousSteps}`);
    assert.equal(run.confirmed.length,1);
  }
});

test('evidence and safety rules are not left to the AI',()=>{
  const seen=start(['.F......','........','........','........','........']);
  assert.deepEqual(simulationPilotTurn(seen).candidates.map(choice=>choice.action),['take_photo']);
  const door=start(['...#....','...D....','...#....','...#....','...#...F'],
    {...specification,intent:{hardConstraints:{avoidClosedDoors:true}},simulationOptions:{version:1,searchGoal:'first',evidence:'photo',doors:'avoid_closed',stepLimit:512}});
  let opened=0;
  drive(door,input=>{opened+=input.candidates.filter(choice=>['open_door','use_door_tools'].includes(choice.action)).length;return input.candidates.at(-1);});
  assert.equal(opened,0);
  assert.notEqual(door.phase,'completed');
});

test('an operator rule limits the AI only while the rule leads to something new',()=>{
  const run=start(branching,{...specification,intent:{instructions:'Always follow the left wall.'}});
  let active=0,free=0;
  drive(run,input=>{
    if(input.observation.ruleActive){active++;assert.ok(input.candidates.every(({option})=>option.tile==='unknown'||option.furniture||!option.visited));}else free++;
    return input.candidates[0];
  });
  assert.equal(run.phase,'completed');assert.ok(active>0&&free>0);
});

test('the message to the AI leaves out planner internals and fits the server limit',()=>{
  const run=start(['..b.....','.b......','#.......','........','.......F']);let largest=0;
  drive(run,input=>{
    const message=simulation.pilotMessage(input);
    assert.ok(message.candidates.every(choice=>!Object.hasOwn(choice,'decision')));
    assert.equal(message.candidates.length,input.candidates.length);
    largest=Math.max(largest,JSON.stringify(message).length);return input.candidates[0];
  });
  assert.ok(largest>0&&largest<24000,`${largest} characters`);
});

test('the thinking panel credits the AI and does not mention an instruction nobody gave',()=>{
  const run=start(branching),input=simulationPilotTurn(run);
  const thought=pilotThought(run,input,0,{asked:true,reason:'New tiles ahead.'});
  assert.equal(thought.by,'AI');
  assert.equal(thought.options.length,input.candidates.length);
  assert.ok(!/null|undefined|instruction/.test(JSON.stringify([thought.goal,thought.options])),thought.goal);
});

test('the AI learns the phase, what each direction reveals and how far the goal is from there',()=>{
  const run=start(branching);let searching=0,returning=0;
  drive(run,input=>{
    const {phase,guidance}=input.observation,directions=input.candidates.filter(choice=>choice.option);
    assert.equal(phase,run.returning?'return':'search');
    assert.ok(directions.every(({option})=>Number.isInteger(option.newTiles)&&option.newTiles>=0));
    if(phase==='return'){
      returning++;
      assert.deepEqual(guidance.goal,{x:0,y:0});
      const [first,...others]=directions.map(({option})=>option.stepsToGoal);
      assert.ok(others.every(steps=>steps===undefined||first<=steps),'the planner takes the shortest way back');
    }else searching++;
    return input.candidates[0];
  });
  assert.ok(searching>0&&returning>0);
});

test('a direction into seen floor reveals nothing, one around a corner does',()=>{
  const run=start(['......##','.####.##','.####.##','.####...','.######F']);
  for(let i=0;i<4;i++)applyPilotChoice(run,{action:'move'});
  const input=simulationPilotTurn(run),ahead=side(input,'ahead'),back=side(input,'back');
  assert.deepEqual(ahead.option.to,{x:5,y:0});
  assert.ok(ahead.option.newTiles>=3,`${ahead.option.newTiles} new tiles around the corner`);
  assert.equal(back.option.newTiles,0);
});

// A stand-in that trusts the facts it is given: the fewest steps to the goal, then the most new tiles.
const shortest=({candidates})=>[...candidates].sort((a,b)=>(a.option?.stepsToGoal??99)-(b.option?.stepsToGoal??99)
  ||(b.option?.newTiles??0)-(a.option?.newTiles??0))[0];
function lockedRoom(){
  const symbols={'#':['wall'],c:['chair'],b:['bin'],t:['table'],F:['fire_picture'],D:['door'],O:['door',{open:true}],L:['door',{locked:true,toolsCanOpen:true}]};
  const room=createRoom('custom',{width:10,height:10});
  ['..#c..#..F','..#...D...','.bD...#.b.','..#.t.##L#','b.#####.b.','L##...##..','.F#...c#..','.tO.##L###','..#.t.t#F.','..#...tL..']
    .forEach((row,y)=>[...row].forEach((symbol,x)=>{if(symbols[symbol])place(room,symbols[symbol][0],x,y,symbols[symbol][1]??{});}));
  return room;
}
test('when a lock needs tools, the goal is the place where the tools are, not the locked door',()=>{
  const run=startSimulation(lockedRoom(),{...specification,simulationOptions:{version:1,searchGoal:'all',evidence:'photo',doors:'open_unlocked',stepLimit:512}},{random:()=>0.5});
  act(run,'observe');let checked=0,fetched=null;
  drive(run,input=>{
    const {guidance,inventory}=input.observation;
    if(guidance?.strategy==='tools'&&!inventory.doorTools){
      checked++;
      assert.deepEqual(guidance.goal,{x:0,y:0});
      assert.match(guidance.why,/door tools/);
    }
    if(inventory.doorTools)fetched??=run.autonomousSteps;
    return shortest(input);
  });
  assert.ok(checked>0);
  assert.ok(fetched&&fetched<70,`tools after ${fetched} steps`);
  // Wedged furniture keeps the picture at (8, 8) out of reach, for the route planner as well.
  assert.equal(run.phase,'partial');
  assert.equal(run.confirmed.length,2);
  assert.deepEqual([run.room.robot.x,run.room.robot.y],[0,0]);
});

test('the robot never keeps circling: a repeated position without anything new hands over to the planner',()=>{
  const run=start(branching);let poses=[],progress='';
  drive(run,input=>{
    const now=`${run.known.length},${run.visited.length},${run.events.length&&run.photographed.length},${run.returning}`,{x,y,heading}=run.room.robot;
    if(now!==progress){progress=now;poses=[];}
    const pose=`${x},${y},${heading}`;
    assert.ok(!poses.includes(pose),`asked twice at ${pose} without anything new`);poses.push(pose);
    return side(input,'back')??input.candidates.at(-1);
  });
  assert.equal(run.phase,'completed');
});
