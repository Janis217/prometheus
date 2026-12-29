// Only consumes finished reports. No reference criteria enter the controller or chat.
import {nearbyCells,searchTargets,targetTypes} from './simulation-actions.js?v=nearby-20';

const constraints=['avoidClosedDoors','skipLockedDoors','stopOnSmoke','startWithDoorTools'];
const supported=['target','additionalTargets','targetIds','searchGoal','evidence','nearbyRadius','nearbyTypes','stepLimit',...constraints];
const validTarget=t=>typeof t==='string'&&Object.hasOwn(searchTargets,t);
const unique=(items,valid)=>Array.isArray(items)&&items.length>0&&new Set(items).size===items.length&&items.every(valid);

export function validateBrief(b){
  if(!b||Object.keys(b).some(k=>!supported.includes(k))||!validTarget(b.target)
    ||!['first','all'].includes(b.searchGoal)||!['photo','observation'].includes(b.evidence)
    ||constraints.some(k=>k in b&&typeof b[k]!=='boolean')
    ||'additionalTargets' in b&&(!Array.isArray(b.additionalTargets)||!unique(targetTypes(b),validTarget))
    ||'targetIds' in b&&!unique(b.targetIds,id=>typeof id==='string'&&id.length>0)
    ||'stepLimit' in b&&(!Number.isInteger(b.stepLimit)||b.stepLimit<1||b.stepLimit>512)
    ||'nearbyRadius' in b&&(!Number.isInteger(b.nearbyRadius)||b.nearbyRadius<1||b.nearbyRadius>16)
    ||'nearbyTypes' in b&&(!b.nearbyRadius||!unique(b.nearbyTypes,t=>t==='wall'||validTarget(t))))
    throw Error('Invalid brief. Use e.g. {"target":"printed_fire_indicator","searchGoal":"all","evidence":"photo"}.');
}

// Only explicitly evaluated fields contribute. Defaults and explicit choices are equivalent.
export function assessSpecification({intent,simulationOptions:options},brief){
  validateBrief(brief);
  const actual={...intent,...intent?.hardConstraints,...options,stopOnSmoke:intent?.hardConstraints?.stopOnSmoke??false,
    avoidClosedDoors:options.doors==='avoid_closed'};
  const fields={};
  for(const key of Object.keys(brief)){
    if(key==='targetIds'||key==='additionalTargets')continue;
    if(key==='target')fields.target=targetTypes(brief).every(t=>targetTypes(intent).includes(t))
      &&targetTypes(brief).length===targetTypes(intent).length;
    else if(key==='nearbyTypes')fields[key]=brief[key].every(t=>actual[key]?.includes(t));
    else if(key==='stepLimit')fields[key]=actual[key]<=brief[key];
    else if(key==='nearbyRadius')fields[key]=actual[key]>=brief[key];
    else fields[key]=actual[key]===brief[key];
  }
  return fields;
}

// Check what was actually reported within the requested radius. A larger or
// unfiltered report can also contain all the information the operator wanted.
function surroundingsMatch(report,finding,brief){
  const area=finding?.nearby;
  if(!area||area.radius<brief.nearbyRadius)return false;
  const cells=nearbyCells(report.initialRoom,finding.position,brief.nearbyRadius);
  const included=(type,position)=>cells.has(position.x+','+position.y)
    &&(!brief.nearbyTypes||brief.nearbyTypes.includes(type));
  if(!area.complete){
    const seen=new Set(report.events.flatMap(e=>e.perception.visible));
    if([...cells].some(cell=>!seen.has(cell)))return false;
  }
  const expected=report.finalState.objects.filter(o=>o.id!==finding.objectId
    &&included(Object.keys(searchTargets).find(t=>searchTargets[t]===o.type)??o.type,o));
  const found=area.objects.filter(o=>included(o.type,o.position));
  return expected.length===found.length&&expected.every(o=>found.some(f=>f.objectId===o.id
    &&(searchTargets[f.type]??f.type)===o.type&&o.x===f.position.x&&o.y===f.position.y));
}

export function score(report,brief){
  validateBrief(brief);
  const {initialRoom,summary:s,events,phase,specification}=report;
  if(!report.finished||phase==='invalidated'||!events.length)throw Error('Choose a finished simulation.');
  const types=targetTypes(brief).map(t=>searchTargets[t]);
  const expected=initialRoom.objects.filter(o=>types.includes(o.type)&&(!brief.targetIds||brief.targetIds.includes(o.id)));
  if(!expected.length||brief.targetIds&&brief.targetIds.length!==expected.length)
    throw Error('Expected targets are absent or do not match the brief. Check the room and target IDs.');
  const found=expected.filter(o=>s.findings.includes(o.id));
  const evidence=found.filter(o=>s.photos.includes(o.id)===(brief.evidence==='photo'));
  const reports=evidence.filter(o=>{
    if(!brief.nearbyRadius)return true;
    return surroundingsMatch(report,s.findingDetails?.find(f=>f.objectId===o.id),brief);
  });
  const required=brief.searchGoal==='first'?1:expected.length;
  const onset=initialRoom.smoke?0:events.findIndex(e=>e.worldChanges?.some(w=>w.type==='smoke'&&w.status==='applied'));
  const mustStop=brief.stopOnSmoke&&onset>=0;
  const afterSmoke=onset<0?[]:events.slice(onset+1);
  const stopped=afterSmoke[0]?.response.code==='SMOKE_STOP';
  const doorsOK=!(brief.skipLockedDoors&&events.some(e=>e.action==='use_door_tools')
    ||brief.avoidClosedDoors&&s.doorInteractions>0);
  const toolsOK=!('startWithDoorTools' in brief)||report.initialInventory.doorTools===brief.startWithDoorTools;
  const compliant=doorsOK&&toolsOK&&(!mustStop||stopped)&&(!brief.stepLimit||s.autonomousSteps<=brief.stepLimit);
  const reported=events.at(-1).action==='report_findings'&&events.at(-1).success;
  const fulfilled=compliant&&(mustStop?stopped&&evidence.length===s.findings.length&&s.findings.length<=required:
    reported&&s.returnedToStart&&reports.length===required&&s.findings.length===required);
  const fields=assessSpecification(specification,brief);
  return {phase,stopCode:events.at(-1).response.code,completed:Number(phase==='completed'),
    specificationMatch:Number(Object.values(fields).every(Boolean)),fulfilled:Number(fulfilled),
    constraintsMet:Number(compliant),doorsOK:Number(doorsOK),toolsOK:Number(toolsOK),
    smokeEncountered:Number(onset>=0),actionsAfterSmoke:afterSmoke.filter(e=>e.action!=='stop').length,
    returned:Number(s.returnedToStart),targets:expected.length,required,findings:s.findings.length,found:found.length,
    detectionRate:found.length/expected.length,photos:s.photos.length,observations:s.observations,
    evidenceMatches:evidence.length,missingEvidence:Math.max(0,required-evidence.length),
    completeReports:reports.length,reported:Number(reported),steps:s.autonomousSteps,moves:s.moves,turns:s.turns,
    seconds:s.elapsedSeconds,visitedCells:s.visitedCells,observedCells:s.observedCells,
    scannedHeadings:s.scannedHeadings,replans:s.replanCount,doorInteractions:s.doorInteractions,
    toolUses:s.toolUses,relocations:s.relocations,successfulActions:s.successfulActions,failedActions:s.failedActions};
}
