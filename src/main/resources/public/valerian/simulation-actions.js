// Data contracts for simulated function calls. These strings are never evaluated as code.
import {directionNames,doorOpeningMethod} from './room-world.js?v=icons-7';
export {directionNames} from './room-world.js?v=icons-7';
export const actionProtocolVersion=1;
export const doorToolKitId='door-tools';
export const actionFunctions=Object.freeze(['observe','move','turn','open_door','use_door_tools','take_photo','record_observation','fetch','pick_up','relocate_obstacle','report_findings','stop']);
const position=object=>object?{x:object.x,y:object.y}:null;

export function findingParameters(run){
  return structuredClone(run.findings);
}
export function findingCoverage(run){
  if(run.specification.simulationOptions.searchGoal==='first')return {coverage:'first_finding',partial:false};
  const coverage=run.searchExhausted&&!run.scanCoverageLimited?'reachable_observed_cells':'incomplete';
  const partial=coverage==='incomplete'||!!(run.failedDoors.length||run.avoidedDoors.length||run.skippedLockedDoors.length
    ||run.relocationBlocked||run.observedObjects.some(object=>object.type==='fire_picture'&&!run.confirmed.includes(object.id)));
  return {coverage,partial};
}
export function createActionRequest(run,name,targetId,trigger,context={}){
  if(!actionFunctions.includes(name))throw new Error('Unsupported simulation action.');
  const robot=run.room.robot,[dx,dy]=[[0,-1],[1,0],[0,1],[-1,0]][robot.heading];
  const target=run.observedObjects.find(object=>object.id===targetId);
  const doorParameters=()=>{
    const method=context.method??doorOpeningMethod(target,robot);
    return {doorId:targetId||null,position:position(target),force:false,...(method==null?{}:{method})};
  };
  const parameters={
    observe:()=>({position:position(robot),heading:directionNames[robot.heading],visibility:run.room.smoke?'smoke':'clear',rangeMeters:run.room.smoke?1:null}),
    move:()=>({direction:directionNames[robot.heading],distanceMeters:1,from:position(robot),to:{x:robot.x+dx,y:robot.y+dy}}),
    turn:()=>{
      const direction=context.direction??'clockwise';
      return {direction,angleDegrees:90,fromHeading:directionNames[robot.heading],
        toHeading:directionNames[(robot.heading+(direction==='counterclockwise'?3:1))%4]};
    },
    open_door:doorParameters,
    use_door_tools:doorParameters,
    take_photo:()=>({targetId:targetId||null,position:position(target),subject:'printed_fire_indicator'}),
    record_observation:()=>({targetId:targetId||null,position:position(target),subject:'printed_fire_indicator'}),
    fetch:()=>({objectId:targetId||null,position:position(target)}),
    pick_up:()=>({objectId:targetId||null,position:position(targetId===doorToolKitId?run.specification.room.configuration.robot:target)}),
    relocate_obstacle:()=>({objectId:targetId||null,position:position(target),destination:position(context.destination)}),
    report_findings:()=>({missionId:run.specification.savedMission?.id||null,missionRevision:run.missionRevision,recipient:'supervisor',
      findings:findingParameters(run),...findingCoverage(run),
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
  return `${request.function}(${Object.entries(request.parameters).map(([name,value])=>`${name}=${JSON.stringify(value)}`).join(', ')})`;
}
export function formatActionEvent(event){
  if(!event.call)return `${event.action}: ${event.success?'success':'failed'} — ${event.reason}`;
  const changes=(event.worldChanges||[]).map(change=>`Obstacle ${change.objectId} to (${change.to.x}, ${change.to.y}): ${change.status}. `).join('');
  return `${changes}${formatActionCall(event.call)} → ${event.response.status} [${event.response.code}] — ${event.response.message}`;
}
