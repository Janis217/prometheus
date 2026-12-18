import {roomIcon,drawRoomIcon,doorLegend,iconMarkup} from './room-icons.js?v=icons-7';
import {inside,directionNames} from './room-world.js?v=icons-7';

const slot=({x,y})=>`${x},${y}`;

// Whitelist memory fields. The projection never receives the world or an action log.
export function projectMap({width,height,shape,pose,start,visible,known,visited,observedObjects,path=[]}){
  if(!visible)return null;
  const outline={width,height,shape},seen=new Set(visible),mapped=new Set(known),walked=new Set(visited);
  const objects=new Map(observedObjects.map(o=>[slot(o),o]));
  const cells=[],bySlot=new Map();
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const id=slot({x,y});
    if(!inside(outline,x,y)){cells.push({state:'outside'});continue;}
    const state=seen.has(id)?'visible':mapped.has(id)?'remembered':'unknown';
    const robot=id===slot(pose),entry=id===slot(start),visited=walked.has(id);
    const object=state==='unknown'?null:objects.get(id);
    const door=object?.type==='door';
    const symbol=roomIcon(object);
    const name=door?(object.open?'open door':object.locked?'locked door':'closed door'):
      symbol?object.type.replaceAll('_',' '):'';
    const label=[`(${x}, ${y})`,state,name,visited&&'visited',entry&&'entry',
      robot&&`robot facing ${directionNames[pose.heading]}`].filter(Boolean).join(', ');
    const cell={x,y,state,label,symbol,heading:robot?pose.heading:null,entry,visited,robot};
    cells.push(cell);bySlot.set(id,cell);
  }
  const route=[];
  for(const id of path){
    const tile=bySlot.get(id),previous=route.at(-1);
    if(!tile||tile.state==='unknown'||(!previous&&!tile.robot)||
      (previous&&Math.abs(previous.x-tile.x)+Math.abs(previous.y-tile.y)!==1))break;
    route.push(tile);
  }
  return {width,height,cells,path:route.length>1?route:[],mapped:mapped.size,total:bySlot.size,visited:walked.size};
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
    drawRoomIcon(cell,tile.symbol,tile.heading);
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
  const counts=document.createElement('p');
  counts.className='robot-map-counts';
  counts.textContent=`${map.mapped} of ${map.total} mapped · ${map.visited} visited`;
  root.append(grid,counts);
}

export const mapLegend=`<div class="robot-map-key">
  <span><i class="live-view"></i>In sight</span><span><i class="memory-view"></i>Remembered</span>
  <span><i class="unknown-view"></i>Unknown</span><span>★ Entry</span><span>● Visited</span>
  <span><i class="route-key"></i>Planned route</span>
  ${doorLegend}<span><span style="width:29px">${iconMarkup('fire_picture')}</span>Fire image</span>
</div>`;
