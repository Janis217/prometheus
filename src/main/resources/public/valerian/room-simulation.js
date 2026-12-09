import {headings,inside,visibleCells,obstacleMoves,blocksMovement,perceivedObjects,doorOpeningMethod,isLightObstacle,isRelocatableObstacle,relocationSeconds,validateObstacleOutcomes} from './room-world.js?v=pilot-5';
export {shapes,headings,inside,createRoom,wallSlot,place,visibleCells} from './room-world.js?v=pilot-5';
import {createActionRequest,doorToolKitId} from './simulation-actions.js?v=pilot-5';
import {executeSimulationAction} from './simulation-action-executor.js?v=pilot-5';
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
function resolveFirePictures(room,random){
  for(const picture of room.objects){
    if(picture.type!=='fire_picture'||!picture.candidatePositions)continue;
    const eligible=picture.candidatePositions.filter(({x,y})=>inside(room,x,y)
      && (room.robot.x!==x||room.robot.y!==y)
      && !room.objects.some(other=>other!==picture&&other.x===x&&other.y===y));
    if(!eligible.length)throw new Error('A fire picture has no eligible candidate position.');
    const {x,y}=eligible[Math.floor(random()*eligible.length)];
    picture.x=x;
    picture.y=y;
    delete picture.candidatePositions;
  }
}
export const defaultSimulationOptions = Object.freeze({version:1,searchGoal:'first',evidence:'photo',doors:'open_unlocked',stepLimit:512});
export function simulationOptions(input){
  if(input==null)return {...defaultSimulationOptions};
  if(input.version!==1||!['first','all'].includes(input.searchGoal)||!['photo','observation'].includes(input.evidence)
    ||!['open_unlocked','avoid_closed'].includes(input.doors)||!Number.isSafeInteger(input.stepLimit)||input.stepLimit<1||input.stepLimit>512)
    throw new Error('Choose valid simulation controls: first/all, photo/observation, door policy and a whole-number step limit from 1 to 512.');
  return {version:1,searchGoal:input.searchGoal,evidence:input.evidence,doors:input.doors,stepLimit:input.stepLimit};
}
export function startSimulation(room, specification, {beforeAction=null,random=Math.random}={}) {
  if(beforeAction!==null&&typeof beforeAction!=='function')throw new Error('Simulation beforeAction must be a function.');
  if (!specification || specification.task !== 'inspect_room_for_printed_fire_indicator'
    || specification.specificationStatus !== 'reviewable') throw new Error('Complete and review a supported task first.');
  const bound = structuredClone(specification);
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
  resolveFirePictures(room,random);
  if(moves.length)room.obstacleMoves=moves;
  bound.simulationOptions=simulationOptions(specification.simulationOptions);
  const preferences=bound.intent?.preferences;
  bound.room = {...bound.room,configuration:structuredClone(room),binding:'browser_local_snapshot'};
  bound.execution = {mode:'simulation_only',started:true,roomSimulatorReady:true};
  return {room:structuredClone(room), missionRevision:specification.missionRevision,
    roomRevision:room.revision, simulation:true, phase:'running', events:[], known:[], visited:[], photographed:[],
    inventory:{doorTools:false},
    damage:{robot:0,objects:{}},immovableObstacles:[],failedRelocations:[],relocationBlocked:false,
    observedObjects:[], findings:[], beforeAction, confirmed:[], failedDoors:[], resistantDoors:[], avoidedDoors:[], skippedLockedDoors:[], scanned:{}, autonomousSteps:0,
    specification:bound, currentAction:'hold', sequence:0, random, routeChoice:null,
    movementTime:movementSeconds[preferences?.speed]??movementSeconds.balanced,
    thoroughness:preferences?.thoroughness??'balanced',carefulness:preferences?.carefulness??'balanced',
    scanCoverageLimited:false,elapsedSeconds:0,pilotMemory:{traversals:{},choices:{},previousTile:null,stepsWithoutProgress:0}};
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
    const occupied=objects.some(object=>sameTile(object,failure.destination))||sameTile(run.room.robot,failure.destination);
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
  }
  event.perceptionAfter=observe(run);run.events.push(event);return event;
}
export function act(run,action,targetId,trigger='operator',context={}) {
  if(run.phase!=='running')throw new Error('This simulation has finished. Start a new run.');
  observe(run);
  return executeAction(run,createActionRequest(run,action,targetId,trigger,context),context.decision);
}
export function relocationDestinations(run,targetId,intendedRoute=[]){
  const robot=run.room.robot;
  const target=run.observedObjects.find(object=>object.id===targetId);
  if(!isRelocatableObstacle(target)||run.immovableObstacles.includes(targetId)
    ||Math.abs(target.x-robot.x)+Math.abs(target.y-robot.y)!==1
    ||!visibleCells(run.room).has(key(target.x,target.y)))return [];
  const known=new Set(run.known);
  const occupied=new Set([key(robot.x,robot.y),
    ...run.observedObjects.map(object=>key(object.x,object.y)),
    ...intendedRoute.map(tile=>key(tile.x,tile.y))]);
  return headings.map(([dx,dy])=>({x:target.x+dx,y:target.y+dy}))
    .filter(tile=>inside(run.room,tile.x,tile.y)&&known.has(key(tile.x,tile.y))&&!occupied.has(key(tile.x,tile.y))
      &&!run.failedRelocations.some(failure=>failure.objectId===targetId&&sameTile(target,failure.from)&&sameTile(tile,failure.destination)));
}
function relocationBlocked(run,pending){
  const robot=run.room.robot;
  return run.observedObjects.some(object=>isRelocatableObstacle(object)&&Math.abs(object.x-robot.x)+Math.abs(object.y-robot.y)===1
    &&(run.immovableObstacles.includes(object.id)
      ||run.failedRelocations.some(failure=>failure.objectId===object.id&&sameTile(object,failure.from))
      ||(pending.length&&!relocationDestinations(run,object.id).length)));
}
function chooseRoute(run,routes,alternatives=routes){
  const bestTime=Math.min(...routes.map(route=>route.time));
  const bestWithoutRelocation=Math.min(...routes.filter(route=>route.strategy!=='relocate').map(route=>route.time));
  const near=routes.filter(route=>route.time<=bestTime+routeTieWindow
    &&(route.strategy!=='relocate'||route.time<bestWithoutRelocation)).sort((a,b)=>a.time-b.time);
  const slot=key(run.room.robot.x,run.room.robot.y);
  // Keep a viable choice through turns at the same tile. Reconsider after moving or new feedback.
  const prior=run.routeChoice?.slot===slot?near.find(route=>stepKey(route.step)===run.routeChoice.step):undefined;
  const choseByDraw=!prior&&near.length>1;
  const selected=prior??near[choseByDraw?Math.floor(run.random()*near.length):0];
  run.routeChoice=selected?{slot,step:stepKey(selected.step)}:null;
  const last=run.events.at(-1);
  const changes=last?.worldChanges?.filter(change=>change.status==='applied')??[];
  const replan=last&&(last.response.status==='blocked'||changes.length)
    ?{afterSequence:last.sequence,feedback:last.response.status==='blocked'?last.response.code:'OBSTACLE_MOVED',
      previousStep:last.decision?.selected?.step??null}
    :null;
  return {step:selected?.step,decision:{
    selected:selected??null,alternatives:alternatives.filter(route=>route!==selected).sort((a,b)=>a.time-b.time),
    reason:!selected?'no_route':prior?'retained_choice':choseByDraw?'near_tie':'lowest_estimate',
    carefulness:run.carefulness,replan,
  }};
}
function routeOptions(run,photo,relocation){
  const robot=run.room.robot,options=run.specification.simulationOptions;
  const start=run.specification.room.configuration.robot;
  const movementTime=run.movementTime, scanHeadings=run.thoroughness==='low'?2:4;
  const uncertainLockTime=riskPenalties[run.carefulness].lock;
  const known=new Set(run.known),visited=new Set(run.visited);
  const objects=new Map(run.observedObjects.map(object=>[key(object.x,object.y),object]));
  const clearedSlot=relocation?key(relocation.object.x,relocation.object.y):null;
  if(relocation){
    objects.delete(clearedSlot);
    objects.set(key(relocation.destination.x,relocation.destination.y),relocation.object);
  }
  const skipLocked=run.specification.intent?.hardConstraints?.skipLockedDoors===true;
  const toolDoors=new Set((!relocation||run.pilotPlanning)&&!skipLocked&&options.doors==='open_unlocked'?run.observedObjects
    .filter(door=>door.type==='door'&&door.locked&&!door.open&&run.failedDoors.includes(door.id)&&!run.resistantDoors.includes(door.id))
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
  function remember(routes,route){
    const id=stepKey(route.step);
    if(route.time<(routes.get(id)?.time??Infinity))routes.set(id,route);
  }
  while(queue.length){
    queue.sort((a,b)=>a.time-b.time);
    const cell=queue.shift(),slot=key(cell.x,cell.y);
    if(cell.time!==bestTime.get(stateKey(cell)))continue;
    if(cell.time>finishTime)break;
    const unexplored=!visited.has(slot)||(run.room.smoke&&(run.scanned[slot]||[]).length<scanHeadings);
    if(cell.firstStep&&cell.cleared&&cell.carrying===initial.carrying&&slot!==key(robot.x,robot.y)){
      // A known route to evidence takes precedence over speculative branches.
      if(photo&&Math.abs(photo.x-cell.x)+Math.abs(photo.y-cell.y)<=1){
        remember(evidence,{strategy:'evidence',goal:{id:photo.id,x:photo.x,y:photo.y},step:cell.firstStep,time:cell.time,uncertainty:0});
        finishTime=Math.min(finishTime,cell.time+routeTieWindow);
      }
      if(unexplored){
        remember(exploration,{strategy:'explore',goal:{x:cell.x,y:cell.y},step:cell.firstStep,
          time:cell.time+unknownRouteTime,uncertainty:unknownRouteTime});
        if(!photo&&!toolDoors.size)finishTime=Math.min(finishTime,cell.time+routeTieWindow);
      }
    }
    if(toolDoors.size&&!cell.carrying&&cell.x===start.x&&cell.y===start.y)
      enqueue({...cell,carrying:true,time:cell.time+toolPickupTime,
        firstStep:cell.firstStep??{action:'pick_up',targetId:doorToolKitId}});
    for(let heading=0;heading<headings.length;heading++){
      const [dx,dy]=headings[heading],x=cell.x+dx,y=cell.y+dy,destination=key(x,y);
      if(!known.has(destination))continue;
      const obstacle=objects.get(destination);
      const turns=(heading-cell.heading+headings.length)%headings.length;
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
        if(run.failedDoors.includes(obstacle.id)){
          if(cell.cleared&&cell.carrying&&toolDoors.has(obstacle.id)){
            const time=cell.time+turns*movementTime+doorAttemptTime+uncertainLockTime;
            remember(tools,{strategy:'tools',goal:{id:obstacle.id,x,y},time,uncertainty:uncertainLockTime,
              step:cell.firstStep??{heading,action:'use_door_tools',targetId:obstacle.id}});
          }
          continue;
        }
        doorCost=doorAttemptTime;
      }
      enqueue({x,y,heading,carrying:cell.carrying,time:cell.time+(1+turns)*movementTime+doorCost,firstStep:cell.firstStep??{heading},
        cleared:cell.cleared||destination===clearedSlot});
    }
  }
  if(evidence.size)return {routes:[...evidence.values()],reachesEvidence:true};
  const alternatives=[...exploration.values(),...tools.values()];
  for(const route of tools.values())remember(exploration,route);
  return {routes:[...exploration.values()],alternatives,reachesEvidence:false};
}
function planRoute(run,photo){
  const baseline=routeOptions(run,photo);
  const penalties=riskPenalties[run.carefulness];
  const relocations=[];
  for(const object of run.observedObjects){
    for(const destination of relocationDestinations(run,object.id)){
      const projected=routeOptions(run,photo,{object,destination});
      if(baseline.reachesEvidence&&!projected.reachesEvidence)continue;
      const route=projected.routes.reduce((best,next)=>!best||next.time<best.time?next:best,null);
      if(!route)continue;
      const risk=isLightObstacle(object)?penalties.lightRelocation:penalties.heavyRelocation;
      relocations.push({...route,strategy:'relocate',time:route.time+relocationSeconds(object)+risk,risk,
        step:{action:'relocate_obstacle',targetId:object.id,destination}});
    }
  }
  return chooseRoute(run,[...baseline.routes,...relocations],[...(baseline.alternatives??baseline.routes),...relocations]);
}

function pilotRouteHint(run,pending,perception){
  const planning={...run,pilotPlanning:true,random:()=>0,avoidedDoors:[...run.avoidedDoors],skippedLockedDoors:[...run.skippedLockedDoors],
    failedDoors:[...new Set([...run.failedDoors,...run.observedObjects.filter(object=>object.locked&&!object.open).map(object=>object.id)])]};
  const {step,decision}=planRoute(planning,pending[0]);
  if(!step)return {stopReason:planning.skippedLockedDoors.length?'skip_locked_doors':planning.avoidedDoors.length?'door_policy'
    :planning.failedDoors.length?'locked_doors':relocationBlocked(run,pending)?'relocation_blocked':'search_exhausted'};
  const {goal,strategy}=decision.selected;
  const {robot}=run.room;
  if(step.heading!==undefined&&robot.heading!==step.heading)return {action:'turn',goal,strategy};
  if(step.action)return {...step,goal,strategy};
  const [dx,dy]=headings[robot.heading];
  const door=perception.objects.find(object=>object.type==='door'&&!object.open&&object.x===robot.x+dx&&object.y===robot.y+dy);
  return {action:door?'open_door':'move',targetId:door?.id,goal,strategy};
}

function pilotChoiceKey(pose,choice){
  return [pose.x,pose.y,pose.heading,choice.action,choice.targetId??'',choice.destination?key(choice.destination.x,choice.destination.y):''].join(':');
}

export function simulationPilotTurn(run){
  const perception=observe(run),pose={...run.room.robot},options=run.specification.simulationOptions;
  const adjacent=object=>Math.abs(object.x-pose.x)+Math.abs(object.y-pose.y)===1;
  const pending=run.observedObjects.filter(object=>object.type==='fire_picture'&&!run.confirmed.includes(object.id));
  const memory=run.pilotMemory;
  const hint=pilotRouteHint(run,pending,perception);
  let candidates=[{action:'turn'}];
  const [dx,dy]=headings[pose.heading],front={x:pose.x+dx,y:pose.y+dy};
  const reversing=sameTile(front,memory.previousTile);
  if((!reversing||hint?.action==='move')&&perception.visible.includes(key(front.x,front.y))
    &&!perception.objects.some(object=>sameTile(object,front)&&blocksMovement(object)))
    candidates.push({action:'move',...(reversing?{backtrack:{strategy:hint.strategy,goal:hint.goal}}:{})});
  const skipLocks=run.specification.intent?.hardConstraints?.skipLockedDoors===true;
  for(const object of perception.objects.filter(adjacent)){
    if(object.type==='fire_picture'&&!run.confirmed.includes(object.id))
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
  const hintedAction=candidates.find(choice=>pilotChoiceKey(pose,choice)===pilotChoiceKey(pose,hint));
  const captures=candidates.filter(choice=>choice.action==='take_photo'||choice.action==='record_observation');
  const localScan=run.room.smoke&&run.scanned[key(pose.x,pose.y)].length<4;
  if(run.confirmed.length&&options.searchGoal==='first'){
    candidates=[{action:'report_findings'}];
  }else if(captures.length){
    candidates=captures;
  }else{
    const forwardIsNew=!run.visited.includes(key(front.x,front.y));
    candidates=candidates.filter(choice=>choice===hintedAction
      || (choice.action==='turn'&&localScan)
      || (choice.action==='move'&&forwardIsNew&&memory.stepsWithoutProgress<8));
    if(!candidates.length)candidates=run.confirmed.length?[{action:'report_findings'}]
      :[{action:'stop',reason:hint.stopReason??'pilot_stopped'}];
  }
  const map={observedCells:run.known,visitedCells:run.visited,scannedHeadings:run.scanned,
    objectsByCell:Object.fromEntries(run.observedObjects.map(object=>[key(object.x,object.y),object])),
    previousTile:memory.previousTile,traversals:memory.traversals,stepsWithoutProgress:memory.stepsWithoutProgress};
  const hintIndex=candidates.indexOf(hintedAction);
  const guidance=hintIndex<0?null:{goal:hint.goal,strategy:hint.strategy,choice:hintIndex};
  return {revision:run.missionRevision,candidates,observation:{pose,start,smoke:run.room.smoke,
    visible:perception.visible,map,guidance,
    actionAttempts:candidates.map(choice=>memory.choices[pilotChoiceKey(pose,choice)]??0),
    unrecordedIndicators:pending.map(object=>object.id),
    inventory:run.inventory,findings:run.findings,options,preferences:run.specification.intent?.preferences,
    constraints:run.specification.intent?.hardConstraints,stepsRemaining:options.stepLimit-run.autonomousSteps,
    recent:run.events.slice(-12).map(event=>({action:event.action,targetId:event.targetId,pose:event.pose,code:event.response.code}))}};
}

export function applyPilotChoice(run,choice,trigger='ai_simulation'){
  run.autonomousSteps++;
  if(choice.action==='report_findings'&&run.specification.simulationOptions.searchGoal==='all'){
    const pending=run.observedObjects.filter(object=>object.type==='fire_picture'&&!run.confirmed.includes(object.id));
    const hint=pilotRouteHint(run,pending,observe(run));
    run.searchExhausted=!hint.action;
    if(hint.stopReason==='locked_doors'){
      for(const door of run.observedObjects.filter(object=>object.locked&&!object.open))
        if(!run.failedDoors.includes(door.id))run.failedDoors.push(door.id);
    }
    run.scanCoverageLimited=run.room.smoke&&Object.values(run.scanned).some(scanned=>scanned.length<4);
    run.relocationBlocked=relocationBlocked(run,pending);
  }
  const memory=run.pilotMemory,from={...run.room.robot};
  const priorCoverage=run.known.length+run.visited.length;
  const attempt=pilotChoiceKey(from,choice);
  memory.choices[attempt]=(memory.choices[attempt]??0)+1;
  const event=act(run,choice.action,choice.targetId,trigger,choice);
  if(event.action==='move'&&event.success){
    memory.previousTile={x:from.x,y:from.y};
    const edge=`${key(from.x,from.y)}>${key(event.pose.x,event.pose.y)}`;
    memory.traversals[edge]=(memory.traversals[edge]??0)+1;
  }
  const changedWorld=event.success&&['open_door','use_door_tools','relocate_obstacle','take_photo','record_observation','pick_up'].includes(event.action);
  if(changedWorld||run.known.length+run.visited.length>priorCoverage)memory.stepsWithoutProgress=0;
  else memory.stepsWithoutProgress++;
  return event;
}
// Search uses observed targets and known traversable cells, never a hidden target's coordinates.
export function stepSimulation(run) {
  if(run.phase!=='running')throw new Error('This simulation has finished. Start a new run.');
  const options=run.specification.simulationOptions;
  if(run.autonomousSteps>=options.stepLimit)
    return act(run,'stop',null,'simulation_tick',{reason:'step_limit'});
  run.autonomousSteps++;
  const perception=observe(run), robot=run.room.robot;
  if (run.confirmed.length&&options.searchGoal==='first') return act(run,'report_findings',null,'simulation_tick');
  const pending=run.observedObjects.filter(o => o.type==='fire_picture' && !run.confirmed.includes(o.id));
  const photo=pending.find(o=>perception.objects.some(seen=>seen.id===o.id)&&Math.abs(o.x-robot.x)+Math.abs(o.y-robot.y)<=1)||pending[0];
  const scanHeadings=run.thoroughness==='low'?2:4;
  // High thoroughness finishes a full local scan before pursuing an observed target.
  if(run.room.smoke&&(!photo||run.thoroughness==='high')&&run.scanned[key(robot.x,robot.y)].length<scanHeadings)
    return act(run,'turn',null,'simulation_tick');
  if(photo&&Math.abs(photo.x-robot.x)+Math.abs(photo.y-robot.y)<=1){
    if(perception.objects.some(o=>o.id===photo.id))
      return act(run,options.evidence==='photo'?'take_photo':'record_observation',photo.id,'simulation_tick');
    if(run.room.smoke&&run.thoroughness==='high')return act(run,'turn',null,'simulation_tick');
  }
  const {step,decision}=planRoute(run,photo);
  if (step) {
    if(step.heading!==undefined&&robot.heading!==step.heading)return act(run,'turn',null,'simulation_tick',{decision});
    if(step.action)return act(run,step.action,step.targetId,'simulation_tick',{destination:step.destination,decision});
    const [dx,dy]=headings[robot.heading];
    const door=perception.objects.find(o=>o.type==='door'&&!o.open&&o.x===robot.x+dx&&o.y===robot.y+dy);
    return door ? act(run,'open_door',door.id,'simulation_tick',{decision}) : act(run,'move',null,'simulation_tick',{decision});
  }
  run.scanCoverageLimited=run.room.smoke&&Object.values(run.scanned).some(headings=>headings.length<4);
  if(run.confirmed.length){
    run.searchExhausted=true;
    run.relocationBlocked=relocationBlocked(run,pending);
    return act(run,'report_findings',null,'simulation_tick',{decision});
  }
  const reason=run.skippedLockedDoors.length?'skip_locked_doors':run.avoidedDoors.length?'door_policy':run.failedDoors.length?'locked_doors'
    :relocationBlocked(run,pending)?'relocation_blocked':run.scanCoverageLimited?'scan_coverage_limited':'search_exhausted';
  return act(run,'stop',null,'simulation_tick',{reason,decision});
}
