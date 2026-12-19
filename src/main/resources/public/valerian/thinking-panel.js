import {projectMap,renderRobotMap,mapLegend} from './robot-map.js?v=nearby-17';

const lastRunKey='prometheus.valerian.last-thinking';
const el=id=>document.getElementById(id);
let state=null;
const line=(text,className)=>{const p=document.createElement('p');p.textContent=text;if(className)p.className=className;return p;};
function drawMap(memory){
  const root=document.createElement('div');root.className='thought-map';
  renderRobotMap(root,projectMap(memory));return root;
}
function card(thought,{mapOpen=false}={}){
  const root=document.createElement('div'),text=document.createElement('div');root.className='thought';
  text.append(line(`Step ${thought.step}${thought.seconds===undefined?'':` · ${thought.seconds} simulated seconds`} · decided by ${thought.by}`,'thought-step'),line(thought.situation));
  if(thought.goal)text.append(line(thought.goal));
  if(thought.options?.length){
    const list=document.createElement('ul');
    for(const option of thought.options){const item=document.createElement('li');item.textContent=option.text+(option.chosen?' ← chosen':'');if(option.chosen)item.className='chosen';list.append(item);}
    text.append(line('Options:'),list);
  }
  if(thought.reason){const quote=document.createElement('blockquote');quote.textContent=`AI: ${thought.reason}`;text.append(quote);}
  text.append(line(thought.next?`Next: ${thought.next}.`:'The AI is choosing…','thought-next'));
  if(thought.result)text.append(line(`Result: ${thought.result}`));
  root.append(text);
  if(mapOpen)root.append(drawMap(thought.map));
  else{
    const details=document.createElement('details'),summary=document.createElement('summary');summary.textContent='Map at this moment';
    details.append(summary);details.addEventListener('toggle',()=>{if(details.open&&details.childElementCount===1)details.append(drawMap(thought.map));});
    root.append(details);
  }
  return root;
}
export function renderThinking(next){
  const previous=state;
  state=next;
  el('save-thinking').hidden=!state?.thoughts.length;
  el('thinking-mission').textContent=state?`${state.title} · started ${new Date(state.startedAt).toLocaleString()}`:'';
  if(!state){
    el('thinking-status').textContent='Press Start to begin.';
    el('thinking-now').hidden=true;
    el('thinking-log').replaceChildren();
    return;
  }
  el('thinking-status').textContent=state.finished?`Finished: ${state.phase}. ${state.summary}`:state.phase;
  const now=el('thinking-now'),current=state.current??state.thoughts.at(-1);
  now.hidden=!current;if(current)now.replaceChildren(card(current,{mapOpen:true}));
  const log=el('thinking-log');
  if(previous?.startedAt!==state.startedAt||log.childElementCount>state.thoughts.length)log.replaceChildren();
  // Newest first, so the current thought and its history stay together.
  for(const thought of state.thoughts.slice(log.childElementCount)){const item=document.createElement('li');item.append(card(thought));log.prepend(item);}
}
export function showThinking(mission){
  let saved;
  try{saved=JSON.parse(localStorage.getItem(lastRunKey)??'null');}catch{/* No saved run available. */}
  renderThinking(saved?.mission===mission?saved.state:null);
}
export function saveThinking(mission,state){
  try{
    // Leave room for saved layouts in local storage.
    const text=JSON.stringify({mission,state});
    if(text.length<1500000)localStorage.setItem(lastRunKey,text);
  }catch{/* The panel and the run report still have everything. */}
}
el('save-thinking').onclick=async()=>{
  const css=(await Promise.all([...document.querySelectorAll('link[rel=stylesheet]')].map(async link=>(await fetch(link.href)).text()))).join('\n');
  const report=document.implementation.createHTMLDocument(`Robot thinking · ${state.title}`),main=report.createElement('main');
  report.documentElement.lang='en';report.body.className='thinking';
  const style=report.createElement('style');style.textContent=css;report.head.append(style);
  const heading=report.createElement('h1');heading.textContent='Robot thinking';
  const key=report.createElement('div');key.innerHTML=mapLegend;
  const log=report.createElement('ol');log.id='thinking-log';
  for(const thought of state.thoughts){const item=report.createElement('li'),entry=card(thought);entry.querySelector('details').append(drawMap(thought.map));item.append(report.importNode(entry,true));log.append(item);}
  main.append(heading,line(el('thinking-mission').textContent),line(el('thinking-status').textContent));
  if(state.surroundings){
    const findings=line(state.surroundings);
    findings.style.whiteSpace='pre-line';
    main.append(findings);
  }
  main.append(key,log);report.body.append(main);
  const meta=report.createElement('meta');meta.setAttribute('charset','utf-8');report.head.prepend(meta);
  const url=URL.createObjectURL(new Blob(['<!doctype html>\n'+report.documentElement.outerHTML],{type:'text/html'})),link=document.createElement('a');
  link.href=url;link.download='robot-thinking.html';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
};
