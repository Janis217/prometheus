// Deterministic, browser-local demonstration. No hardware or provider calls.
export const shapes = {square:[6,6], rectangle:[8,5], l_shaped:[8,8], custom:[8,6]};
export const headings = [[0,-1],[1,0],[0,1],[-1,0]];
export const directionNames = Object.freeze(['north','east','south','west']);
const furnitureTypes = ['chair','table','bin','cabinet'];
export const randomObstacleOutcomes = Object.freeze(['empty',...furnitureTypes]);
const fixedObstacles = new Set([...furnitureTypes,'wall','debris','extinguisher','first_aid_kit']);
const objectTypes = new Set([...fixedObstacles,'alarm','exit_sign','fire_picture','picture','door','window','random_obstacle']);
const key = (x,y) => `${x},${y}`;
export function inside(room,x,y) {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < room.width && y < room.height
    && !(room.shape === 'l_shaped' && x >= 4 && y >= 4);
}
export function createRoom(shape = 'square', dimensions = {}) {
  if (typeof shape!=='string'||!Object.hasOwn(shapes,shape)) throw new Error('Choose a supported room shape.');
  const [w,h] = shapes[shape];
  const {width=w,height=h}=shape==='custom'?dimensions:{};
  if(![width,height].every(n=>Number.isInteger(n)&&n>=3&&n<=12))
    throw new Error('Choose a width and height from 3 to 12 metres.');
  return {schemaVersion:1, revision:0, shape, width, height, smoke:false, objects:[], robot:{x:0,y:0,heading:1}};
}
// A window belongs to a wall face. x,y identify the adjoining floor, never an occupied slot.
export const onFloor=object=>object.type!=='window';
export const floorAt=(room,x,y)=>room.objects.find(o=>onFloor(o)&&o.x===x&&o.y===y);
export const windowsAt=(room,x,y)=>room.objects.filter(o=>!onFloor(o)&&o.x===x&&o.y===y);
export function wallSides(room,x,y){
  if(!inside(room,x,y)||floorAt(room,x,y)?.type==='wall')return [];
  return directionNames.filter((side,i)=>{
    const [dx,dy]=headings[i];
    return !inside(room,x+dx,y+dy)||floorAt(room,x+dx,y+dy)?.type==='wall';
  });
}
export function wallSlot(room,x,y){return wallSides(room,x,y).length>0;}
export function windowSide(room,x,y,side){
  // Old rooms used a boundary tile. Resolve corners clockwise from north.
  if(side===undefined)side=directionNames.find((_,i)=>!inside(room,x+headings[i][0],y+headings[i][1]));
  if(!wallSides(room,x,y).includes(side))throw new Error('Choose a wall slot on the perimeter or an interior wall.');
  return side;
}
export function removeObject(room,object){
  room.objects=room.objects.filter(item=>item!==object);
  if(object.type==='wall')room.objects=room.objects.filter(item=>onFloor(item)||wallSides(room,item.x,item.y).includes(item.side));
  if(room.obstacleMoves)room.obstacleMoves=room.obstacleMoves.filter(move=>move.objectId!==object.id);
  room.revision++;
}
export function isRoomObjectType(type) {
  return objectTypes.has(type);
}
export function validateObstacleOutcomes(outcomes) {
  const choices=Array.isArray(outcomes)?[...outcomes]:[];
  if(choices.length<2||choices.length>randomObstacleOutcomes.length
    ||choices.some(type=>!randomObstacleOutcomes.includes(type))||new Set(choices).size!==choices.length)
    throw new Error('Choose at least two distinct outcomes for the random obstacle tile.');
  return choices;
}
export const variableTypes=Object.freeze(['fire_picture','picture','extinguisher','first_aid_kit','exit_sign','alarm','debris']);
export function candidateAt(room,x,y) {
  return room.objects.find(object => object.candidatePositions?.some(position => position.x===x&&position.y===y));
}
export function place(room,type,x,y, options = {}) {
  if (type !== 'robot' && !isRoomObjectType(type)) throw new Error('Unknown object.');
  if (!inside(room,x,y)) throw new Error('Place objects inside the room.');
  if(type==='window'){
    const side=windowSide(room,x,y,options.side);
    if(windowsAt(room,x,y).some(item=>item.side===side))throw new Error('This wall already has a window.');
    room.objects.push({id:`object-${++room.revision}`,type,x,y,side});
    return;
  }
  if (floorAt(room,x,y)||(type==='wall'&&windowsAt(room,x,y).length)) throw new Error('This slot is occupied.');
  if (candidateAt(room,x,y)) throw new Error('This slot is reserved for a possible starting position.');
  if (type !== 'robot' && room.robot.x === x && room.robot.y === y) throw new Error('Move the robot first.');
  if (type === 'door' && options.opensToward !== undefined && !directionNames.includes(options.opensToward))
    throw new Error('Choose a cardinal direction for the door swing.');
  if (type === 'robot') room.robot = {x,y,heading:room.robot.heading};
  else room.objects.push({id:`object-${room.revision+1}`,type,x,y,
    ...(type === 'door' ? {locked:!!options.locked,open:!!options.open,
      ...(options.opensToward ? {opensToward:options.opensToward} : {}),
      ...(options.randomizeOnStart ? {randomizeOnStart:true} : {}),
      ...(typeof options.toolsCanOpen === 'boolean' ? {toolsCanOpen:options.toolsCanOpen} : {})} : {}),
    ...(type==='random_obstacle'?{outcomes:validateObstacleOutcomes(options.outcomes)}:{})});
  room.revision++;
}
export function blocksMovement(object) {
  return fixedObstacles.has(object?.type) || (object?.type === 'door' && !object.open);
}
export function isLightObstacle(object) {
  return object?.type==='chair'||object?.type==='bin';
}
export function relocationSeconds(object) {
  return isLightObstacle(object)?2:6;
}
export function isRelocatableObstacle(object) {
  return furnitureTypes.includes(object?.type);
}
export function occupiedAt(room,x,y,excludedId) {
  return (room.robot.x===x&&room.robot.y===y)
    ||room.objects.some(object=>onFloor(object)&&object.id!==excludedId&&object.x===x&&object.y===y);
}
export function doorOpeningMethod(door,approach) {
  if(!door?.opensToward)return undefined;
  const [dx,dy]=headings[directionNames.indexOf(door.opensToward)];
  const x=approach.x-door.x,y=approach.y-door.y;
  if(x===dx&&y===dy)return 'pull';
  if(x===-dx&&y===-dy)return 'push';
  return null;
}
export function opaque(room,x,y) {
  return !inside(room,x,y) || room.objects.some(o => o.x === x && o.y === y
    && (o.type === 'wall' || o.type === 'cabinet' || (o.type === 'door' && !o.open)));
}
// Saved scenario data, never executable callbacks. Action numbers are one-based.
export function validateSightRange(room){
  if(room.sightRange!==undefined&&(!Number.isInteger(room.sightRange)||room.sightRange<1||room.sightRange>16))
    throw new Error('Choose a clear-air sight range of 1–16 metres or leave it blank.');
}
export function validateSmokeSchedule(room){
  if(room.smokeAfter===undefined)return;
  if(room.smoke||!Number.isSafeInteger(room.smokeAfter)||room.smokeAfter<1||room.smokeAfter>512)
    throw new Error('Schedule smoke after action 1–512 in an initially clear room.');
}
export function obstacleMoves(room, input=room.obstacleMoves){
  if(input===undefined)return [];
  if(!Array.isArray(input)||input.length>32)throw new Error('Use at most 32 scheduled obstacle moves.');
  const seen=new Set();
  return input.map(move=>{
    const object=room.objects.find(item=>item.id===move?.objectId);
    const identity=`${move?.action}:${move?.objectId}`;
    if(!object||!['chair','table'].includes(object.type)||!Number.isSafeInteger(move.action)||move.action<1||move.action>512
      ||!inside(room,move.x,move.y)||seen.has(identity))
      throw new Error('Each obstacle move needs a chair/table, action 1–512, an inside destination and a unique object/action pair.');
    seen.add(identity);
    return {action:move.action,objectId:object.id,x:move.x,y:move.y};
  });
}
export function applyObstacleMoves(room, action){
  return (room.obstacleMoves||[]).filter(move=>move.action===action).map(move=>{
    const object=room.objects.find(item=>item.id===move.objectId);
    const from={x:object.x,y:object.y},to={x:move.x,y:move.y};
    const occupied=occupiedAt(room,to.x,to.y,object.id);
    if(!occupied)Object.assign(object,to);
    return {objectId:object.id,action,from,to,status:occupied?'blocked':'applied',
      reason:occupied?'Destination occupied; obstacle stayed in place.':'Scheduled obstacle move applied.'};
  });
}
// Grid ray traversal accounts for room boundaries, interior walls and closed doors.
function lineOfSight(room,from,to) {
  const dx = to.x-from.x, dy = to.y-from.y, steps = Math.max(Math.abs(dx),Math.abs(dy))*4;
  let previous = from;
  for (let i=1; i<=steps; i++) {
    const cell = {x:Math.round(from.x+dx*i/steps),y:Math.round(from.y+dy*i/steps)};
    if (cell.x !== previous.x && cell.y !== previous.y
      && (opaque(room,previous.x,cell.y) || opaque(room,cell.x,previous.y))) return false;
    if (cell.x === to.x && cell.y === to.y) return true;
    if (opaque(room,cell.x,cell.y)) return false;
    previous = cell;
  }
  return true;
}
export function visibleCells(room) {
  const pose = room.robot, cells = [key(pose.x,pose.y)];
  const [dx,dy] = headings[pose.heading];
  if (room.smoke) {
    if (inside(room,pose.x+dx,pose.y+dy)) cells.push(key(pose.x+dx,pose.y+dy));
    return new Set(cells);
  }
  for (let y=0;y<room.height;y++) for (let x=0;x<room.width;x++)
    if (inside(room,x,y) && lineOfSight(room,pose,{x,y})) cells.push(key(x,y));
  // A ray to the centre of a wall tile can hit the neighbouring wall first.
  // Along a straight sightline its near face is still visible from the aisle.
  for(const [sx,sy] of headings){
    for(let x=pose.x+sx,y=pose.y+sy;!opaque(room,x,y);x+=sx,y+=sy){
      for(const side of [-1,1]){
        const faceX=x+side*sy,faceY=y+side*sx;
        if(inside(room,faceX,faceY)&&opaque(room,faceX,faceY))cells.push(key(faceX,faceY));
      }
    }
  }
  // Human-scale peripheral vision covers the forward half-plane.
  return new Set(cells.filter(slot=>{
    const [x,y]=slot.split(',').map(Number);
    return (x-pose.x)*dx+(y-pose.y)*dy>=0 && (!room.sightRange||Math.hypot(x-pose.x,y-pose.y)<=room.sightRange);
  }));
}

export function perceivedObjects(room, visible) {
  return room.objects.filter(object => visible.has(key(object.x,object.y)))
    .map(({toolsCanOpen, candidatePositions, ...observed}) => observed);
}
