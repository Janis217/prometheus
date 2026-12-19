import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {startSimulation,stepSimulation,act,simulationPilotTurn,applyPilotChoice,defaultSimulationOptions} from '../../../src/main/resources/public/valerian/room-simulation.js';
import {parseScenario,runDocument,scenarioDocument} from '../../../src/main/resources/public/valerian/room-artifacts.js';
import {formatActionEvent} from '../../../src/main/resources/public/valerian/simulation-actions.js';

const room=parseScenario(readFileSync(new URL('../../../.doc/mission-smoke-room.json',import.meta.url),'utf8'));
const mission=stopOnSmoke=>({task:'inspect_room_for_printed_fire_indicator',specificationStatus:'reviewable',missionRevision:1,
  intent:{target:'printed_fire_indicator',hardConstraints:{stopOnSmoke}},simulationOptions:{...defaultSimulationOptions,searchGoal:'all'}});
function start(layout,stopOnSmoke){
  const run=startSimulation(layout,mission(stopOnSmoke),{random:()=>0.5});
  act(run,'observe',null,'simulation_start');
  return run;
}
function play(run,pilot){
  for(let i=0;i<100&&run.phase==='running';i++){
    if(pilot){
      const {candidates}=simulationPilotTurn(run);
      assert.equal(candidates.length,1);
      applyPilotChoice(run,candidates[0]);
    }else stepSimulation(run);
  }
  return run;
}
for(const pilot of [false,true]){
  test('smoke after action four preserves evidence and enforces the requested response, pilot='+pilot,()=>{
    const stop=play(start(room,true),pilot),proceed=play(start(room,false),pilot);
    assert.deepEqual(stop.events.slice(0,4),proceed.events.slice(0,4));
    assert.equal(stop.events.length,5);
    assert.equal(stop.events[4].response.code,'SMOKE_STOP');
    assert.equal(stop.phase,'partial');
    assert.deepEqual(stop.events[4].pose,stop.events[3].pose);
    assert.equal(stop.photographed.length,1);
    assert.equal(proceed.phase,'completed');
    assert.equal(proceed.photographed.length,2);
    assert.equal(proceed.room.robot.x,0);
    assert.equal(proceed.room.robot.y,0);
    const report=runDocument(stop),event=report.events[3];
    assert.deepEqual(report.initialRoom,room);
    assert.equal(report.initialRoom.smoke,false);
    assert.equal(report.finalState.smoke,true);
    assert.equal(event.perceptionAfter.visible.length,2);
    assert.match(formatActionEvent(event),/Smoke appeared/);
    assert.equal(report.events.filter(event=>event.worldChanges).length,1);
  });
  test('a smoke stop also interrupts the return trip, pilot='+pilot,()=>{
    const run=play(start({...room,smokeAfter:10},true),pilot);
    assert.equal(run.returning,true);
    assert.equal(run.phase,'partial');
    assert.equal(run.events.at(-1).response.code,'SMOKE_STOP');
    assert.equal(run.confirmed.length,2);
    assert.notEqual(run.room.robot.x,0);
  });
}
test('future visibility changes are hidden from the pilot and a late event never fires',()=>{
  const clear=structuredClone(room);delete clear.smokeAfter;
  const scheduled=start(room,true),normal=start(clear,true);
  assert.deepEqual(simulationPilotTurn(scheduled),simulationPilotTurn(normal));
  const finished=play(start({...room,smokeAfter:512},true),false);
  assert.equal(finished.phase,'completed');
  assert.equal(finished.room.smoke,false);
});
test('smoke before the first movement stops both controls without fabricated evidence',()=>{
  for(const pilot of [false,true]){
    const run=start({...room,smokeAfter:1},true);
    assert.equal(act(run,'move').response.code,'SMOKE_POLICY');
    assert.equal(run.room.robot.x,0);
    assert.equal(play(run,pilot).phase,'stopped');
    assert.deepEqual(run.confirmed,[]);
  }
  const smoky={...room,smoke:true};delete smoky.smokeAfter;
  assert.equal(play(start(smoky,true),false).events.at(-1).response.code,'SMOKE_STOP');
});
test('invalid or contradictory onset schedules are rejected at import and start',()=>{
  for(const invalid of [{...room,smoke:true},...[0,-1,513,1.5,'1',null].map(smokeAfter=>({...room,smokeAfter}))]){
    assert.throws(()=>scenarioDocument(invalid));
    assert.throws(()=>start(invalid,true));
  }
});
