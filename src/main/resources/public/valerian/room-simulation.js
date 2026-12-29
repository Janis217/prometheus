import {projectMap} from './robot-map.js?v=nearby-20';
import {variableTypes,onFloor,validateSightRange,headings,directionNames,inside,visibleCells,obstacleMoves,blocksMovement,perceivedObjects,doorOpeningMethod,isLightObstacle,isRelocatableObstacle,relocationSeconds,validateObstacleOutcomes,validateSmokeSchedule} from './room-world.js?v=nearby-20';
export {shapes,headings,inside,createRoom,wallSlot,place,visibleCells} from './room-world.js?v=nearby-20';
import {createActionRequest,doorToolKitId,isSearchTarget,targetTypes,nearbyCells} from './simulation-actions.js?v=nearby-20';
import {planClearing,reachableWithoutFurniture} from './clearing-planner.js?v=nearby-20';
import {executeSimulationAction,smokeStopRequired} from './simulation-action-executor.js?v=coord-1';
const key=(x,y)=>`${x},${y}`;
const sameTile=(a,b)=>a?.x===b?.x&&a?.y===b?.y;
// Movement and rotation scale with speed. Door and manipulation costs are fixed.
const movementSeconds={low:2,balanced:1,high:0.5};
const doorAttemptTime=3;
const toolPickupTime=1;
// Penalties represent uncertainty and risk in route comparisons, not elapsed time.
const riskPenalties={
  low:{lock:2,lightRelocation:0,heavyRelocation:1},
  balanced:{lock:4,lightRelocation:0,heavyRelocation:4},
  high:{lock:8,lightRelocation:4,heavyRelocation:8},
};
const unknownRouteTime=8;
const routeTieWindow=1;
const stepKey=step=>step?`${step.heading??''}:${step.action??''}:${step.targetId??''}${step.destination?`:${key(step.destination.x,step.destination.y)}`:''}`:'';
function resolvePositions(room,random){
  for(const item of room.objects){
    if(!variableTypes.includes(item.type)||!item.candidatePositions)continue;
    const eligible=item.candidatePositions.filter(({x,y})=>inside(room,x,y)
      && (room.robot.x!==x||room.robot.y!==y)
      && !room.objects.some(other=>onFloor(other)&&other!==item&&other.x===x&&other.y===y));
    if(!eligible.length)throw new Error('An object has no eligible candidate position.');
    const {x,y}=eligible[Math.floor(random()*eligible.length)];
    item.x=x;
    item.y=y;
    delete item.candidatePositions;
  }
}
// Reset the same stream for each arm. This covers room generation and planner tie breaks.
function seeded(seed){
  return ()=>{
    seed=(seed+0x6D2B79F5)>>>0;
    let x=Math.imul(seed^(seed>>>15),seed|1);
    x^=x+Math.imul(x^(x>>>7),x|61);
    return ((x^(x>>>14))>>>0)/4294967296;
  };
}

export const defaultSimulationOptions = Object.freeze({version:1,searchGoal:'first',evidence:'photo',doors:'open_unlocked',stepLimit:512,startWithDoorTools:false});
export function simulationOptions(input){
  if(input==null)return {...defaultSimulationOptions};
  if(input.startWithDoorTools!==undefined&&typeof input.startWithDoorTools!=='boolean')throw new Error('Choose a valid door tool setting.');
  if(input.version!==1||!['first','all'].includes(input.searchGoal)||!['photo','observation'].includes(input.evidence)
    ||!['open_unlocked','avoid_closed'].includes(input.doors)||!Number.isSafeInteger(input.stepLimit)||input.stepLimit<1||input.stepLimit>512)
    throw new Error('Choose valid simulation controls: first/all, photo/observation, door policy and a whole-number step limit from 1 to 512.');
  return {version:1,searchGoal:input.searchGoal,evidence:input.evidence,doors:input.doors,stepLimit:input.stepLimit,startWithDoorTools:input.startWithDoorTools??false};
}
export function startSimulation(room, specification, {beforeAction=null,seed=null,random=Math.random}={}) {
  if(seed!==null){
    if(!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw Error('Invalid room seed.');
    random=seeded(seed);
  }
  if(beforeAction!==null&&typeof beforeAction!=='function')throw new Error('Simulation beforeAction must be a function.');
  if (!specification || !['inspect_room_for_printed_fire_indicator','inspect_room_for_objects'].includes(specification.task)
    || specification.specificationStatus !== 'reviewable') throw new Error('Complete and review a supported task first.');
  const bound = structuredClone(specification);
  if(seed!==null)bound.seed=seed;
  validateSmokeSchedule(room);validateSightRange(room);
  const moves=obstacleMoves(room);
  room=structuredClone(room);
  for(const door of room.objects){
    if(door.type!=='door'||!door.randomizeOnStart)continue;
    const state=Math.floor(random()*3);
    door.open=state===0;
    door.locked=state===2;
    if(door.locked)door.toolsCanOpen=true;
    else delete door.toolsCanOpen;
    delete door.randomizeOnStart;
  }
  room.objects=room.objects.flatMap(object=>{
    if(object.type!=='random_obstacle')return [object];
    const outcomes=validateObstacleOutcomes(object.outcomes);
    const type=outcomes[Math.floor(random()*outcomes.length)];
    return type==='empty'?[]:[{id:object.id,type,x:object.x,y:object.y}];
  });
  resolvePositions(room,random);
  if(moves.length)room.obstacleMoves=moves;
  bound.simulationOptions=simulationOptions(specification.simulationOptions);
  const preferences=bound.intent?.preferences;
  // Each heavy object gets its own sequence, independent of route choices and other objects.
  const obstacleDraws=new Map();
  if(seed!==null)for(const object of room.objects){
    const id=Number(object.id.slice('object-'.length));
    obstacleDraws.set(object.id,seeded(seed^Math.imul(id,0x9e3779b1)));
  }
  bound.room = {...bound.room,configuration:structuredClone(room),binding:'browser_local_snapshot'};
  bound.execution = {mode:'simulation_only',started:true,roomSimulatorReady:true};
  return {room:structuredClone(room), missionRevision:specification.missionRevision,
    roomRevision:room.revision, simulation:true, phase:'running', events:[], known:[], visited:[], photographed:[],
    inventory:{doorTools:bound.simulationOptions.startWithDoorTools},
    initialInventory:{doorTools:bound.simulationOptions.startWithDoorTools},
    obstacleRandom:id=>(obstacleDraws.get(id)??random)(),
    damage:{robot:0,objects:{}},immovableObstacles:[],failedRelocations:[],relocationBlocked:false,clearing:{plan:null,attempts:{},known:0,history:[]},
    observedObjects:[], findings:[], beforeAction, confirmed:[], failedDoors:[], resistantDoors:[], avoidedDoors:[], skippedLockedDoors:[], scanned:{}, autonomousSteps:0,
    specification:bound, currentAction:'hold', sequence:0, random, routeChoice:null,
    movementTime:movementSeconds[preferences?.speed]??movementSeconds.high,
    thoroughness:preferences?.thoroughness??'balanced',carefulness:preferences?.carefulness??'balanced',
    scanCoverageLimited:false,elapsedSeconds:0,pilotMemory:{traversals:{},choices:{},previousTile:null,stepsWithoutProgress:0,heading:null,trail:[],detour:false,stalls:0,stalled:false,asked:{}}};
}
// Keep planner breadcrumbs local so pilot requests and exported decisions stay unchanged.
const paths=new WeakMap();
export function robotMapSnapshot(run){
  if(!run||run.phase==='invalidated')return null;
  const {width,height,shape,robot}=run.room;
  return projectMap({width,height,shape,pose:robot,start:run.specification.room.configuration.robot,
    visible:run.events.at(-1)?.perceptionAfter.visible,known:run.known,visited:run.visited,
    observedObjects:run.observedObjects,path:run.plannedPath,pushes:run.plannedPushes});
}

function observe(run) {
  const visible = visibleCells(run.room);
  for (const cell of visible) if (!run.known.includes(cell)) run.known.push(cell);
  const here = key(run.room.robot.x,run.room.robot.y);
  if (!run.visited.includes(here)) run.visited.push(here);
  run.scanned[here] ||= [];
  if(!run.scanned[here].includes(run.room.robot.heading))run.scanned[here].push(run.room.robot.heading);
  const objects=perceivedObjects(run.room,visible);
  // Forget stale positions once the robot observes that cell empty or the object elsewhere.
  run.observedObjects=run.observedObjects.filter(object=>!visible.has(key(object.x,object.y))&&!objects.some(current=>current.id===object.id));
  run.observedObjects.push(...objects);
  run.failedRelocations=run.failedRelocations.filter(failure=>{
    const target=objects.find(object=>object.id===failure.objectId);
    if(target?!sameTile(target,failure.from):visible.has(key(failure.from.x,failure.from.y)))return false;
    if(!visible.has(key(failure.destination.x,failure.destination.y)))return true;
    const occupied=objects.some(object=>onFloor(object)&&sameTile(object,failure.destination))||sameTile(run.room.robot,failure.destination);
    if(failure.code==='DESTINATION_OCCUPIED'&&occupied)failure.observedOccupied=true;
    return !failure.observedOccupied||occupied;
  });
  return {visible:[...visible],objects};
}
export function executeAction(run,call,decision) {
  if(run.phase!=='running')throw new Error('This simulation has finished. Start a new run.');
  const request=structuredClone(call),perception=observe(run),response=executeSimulationAction(run,request);
  if(response.status==='failed'&&!response.retryable)run.phase='failed';
  response.phaseAfter=run.phase;
  run.currentAction=request.function;
  const durationSeconds={move:run.movementTime,turn:run.movementTime,open_door:doorAttemptTime,
    use_door_tools:doorAttemptTime,pick_up:toolPickupTime,relocate_obstacle:response.data.elapsedSeconds??0,
    observe:0,stop:0}[request.function]??1;
  run.elapsedSeconds+=durationSeconds;
  const event={sequence:++run.sequence,trigger:request.trigger,perception,action:request.function,
    targetId:request.parameters.doorId||request.parameters.targetId||request.parameters.objectId||null,
    success:response.status==='succeeded',reason:response.message,result:structuredClone(response.data),
    call:request,response,pose:{...run.room.robot},simulation:true,durationSeconds,elapsedSeconds:run.elapsedSeconds,
    ...(decision?{decision:structuredClone(decision)}:{}),
    ...(run.lastWorldChanges?.length?{worldChanges:structuredClone(run.lastWorldChanges)}:{})};
  if(request.function==='relocate_obstacle'){
    const {objectId,position:from,destination}=request.parameters;
    run.failedRelocations=run.failedRelocations.filter(failure=>failure.objectId!==objectId
      ||(!event.success&&(!sameTile(failure.from,from)||!sameTile(failure.destination,destination))));
    if(response.status==='blocked'&&response.code!=='OUT_OF_REACH'
      &&from&&destination&&inside(run.room,from.x,from.y)&&inside(run.room,destination.x,destination.y))
      run.failedRelocations.push({objectId,from,destination,code:response.code,observedOccupied:false});
    if(event.success){
      run.clearing.history.push({objectId,type:response.data.type,from:{...from},to:{...destination},sequence:event.sequence});
      // The robot put it there, so it knows the new spot even if smoke or a corner hides it.
      // A later look at that tile still corrects the map if something changed.
      run.observedObjects=run.observedObjects.map(object=>object.id===objectId?{...object,x:destination.x,y:destination.y}:object);
      const slot=key(destination.x,destination.y);
      if(!run.known.includes(slot))run.known.push(slot);
    }
  }
  const previousCoverage=run.known.length;
  event.perceptionAfter=observe(run);
  const path=paths.get(decision?.selected)??paths.get(call)??[];
  const here=key(run.room.robot.x,run.room.robot.y);
  const index=path.indexOf(here);
  run.plannedPushes=[];
  run.plannedPath=run.phase==='running'&&event.success&&index>=0
    &&!event.worldChanges?.some(change=>change.status==='applied')?path.slice(index):[];
  if(event.action==='turn'&&event.success){
    const added=run.known.length-previousCoverage;
    if(added)event.reason+=` Camera mapped ${added} new ${added===1?'tile':'tiles'}.`;
  }
  run.events.push(event);return event;
}
export function act(run,action,targetId,trigger='operator',context={}) {
  if(run.phase!=='running')throw new Error('This simulation has finished. Start a new run.');
  observe(run);
  const request=createActionRequest(run,action,targetId,trigger,context);
  if(paths.has(context))paths.set(request,paths.get(context));
  return executeAction(run,request,context.decision);
}
export function relocationDestinations(run,targetId,intendedRoute=[]){
  const robot=run.room.robot;
  const target=run.observedObjects.find(object=>object.id===targetId);
  if(!target||Math.abs(target.x-robot.x)+Math.abs(target.y-robot.y)!==1
    ||!visibleCells(run.room).has(key(target.x,target.y)))return [];
  return mappedDestinations(run,target,intendedRoute);
}

// Memory can justify returning to an obstacle, but only current perception
// and arm's reach can justify moving it.
function mappedDestinations(run,target,intendedRoute){
  if(!isRelocatableObstacle(target)||run.immovableObstacles.includes(target.id))return [];
  const robot=run.room.robot,targetId=target.id;
  const known=new Set(run.known);
  const occupied=new Set([key(robot.x,robot.y),
    ...run.observedObjects.filter(onFloor).map(object=>key(object.x,object.y)),
    ...intendedRoute.map(tile=>key(tile.x,tile.y))]);
  return headings.map(([dx,dy])=>({x:target.x+dx,y:target.y+dy}))
    .filter(tile=>inside(run.room,tile.x,tile.y)&&known.has(key(tile.x,tile.y))&&!occupied.has(key(tile.x,tile.y))
      &&!run.failedRelocations.some(failure=>failure.objectId===targetId&&sameTile(target,failure.from)&&sameTile(tile,failure.destination)));
}
function pendingTargets(run){
  return run.observedObjects.filter(object=>isSearchTarget(run,object)&&!run.confirmed.includes(object.id));
}
function clearingView(run){
  const options=run.specification.simulationOptions,penalties=riskPenalties[run.carefulness];
  const skipLocked=run.specification.intent?.hardConstraints?.skipLockedDoors===true;
  return {robot:run.room.robot,start:run.specification.room.configuration.robot,known:run.known,objects:run.observedObjects.filter(onFloor),
    immovable:run.immovableObstacles,failed:run.failedRelocations,moveTime:run.movementTime,startPenalty:20,
    risk:object=>isLightObstacle(object)?penalties.lightRelocation:penalties.heavyRelocation,
    canPass:(door,from)=>options.doors==='open_unlocked'&&doorOpeningMethod(door,from)!==null
      &&(door.locked?!skipLocked&&run.inventory.doorTools&&!run.resistantDoors.includes(door.id):!run.failedDoors.includes(door.id))};
}
// Tiles worth clearing a path to: evidence first, then unexplored floor, then locks that tools may open.
function clearingGoals(run,targets){
  const options=run.specification.simulationOptions,start=run.specification.room.configuration.robot;
  if(run.returning)return [[{x:start.x,y:start.y,kind:'return'}]];
  const known=new Set(run.known),goals=[],locks=[],evidence=new Map();
  for(const target of targets)for(const [dx,dy] of [[0,0],...headings]){
    const x=target.x+dx,y=target.y+dy;
    if(known.has(key(x,y)))evidence.set(key(x,y),{x,y,kind:'evidence',target:{id:target.id,type:target.type,x:target.x,y:target.y}});
  }
  const scanHeadings=run.thoroughness==='low'?2:4;
  for(const slot of run.known){
    const [x,y]=slot.split(',').map(Number),scanned=run.scanned[slot]||[];
    if(run.room.smoke&&scanned.length>=scanHeadings)continue;
    // Standing where furniture is now can also open a new sightline.
    if(headings.some(([dx,dy])=>inside(run.room,x+dx,y+dy)&&!known.has(key(x+dx,y+dy)))
      ||headings.some((_,heading)=>!scanned.includes(heading)
        &&[...visibleCells({...run.room,objects:run.observedObjects,robot:{x,y,heading}})].some(cell=>!known.has(cell))))
      goals.push({x,y,kind:'explore'});
  }
  for(const door of run.observedObjects){
    if(door.type!=='door'||door.open||options.doors!=='open_unlocked')continue;
    if(!door.locked&&!run.failedDoors.includes(door.id)){goals.push({x:door.x,y:door.y,kind:'explore'});continue;}
    if(run.specification.intent?.hardConstraints?.skipLockedDoors===true||run.resistantDoors.includes(door.id))continue;
    for(const [dx,dy] of headings){
      const tile={x:door.x+dx,y:door.y+dy};
      if(known.has(key(tile.x,tile.y))&&doorOpeningMethod(door,tile)!==null)locks.push({...tile,kind:'lock'});
    }
  }
  return [[...evidence.values()],goals,locks];
}
// Looking is cheaper than lifting. Before moving anything, visit a reachable
// tile whose unscanned headings should reveal unknown floor, e.g. past a chair.
function viewpointRoute(run,focus=null){
  if(run.returning||(!focus&&run.room.smoke&&run.thoroughness==='low'))return null;
  const view=clearingView(run),known=new Set(run.known),robot=run.room.robot;
  const objects=new Map(run.observedObjects.filter(onFloor).map(object=>[key(object.x,object.y),object]));
  const previous=new Map([[key(robot.x,robot.y),null]]),queue=[{x:robot.x,y:robot.y,distance:0}];
  let best=null;
  for(let i=0;i<queue.length;i++){
    const tile=queue[i],slot=key(tile.x,tile.y);
    if(best&&tile.distance>best.tile.distance+2)break;
    const scanned=run.scanned[slot]??[];
    for(let heading=0;heading<headings.length;heading++){
      if(scanned.includes(heading))continue;
      const sight=visibleCells({...run.room,objects:run.observedObjects,robot:{x:tile.x,y:tile.y,heading}});
      let gain=0;for(const cell of sight)if(!known.has(cell)&&(!focus||focus.has(cell)))gain++;
      if(gain&&(!best||gain-2*tile.distance>best.gain-2*best.tile.distance))best={tile,heading,gain};
    }
    for(const [dx,dy] of headings){
      const next={x:tile.x+dx,y:tile.y+dy,distance:tile.distance+1},id=key(next.x,next.y),object=objects.get(id);
      if(!known.has(id)||previous.has(id))continue;
      if(blocksMovement(object)&&!(object.type==='door'&&!object.locked&&view.canPass(object,tile)))continue;
      previous.set(id,tile);queue.push(next);
    }
  }
  if(!best)return null;
  const path=[];for(let tile=best.tile;tile;tile=previous.get(key(tile.x,tile.y)))path.unshift(tile);
  const next=path[1];
  const heading=next?headings.findIndex(([dx,dy])=>robot.x+dx===next.x&&robot.y+dy===next.y):best.heading;
  const route={strategy:'look',goal:{x:best.tile.x,y:best.tile.y},step:{heading},
    time:(best.tile.distance+1)*run.movementTime,uncertainty:0};
  paths.set(route,path.map(tile=>key(tile.x,tile.y)));
  return route;
}
// Several moves may be needed before a route opens. Commit to one plan and
// keep it while the world matches it. New knowledge allows fresh attempts.
function clearingRoute(run,targets){
  const memory=run.clearing,robot=run.room.robot;
  if(run.known.length!==memory.known){memory.known=run.known.length;memory.attempts={};}
  let plan=memory.plan;
  const usable=move=>{
    const object=run.observedObjects.find(item=>item.id===move.objectId);
    return object&&sameTile(object,move.from)&&!run.immovableObstacles.includes(object.id)
      &&!sameTile(robot,move.to)&&!run.observedObjects.some(item=>onFloor(item)&&sameTile(item,move.to))
      &&!run.failedRelocations.some(failure=>failure.objectId===object.id&&sameTile(failure.from,move.from)&&sameTile(failure.destination,move.to));
  };
  const current=()=>{
    while(plan.done<plan.moves.length){
      const object=run.observedObjects.find(item=>item.id===plan.moves[plan.done].objectId);
      if(!object||!sameTile(object,plan.moves[plan.done].to))break;
      plan.done++;
    }
    return plan.moves[plan.done];
  };
  let move=plan&&plan.returning===!!run.returning?current():null,path=move&&usable(move)?walkTo(run,move.from):null;
  if(!path){
    plan=memory.plan=null;
    // A search that found nothing stays valid until the map, a lock or an attempt changes.
    const situation=JSON.stringify([run.returning,run.known.length,run.scanned,run.observedObjects.map(object=>[object.id,object.x,object.y,object.open,object.locked]),
      run.immovableObstacles,run.failedRelocations.length,run.failedDoors,run.resistantDoors,run.inventory.doorTools,memory.attempts,targets.length]);
    if(memory.hopeless!==situation)for(const goals of clearingGoals(run,targets)){
      const open=goals.filter(goal=>(memory.attempts[`${goal.kind}:${key(goal.x,goal.y)}`]??0)<2);
      const found=open.length?planClearing(clearingView(run),open):null;
      if(!found)continue;
      const id=`${found.goal.kind}:${key(found.goal.x,found.goal.y)}`;
      memory.attempts[id]=(memory.attempts[id]??0)+1;
      plan=memory.plan={...found,done:0,returning:!!run.returning};
      break;
    }
    if(!plan){
      memory.hopeless=situation;
      const probe=run.returning?null:probeMove(run);
      if(!probe)return null;
      plan=memory.plan={goal:{...probe.from,kind:'probe'},moves:[probe],cost:probe.cost,done:0,returning:false};
    }
    move=current();path=walkTo(run,move.from);
    if(!path)return null;
  }
  const next=path[1],beside=path.length===2;
  const object=run.observedObjects.find(item=>item.id===move.objectId);
  const heading=headings.findIndex(([dx,dy])=>robot.x+dx===next.x&&robot.y+dy===next.y);
  const ready=beside&&visibleCells(run.room).has(key(object.x,object.y));
  const remaining=plan.moves.length-plan.done;
  const {kind,target}=plan.goal;
  const route={strategy:'clear_path',goal:target?{id:target.id,x:target.x,y:target.y}:{x:plan.goal.x,y:plan.goal.y},
    step:ready?{action:'relocate_obstacle',targetId:move.objectId,destination:{...move.to}}:{heading},
    time:Math.round(plan.cost*10)/10,uncertainty:0,
    clearing:{purpose:kind,total:plan.moves.length,remaining,
      moves:plan.moves.map(({objectId,type,from,to},index)=>({objectId,type,from:{...from},to:{...to},done:index<plan.done}))}};
  paths.set(route,(beside?path.slice(0,1):path.slice(0,-1)).map(tile=>key(tile.x,tile.y)));
  return route;
}
// Last resort: try to push something into a tile the robot cannot see. An
// occupied tile stops the attempt, and the failure is remembered.
function probeMove(run){
  const view=clearingView(run),known=new Set(run.known),robot=run.room.robot;
  let best=null;
  for(const object of run.observedObjects){
    if(!isRelocatableObstacle(object)||run.immovableObstacles.includes(object.id))continue;
    const path=walkTo(run,object);
    if(!path)continue;
    const stand=path.at(-2);
    for(const [dx,dy] of headings){
      const to={x:object.x+dx,y:object.y+dy};
      if(!inside(run.room,to.x,to.y)||known.has(key(to.x,to.y))
        ||run.failedRelocations.some(failure=>failure.objectId===object.id&&sameTile(failure.from,object)&&sameTile(failure.destination,to)))continue;
      // Pushing sideways leaves the way ahead open.
      const ahead=to.x-object.x===object.x-stand.x&&to.y-object.y===object.y-stand.y;
      const cost=(path.length-2)*run.movementTime+relocationSeconds(object)+view.risk(object)+(ahead?1:0);
      if(!best||cost<best.cost)best={objectId:object.id,type:object.type,from:{x:object.x,y:object.y},to,stand:{x:stand.x,y:stand.y},cost};
    }
  }
  return best;
}
// Shortest observed walk that ends beside an obstacle. The obstacle itself is the last tile.
function walkTo(run,target){
  const view=clearingView(run),known=new Set(run.known),robot=run.room.robot;
  const objects=new Map(run.observedObjects.filter(onFloor).map(object=>[key(object.x,object.y),object]));
  const previous=new Map([[key(robot.x,robot.y),null]]),queue=[{x:robot.x,y:robot.y}];
  for(let i=0;i<queue.length;i++)for(const [dx,dy] of headings){
    const next={x:queue[i].x+dx,y:queue[i].y+dy},slot=key(next.x,next.y);
    if(!known.has(slot)||previous.has(slot))continue;
    const object=objects.get(slot);
    if(sameTile(next,target)){
      const path=[next];
      for(let tile=queue[i];tile;tile=previous.get(key(tile.x,tile.y)))path.unshift(tile);
      return path;
    }
    if(blocksMovement(object)&&!(object.type==='door'&&!object.locked&&view.canPass(object,queue[i])))continue;
    previous.set(slot,queue[i]);queue.push(next);
  }
  return null;
}
// True when furniture is the reason why a seen target or unexplored floor stays out of reach.
function relocationBlocked(run,pending){
  if(adjacentRelocationBlocked(run,pending))return true;
  if(!run.observedObjects.some(isRelocatableObstacle))return false;
  const view=clearingView(run),open=reachableWithoutFurniture(view);
  const direct=reachableWithoutFurniture({...view,objects:view.objects.map(object=>isRelocatableObstacle(object)?{...object,type:'wall'}:object)});
  return clearingGoals(run,pending).some(goals=>{
    const reachable=goals.filter(goal=>open.has(key(goal.x,goal.y)));
    if(goals[0]?.kind==='evidence')return pending.some(target=>{
      const near=reachable.filter(goal=>goal.target.id===target.id);
      return near.length&&!near.some(goal=>direct.has(key(goal.x,goal.y)));
    });
    return reachable.some(goal=>!direct.has(key(goal.x,goal.y)));
  });
}
function adjacentRelocationBlocked(run,pending){
  const robot=run.room.robot;
  return run.observedObjects.some(object=>isRelocatableObstacle(object)&&Math.abs(object.x-robot.x)+Math.abs(object.y-robot.y)===1
    &&(run.immovableObstacles.includes(object.id)
      ||run.failedRelocations.some(failure=>failure.objectId===object.id&&sameTile(object,failure.from))
      ||(pending.length&&!relocationDestinations(run,object.id).length)));
}
function chooseRoute(run,routes,alternatives=routes){
  const bestTime=Math.min(...routes.map(route=>route.time));
  const bestWithoutRelocation=Math.min(...routes.filter(route=>route.strategy!=='relocate').map(route=>route.time));
  let near=routes.filter(route=>route.time<=bestTime+(run.returning||run.movementTime===movementSeconds.high?0:routeTieWindow)
    &&(route.strategy!=='relocate'||route.time<bestWithoutRelocation)).sort((a,b)=>a.time-b.time);
  // Break close exploration ties in favour of a fresh approach. Keep
  // backtracking available when the remaining goals require it.
  if(near.length>1&&near.every(route=>route.strategy==='explore')){
    const fresh=near.filter(route=>{
      const [dx,dy]=headings[route.step.heading];
      return !run.visited.includes(key(run.room.robot.x+dx,run.room.robot.y+dy));
    });
    if(fresh.length)near=fresh;
  }
  const slot=key(run.room.robot.x,run.room.robot.y);
  // Keep a viable choice through turns at the same tile. Reconsider after moving or new feedback.
  const prior=run.routeChoice?.slot===slot?near.find(route=>stepKey(route.step)===run.routeChoice.step):undefined;
  const choseByDraw=!prior&&near.length>1;
  const selected=prior??near[choseByDraw?Math.floor(run.random()*near.length):0];
  run.routeChoice=selected?{slot,step:stepKey(selected.step)}:null;
  const last=run.events.at(-1);
  const changes=last?.worldChanges?.filter(change=>change.status==='applied')??[];
  const replan=last&&(last.response.status==='blocked'||changes.length)
    ?{afterSequence:last.sequence,feedback:last.response.status==='blocked'?last.response.code:changes.some(c=>c.type==='smoke')?'SMOKE_ONSET':'OBSTACLE_MOVED',
      previousStep:last.decision?.selected?.step??null}
    :null;
  return {step:selected?.step,decision:{
    selected:selected??null,alternatives:alternatives.filter(route=>route!==selected).sort((a,b)=>a.time-b.time),
    reason:!selected?'no_route':prior?'retained_choice':choseByDraw?'near_tie':'lowest_estimate',
    carefulness:run.carefulness,replan,
  }};
}
function turnToward(from,to){
  return (to-from+4)%4===3?{action:'turn',direction:'counterclockwise'}:{action:'turn'};
}
// In smoke the camera only reaches one tile. Once an exit is identified,
// check it before touring nearby floor. Clear air allows comparing detours.
function adjacentExit(run){
  if(!run.room.smoke)return null;
  const {robot}=run.room;
  for(const offset of [0,1,3,2]){
    const heading=(robot.heading+offset)%4,[dx,dy]=headings[heading];
    const door=run.observedObjects.find(o=>o.type==='door'&&o.x===robot.x+dx&&o.y===robot.y+dy);
    if(!door)continue;
    if(door.open){
      if(run.visited.includes(key(door.x,door.y))||!headings.some(([x,y])=>
        inside(run.room,door.x+x,door.y+y)&&!run.known.includes(key(door.x+x,door.y+y))))continue;
    }else if(door.locked||run.specification.simulationOptions.doors==='avoid_closed'
      ||doorOpeningMethod(door,robot)===null||run.failedDoors.includes(door.id))continue;
    return {heading,door};
  }
}
function scanTurn(run,pending){
  const {robot,smoke}=run.room;
  const scanned=run.scanned[key(robot.x,robot.y)];
  const directions=[1,3,2].map(offset=>(robot.heading+offset)%4);
  if(smoke&&run.thoroughness==='high'&&scanned.length<4)
    return turnToward(robot.heading,directions.find(h=>!scanned.includes(h)));
  if(pending.length){
    const target=pending.find(o=>Math.abs(o.x-robot.x)+Math.abs(o.y-robot.y)===1);
    if(target){
      const heading=headings.findIndex(([dx,dy])=>robot.x+dx===target.x&&robot.y+dy===target.y);
      if(heading!==robot.heading)return turnToward(robot.heading,heading);
    }
    return null;
  }
  if(adjacentExit(run)||(smoke&&run.thoroughness==='low'&&scanned.length>=2))return null;
  // Predict new sightlines using only remembered obstacles. A stationary
  // scan costs less than walking to a neighbouring tile for the same view.
  const known=new Set(run.known);
  for(const heading of directions){
    if(scanned.includes(heading))continue;
    const view=visibleCells({...run.room,objects:run.observedObjects,robot:{...robot,heading}});
    if([...view].some(slot=>!known.has(slot)))return turnToward(robot.heading,heading);
  }
  return null;
}
function routeOptions(run,targets,relocation){
  const robot=run.room.robot,options=run.specification.simulationOptions;
  const start=run.specification.room.configuration.robot;
  const movementTime=run.movementTime, scanHeadings=run.thoroughness==='low'?2:4;
  const uncertainLockTime=riskPenalties[run.carefulness].lock;
  const known=new Set(run.known);
  const objects=new Map(run.observedObjects.filter(onFloor).map(object=>[key(object.x,object.y),object]));
  const clearedSlot=relocation?key(relocation.object.x,relocation.object.y):null;
  if(relocation){
    objects.delete(clearedSlot);
    objects.set(key(relocation.destination.x,relocation.destination.y),relocation.object);
  }
  const skipLocked=run.specification.intent?.hardConstraints?.skipLockedDoors===true;
  const toolDoors=new Set((!relocation||run.pilotPlanning)&&!skipLocked&&options.doors==='open_unlocked'?run.observedObjects
    .filter(door=>door.type==='door'&&door.locked&&!door.open&&(run.inventory.doorTools||run.failedDoors.includes(door.id))&&!run.resistantDoors.includes(door.id))
    .map(door=>door.id):[]);
  const stateKey=({x,y,heading,carrying,firstStep,cleared})=>`${key(x,y)},${heading},${carrying},${stepKey(firstStep)},${cleared}`;
  const initial={...robot,carrying:run.inventory.doorTools,time:0,firstStep:null,cleared:!relocation};
  const queue=[],bestTime=new Map();
  function enqueue(next){
    const nextKey=stateKey(next);
    if(next.time>=(bestTime.get(nextKey)??Infinity))return;
    bestTime.set(nextKey,next.time);
    queue.push(next);
  }
  enqueue(initial);
  const evidence=new Map(),exploration=new Map(),tools=new Map();
  let finishTime=Infinity;
  function remember(routes,route,cell){
    const id=stepKey(route.step);
    if(route.time>=(routes.get(id)?.time??Infinity))return;
    if(cell){
      const path=[];
      for(let node=cell;node;node=node.previous)path.push(key(node.x,node.y));
      paths.set(route,path.reverse());
    }
    routes.set(id,route);
  }
  while(queue.length){
    queue.sort((a,b)=>a.time-b.time);
    const cell=queue.shift(),slot=key(cell.x,cell.y);
    if(cell.time!==bestTime.get(stateKey(cell)))continue;
    if(cell.time>finishTime)break;
    // A mapped floor tile alone is not a reason to walk there.
    const object=objects.get(slot);
    const scans=(run.scanned[slot]||[]).length;
    const blindSpot=headings.some(([dx,dy])=>inside(run.room,cell.x+dx,cell.y+dy)
      &&!known.has(key(cell.x+dx,cell.y+dy)));
    const unexplored=(object?.type==='door'&&!object.open)||
      (run.room.smoke&&run.thoroughness==='high'?scans<scanHeadings:
        blindSpot&&(!run.room.smoke||scans<scanHeadings));
    if(cell.firstStep&&cell.cleared&&cell.carrying===initial.carrying&&slot!==key(robot.x,robot.y)){
      // A known route to evidence takes precedence over speculative branches.
      if(run.returning&&sameTile(cell,start)){
        remember(evidence,{strategy:'return',goal:{x:start.x,y:start.y},step:cell.firstStep,time:cell.time,uncertainty:0},cell);
        finishTime=cell.time;
      }
      const photo=targets.find(target=>Math.abs(target.x-cell.x)+Math.abs(target.y-cell.y)<=1);
      if(photo){
        remember(evidence,{strategy:'evidence',goal:{id:photo.id,x:photo.x,y:photo.y},step:cell.firstStep,time:cell.time,uncertainty:0},cell);
        finishTime=Math.min(finishTime,cell.time+routeTieWindow);
      }
      if(!run.returning&&unexplored){
        remember(exploration,{strategy:'explore',goal:{x:cell.x,y:cell.y},step:cell.firstStep,
          time:cell.time+unknownRouteTime,uncertainty:unknownRouteTime},cell);
        if(!targets.length&&!toolDoors.size)finishTime=Math.min(finishTime,cell.time+routeTieWindow);
      }
    }
    if(!run.returning&&toolDoors.size&&!cell.carrying&&cell.x===start.x&&cell.y===start.y)
      enqueue({...cell,carrying:true,time:cell.time+toolPickupTime,
        firstStep:cell.firstStep??{action:'pick_up',targetId:doorToolKitId}});
    for(let heading=0;heading<headings.length;heading++){
      const [dx,dy]=headings[heading],x=cell.x+dx,y=cell.y+dy,destination=key(x,y);
      if(!known.has(destination))continue;
      if(cell.carrying===initial.carrying&&x===robot.x&&y===robot.y)continue;
      const obstacle=objects.get(destination);
      const delta=Math.abs(heading-cell.heading);
      const turns=Math.min(delta,4-delta);
      let doorCost=0;
      if(blocksMovement(obstacle)){
        if(obstacle.type!=='door')continue;
        if(skipLocked&&(obstacle.locked||run.failedDoors.includes(obstacle.id))){
          if(!relocation&&!run.skippedLockedDoors.includes(obstacle.id))run.skippedLockedDoors.push(obstacle.id);
          continue;
        }
        if(options.doors==='avoid_closed'){
          if(!relocation&&!run.avoidedDoors.includes(obstacle.id))run.avoidedDoors.push(obstacle.id);
          continue;
        }
        if(doorOpeningMethod(obstacle,cell)===null)continue;
        if(run.failedDoors.includes(obstacle.id)||toolDoors.has(obstacle.id)){
          if(cell.cleared&&cell.carrying&&toolDoors.has(obstacle.id)){
            const time=cell.time+turns*movementTime+doorAttemptTime+uncertainLockTime;
            remember(tools,{strategy:'tools',goal:{id:obstacle.id,x,y},time,uncertainty:uncertainLockTime,
              step:cell.firstStep??{heading,action:'use_door_tools',targetId:obstacle.id}},cell);
          }
          continue;
        }
        doorCost=doorAttemptTime;
      }
      enqueue({x,y,heading,previous:cell,carrying:cell.carrying,time:cell.time+(1+turns)*movementTime+doorCost,firstStep:cell.firstStep??{heading},
        cleared:cell.cleared||destination===clearedSlot});
    }
  }
  if(run.returning||evidence.size)return {routes:[...evidence.values()],reachesEvidence:true};
  const alternatives=[...exploration.values(),...tools.values()];
  for(const route of tools.values())remember(exploration,route);
  return {routes:[...exploration.values()],alternatives,reachesEvidence:false};
}
function planRoute(run,targets){
  const exit=!run.returning&&!targets.length&&adjacentExit(run);
  if(exit){
    const {heading,door}=exit;
    const delta=Math.abs(heading-run.room.robot.heading);
    const route={strategy:'explore',goal:{x:door.x,y:door.y},step:{heading},
      time:(1+Math.min(delta,4-delta))*run.movementTime+(door.open?0:doorAttemptTime)+unknownRouteTime,
      uncertainty:unknownRouteTime};
    paths.set(route,[key(run.room.robot.x,run.room.robot.y),key(door.x,door.y)]);
    return chooseRoute(run,[route]);
  }
  const baseline=routeOptions(run,targets);
  const penalties=riskPenalties[run.carefulness];
  const relocations=[];
  const start=run.specification.room.configuration.robot;
  for(const object of run.observedObjects){
    if(!isRelocatableObstacle(object))continue;
    const available=relocationDestinations(run,object.id,[start]);
    // Before declaring exhaustion, also test remembered furniture on routes
    // to unexplored areas, known evidence or the entry.
    const approach=!available.length;
    if(approach&&baseline.routes.length)continue;
    for(const destination of approach?mappedDestinations(run,object,[start]):available){
      const projected=routeOptions(run,targets,{object,destination});
      if(baseline.reachesEvidence&&!projected.reachesEvidence)continue;
      const route=projected.routes.reduce((best,next)=>!best||next.time<best.time?next:best,null);
      if(!route)continue;
      const risk=isLightObstacle(object)?penalties.lightRelocation:penalties.heavyRelocation;
      const path=paths.get(route);
      const obstacleIndex=path?.indexOf(key(object.x,object.y));
      if(approach&&!(obstacleIndex>0))continue;
      const option={...route,time:route.time+relocationSeconds(object)+risk,risk};
      if(approach){
        // Follow the projected path only up to the obstacle. Replan on every
        // step, including after turning to see an adjacent object behind us.
        option.strategy='approach_obstacle';
        option.goal={id:object.id,x:object.x,y:object.y};
        paths.set(option,path.slice(0,obstacleIndex));
      }else{
        option.strategy='relocate';
        option.step={action:'relocate_obstacle',targetId:object.id,destination};
        paths.set(option,path);
      }
      relocations.push(option);
    }
  }
  if(!baseline.routes.length){
    // A committed plan outranks a fresh single move, which could undo it.
    const look=relocations.length?null:viewpointRoute(run);
    if(look)return chooseRoute(run,[look],[look,...relocations]);
    const committed=run.clearing.plan;
    const clearing=committed||!relocations.length?clearingRoute(run,targets):null;
    if(clearing)return chooseRoute(run,[clearing],[clearing,...relocations]);
  }else run.clearing.plan=null;
  return chooseRoute(run,[...baseline.routes,...relocations],[...(baseline.alternatives??baseline.routes),...relocations]);
}

// Full searches already explore the room. Before leaving, look for a reachable
// viewpoint for any gaps in the requested area, including on first-match runs.
function inspectNearby(run){
  const radius=run.specification.intent?.nearbyRadius;
  if(!radius||run.returning||!run.findings.length)return null;
  const missing=new Set();
  for(const finding of run.findings)
    for(const cell of nearbyCells(run.room,finding.position,radius))missing.add(cell);
  for(const cell of run.known)missing.delete(cell);
  if(!missing.size)return null;
  const route=viewpointRoute(run,missing);
  if(!route)return null;
  const {robot}=run.room,heading=route.step.heading;
  const [dx,dy]=headings[heading];
  const door=run.observedObjects.find(o=>o.type==='door'&&!o.open&&o.x===robot.x+dx&&o.y===robot.y+dy);
  const action=robot.heading!==heading?turnToward(robot.heading,heading):
    door?{action:'open_door',targetId:door.id}:{action:'move'};
  paths.set(action,paths.get(route));
  return action;
}

function returnPlan(run){
  run.returning=true;
  const start=run.specification.room.configuration.robot;
  const robot=run.room.robot;
  if(sameTile(robot,start))return {action:'report_findings'};
  const {step,decision}=planRoute(run,[]);
  if(!step)return {action:'stop',reason:'return_blocked',decision};
  if(step.action)return {...step,decision};
  if(robot.heading!==step.heading)return {...turnToward(robot.heading,step.heading),decision};
  const [dx,dy]=headings[robot.heading];
  const door=run.observedObjects.find(o=>o.type==='door'&&!o.open&&o.x===robot.x+dx&&o.y===robot.y+dy);
  return door?{action:'open_door',targetId:door.id,decision}:{action:'move',decision};
}
function returnStep(run){
  const next=inspectNearby(run)??returnPlan(run);
  return act(run,next.action,next.targetId,'simulation_tick',next);
}

function pilotRouteHint(run,pending,perception){
  const planning={...run,returning:false,pilotPlanning:true,random:()=>0,avoidedDoors:[...run.avoidedDoors],skippedLockedDoors:[...run.skippedLockedDoors],
    failedDoors:[...new Set([...run.failedDoors,...run.observedObjects.filter(object=>object.locked&&!object.open).map(object=>object.id)])]};
  const {step,decision}=planRoute(planning,pending);
  if(!step)return {stopReason:planning.skippedLockedDoors.length?'skip_locked_doors':planning.avoidedDoors.length?'door_policy'
    :planning.failedDoors.length?'locked_doors':relocationBlocked(run,pending)?'relocation_blocked':'search_exhausted'};
  const {goal,strategy}=decision.selected;
  const path=paths.get(decision.selected);
  const {robot}=run.room;
  // Show why furniture is moved in the pilot's timeline as well.
  const explained=strategy==='clear_path'?{decision}:{};
  if(step.heading!==undefined&&robot.heading!==step.heading)return {...turnToward(robot.heading,step.heading),goal,strategy,path,...explained};
  if(step.action)return {...step,goal,strategy,path,...explained};
  const [dx,dy]=headings[robot.heading];
  const door=perception.objects.find(object=>object.type==='door'&&!object.open&&object.x===robot.x+dx&&object.y===robot.y+dy);
  return {action:door?'open_door':'move',targetId:door?.id,goal,strategy,path,...explained};
}

function pilotChoiceKey(pose,choice){
  return [pose.x,pose.y,pose.heading,choice.action,choice.direction??'',choice.targetId??'',choice.destination?key(choice.destination.x,choice.destination.y):''].join(':');
}

// The model chooses among the neighbouring tiles, with or without operator
// instructions. The simulator still enforces walls, doors and limits.
const sides=[['left',3],['ahead',0],['right',1],['back',2]];
const stallLimit=24,pushesPerObject=2;
export const operatorInstructions=run=>run.specification.intent?.instructions?.trim()||null;
const robotKey=({room:{robot}})=>`${key(robot.x,robot.y)},${robot.heading}`;
function tileState(run,tile){
  if(!inside(run.room,tile.x,tile.y))return 'room edge';
  const object=run.observedObjects.find(item=>onFloor(item)&&sameTile(item,tile));
  if(!run.known.includes(key(tile.x,tile.y)))return 'unknown';
  if(!object)return 'free';
  return object.type==='door'?(object.open?'open door':object.locked?'locked door':'closed door'):object.type.replaceAll('_',' ');
}
// What the robot can reach on its map without lifting anything, and what is still worth reaching there.
function openFloor(run,objects=run.observedObjects){
  return reachableWithoutFurniture({...clearingView(run),objects:objects.filter(onFloor).map(item=>isRelocatableObstacle(item)?{...item,type:'wall'}:item)});
}
function unexploredTiles(run){
  return new Set(clearingGoals(run,pendingTargets(run)).flat().map(goal=>key(goal.x,goal.y)));
}
// Furniture in the way is moved, not treated as a wall, but only if the map shows that something
// new becomes reachable. Keep the most floor reachable, prefer seen tiles, and leave the way ahead open.
function pushAside(run,object,heading){
  if(!isRelocatableObstacle(object)||run.immovableObstacles.includes(object.id)
    ||(run.carefulness==='high'&&!isLightObstacle(object)))return null;
  const earlier=run.clearing.history.filter(move=>move.objectId===object.id);
  if(earlier.length>=pushesPerObject)return null;
  const {robot}=run.room,start=run.specification.room.configuration.robot,known=new Set(run.known);
  const others=run.observedObjects.filter(item=>item.id!==object.id);
  const before=openFloor(run),goals=[...unexploredTiles(run)].filter(tile=>!before.has(tile));
  if(!goals.length)return null;
  let best=null;
  headings.forEach(([dx,dy],direction)=>{
    const to={x:object.x+dx,y:object.y+dy};
    if(!inside(run.room,to.x,to.y)||sameTile(to,robot)||sameTile(to,start)||run.observedObjects.some(item=>onFloor(item)&&sameTile(item,to))
      ||earlier.some(move=>sameTile(move.from,to))
      ||run.failedRelocations.some(failure=>failure.objectId===object.id&&sameTile(failure.from,object)&&sameTile(failure.destination,to)))return;
    const open=openFloor(run,[...others,{...object,...to}]);
    if(!open.has(key(start.x,start.y))||!goals.some(tile=>open.has(tile)))return;
    const score=open.size*4+(known.has(key(to.x,to.y))?2:0)+(direction===heading?0:1);
    if(!best||score>best.score)best={score,to};
  });
  return best?.to??null;
}
function stepToward(run,heading){
  const {robot}=run.room;
  if(robot.heading!==heading)return {...turnToward(robot.heading,heading),toward:heading};
  const [dx,dy]=headings[heading],front={x:robot.x+dx,y:robot.y+dy};
  const object=run.observedObjects.find(item=>onFloor(item)&&sameTile(item,front));
  if(!run.known.includes(key(front.x,front.y)))return null;
  if(object?.type==='door'&&!object.open)
    return clearingView(run).canPass(object,robot)&&!object.locked?{action:'open_door',targetId:object.id,toward:heading}:null;
  if(object&&isRelocatableObstacle(object)){
    const destination=pushAside(run,object,heading);
    return destination?{action:'relocate_obstacle',targetId:object.id,destination,toward:heading}:null;
  }
  return inside(run.room,front.x,front.y)&&!blocksMovement(object)?{action:'move',toward:heading}:null;
}
// What lies one tile away on one side, and what the robot would find there.
function sideOption(run,heading){
  const {robot}=run.room,[dx,dy]=headings[heading],to={x:robot.x+dx,y:robot.y+dy},state=tileState(run,to);
  const object=run.observedObjects.find(item=>onFloor(item)&&sameTile(item,to)),furniture=!!object&&isRelocatableObstacle(object);
  const unknown=state==='unknown',door=object?.type==='door'&&!object.open;
  const around=turn=>{const [ax,ay]=headings[(heading+turn+4)%4];return tileState(run,{x:to.x+ax,y:to.y+ay});};
  return {direction:sides.find(([,offset])=>(robot.heading+offset)%4===heading)[0],compass:directionNames[heading],
    purpose:unknown?'look at an unknown tile':door?'open the door and go through':furniture?`move the ${object.type} aside and go through`:'go one tile',
    to,tile:state,...(furniture?{furniture:true}:{}),timesUsed:run.pilotMemory.traversals[`${key(robot.x,robot.y)}>${key(to.x,to.y)}`]??0,visited:run.visited.includes(key(to.x,to.y)),
    ...(unknown?{}:{afterwards:{left:around(-1),ahead:around(0),right:around(1)}})};
}
// Facts for the model that are easy to compute and hard to read off a map: how many unknown tiles
// a direction may reveal, and how many steps remain from there. Both use the robot's own map.
function newTiles(run,{to,tile,compass}){
  const {robot}=run.room,known=new Set(run.known),seen=new Set();
  const views=tile==='unknown'?[{...robot,heading:directionNames.indexOf(compass)}]:headings.map((_,heading)=>({...to,heading}));
  for(const view of views)for(const slot of visibleCells({...run.room,objects:run.observedObjects,robot:view}))if(!known.has(slot))seen.add(slot);
  return seen.size;
}
function stepsTo(run,goal){
  const known=new Set(run.known),view=clearingView(run),steps=new Map([[key(goal.x,goal.y),0]]),queue=[goal];
  for(let from=queue.shift();from;from=queue.shift())for(const [dx,dy] of headings){
    const to={x:from.x+dx,y:from.y+dy},slot=key(to.x,to.y);
    if(steps.has(slot)||!known.has(slot)||!inside(run.room,to.x,to.y))continue;
    const object=run.observedObjects.find(item=>onFloor(item)&&sameTile(item,to));
    if(object?.type==='door'?!object.open&&!view.canPass(object,from):blocksMovement(object))continue;
    steps.set(slot,steps.get(key(from.x,from.y))+1);queue.push(to);
  }
  return steps;
}
function directionCandidates(run){
  const {robot}=run.room,view=clearingView(run),candidates=[];
  for(const [,offset] of sides){
    const heading=(robot.heading+offset)%4,[dx,dy]=headings[heading],to={x:robot.x+dx,y:robot.y+dy};
    if(!inside(run.room,to.x,to.y))continue;
    const state=tileState(run,to),object=run.observedObjects.find(item=>onFloor(item)&&sameTile(item,to));
    const unknown=state==='unknown',door=object?.type==='door'&&!object.open;
    const furniture=!!object&&isRelocatableObstacle(object);
    if(furniture&&!pushAside(run,object,heading))continue;
    if(!unknown&&!furniture&&(door?!view.canPass(object,robot)||object.locked:blocksMovement(object)))continue;
    if(unknown&&(run.scanned[key(robot.x,robot.y)]??[]).includes(heading))continue;
    const step=heading===robot.heading?stepToward(run,heading):{...turnToward(robot.heading,heading),...(unknown?{}:{toward:heading})};
    if(!step)continue;
    candidates.push({...step,option:sideOption(run,heading)});
  }
  return candidates;
}
// The route planner only suggests. Its step comes first, followed by every other possible direction,
// so the model decides. Without anything new for a long time the suggestion alone remains, which
// leads the robot back to unexplored ground instead of letting it wander.
function openCandidates(run,suggested,hint,extras){
  const {robot}=run.room,memory=run.pilotMemory;
  if(['report_findings','stop','pick_up'].includes(suggested.action))return [suggested];
  const next=hint.path?.[1],target=run.observedObjects.find(object=>object.id===suggested.targetId);
  const toward=tile=>headings.findIndex(([dx,dy])=>key(robot.x+dx,robot.y+dy)===tile);
  const heading=suggested.action==='turn'?(next&&toward(next)>=0?toward(next):(robot.heading+(suggested.direction==='counterclockwise'?3:1))%4)
    :target&&onFloor(target)?toward(key(target.x,target.y)):suggested.action==='move'?robot.heading:-1;
  if(heading>=0){
    const [dx,dy]=headings[heading];
    if(inside(run.room,robot.x+dx,robot.y+dy)){
      suggested.option=sideOption(run,heading);
      if(suggested.action==='turn'&&!next)suggested.option.purpose='look this way';
      else if(suggested.action==='turn'&&!suggested.option.furniture)suggested.toward=heading;
    }
  }
  // Being asked again in the same pose with nothing new since is a circle. Step in sooner each time
  // the robot had to be led back. The suggestion then stays the only choice until there is progress.
  const here=robotKey(run),circling=memory.asked[here]!==undefined&&memory.asked[here]!==run.sequence;
  if(circling||memory.stepsWithoutProgress>=Math.max(4,stallLimit>>memory.stalls))memory.stalled=true;
  if(memory.stalled)return [suggested];
  memory.asked[here]=run.sequence;
  return [suggested,...directionCandidates(run).filter(({option})=>option.direction!==suggested.option?.direction),...extras];
}

// Being back in the same pose with nothing new means the rule leads in circles.
// The route planner then takes over until there is new ground to apply it to.
function ruleCandidates(run){
  const memory=run.pilotMemory,here=robotKey(run);
  // Asking twice about the same moment, for example after a pause, is not a circle.
  if(memory.thoughtAt===run.sequence)memory.trail.pop();
  memory.thoughtAt=run.sequence;
  if(memory.heading===null&&(memory.trail.includes(here)||memory.stepsWithoutProgress>=stallLimit))memory.detour=true;
  memory.trail.push(here);
  if(memory.detour)return [];
  // Finish a chosen direction before asking again: turn, clear or open the way and then enter.
  const going=memory.heading===null?null:stepToward(run,memory.heading);
  if(going)return [going];
  // The map decides where the rule is useful: only directions that lead to something new count.
  // Without one, the route planner takes the direct way to the next unexplored place.
  const goals=unexploredTiles(run),open=openFloor(run),free=[...goals].some(tile=>open.has(tile));
  const fresh=directionCandidates(run).filter(({option})=>option.furniture||option.tile==='unknown'||(free&&!option.visited));
  // Lifting is only worth it here when no free direction leads to something new.
  const walkable=fresh.filter(({option})=>!option.furniture);
  if(!fresh.length)memory.detour=true;
  return walkable.length?walkable:fresh;
}
// The goal the model gets is where the robot has to go next, with the reason. For a lock that
// needs tools this is the kit at the entry: heading for the door without them leads nowhere.
const reasons={evidence:'An unrecorded target was seen there.',explore:'Unknown tiles can be seen from there.',look:'Something new may be seen from there.',
  scan:'Unknown tiles may be seen from here in another direction.',approach_obstacle:'Furniture there is in the way and can be moved.',
  relocate:'Moving the furniture next to the robot opens or shortens the way there.',clear_path:'Moving furniture clears the way there.',
  surroundings:'Tiles around the findings are still unseen.',return:'The search is finished and the run ends there.'};
function purpose(run,{goal,strategy}){
  if(strategy!=='tools'||run.inventory.doorTools)return {goal,strategy,...(reasons[strategy]?{why:reasons[strategy]}:{})};
  const {x,y}=run.specification.room.configuration.robot;
  return {goal:{x,y},strategy,lock:{x:goal.x,y:goal.y},
    why:`The locked door at (${goal.x}, ${goal.y}) cannot be opened without the door tools. They are at the entry (${x}, ${y}). Fetch them first.`};
}
export function simulationPilotTurn(run){
  const perception=observe(run),pose={...run.room.robot},options=run.specification.simulationOptions;
  if(smokeStopRequired(run))return {revision:run.missionRevision,candidates:[{action:'stop',reason:'smoke_policy'}],
    observation:{pose,smoke:true,constraints:run.specification.intent.hardConstraints,visible:perception.visible}};
  const adjacent=object=>Math.abs(object.x-pose.x)+Math.abs(object.y-pose.y)===1;
  const pending=pendingTargets(run);
  const memory=run.pilotMemory;
  const headingHome=run.returning||(run.confirmed.length&&options.searchGoal==='first');
  const scan=headingHome?null:scanTurn(run,pending);
  // Following an instruction needs no route plan until the rule leads in circles.
  const instructions=operatorInstructions(run),ruled=instructions&&!headingHome?ruleCandidates(run):[];
  const hint=headingHome||ruled.length?{}:scan?{...scan,strategy:'scan',goal:{x:pose.x,y:pose.y}}:pilotRouteHint(run,pending,perception);
  let candidates=[hint.direction?{action:'turn',direction:hint.direction}:{action:'turn'}];
  const [dx,dy]=headings[pose.heading],front={x:pose.x+dx,y:pose.y+dy};
  const reversing=sameTile(front,memory.previousTile);
  if((!reversing||hint?.action==='move')&&perception.visible.includes(key(front.x,front.y))
    &&!perception.objects.some(object=>sameTile(object,front)&&blocksMovement(object)))
    candidates.push({action:'move',...(reversing?{backtrack:{strategy:hint.strategy,goal:hint.goal}}:{})});
  const skipLocks=run.specification.intent?.hardConstraints?.skipLockedDoors===true;
  for(const object of perception.objects.filter(o=>adjacent(o)||sameTile(o,pose)&&isSearchTarget(run,o))){
    if(isSearchTarget(run,object)&&!run.confirmed.includes(object.id))
      candidates.push({action:options.evidence==='photo'?'take_photo':'record_observation',targetId:object.id});
    if(object.type==='door'&&!object.open&&options.doors==='open_unlocked'&&doorOpeningMethod(object,pose)!==null){
      if(!object.locked)candidates.push({action:'open_door',targetId:object.id});
      else if(!skipLocks&&run.inventory.doorTools&&!run.resistantDoors.includes(object.id))
        candidates.push({action:'use_door_tools',targetId:object.id});
    }
    for(const destination of relocationDestinations(run,object.id))
      candidates.push({action:'relocate_obstacle',targetId:object.id,destination});
  }
  const start=run.specification.room.configuration.robot;
  if(!skipLocks&&options.doors==='open_unlocked'&&!run.inventory.doorTools&&sameTile(pose,start))
    candidates.push({action:'pick_up',targetId:doorToolKitId});
  if(hint.action==='relocate_obstacle'&&!candidates.some(choice=>pilotChoiceKey(pose,choice)===pilotChoiceKey(pose,hint)))
    candidates.push({action:'relocate_obstacle',targetId:hint.targetId,destination:hint.destination});
  const hintedAction=candidates.find(choice=>pilotChoiceKey(pose,choice)===pilotChoiceKey(pose,hint));
  const captures=candidates.filter(choice=>choice.action==='take_photo'||choice.action==='record_observation');

  const finish=headingHome||(run.confirmed.length&&!captures.length&&!ruled.length&&!hint.action);
  const inspection=finish&&inspectNearby(run);
  // Carry out the direction the model chose. It is asked again as soon as the robot sees something new.
  const chosen=!ruled.length&&!captures.length&&memory.heading!==null&&memory.stepsWithoutProgress?stepToward(run,memory.heading):null;
  const known=run.observedObjects.some(object=>object.type==='door'&&object.locked&&!object.open);
  const extras=candidates.filter(choice=>choice!==hintedAction&&(choice.action==='use_door_tools'||choice.action==='pick_up'&&known));
  let suggested=null;
  if(inspection){
    suggested=inspection;
    candidates=chosen?[chosen]:openCandidates(run,inspection,{path:paths.get(inspection)},[]);
  }else if(finish){
    if(!run.returning)Object.assign(memory,{stepsWithoutProgress:0,stalled:false,asked:{}});
    const {decision,...choice}=returnPlan(run);
    suggested=choice;
    if(choice.action==='move'&&reversing)choice.backtrack={strategy:'return',goal:{x:start.x,y:start.y}};
    if(decision?.selected)paths.set(choice,paths.get(decision.selected));
    candidates=chosen?[chosen]:openCandidates(run,choice,{path:paths.get(choice)},[]);
  }else if(captures.length){
    candidates=captures;
  }else if(ruled.length){
    candidates=ruled;
  }else{
    if(hintedAction&&hint.path)paths.set(hintedAction,hint.path);
    if(hintedAction&&hint.decision)hintedAction.decision=hint.decision;
    suggested=hintedAction??null;
    candidates=!suggested?[{action:'stop',reason:hint.stopReason??'pilot_stopped'}]:chosen?[chosen]:openCandidates(run,suggested,hint,extras);
  }
  const map={observedCells:run.known,visitedCells:run.visited,scannedHeadings:run.scanned,
    objectsByCell:Object.fromEntries(run.observedObjects.filter(onFloor).map(object=>[key(object.x,object.y),object])),
    windows:run.observedObjects.filter(object=>!onFloor(object)),
    previousTile:memory.previousTile,traversals:memory.traversals,stepsWithoutProgress:memory.stepsWithoutProgress};
  const hintIndex=candidates.indexOf(suggested??hintedAction);
  const guidance=candidates[0]===chosen||hintIndex<0?null:{...purpose(run,inspection?{goal:run.findings.at(-1).position,strategy:'surroundings'}
    :run.returning?{goal:{x:start.x,y:start.y},strategy:'return'}:{goal:hint.goal,strategy:hint.strategy}),choice:hintIndex};
  const steps=guidance?.goal?stepsTo(run,guidance.goal):null;
  for(const {option} of candidates)if(option){
    option.newTiles=newTiles(run,option);
    const left=option.tile==='unknown'?undefined:steps?.get(key(option.to.x,option.to.y));
    if(left!==undefined)option.stepsToGoal=left;
  }
  const moved=run.clearing.history;
  return {revision:run.missionRevision,candidates,observation:{phase:inspection?'surroundings':run.returning?'return':'search',pose,
    ...(instructions?{instructions}:{}),ruleActive:candidates===ruled,...(chosen&&candidates[0]===chosen?{continuing:true}:{}),
    facing:directionNames[pose.heading],surroundings:Object.fromEntries(sides.map(([side,offset])=>{
      const [ax,ay]=headings[(pose.heading+offset)%4];return [side,tileState(run,{x:pose.x+ax,y:pose.y+ay})];})),
    ...(moved.length?{movedObjects:moved}:{}),start,smoke:run.room.smoke,
    visible:perception.visible,map,guidance,
    actionAttempts:candidates.map(choice=>memory.choices[pilotChoiceKey(pose,choice)]??0),
    targets:targetTypes(run.specification.intent),sightRange:run.room.smoke?1:run.room.sightRange??null,
    unrecordedIndicators:pending.map(object=>object.id),
    inventory:run.inventory,findings:run.findings,options,preferences:run.specification.intent?.preferences,
    constraints:run.specification.intent?.hardConstraints,stepsRemaining:options.stepLimit-run.autonomousSteps,
    recent:run.events.slice(-12).map(event=>({action:event.action,targetId:event.targetId,pose:event.pose,code:event.response.code}))}};
}

// The planner's comparison of routes stays in the browser. The model gets the resulting suggestion.
export const pilotMessage=({candidates,...input})=>({...input,candidates:candidates.map(({decision,...choice})=>choice)});

// Put the next intended way on the robot's map before it moves.
export function announcePlan(run,choice){
  const {robot}=run.room,ahead=heading=>key(robot.x+headings[heading][0],robot.y+headings[heading][1]);
  const heading=choice?.option?.compass?directionNames.indexOf(choice.option.compass):choice?.toward;
  run.plannedPath=!choice?[]:paths.get(choice)??(heading>=0?[key(robot.x,robot.y),ahead(heading)]
    :choice.action==='move'?[key(robot.x,robot.y),ahead(robot.heading)]:[]);
  const planned=choice?.decision?.selected?.clearing?.moves.filter(move=>!move.done);
  const object=choice?.action==='relocate_obstacle'?run.observedObjects.find(item=>item.id===choice.targetId):null;
  run.plannedPushes=(planned??(object?[{from:object,to:choice.destination}]:[])).map(({from,to})=>({from:{x:from.x,y:from.y},to:{x:to.x,y:to.y}}));
}

export function applyPilotChoice(run,choice,trigger='ai_simulation'){
  if(smokeStopRequired(run))return act(run,'stop',null,trigger,{reason:'smoke_policy'});
  run.autonomousSteps++;
  if(choice.action==='report_findings'&&run.specification.simulationOptions.searchGoal==='all'){
    const pending=pendingTargets(run);
    const hint=pilotRouteHint(run,pending,observe(run));
    run.searchExhausted=!hint.action;
    if(hint.stopReason==='locked_doors'){
      for(const door of run.observedObjects.filter(object=>object.locked&&!object.open))
        if(!run.failedDoors.includes(door.id))run.failedDoors.push(door.id);
    }
    run.scanCoverageLimited=run.room.smoke&&run.thoroughness==='low'&&Object.values(run.scanned).some(scanned=>scanned.length<4);
    run.relocationBlocked=relocationBlocked(run,pending);
  }
  const memory=run.pilotMemory,from={...run.room.robot};
  const priorCoverage=run.known.length+run.visited.length,before=new Set(run.known);
  const attempt=pilotChoiceKey(from,choice);
  memory.choices[attempt]=(memory.choices[attempt]??0)+1;
  const event=act(run,choice.action,choice.targetId,trigger,choice);
  memory.heading=event.success&&choice.toward!==undefined&&event.action!=='move'?choice.toward:null;
  if(event.action==='move'&&event.success){
    memory.previousTile={x:from.x,y:from.y};
    const edge=`${key(from.x,from.y)}>${key(event.pose.x,event.pose.y)}`;
    memory.traversals[edge]=(memory.traversals[edge]??0)+1;
  }
  const changedWorld=event.success&&['open_door','use_door_tools','relocate_obstacle','take_photo','record_observation','pick_up'].includes(event.action);
  const newGround=run.known.length+run.visited.length>priorCoverage;
  // Finish a started furniture plan and reach unseen floor before the rule applies again.
  const plan=run.clearing.plan,unfinished=plan?.moves.some((move,index)=>index>=plan.done
    &&!run.observedObjects.some(object=>object.id===move.objectId&&sameTile(object,move.to)));
  if(!unfinished&&event.perceptionAfter.visible.some(tile=>!before.has(tile)))memory.detour=false;
  if(changedWorld||newGround){
    if(memory.stalled){memory.stalls++;memory.stalled=false;}
    memory.stepsWithoutProgress=0;memory.trail=[];memory.asked={};
  }
  else memory.stepsWithoutProgress++;
  return event;
}
// Search uses observed targets and known traversable cells, never a hidden target's coordinates.
export function stepSimulation(run) {
  if(run.phase!=='running')throw new Error('This simulation has finished. Start a new run.');
  if(smokeStopRequired(run))return act(run,'stop',null,'simulation_tick',{reason:'smoke_policy'});
  const options=run.specification.simulationOptions;
  if(run.autonomousSteps>=options.stepLimit)
    return act(run,'stop',null,'simulation_tick',{reason:'step_limit'});
  run.autonomousSteps++;
  const perception=observe(run), robot=run.room.robot;
  if(run.returning||(run.confirmed.length&&options.searchGoal==='first')) return returnStep(run);
  const pending=pendingTargets(run);
  const photo=pending.find(o=>perception.objects.some(seen=>seen.id===o.id)&&Math.abs(o.x-robot.x)+Math.abs(o.y-robot.y)<=1);
  const scan=scanTurn(run,pending);
  if(scan&&(!photo||(run.room.smoke&&run.thoroughness==='high')))
    return act(run,'turn',null,'simulation_tick',scan);
  if(photo)return act(run,options.evidence==='photo'?'take_photo':'record_observation',photo.id,'simulation_tick');
  const {step,decision}=planRoute(run,pending);
  if (step) {
    if(step.heading!==undefined&&robot.heading!==step.heading)return act(run,'turn',null,'simulation_tick',{...turnToward(robot.heading,step.heading),decision});
    if(step.action)return act(run,step.action,step.targetId,'simulation_tick',{destination:step.destination,decision});
    const [dx,dy]=headings[robot.heading];
    const door=perception.objects.find(o=>o.type==='door'&&!o.open&&o.x===robot.x+dx&&o.y===robot.y+dy);
    return door ? act(run,'open_door',door.id,'simulation_tick',{decision}) : act(run,'move',null,'simulation_tick',{decision});
  }
  run.scanCoverageLimited=run.room.smoke&&run.thoroughness==='low'&&Object.values(run.scanned).some(headings=>headings.length<4);
  if(run.confirmed.length){
    run.searchExhausted=true;
    run.relocationBlocked=relocationBlocked(run,pending);
    return returnStep(run);
  }
  const reason=run.skippedLockedDoors.length?'skip_locked_doors':run.avoidedDoors.length?'door_policy':run.failedDoors.length?'locked_doors'
    :relocationBlocked(run,pending)?'relocation_blocked':run.scanCoverageLimited?'scan_coverage_limited':'search_exhausted';
  return act(run,'stop',null,'simulation_tick',{reason,decision});
}
