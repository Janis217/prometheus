// A review/export projection of the backend mission. It grants no execution authority.
import {parseScenario} from './room-artifacts.js?v=nearby-17';
import {simulationOptions} from './room-simulation.js?v=nearby-17';
import {searchTargets,targetNames,nearbyDescription} from './simulation-actions.js?v=nearby-17';
const printedObjective='Find printed fire indicator';
const preferenceFields=['speed','thoroughness','carefulness'];
const constraintFields=['avoidClosedDoors','skipLockedDoors'];
export function validateMissionIntent(intent,{savedRoom,options,mission}={}){
  if(intent==null)return [];
  if(!savedRoom)return [{field:'room',code:'missing'}];
  const issues=[];
  function check(field,value,allowed,invalid='unsupported'){
    if(value==null||typeof value==='string'&&!value.trim())issues.push({field,code:'missing'});
    else if(!allowed)issues.push({field,code:invalid});
  }
  check('version',intent.version,intent.version===1);
  check('roomId',intent.roomId,intent.roomId===savedRoom.id,'room_mismatch');
  check('roomRevision',intent.roomRevision,intent.roomRevision===savedRoom.revision,'room_mismatch');
  check('objective',intent.objective,intent.objective===printedObjective);
  check('target',intent.target,typeof intent.target==='string'&&Object.hasOwn(searchTargets,intent.target));
  if(intent.additionalTargets!=null){
    const extra=intent.additionalTargets;
    if(!Array.isArray(extra)||extra.some(t=>typeof t!=='string'||!Object.hasOwn(searchTargets,t))
      ||new Set([intent.target,...extra]).size!==extra.length+1)issues.push({field:'target',code:'unsupported'});
  }
  if(intent.nearbyRadius!=null||intent.nearbyTypes!=null){
    const radius=intent.nearbyRadius,types=intent.nearbyTypes;
    check('nearbyRadius',radius,Number.isInteger(radius)&&radius>=1&&radius<=16,'invalid');
    if(types!=null&&(!Array.isArray(types)||new Set(types).size!==types.length
      ||types.some(type=>typeof type!=='string'||(type!=='wall'&&!Object.hasOwn(searchTargets,type)))))
      issues.push({field:'nearbyTypes',code:'unsupported'});
  }
  if(intent.instructions!=null)check('instructions',intent.instructions,typeof intent.instructions==='string'&&intent.instructions.length<=400);
  if(intent.preferences==null)issues.push({field:'preferences',code:'missing'});
  else for(const field of preferenceFields){
    const value=intent.preferences[field];
    check(`preferences.${field}`,value,['low','balanced','high'].includes(value));
  }
  if(intent.hardConstraints==null)issues.push({field:'hardConstraints',code:'missing'});
  else for(const field of [...constraintFields,'stopOnSmoke']){
    if(field==='stopOnSmoke'&&!Object.hasOwn(intent.hardConstraints,field))continue;
    const value=intent.hardConstraints[field];
    check(`hardConstraints.${field}`,value,typeof value==='boolean');
    if(field==='avoidClosedDoors'&&typeof value==='boolean'&&options&&value!==(options.doors==='avoid_closed'))
      issues.push({field:'hardConstraints.avoidClosedDoors',code:'door_policy_conflict'});
  }
  if(!issues.length&&mission){
    if(intent.objective!==mission.objective)issues.push({field:'objective',code:'mission_conflict'});
    if(mission.missionType!=='fire_hotspot_inspection'||mission.environment!=='indoor_flat')
      issues.push({field:'target',code:'mission_conflict'});
  }
  return issues;
}
export function taskSpecification(mission,{savedRoom=null,options=null,intent=null}={}) {
  if (!mission) return null;
  const supported = mission.missionType === 'fire_hotspot_inspection'
    && mission.objective === printedObjective && mission.environment === 'indoor_flat';
  const intentIssues=validateMissionIntent(intent,{savedRoom,options,mission});
  const effectiveOptions=simulationOptions(options);
  if(!options&&!intentIssues.length&&intent?.hardConstraints.avoidClosedDoors)effectiveOptions.doors='avoid_closed';
  const objectSearch=supported&&!intentIssues.length&&intent&&(intent.target!=='printed_fire_indicator'||intent.additionalTargets?.length);
  const simulationOnly=mission.simulationOnly===true;
  const missingInformation=simulationOnly?(intent&&savedRoom?[]:['structured mission intent']):[...(mission.missingInformation||[])];
  return {
    schemaVersion: 1,
    task: objectSearch?'inspect_room_for_objects':supported ? 'inspect_room_for_printed_fire_indicator' : 'unsupported_task',
    missionRevision: mission.revision,
    ...(simulationOnly?{simulationOnly:true}:{}),
    simulationOptions:effectiveOptions,
    ...(intent==null?{}:{intent:intentIssues.length?null:structuredClone(intent),intentIssues}),
    objective: objectSearch?`Find ${targetNames(intent)}`:mission.objective,
    room: {location: mission.location, boundary: mission.searchBoundary,
      configuration:savedRoom?parseScenario(savedRoom.configuration):null,binding:savedRoom?'saved_definition':'not_bound',
      ...(savedRoom?{savedRoomId:savedRoom.id,savedRoomRevision:savedRoom.revision,savedRoomName:savedRoom.name}:{})},
    specificationStatus: !supported ? 'unsupported' : mission.approvalState === 'blocked' ? 'blocked'
      : missingInformation.length||intentIssues.length ? 'needs_clarification' : 'reviewable',
    clarification: simulationOnly?'Review the saved room and simulation settings.':mission.question,
    missingInformation,
    requiredSensing: supported
      ? [objectSearch?'visual_object_detection':'visual_indicator_detection', 'obstacle_detection', 'door_state_observation', 'visibility_observation']
      : [...(mission.requiredPerception || [])],
    requiredBehaviour: supported ? ['move', 'turn', ...(effectiveOptions.doors==='open_unlocked'?['open_door']:[]),effectiveOptions.evidence==='photo'?'take_photo':'record_observation', 'report_findings']
      : [...(mission.requiredBehavior || [])],
    constraints: [...(mission.constraints || []), mission.operatingConditions].filter(Boolean),
    approvalState: mission.approvalState,
    execution: {mode: 'simulation_only', started: false, roomSimulatorReady: false},
  };
}

export function taskSpecificationText(specification) {
  if (!specification) return 'Create or load a task to review its capabilities.';
  if (specification.task === 'unsupported_task')
    return 'The room simulator supports one task family. Choose a visual search on flat indoor terrain in Mission chat.';
  return [
    specification.intent?.target&&(specification.intent.target!=='printed_fire_indicator'||specification.intent.additionalTargets?.length)
      ?`Task: look for ${targetNames(specification.intent)} and report the requested evidence.`
      :'Task: inspect a room for printed fire indicators and report the requested evidence.',
    ...(specification.intent?.nearbyRadius?[nearbyDescription(specification.intent)]:[]),
    ...(specification.intent?.instructions?[`Operator instructions: ${specification.intent.instructions}`]:[]),
    ...(specification.intent?.hardConstraints.stopOnSmoke?['Stop in place if smoke appears. Keep any evidence already collected.']:[]),
    `Instructions: ${specification.simulationOptions.searchGoal==='first'?'first finding':'all reachable findings'}; ${specification.simulationOptions.evidence==='photo'?'simulated photos':'observations only'}; ${specification.simulationOptions.doors==='open_unlocked'?'try opening doors':'avoid closed doors'}; maximum ${specification.simulationOptions.stepLimit} autonomous steps.`,
    specification.simulationOptions.startWithDoorTools?'Door tools carried from the start.':
      specification.intent?.hardConstraints.skipLockedDoors||specification.simulationOptions.doors==='avoid_closed'
        ?'Door tools remain at the entry under this door policy.':'Fetch door tools from the entry if needed.',
    `Required sensing: ${specification.requiredSensing.map(humanize).join(', ')}.`,
    `Required behaviour: ${specification.requiredBehaviour.map(humanize).join(', ')}.`,
    `Room: ${specification.room.location || 'not specified'}; boundary: ${specification.room.boundary || 'not specified'}.`,
    specification.specificationStatus === 'blocked' ? 'Task blocked: resolve hazards before starting a room simulation.'
      : specification.intentIssues?.length ? `Clarify the structured mission fields ${specification.intentIssues.map(issue=>issue.field).join(', ')}.`
      : specification.missingInformation.length ? `Clarify: ${specification.missingInformation.map(humanize).join(', ')}.`
      : specification.simulationOnly?'Mission configured for browser simulation.':'Task details captured; review the constraints and approval below.',
    specification.room.binding==='saved_definition'
      ?`Saved layout: ${specification.room.savedRoomName}, revision ${specification.room.savedRoomRevision}. Simulation has not started.`
      :'Select a saved room when reviewing the task, then open its simulation in a separate tab.',
  ].join('\n');
}

const humanize = value => String(value).replaceAll('_', ' ');
