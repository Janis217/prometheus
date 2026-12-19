// Data contracts for simulated function calls. These strings are never evaluated as code.
import {directionNames,doorOpeningMethod,inside} from './room-world.js?v=nearby-17';
export {directionNames} from './room-world.js?v=nearby-17';
export const actionProtocolVersion=1;
export const doorToolKitId='door-tools';
// What a mission can look for, mapped to the object types the robot can recognise.
export const searchTargets=Object.freeze({printed_fire_indicator:'fire_picture',picture:'picture',chair:'chair',table:'table',
  bin:'bin',cabinet:'cabinet',door:'door',window:'window',extinguisher:'extinguisher',first_aid_kit:'first_aid_kit',
  alarm:'alarm',exit_sign:'exit_sign',debris:'debris'});
export const searchTargetLabels=Object.freeze({printed_fire_indicator:'fire picture',picture:'ordinary picture',chair:'chair',table:'table',
  bin:'bin',cabinet:'cabinet',door:'door',window:'window',extinguisher:'fire extinguisher',first_aid_kit:'first aid kit',
  alarm:'fire alarm',exit_sign:'exit sign',debris:'debris'});
export const targetTypes=intent=>[intent?.target??'printed_fire_indicator',...(intent?.additionalTargets??[])];
export const targetNames=intent=>targetTypes(intent).map(type=>searchTargetLabels[type]).join(', ');
export const searchTarget=run=>Object.hasOwn(searchTargets,run.specification.intent?.target??'')?run.specification.intent.target:'printed_fire_indicator';
export const matchingTarget=(run,object)=>targetTypes(run.specification.intent).find(type=>searchTargets[type]===object?.type);
export const isSearchTarget=(run,object)=>!!matchingTarget(run,object);
export const actionFunctions=Object.freeze(['observe','move','turn','open_door','use_door_tools','take_photo','record_observation','fetch','pick_up','relocate_obstacle','report_findings','stop']);
const position=object=>object?{x:object.x,y:object.y}:null;

export const nearbyLabel=type=>searchTargetLabels[type]??type;
export function nearbyDescription(intent){
  if(!intent?.nearbyRadius)return '';
  const focus=intent.nearbyTypes?.map(nearbyLabel).join(', ');
  return `Report surroundings within ${intent.nearbyRadius} ${intent.nearbyRadius===1?'tile':'tiles'} of each finding.`
    +(focus?` Check specifically for ${focus}.`:'');
}

// Geometry defines the area to check. Only the robot's map supplies its contents.
export function nearbyCells(room,center,radius){
  const cells=new Set();
  for(let y=0;y<room.height;y++)for(let x=0;x<room.width;x++)
    if(inside(room,x,y)&&Math.hypot(x-center.x,y-center.y)<=radius)cells.add(`${x},${y}`);
  return cells;
}
const recognizedTypes=new Map(Object.entries(searchTargets).map(([type,object])=>[object,type]));
function surroundings(run,finding,known){
  const {nearbyRadius:radius,nearbyTypes}=run.specification.intent;
  const cells=nearbyCells(run.room,finding.position,radius);
  const observed=[...cells].filter(cell=>known.has(cell)).length,complete=observed===cells.size;
  const objects=[];
  for(const item of run.observedObjects){
    const cell=`${item.x},${item.y}`;
    if(item.id===finding.objectId||!cells.has(cell)||!known.has(cell))continue;
    const dx=item.x-finding.position.x,dy=item.y-finding.position.y;
    const direction=(dy<0?'north':dy>0?'south':'')+(dx<0?'west':dx>0?'east':'');
    objects.push({objectId:item.id,type:recognizedTypes.get(item.type)??item.type,
      position:{...position(item),...(item.side?{side:item.side}:{})},
      direction:direction||'same tile',distance:Math.round(Math.hypot(dx,dy)*100)/100,
      ...(item.type==='door'?{state:item.open?'open':item.locked?'locked':'closed'}:{})});
  }
  objects.sort((a,b)=>a.distance-b.distance||a.objectId.localeCompare(b.objectId));
  const checks=(nearbyTypes??[]).map(type=>{
    const matches=objects.filter(object=>object.type===type);
    return {type,status:matches.length?'yes':complete?'no':'unknown',observedCount:matches.length,
      nearestDistance:matches[0]?.distance??null};
  });
  return {radius,observedCells:observed,totalCells:cells.size,complete,checks,objects};
}
export function findingParameters(run){
  // The final perception can differ from the map used when issuing the report
  // if an obstacle moves during that action. Keep the submitted snapshot.
  const recorded=run.phase!=='running'&&run.events?.at(-1)?.response.data.findings;
  if(recorded)return structuredClone(recorded);
  const findings=structuredClone(run.findings);
  if(run.specification.intent?.nearbyRadius){
    const known=new Set(run.known);
    for(const finding of findings)finding.nearby=surroundings(run,finding,known);
  }
  return findings;
}
export function findingCoverage(run,findings=findingParameters(run)){
  const incomplete=findings.some(f=>f.nearby&&!f.nearby.complete);
  if(run.specification.simulationOptions.searchGoal==='first')return {coverage:'first_finding',partial:incomplete};
  const coverage=run.searchExhausted&&!run.scanCoverageLimited?'reachable_observed_cells':'incomplete';
  const partial=incomplete||coverage==='incomplete'||!!(run.failedDoors.length||run.avoidedDoors.length||run.skippedLockedDoors.length
    ||run.relocationBlocked||run.observedObjects.some(object=>isSearchTarget(run,object)&&!run.confirmed.includes(object.id)));
  return {coverage,partial};
}
export function createActionRequest(run,name,targetId,trigger,context={}){
  if(!actionFunctions.includes(name))throw new Error('Unsupported simulation action.');
  const robot=run.room.robot,[dx,dy]=[[0,-1],[1,0],[0,1],[-1,0]][robot.heading];
  const reports=name==='report_findings'?findingParameters(run):null;
  const target=run.observedObjects.find(object=>object.id===targetId);
  const doorParameters=()=>{
    const method=context.method??doorOpeningMethod(target,robot);
    return {doorId:targetId||null,position:position(target),force:false,...(method==null?{}:{method})};
  };
  const parameters={
    observe:()=>({position:position(robot),heading:directionNames[robot.heading],visibility:run.room.smoke?'smoke':'clear',rangeMeters:run.room.smoke?1:run.room.sightRange??null}),
    move:()=>({direction:directionNames[robot.heading],distanceMeters:1,from:position(robot),to:{x:robot.x+dx,y:robot.y+dy}}),
    turn:()=>{
      const direction=context.direction??'clockwise';
      return {direction,angleDegrees:90,fromHeading:directionNames[robot.heading],
        toHeading:directionNames[(robot.heading+(direction==='counterclockwise'?3:1))%4]};
    },
    open_door:doorParameters,
    use_door_tools:doorParameters,
    take_photo:()=>({targetId:targetId||null,position:position(target),subject:matchingTarget(run,target)??searchTarget(run)}),
    record_observation:()=>({targetId:targetId||null,position:position(target),subject:matchingTarget(run,target)??searchTarget(run)}),
    fetch:()=>({objectId:targetId||null,position:position(target)}),
    pick_up:()=>({objectId:targetId||null,position:position(targetId===doorToolKitId?run.specification.room.configuration.robot:target)}),
    relocate_obstacle:()=>({objectId:targetId||null,position:position(target),destination:position(context.destination)}),
    report_findings:()=>({missionId:run.specification.savedMission?.id||null,missionRevision:run.missionRevision,recipient:'supervisor',
      findings:reports,...findingCoverage(run,reports),
      ...(context.coverage?{coverage:context.coverage}:{}),...(context.partial!=null?{partial:context.partial}:{})}),
    stop:()=>({reason:context.reason||'operator_requested'}),
  }[name]();
  return {schemaVersion:actionProtocolVersion,id:`action-${run.sequence+1}`,function:name,parameters,mode:'simulation',trigger};
}
export function validateActionRequest(request,sequence){
  if(!request||request.schemaVersion!==actionProtocolVersion||request.mode!=='simulation'
    ||request.id!==`action-${sequence+1}`||!actionFunctions.includes(request.function)
    ||!request.parameters||typeof request.parameters!=='object'||Array.isArray(request.parameters)||typeof request.trigger!=='string')
    throw new Error('Invalid or out-of-sequence simulated function call.');
  return structuredClone(request);
}
export function formatActionCall(request){
  if(!request)return '';
  if(request.function==='report_findings'&&request.parameters.findings?.some(f=>f.nearby))
    return `report_findings(${request.parameters.findings.length} findings with surroundings)`;
  return `${request.function}(${Object.entries(request.parameters).map(([name,value])=>`${name}=${JSON.stringify(value)}`).join(', ')})`;
}
export function formatWorldChanges(event){
  return (event.worldChanges||[]).map(change=>change.type==='smoke'?`${change.reason} `:
    `Obstacle ${change.objectId} to (${change.to.x}, ${change.to.y}): ${change.status}. `).join('');
}
export function formatActionEvent(event){
  if(!event.call)return `${event.action}: ${event.success?'success':'failed'} — ${event.reason}`;
  const changes=formatWorldChanges(event);
  return `${changes}${formatActionCall(event.call)} → ${event.response.status} [${event.response.code}] — ${event.response.message}`;
}
