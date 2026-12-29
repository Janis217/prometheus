import {floorAt,headings,inside,visibleCells,blocksMovement,applyObstacleMoves,perceivedObjects,doorOpeningMethod,isLightObstacle,isRelocatableObstacle,occupiedAt,relocationSeconds} from './room-world.js?v=nearby-20';
import {actionProtocolVersion,directionNames,doorToolKitId,validateActionRequest,findingParameters,findingCoverage,isSearchTarget,matchingTarget,targetTypes,searchTargetLabels} from './simulation-actions.js?v=nearby-20';

const outcome=(status,code,message,data={},retryable=false)=>({status,code,message,data,retryable});
const ok=(message,data={})=>outcome('succeeded','OK',message,data);
const blocked=(code,message,data={})=>outcome('blocked',code,message,data,true);
const invalid=message=>outcome('failed','INVALID_ARGUMENT',message);
const samePosition=(a,b)=>!!a&&!!b&&a.x===b.x&&a.y===b.y;
export const smokeStopRequired=run=>run.room.smoke&&run.specification.intent?.hardConstraints?.stopOnSmoke===true;
function sameData(a,b){
  if(a===b)return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  const keys=Object.keys(a),other=Object.keys(b);
  return keys.length===other.length&&keys.every(key=>Object.hasOwn(b,key)&&sameData(a[key],b[key]));
}
function targetFor(run,parameters){
  const id=parameters.doorId||parameters.targetId||parameters.objectId;
  const visible=visibleCells(run.room);
  return run.room.objects.find(object=>object.id===id&&visible.has(`${object.x},${object.y}`));
}
function changedTarget(target,parameters){return !samePosition(target,parameters.position);}
function evidence(run,p,photo){
  if((photo?'photo':'observation')!==run.specification.simulationOptions.evidence)
    return outcome('blocked','EVIDENCE_POLICY',photo?'Mission requests observation only; no photo captured.':'Mission requires photographic evidence.');
  const target=targetFor(run,p);
  const wanted=matchingTarget(run,target);
  if(!wanted)return blocked('TARGET_NOT_VISIBLE','Select a visible mission target.');
  const label=wanted==='printed_fire_indicator'?'fire-indicator':searchTargetLabels[wanted];
  if(changedTarget(target,p))return blocked('TARGET_MOVED','Target moved after the action was planned.');
  if(!run.confirmed.includes(target.id))run.confirmed.push(target.id);
  if(photo&&!run.photographed.includes(target.id))run.photographed.push(target.id);
  if(!run.findings.some(finding=>finding.objectId===target.id))run.findings.push({objectId:target.id,type:wanted,position:{x:target.x,y:target.y,...(target.side?{side:target.side}:{})},
    evidence:photo?{type:'simulated_photo',photoId:`simulated-photo:${target.id}`}:{type:'observation'}});
  return ok(photo?`Simulated ${label} photo recorded.`:`Simulated ${label} observation recorded; no photo captured.`,
    {simulated:true,objectId:target.id,x:target.x,y:target.y,evidenceType:photo?'simulated_photo':'observation',...(photo?{photoId:`simulated-photo:${target.id}`}:{})});
}
function openDoor(run,p,useTools){
  if(p.force!==false)return invalid('Forcing doors is not supported.');
  if(Object.hasOwn(p,'method')&&p.method!=='push'&&p.method!=='pull')return invalid('Door opening method must be push or pull.');
  if(run.specification.simulationOptions.doors==='avoid_closed')return outcome('blocked','DOOR_POLICY','Mission door policy forbids opening closed doors.');
  const target=targetFor(run,p),robot=run.room.robot;
  if(!target||target.type!=='door')return blocked('TARGET_NOT_VISIBLE','No perceived door selected.');
  if(changedTarget(target,p))return blocked('TARGET_MOVED','Door moved after the action was planned.');
  if(Math.abs(target.x-robot.x)+Math.abs(target.y-robot.y)>1)return blocked('OUT_OF_REACH','Door is out of reach.');
  if(run.specification.intent?.hardConstraints?.skipLockedDoors===true&&!target.open
    &&(target.locked||run.failedDoors.includes(target.id))){
    if(!run.skippedLockedDoors.includes(target.id))run.skippedLockedDoors.push(target.id);
    return outcome('blocked','DOOR_POLICY','Mission policy skips locked doors.',{doorId:target.id,open:false,locked:true});
  }
  const requiredMethod=doorOpeningMethod(target,robot);
  if(!target.open&&requiredMethod===null)
    return blocked('DOOR_WRONG_SIDE','Approach along the door swing axis.',{doorId:target.id,open:false,opensToward:target.opensToward});
  if(useTools){
    if(target.open||!target.locked)return blocked('DOOR_NOT_LOCKED','Select a closed, locked door.');
    if(!run.inventory.doorTools)return blocked('TOOLS_REQUIRED','The robot must collect the door tools at the entry first.');
  }else if(target.locked&&!target.open){if(!run.failedDoors.includes(target.id))run.failedDoors.push(target.id);return blocked('DOOR_LOCKED','Door is locked.',{doorId:target.id,open:false,locked:true});}
  if(!target.open&&requiredMethod&&p.method!==requiredMethod)
    return blocked('DOOR_WRONG_METHOD',`Use ${requiredMethod} from this side.`,
      {doorId:target.id,open:false,attemptedMethod:p.method??null,requiredMethod});
  if(useTools){
    const doorId=target.id;
    if(target.toolsCanOpen!==true){
      if(!run.failedDoors.includes(doorId))run.failedDoors.push(doorId);
      if(!run.resistantDoors.includes(doorId))run.resistantDoors.push(doorId);
      return outcome('blocked','DOOR_TOOL_RESISTED','The simulated tools could not open this lock.',{doorId,open:false,locked:true});
    }
    target.locked=false;
    target.open=true;
    run.failedDoors=run.failedDoors.filter(id=>id!==doorId);
    return ok('Opened the lock with simulated door tools.',{doorId,open:true,locked:false,...(p.method?{method:p.method}:{})});
  }
  const method=target.open?undefined:p.method;
  target.open=true;
  return ok(method?`Door opened with ${method}.`:'Door is open.',
    {doorId:target.id,open:true,locked:target.locked,...(method?{method}:{})});
}
// Each registered function owns its simulation checks and effects. No hardware is invoked.
const functions={
  observe(run){const visible=visibleCells(run.room);return ok('Current perception refreshed.',{visible:[...visible],objects:perceivedObjects(run.room,visible)});},
  move(run,p){
    const robot=run.room.robot,direction=directionNames.indexOf(p.direction);
    if(direction<0||p.distanceMeters!==1||direction!==robot.heading)return invalid('Move requires the current heading and a one-metre distance.');
    if(!samePosition(robot,p.from))return blocked('POSE_CHANGED','Robot pose changed after the action was planned.');
    const [dx,dy]=headings[direction],to={x:robot.x+dx,y:robot.y+dy};
    if(!samePosition(to,p.to))return invalid('Move destination does not match its direction and distance.');
    const obstacle=floorAt(run.room,to.x,to.y);
    const outside=!inside(run.room,to.x,to.y);
    if(outside||blocksMovement(obstacle)){
      return blocked(outside||obstacle.type==='wall'?'WALL_BLOCKED':obstacle.type==='door'?'DOOR_CLOSED':'OBSTACLE_BLOCKED',
        'Wall, obstacle or closed door blocks movement.',{attemptedPosition:to,obstacle:obstacle?{id:obstacle.id,type:obstacle.type,position:to}:null,distanceMovedMeters:0});
    }
    robot.x=to.x;robot.y=to.y;return ok('Moved one metre.',{position:to,direction:p.direction,distanceMovedMeters:1});
  },
  turn(run,p){
    const robot=run.room.robot;
    if(p.fromHeading!==directionNames[robot.heading])return blocked('POSE_CHANGED','Robot heading changed after the action was planned.');
    const next=(robot.heading+(p.direction==='counterclockwise'?3:1))%4;
    if(!['clockwise','counterclockwise'].includes(p.direction)||p.angleDegrees!==90||p.toHeading!==directionNames[next])
      return invalid('Turn requires a left or right 90-degree rotation.');
    robot.heading=next;return ok(`Turned ${p.direction==='clockwise'?'right':'left'}.`,{heading:directionNames[robot.heading],angleDegrees:90});
  },
  open_door(run,p){return openDoor(run,p,false);},
  use_door_tools(run,p){return openDoor(run,p,true);},
  take_photo(run,p){return evidence(run,p,true);},
  record_observation(run,p){return evidence(run,p,false);},
  fetch(run,p){
    const target=targetFor(run,p),robot=run.room.robot;
    if(!target||!['chair','table'].includes(target.type)||Math.abs(target.x-robot.x)+Math.abs(target.y-robot.y)>1)return blocked('OUT_OF_REACH','Select visible furniture within reach.');
    if(changedTarget(target,p))return blocked('TARGET_MOVED','Object moved after the action was planned.');
    return outcome('not_implemented','NOT_IMPLEMENTED','Simulated manipulation is not implemented; no object or world state changed.',{objectId:target.id,worldChanged:false});
  },
  pick_up(run,p){
    if(p.objectId!==doorToolKitId)return functions.fetch(run,p);
    if(run.specification.intent?.hardConstraints?.skipLockedDoors===true)
      return outcome('blocked','DOOR_POLICY','The mission skips locked doors, so door tools are unavailable.');
    const start=run.specification.room.configuration.robot;
    const position={x:start.x,y:start.y};
    if(!samePosition(start,p.position))return invalid('Tool pickup must target the original starting tile.');
    if(!samePosition(run.room.robot,start))
      return blocked('OUT_OF_REACH','Return to the starting tile to pick up door tools.',{objectId:doorToolKitId,position});
    if(run.inventory.doorTools)
      return outcome('blocked','ALREADY_CARRYING_TOOLS','Door tools are already in inventory.',{inventory:{...run.inventory}});
    run.inventory.doorTools=true;
    return ok('Picked up door tools.',{objectId:doorToolKitId,position,inventory:{...run.inventory}});
  },
  relocate_obstacle(run,p){
    const target=targetFor(run,p),robot=run.room.robot;
    if(!target)return blocked('TARGET_NOT_VISIBLE','Select a visible obstacle.');
    if(changedTarget(target,p))return blocked('TARGET_MOVED','Obstacle moved after the action was planned.');
    if(!isRelocatableObstacle(target))return blocked('OBSTACLE_NOT_RELOCATABLE','Select furniture that can be relocated.');
    if(Math.abs(target.x-robot.x)+Math.abs(target.y-robot.y)!==1)return blocked('OUT_OF_REACH','Move next to the obstacle first.');
    const to=p.destination;
    if(!to||!inside(run.room,to.x,to.y)||Math.abs(target.x-to.x)+Math.abs(target.y-to.y)!==1)
      return blocked('INVALID_DESTINATION','Choose an adjoining tile inside the room.');
    const from={x:target.x,y:target.y};
    const destination={x:to.x,y:to.y};
    if(occupiedAt(run.room,to.x,to.y))
      return blocked('DESTINATION_OCCUPIED','Choose a free tile. The obstacle stayed in place.',{objectId:target.id,from,to:destination});
    const elapsedSeconds=relocationSeconds(target);
    if(!isLightObstacle(target)){
      const knownImmovable=run.immovableObstacles.includes(target.id);
      if(knownImmovable||run.obstacleRandom(target.id)<0.25){
        if(!knownImmovable)run.immovableObstacles.push(target.id);
        return outcome('blocked','OBSTACLE_IMMOVABLE','The obstacle is too heavy to move.',
          {objectId:target.id,type:target.type,from,to:from,elapsedSeconds:knownImmovable?0:3});
      }
      const roll=run.obstacleRandom(target.id), damage={object:roll<0.02,robot:roll>=0.02&&roll<0.03};
      if(damage.object)run.damage.objects[target.id]=(run.damage.objects[target.id]??0)+1;
      if(damage.robot)run.damage.robot++;
      Object.assign(target,destination);
      const effect=damage.object?' The obstacle was damaged.':damage.robot?' The robot was damaged.':'';
      return ok(`Moved the ${target.type} in ${elapsedSeconds} simulated seconds.${effect}`,
        {objectId:target.id,type:target.type,from,to:destination,elapsedSeconds,damage});
    }
    Object.assign(target,destination);
    return ok(`Moved the ${target.type} from (${from.x}, ${from.y}) to (${to.x}, ${to.y}) in ${elapsedSeconds} simulated seconds.`,
      {objectId:target.id,type:target.type,from,to:destination,elapsedSeconds});
  },
  report_findings(run,p){
    const findings=findingParameters(run),{coverage,partial}=findingCoverage(run,findings);
    if(p.missionId!==(run.specification.savedMission?.id||null)||p.missionRevision!==run.missionRevision||p.recipient!=='supervisor'
      ||!sameData(p.findings,findings)||typeof p.partial!=='boolean'
      ||p.coverage!==coverage||p.partial!==partial)return invalid('Report parameters must match captured findings and actual search coverage.');
    if(!run.confirmed.length)return outcome('failed','NO_FINDINGS','No mission evidence captured.',{},true);
    if(!samePosition(run.room.robot,run.specification.room.configuration.robot))
      return blocked('RETURN_REQUIRED','Return to the entry point before reporting completion.');
    run.phase=partial?'partial':'completed';
    let message=run.specification.simulationOptions.evidence==='photo'?'Reported simulated photographic evidence.':'Reported simulated observations; no photos captured.';
    message+=` At entry point (${run.room.robot.x}, ${run.room.robot.y}).`;
    if(run.specification.simulationOptions.searchGoal==='all'){
      const missing=targetTypes(run.specification.intent).filter(type=>!p.findings.some(f=>f.type===type));
      if(missing.length)message+=` No evidence recorded for ${missing.map(type=>searchTargetLabels[type]).join(', ')}.`;
    }
    if(findings.some(f=>f.nearby))message+=findings.some(f=>!f.nearby.complete)
      ?' Some nearby tiles remain unseen. See the surroundings report.':' Surroundings checked for each finding.';
    if(partial)message+=' Search ended with limited coverage; partial results.';
    if(partial&&run.scanCoverageLimited)message+=' Some smoke scan headings were unchecked.';
    if(partial&&run.skippedLockedDoors.length)message+=' Locked doors were skipped by mission policy.';
    if(partial&&run.relocationBlocked)message+=' An obstacle still blocks the route.';
    else if(p.coverage==='reachable_observed_cells')message+=' Search exhausted reachable observed cells; all reachable findings recorded.';
    return ok(message,{confirmed:[...run.confirmed],photos:[...run.photographed],findings:structuredClone(p.findings),recipient:p.recipient,coverage:p.coverage,partial});
  },
  stop(run,p){
    const wanted=targetTypes(run.specification.intent),label=wanted.map(type=>searchTargetLabels[type]).join(' or ');
    const seen=run.observedObjects.filter(object=>isSearchTarget(run,object)&&!run.confirmed.includes(object.id));
    const places=seen.map(o=>`(${o.x}, ${o.y})${o.side?' '+o.side+' wall':''}`).join(', ');
    const missed=wanted.length>1?seen.map(o=>` Unreached ${searchTargetLabels[matchingTarget(run,o)]} at (${o.x}, ${o.y}).`).join(''):seen.length?` A ${label} was seen at ${places} but could not be reached.`:'';
    const terminal={
      search_exhausted:['SEARCH_EXHAUSTED',seen.length?`Search exhausted reachable observed cells.${missed}`
        :`Search exhausted reachable observed cells. No ${wanted.length===1&&wanted[0]==='printed_fire_indicator'?'fire-indicator':label} evidence found.`],
      pilot_stopped:['PILOT_STOPPED','AI stopped the search. Coverage is incomplete.'],
      scan_coverage_limited:['SCAN_COVERAGE_LIMITED','Search ended with unchecked smoke scan headings. No evidence found in scanned areas.'],
      locked_doors:['DOOR_LOCKED','Search blocked by locked doors. No target photo or completion claimed.'],
      skip_locked_doors:['DOOR_POLICY','Search blocked after skipping locked doors. No target photo or completion claimed.'],
      door_policy:['DOOR_POLICY','Search limited by mission policy with closed doors avoided. No completion claimed.'],
      relocation_blocked:['RELOCATION_BLOCKED',`An obstacle still blocks the route. No viable relocation or detour remains.${missed||' Parts of the room were not searched.'}`],
    };
    if(p.reason==='smoke_policy'&&smokeStopRequired(run)){
      run.phase=run.confirmed.length?'partial':'stopped';
      return {...ok('Smoke detected. Mission rule stopped the robot in place. Search incomplete.',
        {phase:run.phase,confirmed:[...run.confirmed],photos:[...run.photographed],findings:findingParameters(run),partial:run.phase==='partial'}),code:'SMOKE_STOP'};
    }
    if(!(p.reason==='return_blocked'&&run.returning&&run.confirmed.length)&&!['operator_requested','step_limit'].includes(p.reason)&&!Object.hasOwn(terminal,p.reason))return invalid('Unknown stop reason.');
    let code='OPERATOR_STOP',message='Operator stopped the simulation.';run.phase='stopped';
    if(p.reason==='return_blocked'&&run.returning&&run.confirmed.length){
      code='RETURN_BLOCKED';run.phase='partial';message='Cannot return to the entry point. Evidence retained.';
    }else if(p.reason==='step_limit'){
      code='STEP_LIMIT';run.phase=run.confirmed.length?'partial':'blocked';message=`Autonomous step limit (${run.specification.simulationOptions.stepLimit}) reached; partial results: ${run.confirmed.length} findings. No completion claimed.`;
      if(run.confirmed.length&&!samePosition(run.room.robot,run.specification.room.configuration.robot))
        message+=' The robot did not reach the entry point before the step limit.';
    }else if(p.reason!=='operator_requested'){
      run.phase=p.reason==='search_exhausted'?'not_found':'blocked';
      [code,message]=terminal[p.reason];
    }
    return {...ok(message,{phase:run.phase,confirmed:[...run.confirmed],photos:[...run.photographed],findings:findingParameters(run),partial:run.phase==='partial'}),code};
  },
};
export function executeSimulationAction(run,input){
  const request=validateActionRequest(input,run.sequence),before={...run.room.robot};
  let response;
  run.lastWorldChanges=[];
  try{
    if(request.function!=='stop')run.lastWorldChanges=applyObstacleMoves(run.room,run.sequence+1);
    // Trusted, synchronous scenario hook: update live obstacles or return a fault.
    // The action still checks the resulting world immediately before any effect.
    const fault=run.beforeAction?.({request:structuredClone(request),world:run.room});
    if(smokeStopRequired(run)&&!['observe','stop'].includes(request.function)){
      response=outcome('blocked','SMOKE_POLICY','The mission requires stopping in smoke.');
    }else if(fault){
      if(fault.then||!['blocked','failed'].includes(fault.status)||typeof fault.code!=='string'||typeof fault.message!=='string')throw new Error('Invalid synchronous simulation fault.');
      response=outcome(fault.status,fault.code,fault.message,structuredClone(fault.data||{}),fault.retryable===true);
    }else response=functions[request.function](run,request.parameters);
    // Apply the visibility change between decisions, before the next perception.
    if(run.phase==='running'&&run.room.smokeAfter===run.sequence+1&&!run.room.smoke){
      run.room.smoke=true;
      run.lastWorldChanges.push({type:'smoke',action:run.sequence+1,status:'applied',reason:'Smoke appeared after this action. Visibility is now one tile.'});
      run.routeChoice=null;
      run.clearing.plan=null;
    }
  }catch(error){response=outcome('failed','EXECUTOR_ERROR',`Simulation executor failed: ${error.message}`);}
  return {schemaVersion:actionProtocolVersion,requestId:request.id,mode:'simulation',...response,poseBefore:before,poseAfter:{...run.room.robot},phaseAfter:run.phase};
}
