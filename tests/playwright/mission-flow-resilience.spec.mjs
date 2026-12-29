import {test,expect} from './fixtures/offline-ui-assets.mjs';
import {createRoom,place} from '../../src/main/resources/public/valerian/room-simulation.js';
import {readFile} from 'node:fs/promises';
import {scenarioDocument} from '../../src/main/resources/public/valerian/room-artifacts.js';

function savedReview(){
  const room=createRoom();place(room,'fire_picture',5,0);
  return {mission:JSON.stringify({missionType:'fire_hotspot_inspection',objective:'Find printed fire indicator',environment:'indoor_flat',revision:1,missingInformation:[],approvalState:'awaiting_supervisor_approval'}),
    savedMission:{name:'Resilience mission',configuredRevision:1,room:{id:'00000000-0000-0000-0000-000000000001',revision:1,name:'Resilience room',configuration:JSON.stringify(scenarioDocument(room))}}};
}
async function openPlayer(page,state){
  await page.route('**/demo/agents/*/mission-review',route=>route.fulfill({status:state.status||200,json:state.review}));
  await page.goto('/');await page.evaluate(()=>sessionStorage.setItem('prometheus.valerian.accessCode','test-scope'));
  await page.goto('/valerian/simulation.html?mission=00000000-0000-0000-0000-000000000001');
  await expect(page.locator('#player-phase')).toHaveText('Ready');await page.clock.install();
}
test('revoked access invalidates a paused run and prevents resume or further movement',async({page})=>{
  const state={review:savedReview()};await openPlayer(page,state);
  await page.locator('#start').click();await page.clock.runFor(500);await page.locator('#pause').click();
  const pose=await page.locator('#pose').textContent(),steps=await page.locator('#timeline li').count();
  state.status=401;await page.clock.runFor(3500);
  await expect(page.locator('#player-status')).toContainText('valid access code');await expect(page.locator('#player-access')).toBeVisible();
  await expect(page.locator('#start')).toBeDisabled();await expect(page.locator('#pause')).toBeDisabled();
  await page.clock.runFor(5000);await expect(page.locator('#timeline li')).toHaveCount(steps);await expect(page.locator('#pose')).toHaveText(pose);
});
test('temporary server loss stops an active run; explicit reload restores the saved start without auto-running',async({page})=>{
  const state={review:savedReview()};await openPlayer(page,state);
  await page.locator('#start').click();state.status=503;await page.clock.runFor(3100);
  await expect(page.locator('#player-status')).toContainText('Check the connection');await expect(page.locator('#start')).toBeDisabled();
  const steps=await page.locator('#timeline li').count();await page.clock.runFor(3000);await expect(page.locator('#timeline li')).toHaveCount(steps);
  state.status=200;await page.locator('#reload-mission').click();await expect(page.locator('#player-phase')).toHaveText('Ready');
  await expect(page.locator('#timeline li')).toHaveCount(0);await expect(page.locator('#scene [data-x="0"][data-y="0"]')).toHaveAttribute('data-icon','robot_east');
  await page.clock.runFor(5000);await expect(page.locator('#timeline li')).toHaveCount(0);await expect(page.locator('#start')).toBeEnabled();
});
test('blocked safety update at the same revision invalidates a paused run',async({page})=>{
  const state={review:savedReview()};await openPlayer(page,state);
  await page.locator('#start').click();await page.locator('#pause').click();
  state.review={...state.review,mission:JSON.stringify({...JSON.parse(state.review.mission),approvalState:'blocked'})};
  await page.clock.runFor(3500);await expect(page.locator('#player-status')).toContainText('Mission changed');
  await expect(page.locator('#start')).toBeDisabled();await page.locator('#reload-mission').click();
  await expect(page.locator('#player-status')).toContainText('safety checks');await expect(page.locator('#player')).toBeHidden();
});
test('a missing player module shows a retry instead of a blank shell',async({page})=>{
  await page.route('**/simulation-player.js*',route=>route.abort());
  await page.goto('/valerian/simulation.html');
  await expect(page.getByRole('status')).toContainText('The simulation scripts could not load');
  await expect(page.getByRole('button',{name:'Reload mission'})).toBeVisible();
  await page.unroute('**/simulation-player.js*');
  await page.route(url=>url.pathname.startsWith('/valerian/')&&url.pathname.endsWith('.js')&&!url.search,
    route=>route.fulfill({contentType:'text/javascript',body:'export {};'}));
  await page.getByRole('button',{name:'Reload mission'}).click();
  await expect(page.getByRole('status')).toContainText('Open a saved mission');
});

test('invalid access during mission creation keeps a usable login screen and does not navigate to a cockpit',async({page})=>{
  await page.route('**/demo/agents',route=>route.fulfill({status:401,json:{}}));
  await page.goto('/');await page.locator('#start-mission').click();await page.locator('#access-code').fill('BAD01');await page.getByRole('button',{name:'Continue',exact:true}).click();
  await expect(page.locator('#flow-status')).toContainText('valid access code');await expect(page.locator('#access')).toBeVisible();
  expect(await page.evaluate(()=>sessionStorage.getItem('prometheus.valerian.accessCode'))).toBeNull();
  expect(page.url()).not.toContain('cockpit.html');await expect(page.getByRole('button',{name:'Continue',exact:true})).toBeEnabled();
});

for(const aiSimulation of [false,true])test(`cached legacy assets cannot replace map, left turn or return (AI ${aiSimulation})`,async({page})=>{
  const room=createRoom();place(room,'robot',2,3);place(room,'fire_picture',2,0);
  const review={...savedReview(),aiSimulation};
  review.savedMission.room.configuration=JSON.stringify(scenarioDocument(room));
  // An old, valid JS module can load without an error while leaving the new map blank.
  const stale=[];
  await page.route(url=>url.pathname.startsWith('/valerian/')&&/\.(js|css)$/.test(url.pathname)
    &&[null,'pilot-5','map-6','icons-7'].includes(url.searchParams.get('v')),route=>{
    stale.push(route.request().url());
    return route.abort();
  });
  await page.route('**/demo/agents/*/simulation-pilot',route=>route.fulfill({json:{choice:0}}));
  await openPlayer(page,{review});
  await page.locator('#start').click();
  const map=page.locator('#robot-map');
  await expect(map.locator('[data-state=unknown]').first()).toHaveCSS('background-color','rgb(52, 65, 81)');
  await expect(map.locator('[data-state=visible]').first()).toHaveCSS('background-color','rgb(213, 236, 221)');
  await page.clock.runFor(450);
  await expect(page.locator('#timeline .function-call').nth(1)).toContainText('counterclockwise');
  await expect(map.locator('[data-state=remembered]').first()).toHaveCSS('background-color','rgb(219, 234, 254)');
  await page.clock.runFor(5000);
  await expect(page.locator('#player-phase')).toHaveText('Completed');
  await expect(map.locator('.entry.at-robot')).toHaveCount(1);
  await expect(page.locator('#player-status')).toContainText('At entry point (2, 3)');
  expect(stale).toEqual([]);
});

test('the mission chat shows messages at once, offers answers and survives a failed request',async({page})=>{
  await page.goto('/valerian/rooms.html');
  const room=createRoom();place(room,'chair',3,2);place(room,'fire_picture',5,0);
  await page.evaluate(async room=>{
    const library=await import('/valerian/room-library.js?v=nearby-20'),{mountMissionChat}=await import('/valerian/mission-chat.js?v=nearby-20');
    library.saveLibraryRoom(localStorage,{name:'Chat room',room});
    document.body.innerHTML='<main class="container py-3"></main>';
    window.sent=[];window.saved=[];
    mountMissionChat(document.querySelector('main'),{getSavedMission:()=>null,save:async body=>saved.push(body),
      submit:body=>new Promise((resolve,reject)=>{sent.push(body);window.answer=resolve;window.fail=reject;})}).start();
  },room);
  const input=page.getByTestId('mission-chat-input'),status=page.getByTestId('mission-chat-status');
  const turns=page.getByTestId('mission-chat-messages').locator('li'),answers=page.getByTestId('mission-chat-suggestions').locator('button');
  const picker=page.locator('[data-room-picker] select').first();
  await picker.selectOption({index:(await picker.locator('option').count())-1});
  await input.fill('go search');await input.press('Enter');
  await expect(turns).toHaveCount(1);await expect(turns.first()).toContainText('go search');
  await expect(status).toContainText('Thinking');
  await page.evaluate(()=>answer({draft:{questionsAsked:'1'},feedback:{status:'clarify',message:'What should I look for?',issues:[],review:null},expectedRevision:1,
    suggestions:['Fire picture, take a photo','A chair, just note it']}));
  await expect(status).toHaveText('What should I look for?');await expect(answers).toHaveCount(3);
  await page.screenshot({path:'target/mission-chat-question.png',fullPage:true});

  await answers.nth(1).click();
  await page.evaluate(()=>fail(new Error('Could not update the draft.')));
  await expect(status).toContainText('Could not update');await expect(turns).toHaveCount(1);
  await expect(input).toHaveValue('A chair, just note it');await expect(answers).toHaveCount(3);

  await input.press('Enter');await expect(turns).toHaveCount(2);
  await expect(turns.nth(1)).toContainText('What should I look for?');
  const last=await page.evaluate(()=>sent.at(-1));
  expect(last.history).toEqual([{role:'operator',text:'go search'},{role:'robot',text:'What should I look for?'}]);
  expect(last.previousSuggestions).toEqual(['Fire picture, take a photo','A chair, just note it','Use the defaults']);
  expect(last.draft).toEqual({questionsAsked:'1'});
  await page.evaluate(()=>answer({draft:{target:'chair'},expectedRevision:1,suggestions:[],feedback:{status:'review',message:'I look for the chair.',issues:[],
    review:{name:'Room inspection',room:sent.at(-1).room,simulationOptions:{searchGoal:'first',evidence:'observation',doors:'open_unlocked',startWithDoorTools:false,stepLimit:512},
      intent:{version:1,objective:'Find printed fire indicator',target:'chair',instructions:'Keep a wall on the left.',preferences:{speed:'balanced'},hardConstraints:{avoidClosedDoors:false,skipLockedDoors:false}}}}}));
  const review=page.getByTestId('mission-chat-review');
  await expect(review).toBeVisible();await expect(review).toContainText('Find chair');await expect(review).toContainText('Keep a wall on the left.');
  await expect(review).toContainText('First finding');await expect(answers).toHaveCount(0);
  await page.screenshot({path:'target/mission-chat-review.png',fullPage:true});
  await page.getByTestId('mission-chat-save').click();
  expect(await page.evaluate(()=>saved.length)).toBe(1);
});

test('the player moves several pieces of furniture, explains it and returns with the finding',async({page})=>{
  const review=savedReview(),room=createRoom('rectangle');
  ['...c....','...c....','...c...F','...c....','...c....'].forEach((row,y)=>[...row].forEach((symbol,x)=>{
    if(symbol!=='.')place(room,symbol==='F'?'fire_picture':'chair',x,y);}));
  review.savedMission.room.configuration=JSON.stringify(scenarioDocument(room));
  await openPlayer(page,{review});
  await page.locator('#start').click();
  for(let i=0;i<30&&await page.locator('#player-phase').textContent()!=='Completed';i++)await page.clock.runFor(2000);
  await expect(page.locator('#player-phase')).toHaveText('Completed');
  expect(await page.locator('#timeline li').filter({hasText:/relocate_obstacle/}).count()).toBeGreaterThanOrEqual(2);
  await page.screenshot({path:'target/player-furniture.png',fullPage:true});
});

for(const aiSimulation of [true,false])test(`the inline thinking panel logs every step and keeps the run for later (AI ${aiSimulation})`,async({page})=>{
  const review={...savedReview(),aiSimulation},room=createRoom('rectangle');
  ['..c.....','.c......','#.......','........','.......F'].forEach((row,y)=>[...row].forEach((symbol,x)=>{
    if(symbol!=='.')place(room,{c:'chair','#':'wall',F:'fire_picture'}[symbol],x,y);}));
  review.savedMission.room.configuration=JSON.stringify(scenarioDocument(room));
  if(aiSimulation)review.savedMission.intent={version:1,roomId:review.savedMission.room.id,roomRevision:1,objective:'Find printed fire indicator',target:'printed_fire_indicator',
    instructions:'Keep a wall on the left.',preferences:{speed:'balanced',thoroughness:'balanced',carefulness:'balanced'},hardConstraints:{avoidClosedDoors:false,skipLockedDoors:false}};
  await page.route('**/demo/agents/*/simulation-pilot',route=>route.fulfill({json:{choice:0,reason:'The tile on my left is <b>new</b>.'}}));
  await openPlayer(page,{review});
  const thinking=page.getByRole('region',{name:'Robot thinking'});
  await expect(thinking).toBeVisible();
  const popups=[];page.on('popup',popup=>popups.push(popup));
  await page.locator('#start').click();
  let paths=0;
  for(let i=0;i<150&&await page.locator('#player-phase').textContent()!=='Completed';i++){
    await page.clock.runFor(450);await page.waitForTimeout(10);
    if(await page.locator('#robot-map svg[aria-label^="Planned route"]').count())paths++;
    if(i===6)await expect(thinking.locator('#thinking-now .robot-map-grid')).toBeVisible();
    if(i===6)await page.screenshot({path:`target/player-path-${aiSimulation}.png`,fullPage:true});
  }
  await expect(page.locator('#player-phase')).toHaveText('Completed');
  expect(popups).toHaveLength(0);
  expect(paths).toBeGreaterThan(8);
  const steps=await page.locator('#timeline li').count(),log=thinking.locator('#thinking-log > li');
  await expect(log).toHaveCount(steps-1);
  await expect(thinking.locator('#thinking-status')).toContainText('Finished: Completed');
  await expect(log.filter({hasText:aiSimulation?'push the chair':'relocate obstacle'}).first()).toBeVisible();
  if(aiSimulation)await expect(log.filter({hasText:'AI: The tile on my left is <b>new</b>.'}).first()).toBeVisible();
  await log.first().locator('summary').click();await expect(log.first().locator('.robot-map-grid')).toBeVisible();
  await page.screenshot({path:`target/thinking-${aiSimulation}.png`,fullPage:false});

  // The exported run has the same thoughts, and the saved report works on its own.
  let download=page.waitForEvent('download');await page.locator('#export-run').click();
  const run=JSON.parse(await readFile(await (await download).path(),'utf8'));
  expect(run.events.filter(event=>event.thinking?.goal!==undefined)).toHaveLength(steps-1);
  download=page.waitForEvent('download');await thinking.locator('#save-thinking').click();
  const html=await readFile(await (await download).path(),'utf8');
  expect(html.match(/class="robot-map-grid"/g)).toHaveLength(steps-1);expect(html).not.toContain('<script');

  // Reopening the simulation shows the last run until a new one starts.
  await page.reload();await expect(log).toHaveCount(steps-1);
  await page.locator('#start').click();
  await expect(log.first()).toBeHidden();
});

test('a manual pause keeps the announced path and the run continues from it',async({page})=>{
  await page.route('**/demo/agents/*/simulation-pilot',route=>route.fulfill({json:{choice:0}}));
  const review={...savedReview(),aiSimulation:true};await openPlayer(page,{review});
  await page.locator('#start').click();await page.clock.runFor(1000);await page.locator('#pause').click();
  await expect(page.locator('#next-step')).toContainText('Next:');const steps=await page.locator('#timeline li').count();
  await page.locator('#pause').click();await page.clock.runFor(20000);
  await expect(page.locator('#player-phase')).toHaveText('Completed');expect(await page.locator('#timeline li').count()).toBeGreaterThan(steps);
});

test('the player follows the AI when it turns down the planner and rides out a short outage',async({page})=>{
  const requests=[];
  await page.route('**/demo/agents/*/simulation-pilot',route=>{
    const turn=route.request().postDataJSON();requests.push(turn);
    if(requests.length===1)return route.fulfill({status:502,json:{}});
    const other=requests.length===2?turn.candidates.length-1:0;
    return route.fulfill({json:{choice:other,reason:'I prefer another way.',model:'test-pilot'}});
  });
  await openPlayer(page,{review:{...savedReview(),aiSimulation:true}});
  await page.locator('#start').click();
  for(let i=0;i<80&&await page.locator('#player-phase').textContent()!=='Completed';i++){
    await page.clock.runFor(450);await page.waitForTimeout(10);
  }
  await expect(page.locator('#player-phase')).toHaveText('Completed');
  expect(requests.length).toBeGreaterThan(3);
  expect(requests[1]).toEqual(requests[0]);
  expect(requests[1].candidates.length).toBeGreaterThan(1);
  expect(requests[1].observation.guidance.choice).toBe(0);
  await expect(page.getByRole('region',{name:'Robot thinking'})).toContainText('I prefer another way.');
  const download=page.waitForEvent('download');
  await page.locator('#export-run').click();
  const report=JSON.parse(await readFile(await (await download).path(),'utf8'));
  const selected=report.events.find(e=>e.pilotDecision?.asked);
  expect(selected.pilotDecision.input).toEqual(requests[1]);
  expect(selected.pilotDecision.choice).toBe(requests[1].candidates.length-1);
  expect(selected.pilotDecision.reason).toBe('I prefer another way.');
  expect(selected.response.requestId).toBe(selected.call.id);
  expect(report.summary.models).toEqual(['test-pilot']);
  expect(report.summary.aiDecisions).toBe(requests.length-1);
});
