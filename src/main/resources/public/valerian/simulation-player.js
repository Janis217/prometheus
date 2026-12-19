import {renderThinking,showThinking,saveThinking} from './thinking-panel.js?v=nearby-17';
import {roomIcon,drawRoomIcon,drawWalls,drawWindows} from './room-icons.js?v=nearby-17';
import {renderRobotMap,mapLegend} from './robot-map.js?v=nearby-17';
import {inside,robotMapSnapshot,startSimulation,act,stepSimulation,relocationDestinations,simulationPilotTurn,applyPilotChoice,announcePlan} from './room-simulation.js?v=nearby-17';
import {floorAt,windowsAt,candidateAt,isRelocatableObstacle} from './room-world.js?v=nearby-17';
import {parseScenario,runDocument} from './room-artifacts.js?v=nearby-17';
import {taskSpecification} from './task-specification.js?v=nearby-17';
import {pilotThought,plannerThought,beforeStep} from './robot-thinking.js?v=nearby-17';
import {targetNames,nearbyDescription,nearbyLabel,findingParameters,directionNames,formatActionCall,formatWorldChanges} from './simulation-actions.js?v=nearby-17';

const el=id=>document.getElementById(id),accessKey='prometheus.valerian.accessCode';
const agentId=new URL(location.href).searchParams.get('mission');
let accessCode='',snapshot=null,initialRoom=null,specification=null,run=null,timer=null,checking=false,valid=false,version=0;
try{accessCode=sessionStorage.getItem(accessKey)||'';}catch{/* The player can ask for the code when browser storage is unavailable. */}
let starting=false;
let pilotRequest=null;
let renderedRun=null;
// The next step is worked out right after the previous one, so the map can show it before the robot moves.
let plan=null,thoughts=[],startedAt=null;
function updateThinking(){
  if(!run||!startedAt)return;
  const finished=run.phase!=='running',current=plan?.sequence===run.sequence&&!finished?plan.thought:null;
  const state={startedAt,title:snapshot?.savedMission?.name??'',phase:el('player-phase').textContent,finished,
    summary:finished?run.events.at(-1)?.reason??'':'',current,thoughts,
    ...(!el('surroundings').hidden&&run.findings.length?{surroundings:el('surroundings').innerText}:{})};
  renderThinking(state);
  if(finished)saveThinking(agentId,state);
}
function remember(event,thought){
  // Kept with the step, so the exported run report has it too.
  const {map,...words}=thought;
  event.thinking=words;thoughts.push({...thought,step:event.sequence,seconds:event.elapsedSeconds,result:event.reason});
}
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
  const generation=++version;stopTimer();valid=false;run=null;el('robot-map').replaceChildren();el('player').hidden=true;el('thinking-panel').hidden=true;el('reload-mission').hidden=true;
  el('player-status').textContent='Loading saved mission…';
  if(!agentId){fail('Open a saved mission and click Run simulation first.');return;}
  if(!accessCode){el('player-access').hidden=false;el('player-status').textContent='Enter your access code to load this mission.';return;}
  try{
    const review=await fetchReview();if(generation!==version)return;
    const {room,spec}=validate(review);snapshot=review;initialRoom=room;specification=spec;valid=true;
    el('player-access').hidden=true;el('player').hidden=false;el('player-title').textContent=review.savedMission.name;
    el('player-room').textContent=`${review.savedMission.room.name} · revision ${review.savedMission.room.revision}${spec.intent&&(spec.intent.target!=='printed_fire_indicator'||spec.intent.additionalTargets?.length)?' · Find '+targetNames(spec.intent):''}${review.aiSimulation?' · AI pilot':''}${review.savedMission.intent?.instructions?` · ${review.savedMission.intent.instructions}`:''}`;
    el('player-status').textContent='';
    showThinking(agentId);el('thinking-panel').hidden=false;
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
  const labels={return:'Return to entry',evidence:'Reach the observed target',explore:'Explore more of the room',tools:'Approach a lock with tools',approach_obstacle:'Return to a mapped obstacle',relocate:'Relocate an obstacle',
    look:'Look from another position before moving anything',clear_path:'Clear a path'};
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
  if(selected?.clearing){
    const {purpose,total,remaining,moves}=selected.clearing;
    const goals={evidence:'reach the target the robot has seen',explore:'see the area behind the furniture',lock:'reach a locked door',return:'get back to the entry',probe:'try a space the robot cannot see'};
    const plan=document.createElement('p');
    plan.textContent=`Plan to ${goals[purpose]}: ${total} furniture ${total===1?'move':'moves'}, ${remaining} left. `
      +moves.map(({type,from,to,done},index)=>`${index+1}. ${type} (${from.x}, ${from.y}) → (${to.x}, ${to.y})${done?' ✓':''}`).join(' · ');
    details.append(plan);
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
function renderSurroundings(){
  const intent=specification?.intent,panel=el('surroundings'),list=el('nearby-findings');
  panel.hidden=!valid||!intent?.nearbyRadius;
  list.replaceChildren();
  if(panel.hidden)return;
  el('nearby-description').textContent=nearbyDescription(intent)
    +' Distances use a straight line to each mapped tile. Windows use the tile beside the wall. Objects are shown as last seen.';
  if(!run?.findings.length){
    list.textContent='No findings recorded yet.';
    return;
  }
  const at=p=>`(${p.x}, ${p.y})`+(p.side?` on the ${p.side} wall`:'');
  for(const finding of findingParameters(run)){
    const {nearby}=finding,section=document.createElement('article');
    const add=(tag,text)=>{const node=document.createElement(tag);node.textContent=text;section.append(node);};
    add('h3',`${nearbyLabel(finding.type)} at ${at(finding.position)}`);
    add('p',`${nearby.observedCells} of ${nearby.totalCells} tiles observed.`+(nearby.complete?'':' Coverage is incomplete.'));
    for(const check of nearby.checks){
      const answer=check.status==='unknown'?'Unknown. Some tiles are unseen.':check.status==='no'?'No.':
        `Yes. ${check.observedCount} seen, nearest ${check.nearestDistance} ${check.nearestDistance===1?'tile':'tiles'} away.`;
      add('strong',`Nearby ${nearbyLabel(check.type)}? ${answer}`);
    }
    if(!nearby.objects.length)add('p',nearby.complete?'No other objects nearby.':'No other objects seen so far.');
    else{
      const items=document.createElement('ul');
      for(const object of nearby.objects){
        const li=document.createElement('li');
        li.textContent=`${nearbyLabel(object.type)}${object.state?' ('+object.state+')':''} at ${at(object.position)} · `
          +(object.distance?`${object.distance} ${object.distance===1?'tile':'tiles'} ${object.direction}`:'same tile');
        items.append(li);
      }
      section.append(items);
    }
    list.append(section);
  }
}
function render(){
  renderSurroundings();
  const world=run?.room||initialRoom;
  renderRobotMap(el('robot-map'),valid?robotMapSnapshot(run):null);
  if(world){
    const visible=run?new Set(run.events.at(-1)?.perceptionAfter.visible):null;el('scene').style.gridTemplateColumns=`repeat(${world.width},minmax(0,1fr))`;el('scene').replaceChildren();
    for(let y=0;y<world.height;y++)for(let x=0;x<world.width;x++){
      const cell=document.createElement('span'),object=floorAt(world,x,y),robot=world.robot.x===x&&world.robot.y===y;
      const candidate=!run&&candidateAt(world,x,y);
      cell.className=`cell${visible?.has(`${x},${y}`)?' seen':run?.known.includes(`${x},${y}`)?' remembered':''}${robot?' robot':''}`;cell.dataset.x=x;cell.dataset.y=y;
      cell.style.visibility=inside(world,x,y)?'visible':'hidden';
      drawWalls(cell,world,x,y);
      drawRoomIcon(cell,roomIcon(object,candidate),robot?world.robot.heading:null);
      const doorState=object?.type!=='door'?'':object.randomizeOnStart?', random at run start'
        :`, ${object.locked?'locked':'unlocked'}, ${object.open?'open':'closed'}`;
      const swing=object?.opensToward?`, opens toward ${object.opensToward}`:'';
      const randomTile=object?.type==='random_obstacle'?`Random obstacle tile, possible outcomes ${object.outcomes.join(', ')}`:null;
      const damage=run?.damage.objects[object?.id]?', damaged':'';
      cell.title=`(${x}, ${y}) ${robot?'Robot facing '+directionNames[world.robot.heading]+(object?.type==='door'?' on door':''):candidate?candidate.type.replaceAll('_',' ')+' candidate':randomTile??(object?.type?.replaceAll('_',' ')||'Empty')}${doorState}${swing}${damage}${run?`, ${visible.has(`${x},${y}`)?'visible':run.known.includes(`${x},${y}`)?'mapped earlier':'overview only'}`:''}`;
      cell.title+=drawWindows(cell,windowsAt(world,x,y).map(o=>o.side));
      cell.setAttribute('role','img');cell.setAttribute('aria-label',cell.title);
      el('scene').append(cell);
    }
    el('pose').textContent=run?`Robot (${world.robot.x}, ${world.robot.y}) · ${run.currentAction==='turn'?run.events.at(-1).reason:run.currentAction.replaceAll('_',' ')} · Door tools: ${run.inventory.doorTools?'carried':'at start'}${run.damage.robot?` · Robot damage: ${run.damage.robot}`:''}`
      :world.objects.some(object=>object.candidatePositions)?'Saved starting layout. Question marks show possible starting positions.':'Saved starting layout';
    if(world.smoke)el('pose').textContent+=' · Smoke: visibility limited to one tile';
    else if(world.sightRange)el('pose').textContent+=` · Sight range ${world.sightRange} m`;
    if(!run&&world.smokeAfter)el('pose').textContent+=` · Smoke after action ${world.smokeAfter}`;
  }
  el('next-step').textContent=run?.phase==='running'&&plan?.sequence===run.sequence?plan.thought.next?`Next: ${plan.thought.next}. ${plan.thought.goal}`:'The AI is choosing the next direction…':'';
  const active=run?.phase==='running';
  const phases={running:timer===null?'Paused':run?.returning?'Returning to entry':'Running',completed:'Completed',partial:'Partial results',blocked:'Blocked',failed:'Failed',not_found:'No finding',stopped:'Stopped',invalidated:'Mission changed'};
  el('player-phase').textContent=run?phases[run.phase]||run.phase:valid?'Ready':'Unavailable';
  el('start').disabled=!valid||active||starting;el('start').textContent=run&&!active?'Start again':'Start';el('pause').disabled=!active;el('pause').textContent=active&&timer===null?'Resume':'Pause';el('stop').disabled=!active;
  const useTools=active&&run.specification.simulationOptions.doors==='open_unlocked'&&run.specification.intent?.hardConstraints?.skipLockedDoors!==true;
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
    detail.textContent=formatWorldChanges(event)+event.response.message;item.append(step,action,outcome,detail);
    const details=document.createElement('details'),summary=document.createElement('summary'),data=document.createElement('pre');
    details.dataset.detailKey=`${event.sequence}-result`;details.open=openDetails.has(details.dataset.detailKey);
    summary.textContent='Result';data.textContent=JSON.stringify({data:event.response.data,pose:event.response.poseAfter,retryable:event.response.retryable,
      ...(event.worldChanges?.length?{worldChanges:event.worldChanges}:{})},null,2);
    details.append(summary,data);item.append(details);
    if(event.decision)item.append(routeDetails(event,openDetails.has(`${event.sequence}-route`)));
    return item;
  }));
  if(atEnd)list.scrollTop=list.scrollHeight;
  updateThinking();
}
function tick(){
  try{const before=beforeStep(run),event=stepSimulation(run);remember(event,plannerThought(run,before,event));if(run.phase!=='running'){stopTimer();el('player-status').textContent=run.events.at(-1).reason;}render();}
  catch(error){fail(error.message);}
}
// Work out the next step and announce it. The AI is only asked when there is a real choice.
async function think(){
  if(pilotRequest||!run||run.phase!=='running'||plan?.sequence===run.sequence&&plan.ready)return;
  const activeRun=run,sequence=run.sequence;
  if(run.autonomousSteps>=run.specification.simulationOptions.stepLimit){plan=null;return;}
  const request=new AbortController();pilotRequest=request;
  try{
    const input=simulationPilotTurn(run),asked=input.candidates.length>1;
    let choice=0,reason=null;
    if(asked){
      announcePlan(run,null);
      plan={sequence,ready:false,thought:{...pilotThought(run,input,null),step:sequence+1}};
      el('player-status').textContent='AI pilot is choosing the next action…';
      render();
      const response=await fetch(`/demo/agents/${encodeURIComponent(agentId)}/simulation-pilot`,{
        method:'POST',signal:request.signal,headers:{'Content-Type':'application/json','X-Prometheus-Access-Code':accessCode},
        body:JSON.stringify(input),
      });
      if(!response.ok)throw new Error(`AI pilot paused (${response.status}). Resume to retry.`);
      ({choice,reason=null}=await response.json());
      if(request.signal.aborted||run!==activeRun||run.phase!=='running'||run.sequence!==sequence)return;
      el('player-status').textContent='';
    }
    if(!Number.isSafeInteger(choice)||!input.candidates[choice])throw new Error('AI pilot returned an invalid action. Resume to retry.');
    announcePlan(run,input.candidates[choice]);
    plan={sequence,ready:true,action:input.candidates[choice],trigger:asked?'ai_simulation':'simulation_guidance',
      thought:{...pilotThought(run,input,choice,{asked,reason}),step:sequence+1}};
    render();
  }catch(error){
    if(!request.signal.aborted){plan=null;stopTimer();el('player-status').textContent=error.message;render();}
  }finally{if(pilotRequest===request)pilotRequest=null;}
}
function pilotTick(){
  if(!run||run.phase!=='running')return;
  if(run.autonomousSteps>=run.specification.simulationOptions.stepLimit){tick();return;}
  // A manual command in between makes the announced step outdated.
  if(plan?.sequence!==run.sequence||!plan.ready){void think();return;}
  const {action,trigger,thought}=plan;
  try{
    const event=applyPilotChoice(run,action,trigger);remember(event,thought);
    if(run.phase!=='running'){stopTimer();el('player-status').textContent=event.reason;render();return;}
  }catch(error){plan=null;stopTimer();el('player-status').textContent=error.message;render();return;}
  render();void think();
}
function startTimer(){stopTimer();timer=setInterval(snapshot?.aiSimulation?pilotTick:tick,450);if(snapshot?.aiSimulation)void think();}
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
    plan=null;thoughts=[];startedAt=Date.now();
    if(snapshot.aiSimulation)run.specification.controller='ai';
    act(run,'observe',null,'simulation_start');
    el('player-status').textContent='';
    startTimer();
  }catch(error){if(generation===version)fail(error.message);}
  finally{starting=false;render();}
};
el('pause').onclick=()=>{if(run?.phase!=='running')return;if(timer===null)startTimer();else {stopTimer();el('player-status').textContent='Simulation paused.';}render();};
el('stop').onclick=()=>{if(run?.phase!=='running')return;stopTimer();act(run,'stop',null,'operator_event');render();};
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
