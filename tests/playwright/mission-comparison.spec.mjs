import {test,expect} from './fixtures/offline-ui-assets.mjs';
import {readFile,writeFile} from 'node:fs/promises';
import {scenarios} from '../disaster/mission-scenarios.mjs';
import {evaluate,saveExperiment} from '../disaster/evaluate-missions.mjs';

const {pair,brief}=scenarios()[0];
test('Station 7 can be selected twice without duplicating the room and works in local mode',async({page,request})=>{
  const code=process.env.PROMETHEUS_OFFLINE_ROOM_CODE;
  test.skip(!code,'Requires an offline test scope.');
  const headers={'X-Prometheus-Access-Code':code};
  const created=await request.post('/demo/agents',{headers,data:{agentDefinitionKey:'core.disaster_mission_configuration'}});
  expect(created.status()).toBe(201);
  const id=(await created.json()).id;
  try{
    await page.goto('/');
    await page.evaluate(code=>sessionStorage.setItem('prometheus.valerian.accessCode',code),code);
    await page.goto('/valerian/cockpit.html?setup=mission&agentId='+id);
    const sample=page.getByTestId('mission-test-room');
    await sample.click();
    await expect(page.getByTestId('mission-room-preview')).toContainText('Station 7');
    await sample.click();
    await expect(sample).toBeEnabled();
    await expect(page.getByTestId('mission-saved-room').locator('option')).toHaveCount(2);
    const input=page.getByTestId('mission-chat-input');
    await input.fill('Find the fire.');
    await input.press('Enter');
    await expect(page.getByTestId('mission-local-mode')).toBeVisible();
    await expect(page.getByTestId('mission-chat-status')).toContainText('first one');
    await input.fill('Photograph all accessible fire indicators. Use the defaults.');
    await input.press('Enter');
    await page.getByTestId('mission-chat-save').click();
    await expect(page.getByTestId('saved-mission-summary')).toContainText('Station 7');
    await page.goto('/valerian/simulation.html?mission='+id);
    await expect(page.locator('#condition-description')).toContainText('Local planner');
    await page.clock.install();
    await page.locator('#room-seed').fill('42');
    await page.locator('#start').click();
    await expect(page.locator('#player-phase')).toHaveText('Running');
    await page.clock.runFor(40000);
    await expect(page.locator('#player-phase')).toHaveText('Completed');
    await expect(page.locator('#run-observed')).toContainText('2 photos');
  }finally{await request.delete('/demo/agents/'+id,{headers});}
});
async function download(page,button){
  const file=page.waitForEvent('download');
  await button.click();
  return JSON.parse(await readFile(await (await file).path(),'utf8'));
}

test('both reviewed specifications run only on Start and are scored after execution',async({page})=>{
  const savedMission={...pair.guided,intent:{...pair.guided.intent,nearbyRadius:1},configuredRevision:1,baseline:{initialMessage:pair.opening,
    intent:pair.baseline.intent,simulationOptions:pair.baseline.simulationOptions},clarificationCount:2};
  const mission=JSON.stringify({missionType:'fire_hotspot_inspection',environment:'indoor_flat',
    objective:pair.guided.intent.objective,revision:1,simulationOnly:true});
  await page.route('**/demo/agents/*/mission-review',route=>route.fulfill({json:{mission,savedMission}}));
  await page.goto('/');
  await page.evaluate(()=>sessionStorage.setItem('prometheus.valerian.accessCode','test'));
  await page.goto('/valerian/simulation.html?mission=00000000-0000-4000-8000-000000000002');
  await expect(page.locator('#player-phase')).toHaveText('Ready');
  await page.clock.install();
  const reports=[];
  await page.locator('#room-seed').fill('42');
  for(const condition of ['A','B']){
    await page.locator('#condition').selectOption(condition);
    await expect(page.locator('#player-phase')).toHaveText(condition==='A'?'Ready':'Completed');
    await page.locator('#start').click();
    await expect(page.locator('#player-phase')).toHaveText('Running');
    await page.clock.runFor(20000);
    await expect(page.locator('#player-phase')).toHaveText('Completed');
    await expect(page.locator('#surroundings')).toBeVisible({visible:condition==='B'});
    await expect(page.locator('#adjust-mission')).toHaveAttribute('href',/revise=1/);
    await page.locator('#brief-file').setInputFiles({name:'brief.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(brief))});
    await expect(page.locator('#brief-result')).toContainText(condition==='A'?'intention missed':'intention fulfilled');
    const report=await download(page,page.locator('#export-run'));
    expect(report.specification.condition).toBe(condition);
    expect(report.evaluation.metrics.fulfilled).toBe(condition==='A'?0:1);
    expect(report.specification.clarificationCount).toBe(condition==='A'?0:2);
    reports.push(report);
  }
  expect(reports[0].initialRoom).toEqual(reports[1].initialRoom);
});

test('offline chat saves an independent baseline and its export works in the runner',async({page,request})=>{
  const code=process.env.PROMETHEUS_OFFLINE_ROOM_CODE;
  test.skip(!code,'Requires a dedicated offline local planner scope.');
  let id;
  try{
    await page.goto('/valerian/rooms.html');
    await page.evaluate(async ({code,layout})=>{
      const {saveLibraryRoom}=await import('/valerian/room-library.js?v=nearby-20');
      saveLibraryRoom(localStorage,{name:'Two indicators',room:layout});
      sessionStorage.setItem('prometheus.valerian.accessCode',code);
    },{code,layout:JSON.parse(pair.guided.room.configuration).room});
    await page.goto('/');await page.locator('#start-mission').click();
    await expect(page.getByTestId('mission-chat')).toBeVisible();
    id=new URL(page.url()).searchParams.get('agentId');
    await page.getByTestId('mission-capabilities-toggle').click();
    await expect(page.getByTestId('mission-capabilities-panel')).toBeVisible();
    await page.getByTestId('mission-capabilities-close').click();
    await page.getByTestId('mission-saved-room').selectOption({index:1});
    const say=async message=>{
      await page.getByTestId('mission-chat-input').fill(message);
      const response=page.waitForResponse(r=>r.url().endsWith('/mission-chat'));
      await page.getByTestId('mission-chat-send').click();
      expect((await response).ok()).toBe(true);
    };
    await say('Find the fire.');
    await expect(page.getByTestId('mission-chat-suggestions')).toBeVisible();
    await say('Photograph all accessible fire indicators. Use the defaults for everything else.');
    const exportButton=page.getByTestId('mission-review-download-pair');
    if(!await exportButton.count())await say('Use the defaults');
    const data=await download(page,exportButton);
    await writeFile(test.info().outputPath('pair.json'),JSON.stringify(data,null,2));
    expect(data.opening).toBe('Find the fire.');
    expect(data.clarificationCount).toBeGreaterThan(0);
    expect(evaluate(data,brief,1).rows.map(row=>row.fulfilled)).toEqual([0,1]);
    await page.getByTestId('mission-chat-save').click();
    await expect(page.getByTestId('mission-chat')).toHaveCount(0);
    const review=await request.get('/demo/agents/'+id+'/mission-review',{headers:{'X-Prometheus-Access-Code':code}});
    const {savedMission}=await review.json();
    expect(savedMission.baseline.simulationOptions.searchGoal).toBe('first');
    expect(savedMission.simulationOptions.searchGoal).toBe('all');
    expect(savedMission.clarificationCount).toBe(data.clarificationCount);
    await page.goto('/valerian/simulation.html?mission='+id);
    await expect(page.locator('#player-phase')).toHaveText('Ready');
    await page.clock.install();await page.locator('#start').click();
    await expect(page.locator('#player-phase')).toHaveText('Running');
    await page.clock.runFor(20000);
    await expect(page.locator('#run-observed')).toContainText('2 photos');
    await page.goto('/valerian/'+await page.locator('#adjust-mission').getAttribute('href'));
    await expect(page.getByTestId('mission-chat-draft')).toContainText(/search goal\s*all/i);
  }finally{
    if(id)await request.delete('/demo/agents/'+id,{headers:{'X-Prometheus-Access-Code':code}});
  }
});

test('eight offline conversations yield independently scored pairs',async({request})=>{
  const results=[];
  const code=process.env.PROMETHEUS_OFFLINE_ROOM_CODE;
  test.skip(!code,'Requires a dedicated offline local planner scope.');
  // Each script is fixed before extraction. Only operator messages and the room
  // are sent to chat. The evaluator receives the brief after the final answer.
  const scripts={
    completeness:['Find the fire.','Photograph all accessible fire indicators.'],
    windows:['Find the fire picture.','Photograph the first one. Check for nearby windows within 1 tile.'],
    'locked-doors':['Find all the fire pictures.','Take a photo. Skip locked doors.'],
    equipment:['Search for fire pictures.','Photograph all fire indicators. Carry door tools from the start.'],
    smoke:['Find the fire pictures.','Take photos. Stop if smoke appears.'],
    control:['Photograph all accessible fire indicators, skip locked doors and return to the starting position.'],
    observation:['Find a fire picture.','Stop at the first. Observation only.'],
    'first-only':['Search for a fire indicator.','Photograph the first fire indicator.'],
  };
  const headers={'X-Prometheus-Access-Code':code};
  for(const {name,pair:scenario,brief} of scenarios()){
    const created=await request.post('/demo/agents',{headers,data:{agentDefinitionKey:'core.disaster_mission_configuration'}});
    expect(created.status()).toBe(201);
    const base='/demo/agents/'+(await created.json()).id;
    try{
      const history=[];
      let reply,baseline;
      const [opening,...answers]=scripts[name];
      for(const message of [opening,...answers,'Use the defaults']){
        if(message==='Use the defaults'&&reply.feedback.review)break;
        const response=await request.post(base+'/mission-chat',{headers,data:{room:scenario.guided.room,
          message,history,draft:reply?.draft??{},choices:reply?.choices??[],previousSuggestions:reply?.suggestions??[]}});
        expect(response.status(),name).toBe(200);
        reply=await response.json();
        if(!history.length)baseline=reply.baseline;
        history.push({role:'operator',text:message},{role:'robot',text:reply.feedback.message});
      }
      expect(baseline,name+' single prompt').toBeTruthy();
      expect(reply.feedback.review,name+' '+reply.feedback.message).toBeTruthy();
      const pair={source:'offline-chat',opening,baseline,guided:reply.feedback.review,clarificationCount:reply.clarificationCount};
      // Use the same three distinct starting positions for every conversation.
      const {summary}=saveExperiment(pair,brief,3,46,test.info().outputPath(name));
      results.push({name,opening,summary});
      expect(summary.distinctLayouts,name).toBe(3);
      expect(summary.wins.errors,name).toBe(0);
      if(name==='control')expect(summary.wins.tied).toBe(3);
    }finally{
      await request.delete(base,{headers});
    }
  }
  await writeFile(test.info().outputPath('scenarios.json'),JSON.stringify(results,null,2));
});
