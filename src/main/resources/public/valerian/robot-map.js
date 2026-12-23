import {roomIcon,drawRoomIcon,drawWindows,doorLegend,iconMarkup} from './room-icons.js?v=nearby-20';
import {inside,directionNames,onFloor,windowsAt} from './room-world.js?v=nearby-20';

const slot=({x,y})=>`${x},${y}`;

// Whitelist memory fields. The projection never receives the world or an action log.
export function projectMap({width,height,shape,pose,start,visible,known,visited,observedObjects,path=[],pushes=[]}){
  if(!visible)return null;
  const outline={width,height,shape},seen=new Set(visible),mapped=new Set(known),walked=new Set(visited);
  const objects=new Map(observedObjects.filter(onFloor).map(o=>[slot(o),o]));
  const cells=[],bySlot=new Map();
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const id=slot({x,y});
    if(!inside(outline,x,y)){cells.push({state:'outside'});continue;}
    const state=seen.has(id)?'visible':mapped.has(id)?'remembered':'unknown';
    const robot=id===slot(pose),entry=id===slot(start),visited=walked.has(id);
    const object=state==='unknown'?null:objects.get(id);
    const windows=state==='unknown'?[]:windowsAt({objects:observedObjects},x,y).map(o=>o.side);
    const door=object?.type==='door';
    const symbol=roomIcon(object);
    const name=door?(object.open?'open door':object.locked?'locked door':'closed door'):
      symbol?object.type.replaceAll('_',' '):'';
    const label=[`(${x}, ${y})`,state,name,...windows.map(side=>side+" wall window"),visited&&'visited',entry&&'entry',
      robot&&`robot facing ${directionNames[pose.heading]}`].filter(Boolean).join(', ');
    const cell={x,y,state,label,symbol,...(windows.length?{windows}:{}),heading:robot?pose.heading:null,entry,visited,robot};
    cells.push(cell);bySlot.set(id,cell);
  }
  const route=[];
  for(const id of path){
    const tile=bySlot.get(id),previous=route.at(-1);
    if(!tile||tile.state==='unknown'||(!previous&&!tile.robot)||
      (previous&&Math.abs(previous.x-tile.x)+Math.abs(previous.y-tile.y)!==1))break;
    route.push(tile);
  }
  // Planned furniture moves, as far as both tiles are on the robot's own map.
  const moves=pushes.map(({from,to})=>({from:bySlot.get(slot(from)),to:bySlot.get(slot(to))}))
    .filter(({from,to})=>from&&to&&from.state!=='unknown').map(({from,to})=>({from:{x:from.x,y:from.y},to:{x:to.x,y:to.y}}));
  return {width,height,cells,path:route.length>1?route:[],...(moves.length?{pushes:moves}:{}),mapped:mapped.size,total:bySlot.size,visited:walked.size};
}

export function renderRobotMap(root,map){
  root.replaceChildren();
  if(!map){
    const empty=document.createElement('p');
    empty.className='robot-map-empty';empty.textContent='Start the simulation to see what the robot discovers.';
    root.append(empty);return;
  }
  const grid=document.createElement('div');
  grid.className='robot-map-grid';
  grid.style.gridTemplateColumns=`repeat(${map.width},minmax(0,1fr))`;
  grid.setAttribute('role','group');grid.setAttribute('aria-label','Robot map tiles');
  for(const tile of map.cells){
    const cell=document.createElement('span');
    grid.append(cell);
    if(tile.state==='outside'){cell.style.visibility='hidden';continue;}
    cell.className='robot-map-cell';
    cell.dataset.tile=slot(tile);cell.dataset.state=tile.state;
    cell.setAttribute('role','img');cell.setAttribute('aria-label',tile.label);cell.title=tile.label;
    if(tile.robot)cell.classList.add('at-robot');
    if(tile.visited)cell.classList.add('visited');
    if(tile.entry)cell.classList.add('entry');
    drawRoomIcon(cell,tile.symbol,tile.heading);drawWindows(cell,tile.windows??[]);
  }
  if(map.path.length){
    const ns='http://www.w3.org/2000/svg';
    const svg=document.createElementNS(ns,'svg'),line=document.createElementNS(ns,'polyline');
    svg.setAttribute('viewBox',`0 0 ${map.width} ${map.height}`);
    svg.setAttribute('preserveAspectRatio','none');
    svg.setAttribute('role','img');
    svg.setAttribute('aria-label','Planned route '+map.path.map(slot).join(' → '));
    line.setAttribute('points',map.path.map(c=>`${c.x+.5},${c.y+.5}`).join(' '));
    svg.append(line);grid.append(svg);
  }
  if(map.pushes){
    const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
    svg.setAttribute('viewBox',`0 0 ${map.width} ${map.height}`);svg.setAttribute('preserveAspectRatio','none');
    svg.setAttribute('class','planned-pushes');svg.setAttribute('role','img');
    svg.setAttribute('aria-label','Planned furniture moves '+map.pushes.map(({from,to})=>`${slot(from)} → ${slot(to)}`).join(', '));
    for(const {from,to} of map.pushes){
      const dx=to.x-from.x,dy=to.y-from.y,x=to.x+.5,y=to.y+.5,arrow=document.createElementNS(ns,'path');
      arrow.setAttribute('d',`M${from.x+.5+dx*.35} ${from.y+.5+dy*.35}L${x} ${y}M${x-dx*.18-dy*.14} ${y-dy*.18-dx*.14}L${x} ${y}L${x-dx*.18+dy*.14} ${y-dy*.18+dx*.14}`);
      svg.append(arrow);
    }
    grid.append(svg);
  }
  const counts=document.createElement('p');
  counts.className='robot-map-counts';
  counts.textContent=`${map.mapped} of ${map.total} mapped · ${map.visited} visited`;
  root.append(grid,counts);
}

export const mapLegend=`<div class="robot-map-key">
  <span><i class="live-view"></i>In sight</span><span><i class="memory-view"></i>Remembered</span>
  <span><i class="unknown-view"></i>Unknown</span><span>★ Entry</span><span>● Visited</span>
  <span><i class="route-key"></i>Planned route</span><span><i class="push-key"></i>Planned push</span>
  ${doorLegend}<span><span style="width:29px">${iconMarkup('fire_picture')}</span>Fire image</span>
</div>`;
