import { mountMissionRoomPicker } from './mission-rooms.js?v=nearby-17';
import { searchTargetLabels, targetTypes } from './simulation-actions.js?v=nearby-17';

const draftLabels={objective:'Objective',target:'Target',searchGoal:'Search goal',evidence:'Evidence',nearbyRadius:'Surroundings',nearbyTypes:'Check for',doors:'Door policy',
  speed:'Speed',thoroughness:'Thoroughness',carefulness:'Carefulness',avoidClosedDoors:'Avoid closed doors',
  skipLockedDoors:'Skip locked doors',stopOnSmoke:'If smoke appears',startWithDoorTools:'Door tools',stepLimit:'Step limit',instructions:'Special instructions',finish:'After search'};
const targetLabel=value=>value.split(',').map(target=>target==='printed_fire_indicator'?'Printed fire indicator':searchTargetLabels[target]??target).join(', ');

function nearbyDraft(intent){
  return intent.nearbyRadius?{nearbyRadius:String(intent.nearbyRadius),
    ...(intent.nearbyTypes?.length?{nearbyTypes:intent.nearbyTypes.join(',')}:{})}:{};
}

function renderDetails(list,values){
  list.replaceChildren();
  for(const [field,label] of Object.entries(draftLabels)){
    if(!Object.hasOwn(values,field))continue;
    const term=document.createElement('dt'),definition=document.createElement('dd');
    term.textContent=label;
    definition.textContent=field==='target'||field==='nearbyTypes'?targetLabel(values[field])
      :field==='nearbyRadius'?`Within ${values[field]} ${String(values[field])==='1'?'tile':'tiles'} of each finding`
      :field==='stopOnSmoke'&&String(values[field])==='true'?'Stop in place and keep existing evidence'
      :field==='stopOnSmoke'&&String(values[field])==='false'?'Continue with one tile of visibility'
      :field==='objective'&&values.target&&values.target!=='printed_fire_indicator'?`Find ${targetLabel(values.target)}`:values[field];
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
        <details class="small mb-2">
          <summary>What can I ask the robot to find?</summary>
          <p>Combine any of these in one search. ${Object.values(searchTargetLabels).join(' · ')}</p>
          <p>“Photograph all exit signs and first aid kits. Avoid closed doors. Stop if smoke appears.”</p>
          <p>“Observe the first window. Use high thoroughness. Stop after 80 steps.”</p>
          <p>“Find all fire pictures. Report what’s around each one and check for windows within 2 tiles.”</p>
          <p>Ask about any nearby objects. The robot checks 2 tiles by default and flags areas it couldn’t see.</p>
          <p>First means the first match of any requested type. All covers every reachable match. The same evidence rule applies to the whole search.</p>
        </details>
        <ol class="list-unstyled" aria-label="Mission draft messages" aria-live="polite" data-testid="mission-chat-messages"></ol>
        <div class="border rounded p-2 mb-2"><strong>Robot</strong>
          <p class="mb-1 text-break" role="status" data-testid="mission-chat-status">What should I do in this room? Messages are kept in this tab’s draft.</p>
          <div class="flex-wrap gap-2" aria-label="Suggested answers" data-testid="mission-chat-suggestions" hidden></div>
        </div>
        <dl class="small" aria-label="Extracted mission details" data-testid="mission-chat-draft"></dl>
        <label class="form-label d-block">Describe what the robot should do
          <textarea class="form-control" rows="3" maxlength="2000" required data-testid="mission-chat-input"></textarea>
        </label>
        <button type="submit" class="btn btn-primary" data-testid="mission-chat-send">Send</button>
        <button type="button" class="btn btn-outline-ink" data-close-draft hidden>Close draft</button>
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
    let sending=false,draft={},roomKey,reviewed,history=[],lastReply='',options=[];
    const picker=mountMissionRoomPicker(form.querySelector('[data-room-picker]'),saved,{
      compact:true,defaultName:'Room inspection',onChange:({room,simulationOptions,changedOption})=>{
        if(roomKey&&JSON.stringify(room)!==roomKey){
          draft={};history=[];lastReply='';roomKey=undefined;
          suggest([]);
          status.textContent='What should I do in this room?';
        }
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
      const {objective,preferences,hardConstraints,instructions}=saved.intent;
      draft={objective,...nearbyDraft(saved.intent),...(saved.simulationOptions?{
        evidence:saved.simulationOptions.evidence,searchGoal:saved.simulationOptions.searchGoal}:{}),target:targetTypes(saved.intent).join(","),...(instructions?{instructions}:{}),...preferences,...Object.fromEntries(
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
    const replies=form.querySelector('[data-testid="mission-chat-suggestions"]');
    function suggest(next){
      options=next;
      replies.replaceChildren(...options.map(text=>{
        const button=document.createElement('button');
        button.type='button';button.className='btn btn-outline-ink btn-sm';button.textContent=text;
        button.onclick=()=>{message.value=text;form.requestSubmit();};
        return button;
      }));
      replies.hidden=!options.length;
      replies.classList.toggle('d-flex',!!options.length);
    }
    function bubble(heading,text){
      const part=document.createElement('div'),title=document.createElement('strong'),body=document.createElement('div');
      title.textContent=heading;
      body.className='text-break';
      body.style.whiteSpace='pre-wrap';
      body.textContent=text;
      part.append(title,body);
      return part;
    }
    // Enter sends, Shift+Enter starts a new line.
    message.onkeydown=event=>{
      if(event.key!=='Enter'||event.shiftKey||event.isComposing)return;
      event.preventDefault();form.requestSubmit();
    };
    form.onsubmit=async event=>{
      event.preventDefault();
      if(busy||sending)return;
      const previousOptions=options;
      let item;
      try{
        const selection=picker.read(),{room}=selection;
        const text=message.value.trim();
        if(!text)throw new Error('Enter a mission description.');
        const selectedKey=JSON.stringify(room);
        if(selectedKey!==roomKey)history=[];
        sending=true;
        form.setAttribute('aria-busy','true');
        controls.disabled=true;
        // Show the message at once. The reply follows when the model has answered.
        item=document.createElement('li');
        item.className='border rounded p-2 mb-2';
        if(lastReply)item.append(bubble('Robot',lastReply));
        item.append(bubble(`You · ${room.name}, revision ${room.revision}`,text));
        form.querySelector('ol').append(item);
        suggest([]);
        status.textContent='Thinking about your mission…';
        const result=await submit({...selection,message:text,draft:selectedKey===roomKey?draft:{},history:history.slice(-12),
          previousSuggestions:selectedKey===roomKey?previousOptions:[]});
        if(!form.isConnected)return;
        if(!result?.draft||!result.feedback?.message)throw new Error('Could not read the draft. Try again.');
        const feedback=result.feedback;
        draft=result.draft;
        if(['true','false'].includes(draft.startWithDoorTools))picker.setDoorTools(draft.startWithDoorTools==='true');
        roomKey=selectedKey;
        item=null;
        history.push({role:'operator',text},{role:'robot',text:feedback.message});
        lastReply=feedback.message;
        const offerDefaults=feedback.status==='clarify'&&result.suggestions?.length&&!Object.values(draft).includes('conflict');
        suggest(feedback.review?[]:[...(result.suggestions??[]),...(offerDefaults?['Use the defaults']:[])]);
        const ready=feedback.review;
        reviewed=ready?{expectedRevision:result.expectedRevision,savedMission:ready}:null;
        renderDetails(details,ready?{}:draft);
        review.hidden=!ready;
        if(ready){
          const {intent,simulationOptions}=ready;
          picker.setDoorTools(simulationOptions.startWithDoorTools===true);
          review.querySelector('[data-review-room]').textContent=`${ready.name} · ${ready.room.name}, revision ${ready.room.revision}`;
          renderDetails(review.querySelector('dl'),{objective:intent.objective,...nearbyDraft(intent),target:targetTypes(intent).join(","),...(intent.instructions?{instructions:intent.instructions}:{}),
            finish:intent.hardConstraints.stopOnSmoke?'Return with evidence unless smoke interrupts the run':'Return to the entry point with evidence before reporting',
            ...intent.preferences,...intent.hardConstraints,...simulationOptions,
            startWithDoorTools:simulationOptions.startWithDoorTools?'Carry from start':
              intent.hardConstraints.skipLockedDoors||intent.hardConstraints.avoidClosedDoors?'Leave at entry (door policy)':'Fetch from entry if needed',
            searchGoal:simulationOptions.searchGoal==='first'?'First finding':'All reachable findings',
            evidence:simulationOptions.evidence==='photo'?'Simulated photo':'Observation only',
            doors:simulationOptions.doors==='avoid_closed'?'Avoid closed doors':'Try opening unlocked doors'});
        }
        message.value='';
        status.textContent=feedback.message;
      }catch(error){
        if(item){item.remove();suggest(previousOptions);}
        status.textContent=error.message;
      }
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
