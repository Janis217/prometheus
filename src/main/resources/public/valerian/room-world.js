// Deterministic, browser-local demonstration. No hardware or provider calls.
export const shapes = {square:[6,6], rectangle:[8,5], l_shaped:[8,8]};
export const headings = [[0,-1],[1,0],[0,1],[-1,0]];
export const directionNames = Object.freeze(['north','east','south','west']);
const furnitureTypes = ['chair','table','bin','cabinet'];
export const randomObstacleOutcomes = Object.freeze(['empty',...furnitureTypes]);
const fixedObstacles = new Set([...furnitureTypes,'wall']);
const objectTypes = new Set([...fixedObstacles,'fire_picture','picture','door','window','random_obstacle']);
const key = (x,y) => `${x},${y}`;
export function inside(room,x,y) {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < room.width && y < room.height
    && !(room.shape === 'l_shaped' && x >= 4 && y >= 4);
}
export function createRoom(shape = 'square') {
  if (typeof shape!=='string'||!Object.hasOwn(shapes,shape)) throw new Error('Choose a supported room shape.');
  const [width,height] = shapes[shape];
  return {schemaVersion:1, revision:0, shape, width, height, smoke:false, objects:[], robot:{x:0,y:0,heading:1}};
}
export function wallSlot(room,x,y) {
  return inside(room,x,y) && headings.some(([dx,dy]) => !inside(room,x+dx,y+dy));
}
export function requiresWallSlot(type) {
  return type === 'window';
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
export function fireCandidateAt(room,x,y) {
  return room.objects.find(object => object.candidatePositions?.some(position => position.x===x&&position.y===y));
}
export function place(room,type,x,y, options = {}) {
  if (type !== 'robot' && !isRoomObjectType(type)) throw new Error('Unknown object.');
  if (!inside(room,x,y)) throw new Error('Place objects inside the room.');
  if (requiresWallSlot(type) && !wallSlot(room,x,y)) throw new Error('Choose a wall slot.');
  if (room.objects.some(item => item.x === x && item.y === y)) throw new Error('This slot is occupied.');
  if (fireCandidateAt(room,x,y)) throw new Error('This slot is reserved for a fire picture.');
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
    ||room.objects.some(object=>object.id!==excludedId&&object.x===x&&object.y===y);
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
    return (x-pose.x)*dx+(y-pose.y)*dy>=0;
  }));
}

export function perceivedObjects(room, visible) {
  return room.objects.filter(object => visible.has(key(object.x,object.y)))
    .map(({toolsCanOpen, candidatePositions, ...observed}) => observed);
}
