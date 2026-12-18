// Fixed SVG artwork. Room data can only select a symbol, never supply markup.
const frame='<rect x="4" y="6" width="32" height="28" rx="3" fill="#fffdf8"/>';
const question='<circle cx="31" cy="29" r="8" fill="#6541a5" stroke="white"/><path d="M28.5 26a2.6 2.6 0 1 1 4.1 2.2Q31 29 31 30m0 3v.1" stroke="white" fill="none"/>';
const fire=frame+'<path d="M21 9c2 6-4 7 0 11l4-5c9 12-1 16-5 16-9 0-12-9-5-15l1 4q0-7 5-11Z" fill="#e64b24" stroke="#ad3215" stroke-width="1.4"/><path d="M20 21q-8 9 0 9t0-9" fill="#ffce55" stroke="none"/>';
const jamb='<path d="M6 34V5h22v29M3 34h28" fill="none"/>';
const slab='<rect x="9" y="8" width="16" height="26" rx="1" fill="#f3c27b"/><path d="M13 13h8v6h-8z" fill="#fff0ca" stroke-width="1.4"/><circle cx="13" cy="24" r="1" fill="#203647"/>';
const art={
  chair:'<rect x="10" y="4" width="20" height="15" rx="5" fill="#e2aa74"/><path d="M12 19v4m16-4v4M10 28l-1 8m21-8 1 8M14 28v5m12-5v5" stroke-width="3"/><rect x="6" y="22" width="28" height="6" rx="2" fill="#c98149"/>',
  table:'<path d="M10 20v11m20-11v11M7 23v12m26-12v12" fill="none" stroke-width="3"/><path d="M4 19l5-10h22l5 10v5H4Z" fill="#e9b879"/><path d="M4 19h32v5H4Z" fill="#b17645"/>',
  bin:'<path d="M9 12h22l-2 21q0 3-3 3H14q-3 0-3-3Z" fill="#8bb4bb"/><path d="M16 17l1 13m7-13-1 13M15 8V5h10v3" fill="none"/><rect x="6" y="8" width="28" height="5" rx="2" fill="#eaf7f7"/>',
  cabinet:'<path d="M10 33v3m20-3v3" stroke-width="3"/><rect x="6" y="4" width="28" height="29" rx="2" fill="#e3ae76"/><path d="M20 5v27M16 16v5m8-5v5M7 28h26"/>',
  wall:'<rect x="3" y="7" width="34" height="26" rx="2" fill="#75869a"/><path d="M4 16h32M4 24h32M14 8v8m12-8v8M9 16v8m12-8v8m10-8v8M14 24v8m12-8v8" stroke="#edf2f7" stroke-width="1.7"/>',
  window:'<rect x="6" y="5" width="28" height="28" rx="2" fill="#91d3f5"/><path d="M11 14l5-5m9 20 5-5" stroke="white"/><path d="M20 6v26M7 19h26M3 34h34" stroke-width="3"/>',
  picture:frame+'<circle cx="26" cy="14" r="4" fill="#f4b740" stroke="none"/><path d="M7 27l9-12 8 9 4-4 5 7v4H7Z" fill="#429989" stroke="#256054" stroke-width="1.5"/>',
  fire_picture:fire,
  fire_candidate:fire+question,
  random_obstacle:'<rect x="4" y="5" width="27" height="27" rx="5" fill="#efe9ff"/><path d="M11 12h.1M24 12h.1M17 18h.1M11 25h.1" stroke="#6541a5" stroke-width="4"/>'+question,
  door_open:jamb+'<path d="M8 7l13 4v24l-13-3Z" fill="#62cda8"/><circle cx="17" cy="23" r="1"/><circle cx="30" cy="28" r="9" fill="#087756" stroke="white"/><path d="M25.5 28l3 3 6-7" fill="none" stroke="white" stroke-width="2.6"/>',
  door_closed:jamb+slab+'<circle cx="30" cy="28" r="9" fill="#a65408" stroke="white"/><path d="M26 28h8" stroke="white" stroke-width="3"/>',
  door_locked:jamb+slab+'<path d="M25 25v-4a5 5 0 0 1 10 0v4" fill="none" stroke="#991b31" stroke-width="3.5"/><rect x="21" y="23" width="18" height="14" rx="3" fill="#b51d37" stroke="white"/><path d="M30 29v3" stroke="white" stroke-width="3"/>',
  door_random:jamb+slab+question,
};
const face='<rect x="6" y="13" width="28" height="16" rx="6" fill="#6ec7bb"/><rect x="9" y="10" width="22" height="21" rx="6" fill="white"/><rect x="12" y="15" width="16" height="10" rx="4" fill="#18384b" stroke="none"/><path d="M17 19v2m6-2v2" stroke="#82f7df" stroke-width="2.6"/>';
for(const [heading,name] of ['north','east','south','west'].entries()){
  art['robot_'+name]=face+'<path transform="rotate('+heading*90+' 20 20)" d="M20 0l8 8H12Z" fill="#ffb400" stroke="#172b3a" stroke-width="1.5"/>';
}

export function roomIcon(object,candidate=false){
  if(candidate)return 'fire_candidate';
  if(object?.type==='door')return object.randomizeOnStart?'door_random':object.open?'door_open':object.locked?'door_locked':'door_closed';
  return Object.hasOwn(art,object?.type)?object.type:null;
}

export function iconMarkup(name){
  if(!Object.hasOwn(art,name))return '';
  return `<svg aria-hidden="true" focusable="false" class="room-icon" viewBox="0 0 40 40" width="80%" style="display:block;position:relative;z-index:2;pointer-events:none;max-width:54px" fill="none" stroke="#243949" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2">${art[name]}</svg>`;
}

export function drawRoomIcon(cell,icon,heading){
  const symbol=heading==null?icon:'robot_'+['north','east','south','west'][heading];
  if(!symbol)return;
  cell.dataset.icon=symbol;
  if(icon?.startsWith('door_'))cell.dataset.door=icon.slice(5);
  cell.innerHTML=iconMarkup(symbol);
  if(heading!=null&&icon==='door_open'){
    const badge=document.createElement('span');
    badge.style.cssText='position:absolute;width:44%;right:0;top:0;z-index:3;pointer-events:none';
    badge.innerHTML=iconMarkup(icon);cell.append(badge);
  }
}

export const doorLegend=[['door_open','Open'],['door_closed','Closed · unlocked'],['door_locked','Locked'],['door_random','Random at start']]
  .map(([icon,label])=>`<span style="display:inline-flex;align-items:center;gap:4px"><span style="width:29px">${iconMarkup(icon)}</span>${label}</span>`).join('');
