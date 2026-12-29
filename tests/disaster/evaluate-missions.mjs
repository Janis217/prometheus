import {readFileSync,writeFileSync,mkdirSync,appendFileSync,existsSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {join,dirname} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {act,startSimulation,stepSimulation} from '../../src/main/resources/public/valerian/room-simulation.js';
import {runDocument} from '../../src/main/resources/public/valerian/room-artifacts.js';
import {validateBrief,score,assessSpecification} from '../../src/main/resources/public/valerian/mission-scoring.js';
import {taskSpecification} from '../../src/main/resources/public/valerian/task-specification.js';

function prepare(review){
  if(!review?.room||!review.intent||!review.simulationOptions)throw Error('Both validated mission reviews are required.');
  if(review.intent.instructions)throw Error('Movement instructions require the AI pilot. The local experiment cannot evaluate them.');
  const mission={simulationOnly:true,missionType:'fire_hotspot_inspection',environment:'indoor_flat',
    objective:'Find printed fire indicator',revision:review.configuredRevision??1};
  const spec=taskSpecification(mission,{savedRoom:review.room,intent:review.intent,options:review.simulationOptions});
  if(spec.specificationStatus!=='reviewable')throw Error('Invalid mission or room binding.');
  return spec;
}

function simulate(run){
  const spec=run.specification;
  act(run,'observe',null,'simulation_start');
  while(run.phase==='running'){
    if(run.events.length>spec.simulationOptions.stepLimit+2)throw Error('Planner exceeded the step limit.');
    stepSimulation(run);
  }
  return runDocument(run);
}

function stats(values){
  if(!values.length)return {n:0,mean:null,sd:null};
  const mean=values.reduce((a,b)=>a+b,0)/values.length;
  const sd=values.length>1?Math.sqrt(values.reduce((n,x)=>n+(x-mean)**2,0)/(values.length-1)):null;
  return {n:values.length,mean,sd};
}

export function evaluate(pair,brief,count=24,seed=42,checkpoint=()=>{},completed=[]){
  validateBrief(brief);
  if(!Number.isInteger(count)||count<1||count>10000||!Number.isInteger(seed)||seed<0||seed>0xffffffff)
    throw Error('Choose 1 to 10000 pairs and an unsigned 32-bit seed.');
  const a=prepare(pair.baseline),b=prepare(pair.guided);
  if(a.room.savedRoomId!==b.room.savedRoomId||a.room.savedRoomRevision!==b.room.savedRoomRevision||
    !isDeepStrictEqual(a.room.configuration,b.room.configuration))throw Error('Choose the same room and revision for both arms.');
  if(pair.clarificationCount!=null&&(!Number.isSafeInteger(pair.clarificationCount)||pair.clarificationCount<0))
    throw Error('Invalid clarification count.');
  const rows=[],layouts=new Set();
  const wins={baseline:0,guided:0,tied:0,errors:0};
  for(let i=0;i<count;i++){
    const key=(seed+i)>>>0;
    const runs=[a,b].map(spec=>startSimulation(spec.room.configuration,spec,{seed:key}));
    if(!isDeepStrictEqual(runs[0].room,runs[1].room))throw Error('Initial layouts differ for seed '+key);
    layouts.add(JSON.stringify(runs[0].room));
    const results=completed[i]??runs.map((run,index)=>{
      const row={pair:i+1,seed:key,condition:index?'B':'A',controller:'local',model:'none',
        clarificationCount:pair.clarificationCount==null?null:index?pair.clarificationCount:0};
      try{return {...row,...score(simulate(run),brief),error:''};}
      catch(error){
        return {...row,phase:'error',error:error.message,fulfilled:0,completed:0,steps:run.autonomousSteps,seconds:run.elapsedSeconds};
      }
    });
    const [left,right]=results;
    const winner=results.some(r=>r.phase==='error')?'errors':left.fulfilled===right.fulfilled?'tied':
      left.fulfilled?'baseline':'guided';
    wins[winner]++;
    rows.push(...results);
    if(i>=completed.length)checkpoint(results);
  }
  const metrics={};
  for(const k of new Set(rows.flatMap(Object.keys))){
    if(['pair','seed'].includes(k)||!rows.some(r=>Number.isFinite(r[k])))continue;
    const left=[],right=[],differences=[];
    for(let i=0;i<rows.length;i+=2){
      const x=rows[i][k],y=rows[i+1][k];
      if(Number.isFinite(x))left.push(x);
      if(Number.isFinite(y))right.push(y);
      if(Number.isFinite(x)&&Number.isFinite(y))differences.push(y-x);
    }
    metrics[k]={A:stats(left),B:stats(right),pairedDifference:stats(differences)};
  }
  return {rows,summary:{controller:'local',model:'none',source:pair.source??'provided',count,seed,distinctLayouts:layouts.size,brief,wins,
    specificationFields:{A:assessSpecification(a,brief),B:assessSpecification(b,brief)},metrics}};
}

function csvCell(value){
  const text=String(value??'');
  return /[",\n\r]/.test(text)?'"'+text.replaceAll('"','""')+'"':text;
}

export function saveExperiment(pair,brief,count,seed,out,{resume=false}={}){
  // Exclusive directory creation protects old results. Each completed pair is recoverable
  // even if the process is interrupted before writing the final CSV.
  const config={pair,brief,count,seed};
  const journal=join(out,'pairs.jsonl'),configFile=join(out,'experiment-config.json');
  let completed=[];
  if(resume){
    if(existsSync(join(out,'summary.json'))||existsSync(join(out,'runs.csv')))
      throw Error('This directory already contains final results.');
    if(!isDeepStrictEqual(config,JSON.parse(readFileSync(configFile,'utf8'))))
      throw Error('Resume requires the original pair, brief, count and seed.');
    const log=existsSync(journal)?readFileSync(journal,'utf8'):'';
    if(log&&!log.endsWith('\n'))throw Error('Incomplete last checkpoint. Preserve the folder and restart in a new directory.');
    completed=log.trimEnd().split('\n').filter(Boolean).map(line=>JSON.parse(line));
    if(completed.length>count||completed.some((rows,i)=>!Array.isArray(rows)||rows.length!==2||
      rows.some((row,j)=>row.pair!==i+1||row.seed!==((seed+i)>>>0)||row.condition!==(j?'B':'A'))))
      throw Error('The checkpoint does not match this sequence of pairs.');
  }
  let started=resume;
  const result=evaluate(pair,brief,count,seed,results=>{
    if(!started){
      mkdirSync(dirname(out),{recursive:true});
      mkdirSync(out);
      writeFileSync(configFile,JSON.stringify(config,null,2)+'\n');
      started=true;
    }
    appendFileSync(journal,JSON.stringify(results)+'\n');
  },completed);
  const {rows,summary}=result;
  const keys=[...new Set(rows.flatMap(Object.keys))];
  writeFileSync(join(out,'runs.csv'),[keys.join(','),...rows.map(r=>keys.map(k=>csvCell(r[k])).join(','))].join('\n')+'\n');
  writeFileSync(join(out,'summary.json'),JSON.stringify(summary,null,2)+'\n');
  return result;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [input,reference,repeats='24',seed='42',out='mission-results',mode]=process.argv.slice(2);
  try{
    if(!input||!reference||mode&&mode!=='--resume')throw Error('Usage: npm run evaluate:missions -- pair.json brief.json [pairs] [seed] [output-directory] [--resume]');
    const read=file=>JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
    const {summary}=saveExperiment(read(input),read(reference),Number(repeats),Number(seed),out,{resume:mode==='--resume'});
    console.log('Local planner | pairs:',summary.count,'| distinct layouts:',summary.distinctLayouts,'| results:',out);
    if(summary.distinctLayouts===1)console.warn('Only one layout was observed. Repetition alone does not add independent scenarios.');
    console.log('Fulfilment comparison',summary.wins);
    console.table(Object.entries(summary.metrics).map(([metric,m])=>({metric,A:m.A.mean,B:m.B.mean,'B minus A':m.pairedDifference.mean})));
    if(summary.wins.errors)process.exitCode=1;
  }catch(error){
    console.error(error.code==='EEXIST'?'Output already exists. Choose a new results directory.':error.message);
    process.exitCode=1;
  }
}
