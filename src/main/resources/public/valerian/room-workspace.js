import {roomIcon,drawRoomIcon,drawWalls,drawWindows,doorLegend} from './room-icons.js?v=nearby-20';
import {renderRobotMap,mapLegend} from './robot-map.js?v=nearby-20';
import {createRoom,inside,place,robotMapSnapshot,startSimulation,act,stepSimulation} from './room-simulation.js?v=nearby-20';
import {variableTypes,directionNames,candidateAt,obstacleMoves,randomObstacleOutcomes,floorAt,windowsAt,wallSides,removeObject} from './room-world.js?v=nearby-20';
import {taskSpecification} from './task-specification.js?v=nearby-20';
import {scenarioDocument,parseScenario,saveRoom,loadRoom,runDocument,scenarioLimit,validatedRoom} from './room-artifacts.js?v=nearby-20';
import {formatActionEvent} from './simulation-actions.js?v=nearby-20';

const names={robot:'Robot start',door:'Door',window:'Window',extinguisher:'Fire extinguisher',first_aid_kit:'First aid kit',alarm:'Fire alarm',exit_sign:'Exit sign',debris:'Debris',fire_picture:'Fire picture',picture:'Non-fire picture',chair:'Chair',table:'Table',bin:'Bin',cabinet:'Cabinet',wall:'Interior wall',random_obstacle:'Random obstacle tile',erase:'Remove object'};
export function mountRoomWorkspace(root,getMission,{getScope=()=>({}),getSavedMission=()=>null,configureTask=null,builderOnly=false}={}) {
  let room=createRoom(), run=null, generated=false, timer=null, importing=false, importVersion=0;
  let binding=null, bindingError='';
  root.innerHTML=`<hr><h3 class="h6">Room simulation builder</h3>
    <p class="small">Each square is one metre. Select Window to build on the perimeter or along an interior wall.</p>
    <div class="d-flex flex-wrap gap-2 align-items-end">
      <label>Room shape<select class="form-select" data-room="shape"><option value="square">Square</option><option value="rectangle">Rectangle</option><option value="l_shaped">L-shaped</option><option value="custom">Custom rectangle</option></select></label>
      <label hidden>Width (m)<input class="form-control" type="number" min="3" max="12" data-room="width"></label>
      <label hidden>Height (m)<input class="form-control" type="number" min="3" max="12" data-room="height"></label>
      <label>Place item<select class="form-select" data-room="tool">${Object.entries(names).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label>
      <label hidden>Door state<select class="form-select" data-room="door-state"><option value="closed">Closed, unlocked</option><option value="open">Open</option><option value="locked">Locked</option><option value="random">Random at run start</option></select></label>
      <label hidden>Door opens toward<select class="form-select" data-room="door-swing"><option value="">Unspecified</option>${directionNames.map(direction=>`<option value="${direction}">${direction[0].toUpperCase()+direction.slice(1)}</option>`).join('')}</select></label>
      <label hidden><input type="checkbox" data-room="door-tools"> Tools can open this lock</label>
      <label><input type="checkbox" data-room="smoke"> Smoke from start (one tile ahead)</label>
      <label>Smoke after action<input class="form-control" type="number" min="1" max="512" step="1" placeholder="Never" data-room="smoke-after" aria-describedby="smoke-help"></label>
      <label>Clear-air sight (m)<input class="form-control" type="number" min="1" max="16" placeholder="Unlimited" data-room="sight-range"></label>
      <label>Starting direction<select class="form-select" data-room="heading"><option value="0">North</option><option value="1" selected>East</option><option value="2">South</option><option value="3">West</option></select></label>
    </div>
    <p id="smoke-help" data-room="smoke-help" class="small mt-2">Leave blank for clear visibility or enter 1–512. The initial observation is action 1. Smoke then limits sight to one tile for the rest of the run.</p>
    <fieldset data-room="obstacle-outcomes" hidden>
      <legend class="h6">Random tile outcomes</legend>
      ${randomObstacleOutcomes.map(type=>`<label class="me-2"><input type="checkbox" data-obstacle-outcome="${type}" checked> ${names[type]??'Empty'}</label>`).join('')}
      <p class="small">Choose at least two outcomes, then place the tile. To change a saved tile, remove it and place it again.</p>
    </fieldset>
    <p class="small mt-2" data-room="builder-help">Choose an item, then a highlighted valid slot. Shape changes clear the room. Interior walls, tall cabinets and closed doors block sight and movement. Furniture, debris, extinguishers and first aid kits occupy floor space. Alarm and exit signs are flat markers.</p>
    <details data-room="fire-candidates" class="my-2">
      <summary>Random starting positions</summary>
      <p class="small">Place a picture, safety item or debris, then add possible positions by their grid coordinates. Each run picks one reserved square, including the original.</p>
      <fieldset data-room="candidate-controls">
        <label>Object<select class="form-select" data-room="candidate-picture"></select></label>
        <label>Candidate x<input class="form-control" type="number" min="0" step="1" data-room="candidate-x"></label>
        <label>Candidate y<input class="form-control" type="number" min="0" step="1" data-room="candidate-y"></label>
        <button type="button" class="btn btn-outline-ink btn-sm" data-room="candidate-add">Add candidate</button>
        <ul data-room="candidate-list" class="small mt-2"></ul>
      </fieldset>
    </details>
    <details data-room="obstacles" class="my-2"><summary>Scheduled obstacle moves</summary>
      <p class="small">Move furniture immediately before a numbered robot action. Each run repeats this schedule. Occupied destinations leave the furniture in place. At most 32 moves.</p>
      <div data-room="obstacle-editor" class="d-flex flex-wrap gap-2 align-items-end">
        <label>Obstacle<select class="form-select" data-room="obstacle-object"></select></label>
        <label>Before action<input class="form-control" type="number" min="1" max="512" value="1" data-room="obstacle-action"></label>
        <label>Destination x<input class="form-control" type="number" min="0" value="1" data-room="obstacle-x"></label>
        <label>Destination y<input class="form-control" type="number" min="0" value="0" data-room="obstacle-y"></label>
        <button type="button" class="btn btn-outline-ink btn-sm" data-room="obstacle-add">Add move</button>
      </div><ol data-room="obstacle-list" class="small mt-2"></ol>
    </details>
    <div class="d-flex flex-wrap gap-2 my-2">
      <button type="button" class="btn btn-outline-ink btn-sm" data-room="save">Save room in browser</button>
      <button type="button" class="btn btn-outline-ink btn-sm" data-room="load">Load saved room</button>
      <button type="button" class="btn btn-outline-ink btn-sm" data-room="export">Export room JSON</button>
      <label class="btn btn-outline-ink btn-sm mb-0">Import room JSON<input type="file" accept=".json,application/json" class="d-block small" data-room="import" aria-label="Import room JSON"></label>
      <button type="button" class="btn btn-outline-ink btn-sm" data-room="report">Export run report</button>
    </div>
    <p class="small">${builderOnly?'Save named rooms using the controls above. Import and export transfer a layout between browsers or server addresses.':'Saved rooms belong to the connected mission instance in this browser. Room files contain the layout only; your current task remains unchanged. Export a run report before returning to the builder to keep its timeline.'}</p>
    <link rel="stylesheet" href="${new URL('./robot-map.css?v=nearby-20',import.meta.url)}">
    <div class="robot-map-key" data-room="door-key">${doorLegend}</div>
    <div data-room="maps" class="my-2">
      <div><h3 data-room="overview-title" hidden>Operator overview</h3>
        <div data-room="grid" style="display:grid;gap:3px;max-width:32rem" aria-label="Room overview"></div>
      </div>
      <div data-room="memory" hidden><h3>Robot map</h3><div data-room="robot-map"></div></div>
    </div>
    <div data-room="map-key" hidden>${mapLegend}</div>
    <p data-room="pose" class="small"></p>
    <section data-room="execution" ${builderOnly?'hidden':''}>
    <div class="d-flex flex-wrap gap-2 my-2"><button type="button" class="btn btn-outline-ink btn-sm" data-room="generate">Generate room</button>
      <button type="button" class="btn btn-primary btn-sm" data-room="start" aria-describedby="room-start-readiness">Start autonomous simulation</button>
      <button type="button" class="btn btn-outline-ink btn-sm" data-room="pause">Pause</button>
      <button type="button" class="btn btn-outline-ink btn-sm" data-room="edit">Return to builder</button>
      <button type="button" class="btn btn-outline-ink btn-sm" data-room="step">Next autonomous step</button></div>
    <p id="room-start-readiness" data-room="readiness" class="small" aria-live="polite"></p>
    <button type="button" class="btn btn-outline-ink btn-sm mb-2" data-room="configure">Create or review task</button>
    <label class="d-block">Perceived target<select class="form-select" data-room="target"></select></label>
    <label>Door opening method<select class="form-select" data-room="door-method"><option value="">Automatic</option><option value="push">Push</option><option value="pull">Pull</option></select></label>
    <div class="d-flex flex-wrap gap-2 my-2">${['observe','move','turn_left','turn','open_door','use_door_tools','take_photo','fetch','report_findings','stop'].map(action=>`<button type="button" class="btn btn-outline-ink btn-sm" data-room-action="${action}">${action==='turn'?'Turn right':action==='turn_left'?'Turn left':action}</button>`).join('')}</div>
    <p class="small">Starting runs the saved search and evidence instructions automatically. The robot fetches door tools from the entry if needed. Pause to use manual controls.</p>
    <details><summary>Bound simulation task JSON</summary><pre data-room="specification" style="white-space:pre-wrap;max-height:18rem;overflow:auto"></pre></details>
    <ol data-room="timeline" style="max-height:18rem;overflow:auto" aria-label="Simulation text timeline"></ol>
    </section><p role="status" data-room="status"></p>`;
  const el=name=>root.querySelector(`[data-room="${name}"]`);
  if(builderOnly)for(const name of ['save','load','report'])el(name).hidden=true;
  function message(text){el('status').textContent=text;}
  function active(){return run?.phase==='running';}
  function taskIssue(){
    const mission=getMission(),saved=getSavedMission();
    if(!mission)return 'Create task or Load R-204 demo above, review the answers and save the task before starting.';
    try{
      const spec=taskSpecification(mission,{savedRoom:saved?.room,options:saved?.simulationOptions,intent:saved?.intent});
      if(spec.specificationStatus==='unsupported')return 'Choose printed fire-indicator inspection on flat indoor terrain in Create task, or Load R-204 demo and save it.';
      if(spec.specificationStatus==='blocked')return 'Task blocked by its safety assessment. Review and resolve the task hazards before starting.';
      if(spec.specificationStatus!=='reviewable')return `Complete and save the task in Create task before starting. Missing: ${spec.missingInformation.map(value=>value.replaceAll('_',' ')).join(', ')}.`;
      return '';
    }catch(error){return `Review the saved mission room and instructions: ${error.message}`;}
  }
  function startIssue(){
    if(importing)return 'Wait for the room import to finish.';
    if(bindingError)return bindingError;
    const issue=taskIssue();if(issue)return issue;
    if(active())return 'Simulation running. Use Pause or Stop to control this run.';
    if(run&&!getSavedMission())return 'This run has finished. Export its report, then Return to builder to start again.';
    if(!generated)return 'Click Generate room after placing or changing room objects, smoke or the starting direction.';
    return '';
  }
  function stopTimer(){if(timer!==null){clearInterval(timer);timer=null;}}
  function startTimer(){
    stopTimer();
    timer=setInterval(()=>attempt(()=>{
      if(!ensureRevision()||!active()){stopTimer();return;}
      stepSimulation(run);
      if(!active()){stopTimer();message(run.events.at(-1).reason);}
    }),450);
  }
  function ensureRevision(){
    if (run && getMission()?.revision!==run.missionRevision) {
      stopTimer();run.phase='invalidated';message('Task revision changed. Return to the builder and review the new specification.');
      return false;
    }
    return true;
  }
  function syncSavedRoom(){
    const saved=getSavedMission();
    const mission=getMission();
    const next=saved?JSON.stringify([getScope().agentId,mission?.revision,mission?.approvalState==='blocked',mission?.missingInformation,saved]):null;
    if(next===binding)return;
    stopTimer();run=null;generated=false;binding=next;bindingError='';
    if(!saved)return;
    try{
      if(saved.configuredRevision!==getMission()?.revision)throw new Error('Task changed since saving. Review and save this mission again before Run.');
      room=parseScenario(saved.room.configuration);generated=true;
      const spec=taskSpecification(getMission(),{savedRoom:saved.room,options:saved.simulationOptions,intent:saved.intent});
      if(spec.specificationStatus!=='reviewable')throw new Error('Complete and review a supported task before Run.');
      message('Saved room restored. Run starts a fresh autonomous simulation from this layout.');
    }catch(error){generated=false;bindingError=`Unable to run saved mission: ${error.message}`;message(bindingError);}
  }
  function validSlot(type,x,y){
    if (run || importing || !inside(room,x,y)) return false;
    if (type==='erase') return !!floorAt(room,x,y);
    if (type==='window') return false;
    return !floorAt(room,x,y)
      && !candidateAt(room,x,y)
      && (type==='robot'||room.robot.x!==x||room.robot.y!==y)
      && (type!=='wall'||!windowsAt(room,x,y).length);
  }
  function appendSlot(cell,x,y,tool,windows){
    const wrapper=document.createElement('div');
    wrapper.style.cssText='position:relative;min-width:0';
    cell.style.width='100%';
    wrapper.append(cell);el('grid').append(wrapper);
    if(!['window','erase'].includes(tool)||run||importing||getSavedMission())return;
    for(const side of wallSides(room,x,y)){
      const pane=windows.find(o=>o.side===side);
      if(!pane&&tool==='erase')continue;
      const button=document.createElement('button');
      button.type='button';button.dataset.edge=side;
      button.title=`${pane?'Remove':'Add'} window on ${side} wall at (${x}, ${y})`;
      button.setAttribute('aria-label',button.title);
      button.className='wall-control';
      if(pane)button.classList.add('glazed');
      button.onclick=()=>attempt(()=>{
        if(pane)removeObject(room,pane);
        else place(room,'window',x,y,{side});
        generated=false;message(`Window ${pane?'removed from':'added to'} the ${side} wall at (${x}, ${y}).`);
      });
      wrapper.append(button);
    }
  }
  function render(){
    const saved=getSavedMission();
    root.querySelector('h3').textContent=saved?'Saved mission simulation':'Room simulation builder';
    for(const name of ['width','height']){
      el(name).value=room[name];
      el(name).parentElement.hidden=!!saved||room.shape!=='custom';
    }
    el('sight-range').value=room.sightRange??'';
    for(const name of ['shape','tool','smoke','heading','sight-range'])el(name).parentElement.hidden=!!saved;
    el('smoke-after').parentElement.hidden=el('smoke-help').hidden=!!saved||room.smoke;
    el('smoke-after').disabled=!!run||importing||room.smoke;
    el('smoke-after').value=room.smokeAfter??'';
    const doorSelected=!saved && el('tool').value==='door';
    const doorState=el('door-state').value;
    el('door-state').parentElement.hidden=!doorSelected;
    el('door-swing').parentElement.hidden=!doorSelected;
    el('door-tools').parentElement.hidden=!doorSelected||doorState!=='locked';
    for(const name of ['save','load','export','generate'])el(name).hidden=!!saved||(builderOnly&&['save','load'].includes(name));
    el('import').parentElement.hidden=!!saved;
    el('builder-help').hidden=!!saved;
    el('grid').hidden=!!bindingError;
    el('pose').hidden=!!bindingError;
    el('start').textContent=saved?'Run saved mission':'Start autonomous simulation';
    el('edit').textContent=saved?'Reset to saved room':'Return to builder';
    const world=run?.room||room, visible=run?new Set(run.events.at(-1)?.perceptionAfter.visible):null, tool=el('tool').value;
    const map=robotMapSnapshot(run);
    el('door-key').hidden=!!map;
    el('maps').classList.toggle('map-pair',!!map);
    for(const name of ['memory','overview-title','map-key'])el(name).hidden=!map;
    if(map)renderRobotMap(el('robot-map'),map);
    else el('robot-map').replaceChildren();
    el('obstacle-outcomes').hidden=!!saved||tool!=='random_obstacle';
    el('obstacle-outcomes').disabled=!!run||importing;
    el('fire-candidates').hidden=!!saved||!!run;
    el('candidate-controls').disabled=importing;
    const picturePicker=el('candidate-picture'), selectedPicture=picturePicker.value;
    picturePicker.replaceChildren(new Option('Choose an object',''));
    for(const picture of room.objects.filter(object=>variableTypes.includes(object.type)))
      picturePicker.add(new Option(`${names[picture.type]} (${picture.x}, ${picture.y})`,picture.id));
    const picture=room.objects.find(object=>object.id===selectedPicture&&variableTypes.includes(object.type));
    picturePicker.value=picture?.id??'';
    el('candidate-add').disabled=!picture;
    el('candidate-list').replaceChildren(...(picture?.candidatePositions||[]).map(position=>{
      const item=document.createElement('li');
      item.textContent=`(${position.x}, ${position.y})`;
      if(position.x===picture.x&&position.y===picture.y)item.append(' · original');
      else{
        const remove=document.createElement('button');
        remove.type='button';
        remove.textContent='Remove candidate';
        remove.onclick=()=>attempt(()=>{
          const remaining=picture.candidatePositions.filter(candidate=>candidate!==position);
          if(remaining.length===1)delete picture.candidatePositions;
          else picture.candidatePositions=remaining;
          room.revision++;generated=false;message('Candidate removed. Save the room to keep this layout.');
        });
        item.append(' ',remove);
      }
      return item;
    }));
    el('obstacle-editor').hidden=!!saved||!!run;
    // Bootstrap display utilities override the native hidden attribute.
    el('obstacle-editor').classList.toggle('d-flex',!saved&&!run);
    const selectedObstacle=el('obstacle-object').value;
    el('obstacle-object').replaceChildren(new Option('Choose furniture',''));
    for(const object of room.objects.filter(item=>['chair','table'].includes(item.type)))
      el('obstacle-object').add(new Option(`${names[object.type]} ${object.id} (${object.x}, ${object.y})`,object.id));
    el('obstacle-object').value=selectedObstacle;
    el('obstacle-list').replaceChildren(...(world.obstacleMoves||[]).map((move,index)=>{
      const item=document.createElement('li');
      item.textContent=`Before action ${move.action}: ${move.objectId} to (${move.x}, ${move.y}). `;
      if(!saved&&!run){const remove=document.createElement('button');remove.type='button';remove.className='btn btn-outline-ink btn-sm';
        remove.textContent='Remove move';remove.disabled=importing;
        remove.onclick=()=>attempt(()=>{room.obstacleMoves.splice(index,1);room.revision++;generated=false;message('Obstacle move removed. Save the room to keep changes.');});item.append(remove);}
      return item;
    }));
    el('grid').style.gridTemplateColumns=`repeat(${world.width},minmax(0,1fr))`;
    el('grid').replaceChildren();
    for(let y=0;y<world.height;y++)for(let x=0;x<world.width;x++){
      const cell=document.createElement('button');cell.type='button';
      cell.dataset.x=x;cell.dataset.y=y;
      cell.style.cssText='position:relative;display:grid;place-items:center;padding:0;opacity:1;aspect-ratio:1;min-width:0;border:1px solid #888;border-radius:4px;font-weight:bold';
      const exists=inside(world,x,y), object=floorAt(world,x,y), robot=world.robot.x===x&&world.robot.y===y;
      const seen=visible?.has(`${x},${y}`), valid=!saved&&validSlot(tool,x,y);
      const candidate=!run&&!object&&candidateAt(world,x,y);
      cell.style.visibility=exists?'visible':'hidden';
      cell.style.background=run?(seen?'#d4edda':run.known.includes(`${x},${y}`)?'#dbeafe':'#e3e3e3'):(valid?'#dbeafe':'#eee');
      cell.style.color='#17202a';
      drawWalls(cell,world,x,y);
      drawRoomIcon(cell,roomIcon(object,candidate||object?.candidatePositions),robot?world.robot.heading:null);
      const windows=windowsAt(world,x,y);
      const glazing=drawWindows(cell,windows.map(o=>o.side));
      let detail=object?names[object.type]:candidate?`${names[candidate.type]} candidate for (${candidate.x}, ${candidate.y})`:'empty';
      if(object?.type==='random_obstacle')detail+=`, possible outcomes ${object.outcomes.join(', ')}`;
      if(object?.randomizeOnStart)detail+=', random at run start';
      else if(object?.type==='door'){
        detail+=`, ${object.locked?'locked':'unlocked'}, ${object.open?'open':'closed'}`;
        if(!run&&object.locked&&!object.open&&Object.hasOwn(object,'toolsCanOpen'))
          detail+=object.toolsCanOpen?', tools can open':', tools cannot open';
      }
      if(object?.opensToward)detail+=`, opens toward ${object.opensToward}`;
      cell.setAttribute('aria-label',`Slot ${x}, ${y}: ${robot?'robot facing '+directionNames[world.robot.heading]+', ':''}${detail}${glazing}${run?`, ${seen?'visible to robot':run.known.includes(`${x},${y}`)?'mapped earlier':'overview only'}`:''}`);
      cell.title=cell.getAttribute('aria-label');cell.disabled=!valid;
      cell.onclick=()=>attempt(()=>{
        if(tool==='erase')removeObject(room,object);
        else place(room,tool,x,y,{locked:doorState==='locked',open:doorState==='open',randomizeOnStart:doorState==='random',
          opensToward:el('door-swing').value||undefined,
          ...(tool==='random_obstacle'?{outcomes:[...el('obstacle-outcomes').querySelectorAll('input:checked')].map(input=>input.dataset.obstacleOutcome)}:{}),
          ...(doorState==='locked'?{toolsCanOpen:el('door-tools').checked}:{})});
        generated=false;message(builderOnly?'Room changed. Save to keep this layout.':'Room changed. Generate it before starting.');
      });appendSlot(cell,x,y,tool,windows);
    }
    el('pose').textContent=run?`Simulated robot: (${world.robot.x}, ${world.robot.y}), ${['north','east','south','west'][world.robot.heading]}. Action: ${run.currentAction}. Phase: ${run.phase}. Green shows the current camera view, blue shows previously mapped cells and grey shows the operator overview.`:saved?'Saved initial room and robot pose. Run starts from this layout.':tool==='window'?'Select a dashed wall segment to add a window. Select blue glass to remove it. The floor stays free.':tool==='erase'?'Select an object or a window to remove it. Removing an interior wall also removes its windows.':'Place the robot and room objects using the highlighted slots.';
    el('specification').textContent=run?JSON.stringify(run.specification,null,2):'No room snapshot bound yet.';
    const selected=el('target').value;el('target').replaceChildren(new Option('Choose a visible object',''));
    if(run)for(const o of world.objects.filter(o=>visible.has(`${o.x},${o.y}`)))el('target').add(new Option(`${names[o.type]}${o.side?' · '+o.side+' wall':''} (${o.x}, ${o.y})`,o.id));
    el('target').value=selected;
    root.querySelectorAll('[data-room-action]').forEach(button=>{button.disabled=!active()||(timer!==null&&button.dataset.roomAction!=='stop');});
    el('door-method').disabled=!active()||timer!==null;
    for(const name of ['shape','width','height','sight-range','tool','door-state','door-swing','door-tools','smoke','heading','generate','import'])el(name).disabled=!!run||importing;
    for(const name of ['obstacle-object','obstacle-action','obstacle-x','obstacle-y','obstacle-add'])el(name).disabled=!!run||importing;
    const hasScope=!!getScope().agentId;
    el('save').disabled=!!run||importing||!hasScope;el('load').disabled=!!run||importing||!hasScope;
    el('export').disabled=importing;el('report').disabled=!run;
    const issue=startIssue();
    el('readiness').textContent=issue||'Ready to start. The robot will execute the task autonomously in this room.';
    el('start').title=issue||'Start a fresh autonomous room simulation';
    el('start').disabled=!!issue;el('edit').disabled=!run;el('step').disabled=!active()||timer!==null;
    el('configure').hidden=!configureTask||!taskIssue()||!!run;
    el('pause').disabled=!active();el('pause').textContent=timer===null?'Resume':'Pause';
    el('timeline').replaceChildren(...(run?.events||[]).map(event=>{
      const item=document.createElement('li');item.textContent=`${event.sequence}. ${formatActionEvent(event)} Robot (${event.pose.x}, ${event.pose.y}).`;return item;
    }));
  }
  function attempt(operation){try{operation();}catch(error){stopTimer();message(error.message);}render();}
  el('candidate-picture').onchange=render;
  el('candidate-add').onclick=()=>attempt(()=>{
    const next=structuredClone(room);
    const picture=next.objects.find(object=>object.id===el('candidate-picture').value);
    const position={x:el('candidate-x').valueAsNumber,y:el('candidate-y').valueAsNumber};
    picture.candidatePositions=[...(picture.candidatePositions||[{x:picture.x,y:picture.y}]),position];
    next.revision++;
    room=validatedRoom(next);generated=false;message('Candidate added. Save the room to keep this layout.');
  });
  el('obstacle-add').onclick=()=>attempt(()=>{
    const candidate={objectId:el('obstacle-object').value,action:el('obstacle-action').valueAsNumber,
      x:el('obstacle-x').valueAsNumber,y:el('obstacle-y').valueAsNumber};
    room.obstacleMoves=obstacleMoves(room,[...(room.obstacleMoves||[]),candidate]);
    room.revision++;generated=false;message('Obstacle move added. Save the room to keep this scenario.');
  });
  function download(payload,filename){
    const url=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)+'\n'],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download=filename;root.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function replaceRoom(next){
    room=next;generated=false;
    el('candidate-picture').value='';
    el('shape').value=room.shape;el('smoke').checked=room.smoke;el('heading').value=String(room.robot.heading);
    message(builderOnly?'Room loaded. Review or edit the layout, then save.':'Room loaded. Review the layout and current task, then Generate room.');
  }
  el('save').onclick=()=>attempt(()=>{saveRoom(localStorage,getScope().agentId,room);message('Room saved for this mission instance in this browser.');});
  el('load').onclick=()=>attempt(()=>replaceRoom(loadRoom(localStorage,getScope().agentId)));
  el('export').onclick=()=>attempt(()=>{download(scenarioDocument(room),'prometheus-room.json');message('Room layout exported.');});
  el('report').onclick=()=>attempt(()=>{download(runDocument(run,{paused:timer===null}),'prometheus-room-run.json');message('Run snapshot exported with its task, initial room and event timeline.');});
  el('import').onchange=async()=>{
    const file=el('import').files[0];el('import').value='';if(!file)return;
    const version=++importVersion,agentId=getScope().agentId;importing=true;render();
    try{
      if(file.size>scenarioLimit)throw new Error('Room files must be at most 64 KB.');
      const next=parseScenario(await file.text());
      if(version===importVersion&&agentId===getScope().agentId&&!run)replaceRoom(next);
    }catch(error){if(version===importVersion)message(error.message);}
    finally{if(version===importVersion){importing=false;render();}}
  };
  el('shape').onchange=()=>attempt(()=>{room=createRoom(el('shape').value);el('smoke').checked=false;el('heading').value='1';generated=false;message('New room. Place objects and the robot.');});
  for(const name of ['width','height'])el(name).onchange=()=>attempt(()=>{
    const next={...room,[name]:el(name).valueAsNumber,revision:room.revision+1};
    try{room=validatedRoom(next);}
    catch{throw new Error('Use 3–12 metres and keep all objects, windows and scheduled positions inside the new layout.');}
    generated=false;message('Room resized. Save to keep the new dimensions.');
  });
  el('sight-range').onchange=()=>attempt(()=>{
    const field=el('sight-range'),next={...room,revision:room.revision+1};
    if(field.value===''&&!field.validity.badInput)delete next.sightRange;
    else next.sightRange=field.valueAsNumber;
    room=validatedRoom(next);generated=false;
  });
  el('tool').onchange=render;
  el('door-state').onchange=render;
  el('smoke').onchange=()=>attempt(()=>{
    room.smoke=el('smoke').checked;
    if(room.smoke)delete room.smokeAfter;
    room.revision++;generated=false;
  });
  el('smoke-after').onchange=()=>attempt(()=>{
    const field=el('smoke-after'),next=structuredClone(room);
    if(field.validity.badInput)throw new Error('Choose an action from 1 to 512.');
    if(field.value==='')delete next.smokeAfter;
    else next.smokeAfter=field.valueAsNumber;
    next.revision++;
    room=validatedRoom(next);generated=false;
    message(room.smokeAfter?`Smoke will appear after action ${room.smokeAfter}.`:'Smoke schedule removed.');
  });
  el('heading').onchange=()=>attempt(()=>{room.robot.heading=Number(el('heading').value);room.revision++;generated=false;});
  el('generate').onclick=()=>attempt(()=>{generated=true;message(`Generated ${room.shape.replaceAll('_',' ')} room, revision ${room.revision}. Review the task, then start.`);});
  el('start').onclick=()=>attempt(()=>{
    syncSavedRoom();
    const issue=startIssue();if(issue)throw new Error(issue);
    const saved=getSavedMission();
    if(saved){
      room=parseScenario(saved.room.configuration);
      run=null;
    }
    const specification=taskSpecification(getMission(),{savedRoom:saved?.room,options:saved?.simulationOptions,intent:saved?.intent});
    if(saved)specification.savedMission={id:getScope().agentId,name:saved.name,configuredRevision:saved.configuredRevision};
    run=startSimulation(room,specification);
    act(run,'observe',null,'simulation_start');startTimer();message('Robot executing the saved task autonomously. No physical execution is triggered.');
  });
  el('configure').onclick=()=>configureTask?.();
  el('edit').onclick=()=>attempt(()=>{stopTimer();run=null;message(getSavedMission()?'Saved initial room restored. The previous local timeline has been cleared.':'Returned to the builder. The previous local timeline has been cleared.');});
  el('pause').onclick=()=>attempt(()=>{
    if(!ensureRevision()||!active())return;
    if(timer!==null){stopTimer();message('Simulation paused. Inspect the task or use manual demo controls.');}
    else {startTimer();message('Autonomous execution resumed.');}
  });
  el('step').onclick=()=>attempt(()=>{if(ensureRevision())stepSimulation(run);});
  root.querySelectorAll('[data-room-action]').forEach(button=>{button.onclick=()=>attempt(()=>{if(ensureRevision()){
    const method=el('door-method').value||undefined;
    const action=button.dataset.roomAction;
    if(action==='turn_left')act(run,'turn',null,'operator_event',{direction:'counterclockwise'});
    else act(run,action,el('target').value,'operator_event',{method});
    if(!active())stopTimer();
  }});});
  // A scope reset discards local state, keeping rooms/runs from leaking between agents.
  render();
  return {clear(){stopTimer();binding=null;bindingError='';importVersion++;importing=false;room=createRoom();run=null;generated=false;el('shape').value='square';el('smoke').checked=false;el('heading').value='1';message('');render();},
    getRoom(){if(importing)throw new Error('Wait for the room import to finish.');if(run)throw new Error('Return to the builder before saving a room.');return validatedRoom(room);},
    setRoom(next){if(importing||run)throw new Error('Finish importing or return to the builder before opening a room.');const valid=validatedRoom(next);replaceRoom(valid);render();},
    refresh(){syncSavedRoom();ensureRevision();render();}};
}
