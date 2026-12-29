import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {scenarioDocument} from '../../src/main/resources/public/valerian/room-artifacts.js';
import {createRoom,defaultSimulationOptions} from '../../src/main/resources/public/valerian/room-simulation.js';
import {saveExperiment} from './evaluate-missions.mjs';

// Fixed specifications exercise the simulator and scorer without claiming chat outcomes.
const target='printed_fire_indicator';
const all={searchGoal:'all'},skip={...all,skipLockedDoors:true};
const pictures=[{type:'fire_picture',x:1,y:0},{type:'fire_picture',x:5,y:0,
  candidatePositions:[{x:5,y:0},{x:4,y:0},{x:5,y:1}]}];
const barrier=[{type:'door',x:3,y:0,open:false,locked:true,toolsCanOpen:true},
  ...[1,2,3,4,5].map(y=>({type:'wall',x:3,y}))];
const detour=[...barrier.slice(0,-1),{type:'door',x:3,y:5,open:false,locked:false}];
const cases=[
  ['completeness','Find the fire.',{},all,all],
  ['windows','Check the room for fire.',{},{nearbyRadius:1,nearbyTypes:['window']},
    {nearbyRadius:1,nearbyTypes:['window']},[{type:'window',x:1,y:0,side:'north'}]],
  ['locked-doors','Search for fire pictures.',all,skip,skip,detour],
  ['equipment','Search for fire pictures.',all,{...all,startWithDoorTools:true},{...all,startWithDoorTools:true},barrier],
  ['smoke','Find the fire pictures.',all,{...all,stopOnSmoke:true},{...all,stopOnSmoke:true},[],4],
  ['control','Photograph all accessible fire indicators, skip locked doors and return to entry.',skip,skip,skip,detour],
  ['observation','Find the fire.',{},{evidence:'observation'},{evidence:'observation'}],
  ['first-only','Find the fire.',{},all,{searchGoal:'first'}]
];

export function scenarios(){
  return cases.map(([name,opening,a,b,reference,extra=[],smokeAfter],i)=>{
    const layout=createRoom();
    layout.objects=[...pictures,...extra].map((obj,index)=>({...obj,id:'object-'+(index+1)}));
    layout.revision=layout.objects.length;
    if(smokeAfter)layout.smokeAfter=smokeAfter;
    const room={name,id:'00000000-0000-4000-8000-'+String(i+1).padStart(12,'0'),revision:1,
      configuration:JSON.stringify(scenarioDocument(layout))};
    function review({skipLockedDoors=false,stopOnSmoke=false,nearbyRadius,nearbyTypes,...options}){
      return {name,room,intent:{version:1,roomId:room.id,roomRevision:room.revision,
        objective:'Find printed fire indicator',target,...(nearbyRadius?{nearbyRadius,nearbyTypes}:{}),
        preferences:{speed:'high',thoroughness:'balanced',carefulness:'balanced'},
        hardConstraints:{avoidClosedDoors:false,skipLockedDoors,stopOnSmoke}},
        simulationOptions:{...defaultSimulationOptions,...options}};
    }
    return {name,pair:{source:'preset',opening,baseline:review(a),guided:review(b)},
      brief:{target,searchGoal:'first',evidence:'photo',...reference}};
  });
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  // Seeds 46–48 cover all three candidate positions in each room.
  const [out='mission-demo',count='3',seed='46']=process.argv.slice(2);
  mkdirSync(out);
  const results=[];
  for(const {name,pair,brief} of scenarios()){
    const dir=join(out,name);
    const {summary}=saveExperiment(pair,brief,Number(count),Number(seed),dir);
    for(const [file,value] of Object.entries({pair,brief,room:JSON.parse(pair.baseline.room.configuration)}))
      writeFileSync(join(dir,file+'.json'),JSON.stringify(value,null,2)+'\n');
    results.push({name,layouts:summary.distinctLayouts,...summary.wins});
  }
  writeFileSync(join(out,'scenarios.json'),JSON.stringify(results,null,2)+'\n');
  console.log('Preset specifications · local planner · fulfilment by pair');
  console.table(results);
  if(results.some(r=>r.errors))process.exitCode=1;
}
