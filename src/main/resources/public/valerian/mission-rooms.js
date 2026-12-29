import {roomIcon,drawRoomIcon,drawWalls,drawWindows,doorLegend} from './room-icons.js?v=nearby-20';
import {listLibraryRooms,loadLibraryRoom,saveLibraryRoom,libraryKey} from './room-library.js?v=nearby-20';
import {parseScenario,scenarioDocument} from './room-artifacts.js?v=nearby-20';
import {inside,simulationOptions} from './room-simulation.js?v=nearby-20';
import {floorAt,windowsAt,candidateAt} from './room-world.js?v=nearby-20';

export function savedRoomSelection(storage,id,revision){
  const saved=loadLibraryRoom(storage,id,revision);
  return {id:saved.id,revision:saved.revision,name:saved.name,configuration:JSON.stringify(scenarioDocument(saved.room))};
}
export function validateMissionDetails(input){
  const name=input?.name?.trim(),selected=input?.room;
  if(!name||name.length>80)throw new Error('Enter a mission name between 1 and 80 characters.');
  if(!selected||typeof selected.id!=='string'||!/^[a-f0-9-]{36}$/.test(selected.id)
    ||!Number.isSafeInteger(selected.revision)||selected.revision<1||typeof selected.name!=='string'||!selected.name.trim()||selected.name.trim().length>80)
    throw new Error('Select a valid saved room revision.');
  return {name,simulationOptions:simulationOptions(input.simulationOptions),room:{id:selected.id,revision:selected.revision,name:selected.name.trim(),
    configuration:JSON.stringify(scenarioDocument(parseScenario(selected.configuration)))}};
}
export function renderRoomPreview(root,selected){
  root.replaceChildren();if(!selected)return;
  const room=parseScenario(selected.configuration);
  const title=document.createElement('p');title.className='small';
  const visibility=room.smoke?'from start':room.smokeAfter?`after action ${room.smokeAfter}`:'off';
  title.textContent=`${selected.name} · room revision ${selected.revision} · ${room.shape.replaceAll('_',' ')} · ${room.width} × ${room.height} m · smoke ${visibility}${room.sightRange?` · sight range ${room.sightRange} m`:""} · robot facing ${['north','east','south','west'][room.robot.heading]}`;
  const grid=document.createElement('div');grid.setAttribute('aria-label','Selected room preview');
  grid.style.cssText=`display:grid;grid-template-columns:repeat(${room.width},minmax(0,1fr));gap:3px;max-width:24rem;margin-bottom:1rem`;
  for(let y=0;y<room.height;y++)for(let x=0;x<room.width;x++){
    const cell=document.createElement('span');
    const object=floorAt(room,x,y),robot=room.robot.x===x&&room.robot.y===y;
    const candidate=!object&&candidateAt(room,x,y);
    cell.style.cssText='position:relative;min-width:0;aspect-ratio:1;display:grid;place-items:center;border:1px solid #9aadb8;border-radius:3px;background:#edf4fa;color:#192c36';
    cell.style.visibility=inside(room,x,y)?'visible':'hidden';
    drawWalls(cell,room,x,y);
    drawRoomIcon(cell,roomIcon(object,candidate||object?.candidatePositions),robot?room.robot.heading:null);
    const doorState=object?.type!=='door'?'':object.randomizeOnStart?', random at run start'
      :`, ${object.locked?'locked':'unlocked'}, ${object.open?'open':'closed'}`;
    const randomTile=object?.type==='random_obstacle'?`random obstacle tile, possible outcomes ${object.outcomes.join(', ')}`:null;
    cell.title=`${x}, ${y}: ${robot?'robot':randomTile??object?.type??(candidate?candidate.type.replaceAll('_',' ')+' candidate':'empty')}${doorState}`;
    cell.title+=drawWindows(cell,windowsAt(room,x,y).map(o=>o.side));
    cell.setAttribute('role','img');cell.setAttribute('aria-label',cell.title);
    grid.append(cell);
  }
  root.append(title,grid);
  if(room.objects.some(o=>o.type==='door')){
    const key=document.createElement('div');key.className='d-flex flex-wrap gap-2 small mb-2';
    key.innerHTML=doorLegend;root.append(key);
  }
}

export function mountMissionRoomPicker(root,draft,{defaultName='',compact=false,onChange=()=>{}}={}){
  root.innerHTML=`<h4 class="h6">Save mission with a room</h4>
    <p class="small">Choose a saved room and name this mission to reopen them together later. Saving keeps a copy of this room version. Leave both empty to save a task without a room.</p>
    <p class="small"><a href="rooms.html" target="_blank" rel="noopener">Build or save rooms</a> in another tab, then Refresh rooms.</p>
    <label class="form-label d-block">Mission name<input type="text" maxlength="80" class="form-control" data-testid="mission-name"></label>
    <label class="form-label d-block">Saved room<select class="form-select" data-testid="mission-saved-room"></select></label>
    <button type="button" class="btn btn-outline-ink btn-sm my-2" data-testid="mission-rooms-refresh">Refresh rooms</button>
    ${compact?'<button type="button" class="btn btn-outline-ink btn-sm my-2" data-testid="mission-test-room">Use Station 7 test room</button>':''}
    <div data-testid="mission-room-preview"></div>
    <fieldset data-testid="mission-simulation-controls"><legend class="h6">Simulation instructions</legend>
      <label class="form-label d-block">Search goal<select class="form-select" data-option="searchGoal"><option value="first">First match</option><option value="all">All reachable matches</option></select></label>
      <label class="form-label d-block">Evidence<select class="form-select" data-option="evidence"><option value="photo">Simulated photo</option><option value="observation">Observation only</option></select></label>
      <label class="form-label d-block">Doors<select class="form-select" data-option="doors"><option value="open_unlocked">Try opening doors</option><option value="avoid_closed">Avoid closed doors</option></select></label>
      <label class="form-label d-block">Door tools<select class="form-select" data-option="startWithDoorTools"><option value="false">Fetch from entry if needed</option><option value="true">Carry from start</option></select></label>
      <label class="form-label d-block">Autonomous step limit (1–512)<input class="form-control" type="number" min="1" max="512" step="1" required data-option="stepLimit"></label>
      <p class="small">After collecting evidence the robot returns to its starting tile. The step limit includes the return trip. Speed defaults to high unless the mission sets another speed. Each autonomous action uses one step. The limit stops the run and reports partial results. Smoke, objects and starting pose come from the saved room. Mission priority, location and free-text boundaries/conditions describe the mission; they do not change routes or speed. Safety and supported-task checks still apply.</p>
    </fieldset><p class="small" role="status" data-testid="mission-room-picker-status"></p>`;
  const find=name=>root.querySelector(`[data-testid="${name}"]`);
  if(compact){
    root.querySelector('h4').textContent='Choose your room';root.querySelector(':scope > p').hidden=true;
    const help=find('mission-simulation-controls').querySelector('p');help.hidden=true;
    const settings=document.createElement('details'),summary=document.createElement('summary');summary.textContent='Simulation settings';
    const controls=find('mission-simulation-controls');controls.before(settings);settings.append(summary,controls);
    controls.querySelector('legend').hidden=true;
  }
  const name=find('mission-name'),select=find('mission-saved-room'),status=find('mission-room-picker-status');
  let selected=draft?.room??null;name.value=draft?.name??'';
  const options=draft?.simulationOptions??simulationOptions();
  for(const control of root.querySelectorAll('[data-option]')){
    control.value=options[control.dataset.option]??false;
    control.oninput=changed;
  }
  function rawOptions(){
    const values=Object.fromEntries([...root.querySelectorAll('[data-option]')].map(control=>[control.dataset.option,control.value]));
    return {version:1,...values,stepLimit:Number(values.stepLimit),startWithDoorTools:values.startWithDoorTools==='true'};
  }
  const key=room=>`${room.id}:${room.revision}`;
  function changed(event){onChange({name:name.value,room:selected,simulationOptions:rawOptions(),changedOption:event?.target.dataset.option});}
  function refresh(){
    select.replaceChildren(new Option('Choose a saved room',''));
    if(selected)select.add(new Option(`${selected.name} · revision ${selected.revision} (selected snapshot)`,key(selected)));
    try{
      for(const room of listLibraryRooms(localStorage))if(!selected||key(room)!==key(selected))
        select.add(new Option(`${room.name} · revision ${room.revision}`,key(room)));
      status.textContent='';
    }catch(error){status.textContent=error.message;}
    select.value=selected?key(selected):'';
    // Existing saved missions must keep a room until explicitly replaced.
    select.required=compact||!!draft?.room;name.required=compact;
    find('mission-simulation-controls').hidden=!selected;
    find('mission-simulation-controls').disabled=!selected;
    renderRoomPreview(find('mission-room-preview'),selected);
  }
  name.oninput=changed;
  select.onchange=()=>{
    try{
      if(!select.value)selected=null;
      else if(!selected||key(selected)!==select.value){
        const [id,revision]=select.value.split(':');selected=savedRoomSelection(localStorage,id,Number(revision));
      }
      if(selected&&!name.value)name.value=defaultName.slice(0,80);
      renderRoomPreview(find('mission-room-preview'),selected);status.textContent='';changed();
      find('mission-simulation-controls').hidden=!selected;find('mission-simulation-controls').disabled=!selected;
    }catch(error){status.textContent=error.message;select.value=selected?key(selected):'';}
  };
  find('mission-rooms-refresh').onclick=refresh;refresh();
  if(compact){
    const sample=find('mission-test-room');
    sample.onclick=async()=>{
      sample.disabled=true;
      try{
        const response=await fetch(new URL('./station-7.json',import.meta.url));
        if(!response.ok)throw Error('Could not load the Station 7 test room. Try again.');
        const room=parseScenario(await response.text());
        const label='Station 7 · Training room';
        const useRoom=()=>{
          const existing=listLibraryRooms(localStorage).find(item=>item.name===label
            &&JSON.stringify(loadLibraryRoom(localStorage,item.id).room)===JSON.stringify(room));
          const record=existing??saveLibraryRoom(localStorage,{name:label,room});
          return savedRoomSelection(localStorage,record.id,record.revision);
        };
        selected=await navigator.locks.request(libraryKey,useRoom);
        if(!name.value)name.value=defaultName;
        refresh();changed();
        status.textContent='Station 7 selected. You can also open it in the room builder.';
      }catch(error){status.textContent=error.message;}
      finally{sample.disabled=false;}
    };
  }
  return {setDoorTools(carry){
    root.querySelector('[data-option="startWithDoorTools"]').value=String(carry);
  },read(){
    if(!compact&&!selected&&!name.value.trim()&&!draft?.room)return null;
    return validateMissionDetails({name:name.value,room:selected,simulationOptions:rawOptions()});
  }};
}
