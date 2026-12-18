import { mountMissionRoomPicker } from './mission-rooms.js?v=kit-8';

const draftLabels={objective:'Objective',target:'Target',searchGoal:'Search goal',evidence:'Evidence',doors:'Door policy',
  speed:'Speed',thoroughness:'Thoroughness',carefulness:'Carefulness',avoidClosedDoors:'Avoid closed doors',
  skipLockedDoors:'Skip locked doors',startWithDoorTools:'Door tools',stepLimit:'Step limit',finish:'After search'};

function renderDetails(list,values){
  list.replaceChildren();
  for(const [field,label] of Object.entries(draftLabels)){
    if(!Object.hasOwn(values,field))continue;
    const term=document.createElement('dt'),definition=document.createElement('dd');
    term.textContent=label;
    definition.textContent=values[field];
    definition.className='text-break';
    list.append(term,definition);
  }
}

export function mountMissionChat(root,{getSavedMission,submit,save}){
  let busy=false;
  function clear(){
    root.hidden=true;
    root.replaceChildren();
  }
  function start(){
    if(!root.hidden&&root.childElementCount){
      root.querySelector('textarea').focus();
      return;
    }
    const saved=getSavedMission();
    root.innerHTML=`<form data-testid="mission-chat">
      <fieldset>
        <div data-room-picker></div>
        <h3 class="h6 mt-3">Mission chat</h3>
        <ol class="list-unstyled" aria-label="Mission draft messages" aria-live="polite" data-testid="mission-chat-messages"></ol>
        <dl class="small" aria-label="Extracted mission details" data-testid="mission-chat-draft"></dl>
        <label class="form-label d-block">Describe what the robot should do
          <textarea class="form-control" rows="3" maxlength="2000" required data-testid="mission-chat-input"></textarea>
        </label>
        <button type="submit" class="btn btn-primary" data-testid="mission-chat-send">Send</button>
        <button type="button" class="btn btn-outline-ink" data-close-draft hidden>Close draft</button>
        <p class="small mt-2" role="status" data-testid="mission-chat-status">Messages are kept in this tab’s draft.</p>
        <section class="border rounded p-3 mt-2" aria-label="Mission review" data-testid="mission-chat-review" hidden>
          <h4 class="h6">Review mission</h4>
          <p data-review-room></p>
          <dl class="small"></dl>
          <button type="button" class="btn btn-primary" data-testid="mission-chat-save">Save mission</button>
        </section>
      </fieldset>
    </form>`;
    const form=root.querySelector('form'),message=form.querySelector('textarea'),status=form.querySelector('[role="status"]');
    const controls=form.querySelector('fieldset');
    controls.disabled=busy;
    const details=form.querySelector('[data-testid="mission-chat-draft"]');
    const review=form.querySelector('[data-testid="mission-chat-review"]');
    let sending=false,draft={},roomKey,reviewed;
    const picker=mountMissionRoomPicker(form.querySelector('[data-room-picker]'),saved,{
      compact:true,defaultName:'Room inspection',onChange:({room,simulationOptions,changedOption})=>{
        if(changedOption==='startWithDoorTools')draft.startWithDoorTools=String(simulationOptions.startWithDoorTools);
        if(!review.hidden){
          reviewed=null;
          review.hidden=true;
          status.textContent='Send a message to review the updated selection.';
        }
        renderDetails(details,JSON.stringify(room)===roomKey?draft:{});
      },
    });
    if(saved?.intent){
      const {objective,target,preferences,hardConstraints}=saved.intent;
      draft={objective,target,...preferences,...Object.fromEntries(
        Object.entries(hardConstraints).map(([field,value])=>[field,String(value)]))};
      roomKey=JSON.stringify(picker.read().room);
      renderDetails(details,draft);
    }
    const close=form.querySelector('[data-close-draft]');
    close.hidden=!saved;
    close.onclick=clear;
    review.querySelector('button').onclick=async()=>{
      if(busy||sending||!reviewed)return;
      try{
        await save(reviewed);
        if(form.isConnected)clear();
      }catch(error){status.textContent=error.message;}
    };
    form.onsubmit=async event=>{
      event.preventDefault();
      if(busy||sending)return;
      try{
        const selection=picker.read(),{room}=selection;
        const text=message.value.trim();
        if(!text)throw new Error('Enter a mission description.');
        const selectedKey=JSON.stringify(room);
        sending=true;
        form.setAttribute('aria-busy','true');
        controls.disabled=true;
        status.textContent='Reading your mission description…';
        const result=await submit({...selection,message:text,draft:selectedKey===roomKey?draft:{}});
        if(!form.isConnected)return;
        if(!result?.draft||!result.feedback?.message)throw new Error('Could not read the draft. Try again.');
        const feedback=result.feedback;
        draft=result.draft;
        if(['true','false'].includes(draft.startWithDoorTools))picker.setDoorTools(draft.startWithDoorTools==='true');
        roomKey=selectedKey;
        const item=document.createElement('li');
        item.className='border rounded p-2 mb-2';
        const title=document.createElement('strong'),body=document.createElement('div');
        title.textContent=`You · ${room.name}, revision ${room.revision}`;
        body.className='text-break';
        body.style.whiteSpace='pre-wrap';
        body.textContent=text;
        item.append(title,body);
        form.querySelector('ol').append(item);
        const ready=feedback.review;
        reviewed=ready?{expectedRevision:result.expectedRevision,savedMission:ready}:null;
        renderDetails(details,ready?{}:draft);
        review.hidden=!ready;
        if(ready){
          const {intent,simulationOptions:options}=ready;
          picker.setDoorTools(options.startWithDoorTools===true);
          review.querySelector('[data-review-room]').textContent=`${ready.name} · ${ready.room.name}, revision ${ready.room.revision}`;
          renderDetails(review.querySelector('dl'),{objective:intent.objective,target:'Printed fire indicator',finish:'Return to the entry point with evidence before reporting',
            ...intent.preferences,...intent.hardConstraints,...options,
            startWithDoorTools:options.startWithDoorTools?'Carry from start':
              intent.hardConstraints.skipLockedDoors||intent.hardConstraints.avoidClosedDoors?'Leave at entry (door policy)':'Fetch from entry if needed',
            searchGoal:options.searchGoal==='first'?'First indicator':'All reachable indicators',
            evidence:options.evidence==='photo'?'Simulated photo':'Observation only',
            doors:options.doors==='avoid_closed'?'Avoid closed doors':'Try opening unlocked doors'});
        }
        message.value='';
        status.textContent=feedback.message;
      }catch(error){status.textContent=error.message;}
      finally{
        sending=false;
        form.removeAttribute('aria-busy');
        controls.disabled=busy;
        if(form.isConnected&&!busy)message.focus();
      }
    };
    root.hidden=false;
  }
  clear();
  return {start,clear,setBusy(value){
    busy=value;
    const controls=root.querySelector('fieldset');
    if(controls)controls.disabled=value||controls.form.matches('[aria-busy="true"]');
  }};
}
