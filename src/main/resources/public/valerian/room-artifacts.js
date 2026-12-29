import {createRoom,inside} from './room-simulation.js?v=nearby-20';
import {actionProtocolVersion,findingParameters} from './simulation-actions.js?v=nearby-20';
import {variableTypes,directionNames,isRoomObjectType,obstacleMoves,windowSide,validateSightRange,onFloor,validateObstacleOutcomes,validateSmokeSchedule} from './room-world.js?v=nearby-20';

export const scenarioLimit=65536;

// Reconstruct known fields instead of trusting imported dimensions, flags or extra properties.
export function validatedRoom(input){
  if(!input||input.schemaVersion!==1)throw new Error('Unsupported room schema.');
  const room=createRoom(input.shape,input);
  if(input.width!==room.width||input.height!==room.height)throw new Error('Room dimensions do not match the template.');
  if(!Number.isSafeInteger(input.revision)||input.revision<0||input.revision>1000000)throw new Error('Invalid room revision.');
  if(typeof input.smoke!=='boolean')throw new Error('Smoke must be enabled or disabled.');
  validateSmokeSchedule(input);validateSightRange(input);
  const robot=input.robot;
  if(!robot||!inside(room,robot.x,robot.y)||!Number.isInteger(robot.heading)||robot.heading<0||robot.heading>3)
    throw new Error('Invalid robot starting position or direction.');
  if(!Array.isArray(input.objects)||input.objects.length>5*room.width*room.height)throw new Error('Invalid room objects.');
  const ids=new Set(),slots=new Set([`${robot.x},${robot.y}`]);
  for(const item of input.objects){
    if(!item||!isRoomObjectType(item.type)||!inside(room,item.x,item.y))throw new Error('Invalid room object or position.');
    if(typeof item.id!=='string'||!/^object-[1-9][0-9]{0,6}$/.test(item.id)||Number(item.id.slice(7))>input.revision||ids.has(item.id))
      throw new Error('Object IDs must be unique and match the room revision.');
    const slot=`${item.x},${item.y}`;
    if(onFloor(item)&&slots.has(slot))throw new Error('Objects and robot start must occupy different slots.');
    const object={id:item.id,type:item.type,x:item.x,y:item.y};
    if(item.type==='random_obstacle')object.outcomes=validateObstacleOutcomes(item.outcomes);
    if(item.type==='door'){
      if(typeof item.locked!=='boolean'||typeof item.open!=='boolean')throw new Error('Door states must be enabled or disabled.');
      Object.assign(object,{locked:item.locked,open:item.open});
      if(Object.hasOwn(item,'opensToward')){
        if(!directionNames.includes(item.opensToward))throw new Error('Choose a cardinal direction for the door swing.');
        object.opensToward=item.opensToward;
      }
      if(Object.hasOwn(item,'randomizeOnStart')){
        if(typeof item.randomizeOnStart!=='boolean')throw new Error('Random door state must be enabled or disabled.');
        object.randomizeOnStart=item.randomizeOnStart;
      }
      if(Object.hasOwn(item,'toolsCanOpen')){
        if(typeof item.toolsCanOpen!=='boolean')throw new Error('Door tool access must be enabled or disabled.');
        object.toolsCanOpen=item.toolsCanOpen;
      }
    }
    room.objects.push(object);ids.add(item.id);if(onFloor(item))slots.add(slot);
  }
  const edges=new Set();
  for(const [index,item] of input.objects.entries()){
    if(item.type==='window'){
      const side=windowSide(room,item.x,item.y,item.side),edge=`${item.x},${item.y},${side}`;
      if(edges.has(edge))throw new Error('Only one window fits on each wall segment.');
      edges.add(edge);room.objects[index].side=side;
    }
    if(!Object.hasOwn(item,'candidatePositions'))continue;
    const positions=item.candidatePositions;
    if(!variableTypes.includes(item.type)||!Array.isArray(positions)||positions.length<2||positions.length>room.width*room.height)
      throw new Error('A variable object needs at least two candidate positions.');
    const anchor=`${item.x},${item.y}`, seen=new Set();
    room.objects[index].candidatePositions=positions.map(position=>{
      if(!position||!inside(room,position.x,position.y))throw new Error('Keep candidate positions inside the room.');
      const slot=`${position.x},${position.y}`;
      if(seen.has(slot)||(slot!==anchor&&slots.has(slot)))throw new Error('Candidate positions must be distinct and on free slots.');
      seen.add(slot);slots.add(slot);
      return {x:position.x,y:position.y};
    });
    if(!seen.has(anchor))throw new Error('Include the object’s original slot among its candidates.');
  }
  const moves=obstacleMoves(room,input.obstacleMoves);
  return {...room,revision:input.revision,smoke:input.smoke,robot:{x:robot.x,y:robot.y,heading:robot.heading},
    ...(input.sightRange===undefined?{}:{sightRange:input.sightRange}),
    ...(input.smokeAfter===undefined?{}:{smokeAfter:input.smokeAfter}),
    ...(moves.length?{obstacleMoves:moves}:{})};
}

export function scenarioDocument(room){
  return {format:'prometheus.room-scenario',version:1,room:validatedRoom(room)};
}
export function parseScenario(text){
  if(typeof text!=='string'||new TextEncoder().encode(text).length>scenarioLimit)throw new Error('Room files must be at most 64 KB.');
  let document;
  try{document=JSON.parse(text);}catch{throw new Error('Choose a valid room JSON file.');}
  if(!document||document.format!=='prometheus.room-scenario'||document.version!==1)
    throw new Error('Choose a version 1 room scenario, not a run report.');
  return validatedRoom(document.room);
}

export function roomStorageKey(agentId){
  return typeof agentId==='string'&&agentId ? `prometheus.room-draft.v1:${encodeURIComponent(agentId)}` : null;
}
export function saveRoom(storage,agentId,room){
  const key=roomStorageKey(agentId);
  if(!key)throw new Error('Connect to a mission agent before saving a room.');
  const text=JSON.stringify(scenarioDocument(room));
  try{storage.setItem(key,text);}catch{throw new Error('Browser storage is unavailable. Export the room to a file instead.');}
}
export function loadRoom(storage,agentId){
  const key=roomStorageKey(agentId);
  if(!key)throw new Error('Connect to a mission agent before loading a room.');
  let text;
  try{text=storage.getItem(key);}catch{throw new Error('Browser storage is unavailable. Import a room file instead.');}
  if(text===null)throw new Error('No room has been saved for this mission instance.');
  return parseScenario(text);
}

export function movementMetrics(run){
  const start=run.specification.room.configuration.robot;
  const count=action=>run.events.filter(event=>event.success&&event.action===action).length;
  return {moves:count('move'),turns:count('turn'),observations:count('record_observation'),
    doorInteractions:run.events.filter(e=>['open_door','use_door_tools'].includes(e.action)).length,
    toolUses:count('use_door_tools'),relocations:count('relocate_obstacle'),
    successfulActions:run.events.filter(e=>e.success).length,failedActions:run.events.filter(e=>!e.success).length,
    returnedToStart:start.x===run.room.robot.x&&start.y===run.room.robot.y};
}

export function runDocument(run,{paused=false}={}){
  if(!run||!run.specification?.room?.configuration)throw new Error('Start a simulation before exporting its run.');
  const decisions=run.events.filter(event=>event.decision);
  return {format:'prometheus.room-run',version:1,simulator:'room-grid-v1',actionProtocolVersion,simulation:true,operationalReady:false,
    exportedAt:new Date().toISOString(),phase:run.phase,paused:run.phase==='running'&&paused,
    finished:run.phase!=='running',missionRevision:run.missionRevision,roomRevision:run.roomRevision,
    specification:structuredClone(run.specification),initialRoom:validatedRoom(run.specification.room.configuration),
    initialInventory:{...run.initialInventory},
    finalState:{robot:{...run.room.robot},smoke:run.room.smoke,objects:structuredClone(run.room.objects),inventory:{...run.inventory},
      damage:structuredClone(run.damage),immovableObstacleIds:[...run.immovableObstacles]},
    summary:{...movementMetrics(run),controller:run.specification.controller??'local',eventCount:run.events.length,autonomousSteps:run.autonomousSteps,routeDecisionCount:decisions.length,
      models:[...new Set(run.events.map(e=>e.pilotDecision?.model).filter(Boolean))],
      aiDecisions:run.events.filter(e=>e.pilotDecision?.asked).length,
      clarificationCount:run.specification.clarificationCount??null,
      elapsedSeconds:run.elapsedSeconds,visitedCells:run.visited.length,observedCells:run.known.length,
      scannedHeadings:Object.values(run.scanned).reduce((total,headings)=>total+headings.length,0),
      replanCount:decisions.filter(event=>event.decision.replan).length,photos:[...run.photographed],findings:[...run.confirmed],
      ...(run.specification.intent?.nearbyRadius?{findingDetails:findingParameters(run)}:{}),
      ...(run.clearing?.history.length?{movedObjects:structuredClone(run.clearing.history)}:{}),
      ...(run.skippedLockedDoors?.length?{skippedLockedDoorIds:[...run.skippedLockedDoors]}:{})},
    events:structuredClone(run.events)};
}
