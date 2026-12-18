// A review/export projection of the backend mission. It grants no execution authority.
import {parseScenario} from './room-artifacts.js?v=kit-8';
import {simulationOptions} from './room-simulation.js?v=route-9';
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
  check('target',intent.target,intent.target==='printed_fire_indicator');
  if(intent.preferences==null)issues.push({field:'preferences',code:'missing'});
  else for(const field of preferenceFields){
    const value=intent.preferences[field];
    check(`preferences.${field}`,value,['low','balanced','high'].includes(value));
  }
  if(intent.hardConstraints==null)issues.push({field:'hardConstraints',code:'missing'});
  else for(const field of constraintFields){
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
  const simulationOnly=mission.simulationOnly===true;
  const missingInformation=simulationOnly?(intent&&savedRoom?[]:['structured mission intent']):[...(mission.missingInformation||[])];
  return {
    schemaVersion: 1,
    task: supported ? 'inspect_room_for_printed_fire_indicator' : 'unsupported_task',
    missionRevision: mission.revision,
    ...(simulationOnly?{simulationOnly:true}:{}),
    simulationOptions:effectiveOptions,
    ...(intent==null?{}:{intent:intentIssues.length?null:structuredClone(intent),intentIssues}),
    objective: mission.objective,
    room: {location: mission.location, boundary: mission.searchBoundary,
      configuration:savedRoom?parseScenario(savedRoom.configuration):null,binding:savedRoom?'saved_definition':'not_bound',
      ...(savedRoom?{savedRoomId:savedRoom.id,savedRoomRevision:savedRoom.revision,savedRoomName:savedRoom.name}:{})},
    specificationStatus: !supported ? 'unsupported' : mission.approvalState === 'blocked' ? 'blocked'
      : missingInformation.length||intentIssues.length ? 'needs_clarification' : 'reviewable',
    clarification: simulationOnly?'Review the saved room and simulation settings.':mission.question,
    missingInformation,
    requiredSensing: supported
      ? ['visual_indicator_detection', 'obstacle_detection', 'door_state_observation', 'visibility_observation']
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
    return 'The room simulator supports one task: find a printed fire indicator on flat indoor terrain. Clarify the task using that objective before room simulation.';
  return [
    'Task: inspect a room for printed fire indicators and report the requested evidence.',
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
