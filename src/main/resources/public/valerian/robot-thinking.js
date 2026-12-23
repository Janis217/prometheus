import {directionNames,searchTargetLabels,matchingTarget} from './simulation-actions.js?v=nearby-20';
import {inside} from './room-world.js?v=nearby-20';

// Turns the data behind a decision into readable sentences. Everything here comes from the planner's
// own values or the AI's answer. Nothing is added that did not influence the step.
const tile=({x,y})=>`(${x}, ${y})`;
const name=type=>type==='fire_picture'?'fire picture':type.replaceAll('_',' ');
const describe=object=>`${object.type==='door'?`${object.open?'open':object.locked?'locked':'closed'} door`:name(object.type)}${object.side?' on the '+object.side+' wall':''} ${tile(object)}`;
const stops={smoke_policy:'Smoke is present and the mission requires me to stop here.',
  locked_doors:'The remaining ways lead through locked doors I could not open.',skip_locked_doors:'The remaining ways lead through locked doors, and I must leave those alone.',
  door_policy:'The remaining ways lead through closed doors, and I must leave those shut.',relocation_blocked:'Furniture I cannot move blocks every remaining way.',
  search_exhausted:'I have seen everything I can reach.',return_blocked:'I cannot find a way back to the entry.',step_limit:'I have used all allowed steps.'};
const clearing={evidence:'reach the target I have seen',explore:'see what is behind it',lock:'reach a locked door',return:'get back to the entry',probe:'try a space I cannot see'};

function actionText(run,action){
  const object=run.observedObjects.find(item=>item.id===action.targetId);
  const {robot}=run.room;
  switch(action.action){
    case 'move':return 'move one tile ahead';
    case 'turn':return `turn ${action.direction==='counterclockwise'?'left':'right'} to face ${directionNames[(robot.heading+(action.direction==='counterclockwise'?3:1))%4]}`;
    case 'open_door':return `open the ${object?describe(object):'door'}`;
    case 'use_door_tools':return `use the door tools on the ${object?describe(object):'door'}`;
    case 'pick_up':return 'pick up the door tools';
    case 'relocate_obstacle':return `push the ${object?describe(object):'obstacle'} to ${tile(action.destination)}`;
    case 'take_photo':return `take a photo of the ${object?describe(object):'target'}`;
    case 'record_observation':return `note the ${object?describe(object):'target'}`;
    case 'report_findings':return 'report the findings';
    case 'observe':return 'look around';
    case 'stop':return 'end the search';
    default:return action.action.replaceAll('_',' ');
  }
}
function goalText(run,{strategy,goal,clearing:plan}){
  const at=goal?tile(goal):'';
  if(plan){
    const left=plan.moves.filter(move=>!move.done);
    return `Furniture is in the way, and there is no free way left. I move ${left.length} ${left.length===1?'piece':'pieces'} to ${clearing[plan.purpose]}: `
      +left.map(({type,from,to})=>`${name(type)} ${tile(from)} → ${tile(to)}`).join(', then ')+'.';
  }
  const target=searchTargetLabels[matchingTarget(run,run.observedObjects.find(o=>o.id===goal?.id))]??'target';
  return {surroundings:'I check unseen tiles around the findings before returning.',return:`I have what I need and go back to the entry ${at}.`,evidence:`I have seen the ${target} at ${at} and go there.`,
    explore:`From ${at} I can see tiles I do not know yet.`,look:`From ${at} I may see something new, so I look from there before moving any furniture.`,
    tools:`A locked door is in the way. I need the door tools for the lock near ${at}.`,approach_obstacle:`I go back to the furniture on the way to ${at}.`,
    relocate:`Moving the furniture is faster than walking around it on the way to ${at}.`,scan:'I look in every direction first, because I can only see part of the room from here.',
    clear_path:`I clear a path to ${at}.`}[strategy]??'';
}
function optionText({option}){
  if(option.direction==='planner')return 'route planner’s suggestion';
  const state=option.tile==='unknown'?'unknown':option.furniture?`${option.tile}, would be pushed aside`:`${option.tile}${option.visited?', already visited':', not visited yet'}`;
  return `${option.direction} (${option.compass}) to ${tile(option.to)}: ${state}`;
}
export function mapMemory(run){
  const {width,height,shape,robot}=run.room;
  return structuredClone({width,height,shape,pose:robot,start:(({x,y,heading})=>({x,y,heading}))(run.specification.room.configuration.robot),
    visible:run.events.at(-1)?.perceptionAfter.visible??[],known:run.known,visited:run.visited,observedObjects:run.observedObjects,
    path:run.plannedPath,pushes:run.plannedPushes??[]});
}
function situation(run){
  const {robot}=run.room,total=Array.from({length:run.room.width*run.room.height},(_,i)=>inside(run.room,i%run.room.width,Math.floor(i/run.room.width))).filter(Boolean).length;
  const seen=run.events.at(-1)?.perceptionAfter.objects??[],moved=run.clearing.history;
  return `I am at ${tile(robot)} facing ${directionNames[robot.heading]}. I know ${run.known.length} of ${total} tiles. `
    +(seen.length?`In sight: ${seen.map(describe).join(', ')}.`:'No objects in sight.')
    +(moved.length?` Moved so far: ${moved.map(move=>`${name(move.type)} ${tile(move.from)} → ${tile(move.to)}`).join(', ')}.`:'');
}
// choice is null while the AI is still deciding.
export function pilotThought(run,input,choice,{asked=false,reason=null}={}){
  const action=choice===null?null:input.candidates[choice],instructions=input.observation.instructions;
  const ruled=input.observation.ruleActive;
  let goal;
  if(action?.action==='stop')goal=stops[action.reason]??'There is nothing left to do.';
  else if(['take_photo','record_observation'].includes(action?.action))goal='I have reached the target and record it.';
  else if(action?.action==='report_findings')goal='I am back at the entry with the result.';
  else if(input.observation.continuing)goal='I finish the step I have already chosen.';
  else if(ruled)goal=`I follow your instruction: “${instructions}” `+(asked||choice===null?`${input.candidates.length} directions lead to something new.`
    :action.option?'Only one direction leads to something new, so there is nothing to choose.':'I finish the step I have already chosen.');
  else{
    const detour=instructions&&!run.returning&&!run.confirmed.length&&run.pilotMemory.detour?'Your instruction leads to nothing new from here, so I take the direct way. ':'';
    const {guidance}=input.observation,selected=action?.decision?.selected??(guidance?.lock?{...guidance,goal:guidance.lock}:guidance);
    goal=detour+(selected?goalText(run,selected):run.returning?'I go back to the entry.':'');
  }
  return {by:asked||choice===null||input.observation.continuing?'AI':ruled?'your instruction':'route planner',situation:situation(run),goal:goal.trim(),
    options:input.candidates.length>1?input.candidates.map((candidate,index)=>({text:candidate.option?optionText(candidate):actionText(run,candidate),chosen:index===choice})):[],
    reason:reason?.trim()||null,next:action?actionText(run,action):null,map:mapMemory(run)};
}
// Without the AI pilot the planner decides and acts in one go, so its thought is written from the finished step.
export const beforeStep=run=>({situation:situation(run),map:mapMemory(run)});
export function plannerThought(run,before,event){
  const selected=event.decision?.selected,alternatives=event.decision?.alternatives??[],operator=event.trigger==='operator_event';
  const strategies={return:'go back to the entry',evidence:'go to the seen target',explore:'explore',tools:'get a lock open',approach_obstacle:'go back to furniture',
    relocate:'move furniture',look:'look from another tile',clear_path:'clear a path'};
  const text=route=>`${strategies[route.strategy]??route.strategy}, towards ${tile(route.goal)}, estimated effort ${route.time}`;
  return {by:operator?'you':'route planner',...before,goal:operator?'You gave this command.':selected?goalText(run,selected):'',
    options:alternatives.length?[selected,...alternatives].map((route,index)=>({text:text(route),chosen:index===0})):[],reason:null,
    next:event.action.replaceAll('_',' ')};
}
