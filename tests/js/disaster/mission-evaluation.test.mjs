import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {scenarios} from '../../disaster/mission-scenarios.mjs';
import {evaluate,saveExperiment} from '../../disaster/evaluate-missions.mjs';
import {defaultSimulationOptions,startSimulation,act} from '../../../src/main/resources/public/valerian/room-simulation.js';
import {scenarioDocument} from '../../../src/main/resources/public/valerian/room-artifacts.js';

const brief={target:'printed_fire_indicator',searchGoal:'all',evidence:'photo'};
function review(searchGoal,smoke=false){
  const layout={schemaVersion:1,revision:3,shape:'square',width:6,height:6,smoke:false,
    ...(smoke?{smokeAfter:4}:{}),robot:{x:0,y:0,heading:1},objects:[
      {id:'object-1',type:'fire_picture',x:1,y:0},
      {id:'object-2',type:'fire_picture',x:5,y:0,candidatePositions:[{x:5,y:0},{x:4,y:0}]}]};
  return {name:'Test',room:{name:'Test room',id:'room',revision:3,configuration:JSON.stringify(scenarioDocument(layout))},
    intent:{version:1,objective:'Find printed fire indicator',roomId:'room',roomRevision:3,target:brief.target,
      preferences:{speed:'high',thoroughness:'balanced',carefulness:'balanced'},
      hardConstraints:{avoidClosedDoors:false,skipLockedDoors:false,stopOnSmoke:false}},
    simulationOptions:{...defaultSimulationOptions,searchGoal}};
}

test('24 reproducible pairs score the independent brief, even if both missions completed',()=>{
  const pair={baseline:review('first'),guided:review('all')};
  const result=evaluate(pair,brief);
  assert.deepEqual(evaluate(pair,brief),result);
  assert.equal(result.rows.length,48);
  assert.equal(result.summary.distinctLayouts,2);
  assert.equal(result.summary.metrics.fulfilled.pairedDifference.mean,1);
  assert.equal(result.summary.metrics.detectionRate.A.mean,0.5);
  assert.equal(result.summary.metrics.detectionRate.B.mean,1);
  assert.equal(result.rows[0].phase,'completed');
  assert.equal(result.rows[1].phase,'completed');
  assert.ok(result.rows[1].moves>0&&result.rows[1].turns>0);
  assert.equal(evaluate(pair,{...brief,searchGoal:'first'},1).summary.metrics.fulfilled.pairedDifference.mean,-1);
});

test('identical reviews tie, including with simulated smoke',()=>{
  const pair={baseline:review('all',true),guided:review('all',true)};
  const control=evaluate(pair,brief,3);
  for(const metric of Object.values(control.summary.metrics))assert.equal(metric.pairedDifference.mean,0);
  pair.guided.intent.hardConstraints.stopOnSmoke=true;
  const {rows}=evaluate(pair,{...brief,stopOnSmoke:true},1);
  assert.equal(rows[1].phase,'partial');
  assert.deepEqual(rows.map(r=>r.fulfilled),[0,1]);
});

test('reject incompatible rooms, unsupported rules and malformed briefs',()=>{
  const pair={baseline:review('first'),guided:review('all',true)};
  assert.throws(()=>evaluate(pair,brief),/same room/);
  assert.throws(()=>evaluate(pair,{...brief,unknown:true}),/Invalid brief/);
  pair.guided.intent.instructions='Turn left';
  assert.throws(()=>evaluate(pair,brief),/AI pilot/);
});

test('an early smoke stop retains evidence but cannot excuse a wrong evidence type',()=>{
  const pair={baseline:review('all',true),guided:review('all',true)};
  for(const r of Object.values(pair))r.intent.hardConstraints.stopOnSmoke=true;
  pair.baseline.simulationOptions.evidence='observation';
  const {rows}=evaluate(pair,{...brief,stopOnSmoke:true},1);
  assert.deepEqual(rows.map(r=>r.fulfilled),[0,1]);
  assert.deepEqual(rows.map(r=>r.constraintsMet),[1,1]);
  assert.deepEqual(rows.map(r=>r.actionsAfterSmoke),[0,0]);
});

test('a wider complete report can answer the question without an explicit type filter',()=>{
  const {pair,brief}=scenarios().find(s=>s.name==='windows');
  pair.guided.intent.nearbyRadius=2;
  delete pair.guided.intent.nearbyTypes;
  const {rows}=evaluate(pair,brief,1);
  assert.equal(rows[1].specificationMatch,0);
  assert.equal(rows[1].completeReports,1);
  assert.equal(rows[1].fulfilled,1);
});

test('an independent target subset and a blocked mission retain their denominators',()=>{
  const pair={baseline:review('first'),guided:review('first'),clarificationCount:2};
  pair.guided.simulationOptions.stepLimit=1;
  const result=evaluate(pair,{...brief,targetIds:['object-1']},2,0xffffffff);
  assert.equal(result.rows[0].fulfilled,1);
  assert.equal(result.rows[0].detectionRate,1);
  assert.equal(result.rows[1].phase,'partial');
  assert.equal(result.rows[1].fulfilled,0);
  assert.equal(result.rows[2].seed,0);
  assert.equal(result.summary.metrics.clarificationCount.pairedDifference.mean,2);
  assert.equal(result.summary.wins.baseline,2);
  const errors=evaluate(pair,{...brief,targetIds:['missing']},2);
  assert.equal(errors.summary.wins.errors,2);
  assert.equal(errors.summary.metrics.fulfilled.A.n,2);
  assert.equal(errors.summary.metrics.fulfilled.A.mean,0);
  assert.match(errors.rows[1].error,/absent/);
  assert.throws(()=>evaluate(pair,{...brief,targetIds:['object-1','object-1']}),/Invalid brief/);
});

test('planner draws do not change a seeded heavy obstacle outcome',()=>{
  const room=JSON.parse(review('first').room.configuration).room;
  room.objects=[{id:'object-1',type:'table',x:1,y:0}];
  const spec={task:'inspect_room_for_printed_fire_indicator',specificationStatus:'reviewable'};
  const relocate=(seed,extra)=>{
    const run=startSimulation(room,spec,{seed});
    for(let i=0;i<extra;i++)run.random();
    return act(run,'relocate_obstacle','object-1','operator_event',{destination:{x:1,y:1}}).response;
  };
  const codes=new Set();
  for(let seed=0;seed<30;seed++){
    const result=relocate(seed,0);
    assert.deepEqual(relocate(seed,9),result);
    codes.add(result.code);
  }
  assert.ok(codes.has('OBSTACLE_IMMOVABLE')&&codes.has('OK'));
});

test('exports are exclusive and a matching checkpoint resumes without repeating rows',()=>{
  mkdirSync('target',{recursive:true});
  const dir=mkdtempSync(join('target','pair-test-'));
  try{
    const pair={baseline:review('first'),guided:review('all')};
    const complete=evaluate(pair,brief,3);
    writeFileSync(join(dir,'experiment-config.json'),JSON.stringify({pair,brief,count:3,seed:42}));
    writeFileSync(join(dir,'pairs.jsonl'),JSON.stringify(complete.rows.slice(0,2))+'\n');
    assert.throws(()=>saveExperiment(pair,brief,3,43,dir,{resume:true}),/original/);
    assert.deepEqual(saveExperiment(pair,brief,3,42,dir,{resume:true}),complete);
    assert.equal(readFileSync(join(dir,'runs.csv'),'utf8').trim().split('\n').length,7);
    assert.equal(readFileSync(join(dir,'pairs.jsonl'),'utf8').trim().split('\n').length,3);
    assert.deepEqual(JSON.parse(readFileSync(join(dir,'summary.json'),'utf8')),complete.summary);
    assert.throws(()=>saveExperiment(pair,brief,3,42,dir),/EEXIST/);
    assert.throws(()=>saveExperiment(pair,brief,3,42,dir,{resume:true}),/final results/);
  }finally{rmSync(dir,{recursive:true});}
});
