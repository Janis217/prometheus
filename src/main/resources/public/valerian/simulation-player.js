import {roomIcon,drawRoomIcon} from './room-icons.js?v=icons-7';
import {renderRobotMap,mapLegend} from './robot-map.js?v=icons-7';
import {inside,robotMapSnapshot,startSimulation,act,stepSimulation,relocationDestinations,simulationPilotTurn,applyPilotChoice} from './room-simulation.js?v=icons-7';
import {fireCandidateAt,isRelocatableObstacle} from './room-world.js?v=icons-7';
import {parseScenario,runDocument} from './room-artifacts.js?v=icons-7';
import {taskSpecification} from './task-specification.js?v=icons-7';
import {directionNames,doorToolKitId,formatActionCall} from './simulation-actions.js?v=icons-7';

const el=id=>document.getElementById(id),accessKey='prometheus.valerian.accessCode';
const agentId=new URL(location.href).searchParams.get('mission');
let accessCode='',snapshot=null,initialRoom=null,specification=null,run=null,timer=null,checking=false,valid=false,version=0;
try{accessCode=sessionStorage.getItem(accessKey)||'';}catch{/* The player can ask for the code when browser storage is unavailable. */}
let starting=false;
let pilotRequest=null;
let renderedRun=null;
window.opener=null;
el('map-legend').innerHTML=mapLegend;
function stopTimer(){if(timer!==null){clearInterval(timer);timer=null;}pilotRequest?.abort();pilotRequest=null;}
function fail(text){stopTimer();valid=false;if(run?.phase==='running')run.phase='invalidated';el('player-status').textContent=text;el('reload-mission').hidden=false;render();}
async function fetchReview(){
  const response=await fetch(`/demo/agents/${encodeURIComponent(agentId)}/mission-review`,{cache:'no-store',
    signal:AbortSignal.timeout(12000),headers:{'X-Prometheus-Access-Code':accessCode}});
  if(response.status===401){el('player-access').hidden=false;throw new Error('Enter a valid access code to open this mission.');}
  if(!response.ok)throw new Error('Unable to load this mission. Check the connection and reload.');
  return response.json();
}
function validate(review){
  const mission=JSON.parse(review.mission),saved=review.savedMission;
  if(!saved?.room)throw new Error('This mission has no saved room. Return to mission setup and choose one.');
  if(saved.configuredRevision!==mission.revision)throw new Error('Mission details changed. Review and save the mission again.');
  const room=parseScenario(saved.room.configuration),spec=taskSpecification(mission,{savedRoom:saved.room,options:saved.simulationOptions,intent:saved.intent});
  if(spec.specificationStatus!=='reviewable')throw new Error('Complete a supported mission and resolve its safety checks before running.');
  spec.savedMission={id:agentId,name:saved.name,configuredRevision:saved.configuredRevision};
  return {room,spec};
}
function signature(review){const mission=JSON.parse(review.mission);return JSON.stringify([mission.revision,review.aiSimulation===true,mission.simulationOnly===true,mission.approvalState==='blocked',mission.missingInformation,review.savedMission]);}
async function load(){
  const generation=++version;stopTimer();valid=false;run=null;el('robot-map').replaceChildren();el('player').hidden=true;el('reload-mission').hidden=true;
  el('player-status').textContent='Loading saved mission…';
  if(!agentId){fail('Open a saved mission and click Run simulation first.');return;}
  if(!accessCode){el('player-access').hidden=false;el('player-status').textContent='Enter your access code to load this mission.';return;}
  try{
    const review=await fetchReview();if(generation!==version)return;
    const {room,spec}=validate(review);snapshot=review;initialRoom=room;specification=spec;valid=true;
    el('player-access').hidden=true;el('player').hidden=false;el('player-title').textContent=review.savedMission.name;
    el('player-room').textContent=`${review.savedMission.room.name} · revision ${review.savedMission.room.revision}${review.aiSimulation?' · AI pilot':''}`;
    el('player-status').textContent='';
    document.title=`${review.savedMission.name} · Simulation`;render();
  }catch(error){if(generation===version)fail(error.name==='TimeoutError'?'Loading the saved mission timed out. Reload to retry.':error.message);}
}
function routeTiming(route){
  const uncertainty=route.uncertainty?` (${route.uncertainty} for uncertainty)`:'';
  const risk=route.risk?` (${route.risk} for relocation risk)`:'';
  return `${route.time} estimated units${uncertainty}${risk}`;
}
function nextStep(step){
  if(step.action==='pick_up')return 'pick up tools';
  if(step.action==='use_door_tools')return `use tools on ${step.targetId}`;
  if(step.action==='relocate_obstacle')return `move ${step.targetId} to (${step.destination.x}, ${step.destination.y})`;
  return `head ${directionNames[step.heading]}`;
}
function routeDetails(event,open){
  const {selected,alternatives,reason,replan,carefulness}=event.decision;
  const labels={return:'Return to entry',evidence:'Reach the observed target',explore:'Explore more of the room',tools:'Approach a lock with tools',relocate:'Relocate an obstacle'};
  const explanations={lowest_estimate:'Lowest time estimate.',near_tie:'Selected from routes within one estimated unit of the best.',
    retained_choice:'Kept the previous viable choice at this tile.',no_route:'No viable known route.'};
  const details=document.createElement('details'),summary=document.createElement('summary');
  details.dataset.detailKey=`${event.sequence}-route`;details.open=open;
  summary.textContent=replan?`Replanned after ${replan.feedback.replaceAll('_',' ').toLowerCase()}`:'Route decision';
  details.append(summary);
  const reasonLine=document.createElement('p');
  const previous=replan?.previousStep?` The previous next step was to ${nextStep(replan.previousStep)}.`:'';
  reasonLine.textContent=`${explanations[reason]}${replan?` Feedback came from step ${replan.afterSequence}.`:''}${previous}`;
  details.append(reasonLine);
  if(carefulness&&[selected,...alternatives].some(route=>route?.strategy==='relocate'||route?.strategy==='tools')){
    const tradeoff=document.createElement('p');
    tradeoff.textContent=`Carefulness: ${carefulness}. Route estimates include penalties for relocation risk and uncertain lock attempts.`;
    details.append(tradeoff);
  }
  const observed=document.createElement('p');
  const objects=event.perception.objects.map(object=>{
    const state=object.type==='door'?`, ${object.open?'open':object.locked?'locked':'closed'}`:'';
    return `${object.type.replaceAll('_',' ')} (${object.x}, ${object.y})${state}`;
  });
  observed.textContent=objects.length?`Observed ${objects.join(' · ')}.`:'No objects in sight.';
  details.append(observed);
  if(selected){
    for(const [index,route] of [selected,...alternatives].entries()){
      const row=document.createElement('p');
      row.textContent=`${index===0?'Chosen':'Alternative'} · ${labels[route.strategy]} (${route.goal.x}, ${route.goal.y}) · ${routeTiming(route)} · ${nextStep(route.step)}`;
      details.append(row);
    }
  }
  return details;
}
function renderRelocation(){
  const objects=el('relocation-object'),destinations=el('relocation-destination');
  const selected=objects.value,previousDestination=destinations.value;
  const available=run?.phase==='running'&&timer===null;
  const visible=available?run.events.at(-1)?.perceptionAfter.objects??[]:[];
  const nearby=visible.filter(object=>isRelocatableObstacle(object)&&!run.immovableObstacles.includes(object.id)
    &&Math.abs(object.x-run.room.robot.x)+Math.abs(object.y-run.room.robot.y)===1);
  el('relocation-controls').hidden=!nearby.length;
  objects.replaceChildren(...nearby.map(object=>new Option(`${object.type} (${object.x}, ${object.y})`,object.id)));
  if(nearby.some(object=>object.id===selected))objects.value=selected;
  const target=nearby.find(object=>object.id===objects.value);
  const tiles=target?relocationDestinations(run,target.id):[];
  destinations.replaceChildren(...(tiles.length?tiles.map(({x,y})=>new Option(`(${x}, ${y})`,`${x},${y}`))
    :[new Option('No known free tile','')]));
  destinations.disabled=!tiles.length;
  if(tiles.some(({x,y})=>`${x},${y}`===previousDestination))destinations.value=previousDestination;
  el('relocate-obstacle').disabled=!target||!tiles.length;
}
function render(){
  const world=run?.room||initialRoom;
  renderRobotMap(el('robot-map'),valid?robotMapSnapshot(run):null);
  if(world){
    const visible=run?new Set(run.events.at(-1)?.perceptionAfter.visible):null;el('scene').style.gridTemplateColumns=`repeat(${world.width},minmax(0,1fr))`;el('scene').replaceChildren();
    for(let y=0;y<world.height;y++)for(let x=0;x<world.width;x++){
      const cell=document.createElement('span'),object=world.objects.find(o=>o.x===x&&o.y===y),robot=world.robot.x===x&&world.robot.y===y;
      const candidate=!run&&fireCandidateAt(world,x,y);
      cell.className=`cell${visible?.has(`${x},${y}`)?' seen':run?.known.includes(`${x},${y}`)?' remembered':''}${robot?' robot':''}`;cell.dataset.x=x;cell.dataset.y=y;
      cell.style.visibility=inside(world,x,y)?'visible':'hidden';
      drawRoomIcon(cell,roomIcon(object,candidate),robot?world.robot.heading:null);
      const doorState=object?.type!=='door'?'':object.randomizeOnStart?', random at run start'
        :`, ${object.locked?'locked':'unlocked'}, ${object.open?'open':'closed'}`;
      const swing=object?.opensToward?`, opens toward ${object.opensToward}`:'';
      const randomTile=object?.type==='random_obstacle'?`Random obstacle tile, possible outcomes ${object.outcomes.join(', ')}`:null;
      const damage=run?.damage.objects[object?.id]?', damaged':'';
      cell.title=`(${x}, ${y}) ${robot?'Robot facing '+directionNames[world.robot.heading]+(object?.type==='door'?' on door':''):candidate?'Fire picture candidate':randomTile??(object?.type?.replaceAll('_',' ')||'Empty')}${doorState}${swing}${damage}${run?`, ${visible.has(`${x},${y}`)?'visible':run.known.includes(`${x},${y}`)?'mapped earlier':'overview only'}`:''}`;
      cell.setAttribute('role','img');cell.setAttribute('aria-label',cell.title);
      el('scene').append(cell);
    }
    el('pose').textContent=run?`Robot (${world.robot.x}, ${world.robot.y}) · ${run.currentAction==='turn'?run.events.at(-1).reason:run.currentAction.replaceAll('_',' ')} · Door tools: ${run.inventory.doorTools?'carried':'at start'}${run.damage.robot?` · Robot damage: ${run.damage.robot}`:''}`
      :world.objects.some(object=>object.candidatePositions)?'Saved starting layout. A flame with a question mark shows a possible fire picture position.':'Saved starting layout';
  }
  const active=run?.phase==='running';
  const phases={running:timer===null?'Paused':run?.returning?'Returning to entry':'Running',completed:'Completed',partial:'Partial results',blocked:'Blocked',failed:'Failed',not_found:'No finding',stopped:'Stopped',invalidated:'Mission changed'};
  el('player-phase').textContent=run?phases[run.phase]||run.phase:valid?'Ready':'Unavailable';
  el('start').disabled=!valid||active||starting;el('start').textContent=run&&!active?'Start again':'Start';el('pause').disabled=!active;el('pause').textContent=active&&timer===null?'Resume':'Pause';el('stop').disabled=!active;
  const useTools=active&&run.specification.intent?.hardConstraints?.skipLockedDoors!==true;
  el('pick-up-tools').disabled=!useTools||run.inventory.doorTools;
  const toolDoor=el('tool-door'),selectedDoor=toolDoor.value;
  const nearbyDoors=useTools&&run.inventory.doorTools?run.observedObjects.filter(door=>door.type==='door'
    && door.locked&&!door.open&&Math.abs(door.x-world.robot.x)+Math.abs(door.y-world.robot.y)===1):[];
  toolDoor.replaceChildren(...nearbyDoors.map(door=>new Option(`Door (${door.x}, ${door.y})`,door.id)));
  if(nearbyDoors.some(door=>door.id===selectedDoor))toolDoor.value=selectedDoor;
  el('tool-controls').hidden=!nearbyDoors.length;
  renderRelocation();
  el('empty-output').hidden=!!run?.events.length;el('empty-output').textContent=valid?'Press Start to begin.':'Reload the mission to continue.';el('export-run').hidden=!run;
  const list=el('timeline'),atEnd=list.scrollHeight-list.scrollTop-list.clientHeight<50;
  const openDetails=new Set(renderedRun===run?[...list.querySelectorAll('details[open]')].map(details=>details.dataset.detailKey):[]);
  renderedRun=run;
  list.replaceChildren(...(run?.events||[]).map(event=>{
    const item=document.createElement('li'),step=document.createElement('span'),action=document.createElement('code'),outcome=document.createElement('div'),detail=document.createElement('div');
    step.className='step';step.textContent=`Step ${event.sequence} · ${event.elapsedSeconds} simulated seconds · Robot (${event.pose.x}, ${event.pose.y})`;
    action.className='function-call';action.textContent=formatActionCall(event.call);
    outcome.className='function-outcome';outcome.dataset.status=event.response.status;outcome.textContent=`→ ${event.response.status} [${event.response.code}]`;
    detail.textContent=(event.worldChanges||[]).map(change=>`Obstacle ${change.objectId} to (${change.to.x}, ${change.to.y}): ${change.status}. `).join('')+event.response.message;item.append(step,action,outcome,detail);
    const details=document.createElement('details'),summary=document.createElement('summary'),data=document.createElement('pre');
    details.dataset.detailKey=`${event.sequence}-result`;details.open=openDetails.has(details.dataset.detailKey);
    summary.textContent='Result';data.textContent=JSON.stringify({data:event.response.data,pose:event.response.poseAfter,retryable:event.response.retryable,
      ...(event.worldChanges?.length?{worldChanges:event.worldChanges}:{})},null,2);
    details.append(summary,data);item.append(details);
    if(event.decision)item.append(routeDetails(event,openDetails.has(`${event.sequence}-route`)));
    return item;
  }));
  if(atEnd)list.scrollTop=list.scrollHeight;
}
function tick(){
  try{stepSimulation(run);if(run.phase!=='running'){stopTimer();el('player-status').textContent=run.events.at(-1).reason;}render();}
  catch(error){fail(error.message);}
}
async function pilotTick(){
  if(pilotRequest||!run||run.phase!=='running')return;
  const activeRun=run,sequence=run.sequence;
  if(run.autonomousSteps>=run.specification.simulationOptions.stepLimit){tick();return;}
  const request=new AbortController();pilotRequest=request;
  el('player-status').textContent='AI pilot is choosing the next action…';
  try{
    const input=simulationPilotTurn(run);
    const consultModel=input.candidates.length>1||(!run.returning&&run.autonomousSteps%8===0);
    let choice=0;
    if(consultModel){
      const response=await fetch(`/demo/agents/${encodeURIComponent(agentId)}/simulation-pilot`,{
        method:'POST',signal:request.signal,headers:{'Content-Type':'application/json','X-Prometheus-Access-Code':accessCode},
        body:JSON.stringify(input),
      });
      if(!response.ok)throw new Error(`AI pilot paused (${response.status}). Resume to retry.`);
      ({choice}=await response.json());
    }
    if(request.signal.aborted||run!==activeRun||run.phase!=='running'||run.sequence!==sequence)return;
    if(!Number.isSafeInteger(choice)||!input.candidates[choice])throw new Error('AI pilot returned an invalid action. Resume to retry.');
    const event=applyPilotChoice(run,input.candidates[choice],consultModel?'ai_simulation':'simulation_guidance');
    if(run.phase!=='running'){stopTimer();el('player-status').textContent=event.reason;}
    else el('player-status').textContent='';
    render();
  }catch(error){
    if(!request.signal.aborted){stopTimer();el('player-status').textContent=error.message;render();}
  }finally{if(pilotRequest===request)pilotRequest=null;}
}
function startTimer(){stopTimer();timer=setInterval(snapshot?.aiSimulation?pilotTick:tick,450);}
const changedMission='Mission changed in the setup tab. Reload the mission before starting again.';
el('start').onclick=async()=>{
  if(!valid||starting||run?.phase==='running')return;
  const generation=version;
  try{
    if(specification.simulationOnly){
      starting=true;el('start').disabled=true;
      const latest=await fetchReview();
      if(!valid||generation!==version)return;
      if(signature(latest)!==signature(snapshot)){fail(changedMission);return;}
    }
    run=startSimulation(initialRoom,specification);
    if(snapshot.aiSimulation)run.specification.controller='ai';
    act(run,'observe',null,'simulation_start');
    el('player-status').textContent=snapshot.aiSimulation?'AI pilot is preparing the first action…':'';
    startTimer();
  }catch(error){if(generation===version)fail(error.message);}
  finally{starting=false;render();}
};
el('pause').onclick=()=>{if(run?.phase!=='running')return;if(timer===null)startTimer();else {stopTimer();el('player-status').textContent='Simulation paused.';}render();};
el('stop').onclick=()=>{if(run?.phase!=='running')return;stopTimer();act(run,'stop',null,'operator_event');render();};
el('pick-up-tools').onclick=()=>{
  if(run?.phase!=='running'||run.inventory.doorTools)return;
  try{el('player-status').textContent=act(run,'pick_up',doorToolKitId,'operator_event').reason;render();}
  catch(error){fail(error.message);}
};
el('use-door-tools').onclick=()=>{
  if(run?.phase!=='running'||!el('tool-door').value)return;
  try{el('player-status').textContent=act(run,'use_door_tools',el('tool-door').value,'operator_event').reason;render();}
  catch(error){fail(error.message);}
};
el('relocation-object').onchange=renderRelocation;
el('relocate-obstacle').onclick=()=>{
  if(run?.phase!=='running'||timer!==null||!el('relocation-destination').value)return;
  const [x,y]=el('relocation-destination').value.split(',').map(Number);
  try{
    const event=act(run,'relocate_obstacle',el('relocation-object').value,'operator_event',{destination:{x,y}});
    el('player-status').textContent=event.reason;
    render();
  }catch(error){fail(error.message);}
};
el('reload-mission').onclick=()=>void load();
el('player-access-form').onsubmit=event=>{
  event.preventDefault();accessCode=el('player-code').value.trim();
  try{sessionStorage.setItem(accessKey,accessCode);}catch{/* Keep the code in memory for this tab. */}
  void load();
};
el('export-run').onclick=()=>{
  const payload=runDocument(run,{paused:timer===null}),url=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)+'\n'],{type:'application/json'}));
  const link=document.createElement('a');link.href=url;link.download='prometheus-room-run.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
};
const poll=setInterval(async()=>{
  if(!valid||checking)return;checking=true;const generation=version;
  try{const latest=await fetchReview();if(generation===version&&signature(latest)!==signature(snapshot))fail(changedMission);}
  catch(error){if(generation===version)fail(error.message);}finally{checking=false;}
},3000);
window.addEventListener('pagehide',()=>{version++;stopTimer();clearInterval(poll);});
void load();
