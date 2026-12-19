// Plans several furniture moves ahead, using only tiles and objects the robot has observed.
import {headings,blocksMovement,isRelocatableObstacle,isLightObstacle,relocationSeconds} from './room-world.js?v=nearby-17';

const key=(x,y)=>`${x},${y}`;
const maximumStates=4000;
// Favour plans that head for the goal. Plans stay short without trying every arrangement.
const heuristicWeight=1.6;

class Heap{
  constructor(){this.items=[];}
  get size(){return this.items.length;}
  push(item){
    const a=this.items;let i=a.push(item)-1;
    while(i){const p=(i-1)>>1;if(a[p].rank<=a[i].rank)break;[a[p],a[i]]=[a[i],a[p]];i=p;}
  }
  pop(){
    const a=this.items,top=a[0],last=a.pop();
    if(a.length){
      a[0]=last;let i=0;
      for(;;){
        let m=i;const l=2*i+1,r=l+1;
        if(l<a.length&&a[l].rank<a[m].rank)m=l;
        if(r<a.length&&a[r].rank<a[m].rank)m=r;
        if(m===i)break;
        [a[m],a[i]]=[a[i],a[m]];i=m;
      }
    }
    return top;
  }
}

/**
 * view: {robot,start,known,objects,immovable,failed,canPass(door,from),moveTime,risk(object),startPenalty}
 * goals: [{x,y,...}] tiles the robot wants to stand on.
 * Returns {goal,moves:[{objectId,type,from,to,stand}],cost} with at least one move, or null.
 */
export function planClearing(view,goals){
  const tiles=[...view.known].map(slot=>{const [x,y]=slot.split(',').map(Number);return {x,y};});
  const index=new Map(tiles.map((tile,i)=>[key(tile.x,tile.y),i]));
  const robot=index.get(key(view.robot.x,view.robot.y)),start=index.get(key(view.start.x,view.start.y));
  if(robot===undefined)return null;
  const neighbours=tiles.map(({x,y})=>headings.map(([dx,dy])=>index.get(key(x+dx,y+dy))).filter(i=>i!==undefined));
  const fixed=new Set(),occupied=new Set(),doors=new Map(),pieces=[];
  for(const object of view.objects){
    const at=index.get(key(object.x,object.y));
    if(at===undefined)continue;
    if(isRelocatableObstacle(object)&&!view.immovable.includes(object.id)){pieces.push({object,at});continue;}
    occupied.add(at);
    if(object.type==='door'&&!object.open)doors.set(at,object);
    else if(blocksMovement(object))fixed.add(at);
  }
  if(!pieces.length)return null;
  const enterable=(from,to)=>!fixed.has(to)&&(!doors.has(to)||view.canPass(doors.get(to),tiles[from]));
  const cost=pieces.map(({object})=>relocationSeconds(object)+view.risk(object));
  const cheapest=Math.min(...cost);
  const failed=new Set(view.failed.map(f=>`${f.objectId}:${key(f.from.x,f.from.y)}:${key(f.destination.x,f.destination.y)}`));
  const goalAt=new Map(goals.map(goal=>[index.get(key(goal.x,goal.y)),goal]).filter(([at])=>at!==undefined&&!fixed.has(at)));
  if(!goalAt.size)return null;

  function walk(from,blocked){
    const distance=new Map([[from,0]]),queue=[from];
    for(let i=0;i<queue.length;i++)for(const next of neighbours[queue[i]]){
      if(distance.has(next)||blocked.has(next)||!enterable(queue[i],next))continue;
      distance.set(next,distance.get(queue[i])+1);queue.push(next);
    }
    return distance;
  }
  // Lower bound: the cheapest walk when every movable piece can be passed for one move.
  function estimate(from,blocked){
    const best=new Map([[from,0]]),queue=new Heap();queue.push({at:from,rank:0});
    while(queue.size){
      const {at,rank}=queue.pop();
      if(rank!==best.get(at))continue;
      if(goalAt.has(at))return rank;
      for(const next of neighbours[at]){
        if(!enterable(at,next))continue;
        const time=rank+view.moveTime+(blocked.has(next)?cheapest:0);
        if(time<(best.get(next)??Infinity)){best.set(next,time);queue.push({at:next,rank:time});}
      }
    }
    return Infinity;
  }
  const types=pieces.map(({object})=>object.type);
  const signature=(region,places)=>{
    let corner=Infinity;for(const at of region.keys())if(at<corner)corner=at;
    return corner+'|'+places.map((at,i)=>types[i]+at).sort().join();
  };
  const queue=new Heap(),done=new Set();
  const places=pieces.map(piece=>piece.at),first=estimate(robot,new Set(places));
  if(first===Infinity)return null;
  queue.push({at:robot,places,cost:0,moves:null,count:0,rank:first*heuristicWeight});
  while(queue.size&&done.size<maximumStates){
    const node=queue.pop();
    if(node.goal){
      const moves=[];for(let step=node.moves;step;step=step.previous)moves.unshift(step.move);
      return {goal:node.goal,moves,cost:node.cost};
    }
    const blocked=new Set(node.places),region=walk(node.at,blocked),id=signature(region,node.places);
    if(done.has(id))continue;
    done.add(id);
    if(node.count){
      let nearest=null;
      for(const [at,goal] of goalAt)if(region.has(at)&&(!nearest||region.get(at)<region.get(nearest.at)))nearest={at,goal};
      if(nearest){const total=node.cost+region.get(nearest.at)*view.moveTime;queue.push({...node,goal:nearest.goal,cost:total,rank:total});}
    }
    for(let piece=0;piece<pieces.length;piece++){
      const from=node.places[piece];
      const stands=neighbours[from].filter(at=>region.has(at)).sort((a,b)=>region.get(a)-region.get(b));
      if(!stands.length)continue;
      const {object}=pieces[piece];
      for(const to of neighbours[from]){
        if(blocked.has(to)||occupied.has(to)||failed.has(`${object.id}:${key(tiles[from].x,tiles[from].y)}:${key(tiles[to].x,tiles[to].y)}`))continue;
        const stand=stands.find(at=>at!==to);
        if(stand===undefined)continue;
        const next=[...node.places];next[piece]=to;
        const nextCost=node.cost+region.get(stand)*view.moveTime+cost[piece]+(to===start?view.startPenalty:0);
        const rest=estimate(stand,new Set(next));
        if(rest===Infinity)continue;
        queue.push({at:stand,places:next,cost:nextCost,count:node.count+1,rank:nextCost+rest*heuristicWeight,
          moves:{previous:node.moves,move:{objectId:object.id,type:object.type,light:isLightObstacle(object),
            from:{...tiles[from]},to:{...tiles[to]},stand:{...tiles[stand]}}}});
      }
    }
  }
  return null;
}

/** Tiles reachable when all observed furniture is ignored. Explains what furniture still hides or blocks. */
export function reachableWithoutFurniture(view){
  const known=new Set(view.known),objects=new Map(view.objects.map(object=>[key(object.x,object.y),object]));
  const seen=new Set([key(view.robot.x,view.robot.y)]),queue=[view.robot];
  for(let i=0;i<queue.length;i++)for(const [dx,dy] of headings){
    const next={x:queue[i].x+dx,y:queue[i].y+dy},slot=key(next.x,next.y),object=objects.get(slot);
    if(seen.has(slot)||!known.has(slot))continue;
    if(object&&!isRelocatableObstacle(object)&&(object.type==='door'&&!object.open?!view.canPass(object,queue[i]):blocksMovement(object)))continue;
    seen.add(slot);queue.push(next);
  }
  return seen;
}
