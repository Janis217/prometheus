import {test,expect} from './fixtures/offline-ui-assets.mjs';
import {readFile,writeFile} from 'node:fs/promises';
import {createRoom,place} from '../../src/main/resources/public/valerian/room-simulation.js';
import {scenarioDocument} from '../../src/main/resources/public/valerian/room-artifacts.js';

async function saveRunEvidence(page,name){
  const download=page.waitForEvent('download');
  await page.locator('#export-run').click();
  const path=test.info().outputPath(`${name}.json`);
  await (await download).saveAs(path);
  return JSON.parse(await readFile(path,'utf8'));
}

test('home presents only two choices and fits a small screen',async({page})=>{
  await page.goto('/');
  await expect(page.getByRole('heading',{name:'What would you like to do?'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Start a mission',exact:false})).toBeVisible();
  await expect(page.getByRole('link',{name:'Create simulation room',exact:false})).toHaveAttribute('target','_blank');
  await expect(page.locator('.choices').locator('button,a')).toHaveCount(2);
  await expect(page.locator('#setup')).toBeHidden();
  await page.screenshot({path:'target/mission-home-desktop.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:'target/mission-home-mobile.png',fullPage:true});
});

test('old cockpit bookmarks return to the two-choice home without an embedded builder',async({page})=>{
  await page.goto('/valerian/cockpit.html?agentId=00000000-0000-0000-0000-000000000001');
  await expect(page.locator('#home')).toBeVisible();
  await expect(page.locator('.choices').locator('button,a')).toHaveCount(2);
  await expect(page.locator('[data-room="shape"]')).toHaveCount(0);
  await expect(page.locator('[data-room="start"]')).toHaveCount(0);
  await expect(page.locator('#create-room')).toHaveAttribute('target','_blank');
  await page.goto('/valerian/index.html?agentId=00000000-0000-0000-0000-000000000001');
  await expect(page.locator('#home')).toBeVisible();await expect(page.locator('#setup')).toBeHidden();
});

test('cached cockpit HTML at the old default address migrates to the clean home',async({page})=>{
  await page.route('https://**/*',route=>route.abort());
  await page.route('**/valerian/index.html',async route=>route.fulfill({contentType:'text/html',body:await readFile('src/main/resources/public/valerian/developer-cockpit.html','utf8')}));
  await page.goto('/valerian/index.html');
  await expect(page).toHaveURL(/index\.html\?view=missions/);
  await expect(page.locator('#home')).toBeVisible();await expect(page.locator('[data-room="shape"]')).toHaveCount(0);
});

test('room-backed mission chat saves the reviewed payload and reopens it in the player',async({page,request})=>{
  const code=process.env.PROMETHEUS_ROOM_ACCESS_CODE;test.skip(!code,'Requires the local room access scope.');
  let id;
  try{
    await page.goto('/');
    const roomPopup=page.waitForEvent('popup');await page.locator('#create-room').click();const builder=await roomPopup;
    await expect(builder.locator('#room-editor')).toBeVisible();
    await builder.locator('[data-room="tool"]').selectOption('fire_picture');await builder.locator('[data-x="4"][data-y="1"]').click();
    await builder.locator('[data-room="tool"]').selectOption('picture');await builder.locator('[data-x="2"][data-y="2"]').click();
    await builder.locator('[data-room="tool"]').selectOption('wall');await builder.locator('[data-x="4"][data-y="3"]').click();
    await builder.locator('[data-room="tool"]').selectOption('door');
    await builder.locator('[data-room="door-swing"]').selectOption('north');await builder.locator('[data-x="4"][data-y="2"]').click();
    await builder.locator('[data-room="door-state"]').selectOption('open');
    await builder.locator('[data-room="door-swing"]').selectOption('south');await builder.locator('[data-x="2"][data-y="3"]').click();
    await builder.locator('[data-room="door-state"]').selectOption('locked');await builder.locator('[data-room="door-tools"]').check();
    await builder.locator('[data-x="3"][data-y="3"]').click();
    await builder.locator('[data-room="door-state"]').selectOption('random');await builder.locator('[data-x="5"][data-y="3"]').click();
    await builder.locator('[data-room="tool"]').selectOption('bin');await builder.locator('[data-x="5"][data-y="2"]').click();
    await builder.locator('[data-room="tool"]').selectOption('cabinet');await builder.locator('[data-x="1"][data-y="5"]').click();
    await builder.locator('[data-room="tool"]').selectOption('random_obstacle');
    for(const type of ['chair','table','bin'])await builder.locator(`[data-obstacle-outcome="${type}"]`).uncheck();
    await builder.locator('[data-x="5"][data-y="5"]').click();
    await builder.locator('[data-room="tool"]').selectOption('chair');await builder.locator('[data-x="3"][data-y="5"]').click();
    await builder.locator('[data-room="obstacles"] summary').click();
    const obstacle=builder.locator('[data-room="obstacle-object"]');
    const chairId=await obstacle.locator('option').filter({hasText:'(3, 5)'}).getAttribute('value');
    await obstacle.selectOption(chairId);
    for(const [field,value] of [['action','2'],['x','4'],['y','5']])
      await builder.locator(`[data-room="obstacle-${field}"]`).fill(value);
    await builder.locator('[data-room="obstacle-add"]').click();
    const schedule=[{objectId:chairId,action:2,x:4,y:5}];
    await builder.locator('[data-room="fire-candidates"] summary').click();
    await builder.locator('[data-room="candidate-picture"]').selectOption({label:'Fire picture (4, 1)'});
    await builder.locator('[data-room="candidate-x"]').fill('5');await builder.locator('[data-room="candidate-y"]').fill('4');
    await builder.locator('[data-room="candidate-add"]').click();
    await expect(builder.locator('[data-x="5"][data-y="4"]')).toHaveAttribute('data-icon','fire_candidate');
    await builder.locator('#room-name').fill('Clean flow room');await builder.locator('#save-room').click();
    await expect(builder.locator('#library-status')).toContainText('Saved Clean flow room');
    const roomId=await builder.locator('#saved-rooms').inputValue();
    await expect(page.locator('#home')).toBeVisible();await page.locator('#start-mission').click();
    await page.locator('#access-code').fill(code);await page.getByRole('button',{name:'Continue',exact:true}).click();
    await expect(page.getByTestId('mission-chat')).toBeVisible();id=new URL(page.url()).searchParams.get('agentId');expect(id).toBeTruthy();
    await expect(page).toHaveURL(/cockpit\.html\?setup=mission/);
    await expect(page.getByTestId('start-camera')).toHaveCount(1);
    const developerInfo=page.getByText('Developer info',{exact:true});
    const chat=page.getByTestId('mission-chat');
    expect((await chat.boundingBox()).y).toBeLessThan((await developerInfo.boundingBox()).y);
    await expect(page.locator('[data-column-panel="sensing"]')).toBeHidden();
    await developerInfo.click();
    await expect(page.locator('[data-column-panel="sensing"]')).toBeVisible();
    await expect(page.getByTestId('camera-status')).toContainText('Idle');
    await expect(page.getByTestId('mission-technical-details')).toBeVisible();
    await developerInfo.click();
    await expect(page.getByTestId('mission-wizard')).toHaveCount(0);
    await expect(page.getByTestId('mission-chat').getByText(/Which supported robot|robot suitability|room suitability/i)).toHaveCount(0);
    await page.getByTestId('mission-saved-room').selectOption(`${roomId}:1`);
    await page.getByTestId('mission-name').fill('Clean flow mission');
    const input=page.getByTestId('mission-chat-input'),send=page.getByTestId('mission-chat-send');
    const draft=page.getByTestId('mission-chat-draft');
    const status=page.getByTestId('mission-chat-status'),review=page.getByTestId('mission-chat-review');
    const say=async text=>{await input.fill(text);await send.click();};
    const opening=page.waitForResponse(response=>response.url().endsWith('/mission-chat')&&response.ok());
    await say("Find this room's indicator.");
    const {baseline}=await (await opening).json();
    expect(baseline.intent.target).toBe('printed_fire_indicator');
    const messages=page.getByTestId('mission-chat-messages');
    await expect(messages).toContainText('Clean flow room, revision 1');
    await expect(review).toContainText('Find printed fire indicator');
    await expect(review.locator('dd',{hasText:'balanced'})).toHaveCount(2);
    await expect(review.locator('dd',{hasText:'high'})).toHaveCount(1);
    await say('Bad extraction fixture');
    await expect(status).toContainText('ready to retry');
    await expect(input).toHaveValue('Bad extraction fixture');
    await expect(messages.locator('li')).toHaveCount(1);
    await expect(review).toContainText('Find printed fire indicator');
    await say('Report the finding with a simulated photo.');
    await expect(messages.locator('li')).toHaveCount(2);
    await expect(review).toContainText('Simulated photo');
    await expect(review).toContainText('Find printed fire indicator');
    await say('Use whatever speed seems right.');
    await expect(draft).toContainText('ambiguous');
    await expect(status).toHaveText('Should the robot use low, balanced, or high speed?');
    await say('Use high speed, balanced thoroughness, high carefulness, allow tools for locked doors, and both avoid and try opening closed doors.');
    await expect(status).toHaveText('Should the robot avoid all closed doors or try opening unlocked doors?');
    await expect(review).toBeHidden();
    await say('Also put out the fire.');
    await expect(status).toContainText('The simulator can inspect equipment');
    await expect(status).toContainText('Photograph all exit signs and fire extinguishers');
    await expect(review).toBeHidden();
    await say('Just search for the printed indicator.');
    await expect(status).toHaveText('Should the robot avoid all closed doors or try opening unlocked doors?');
    const turn=page.waitForResponse(response=>response.url().endsWith('/mission-chat')&&response.ok());
    await say('Avoid all closed doors.');
    const {expectedRevision,feedback,clarificationCount}=await (await turn).json();
    const reviewed={expectedRevision,savedMission:{...feedback.review,clarificationCount,
      baseline:{initialMessage:"Find this room's indicator.",intent:baseline.intent,simulationOptions:baseline.simulationOptions}}};
    await writeFile(test.info().outputPath('reviewed-mission.json'),JSON.stringify(reviewed,null,2));
    await expect(review).toBeVisible();
    await expect(review).toContainText('Clean flow mission · Clean flow room, revision 1');
    await expect(review).toContainText('Simulated photo');
    await expect(review).toContainText('Avoid closed doors');
    await page.screenshot({path:'target/mission-setup-desktop.png',fullPage:true});
    await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.screenshot({path:'target/mission-setup-mobile.png',fullPage:true});await page.setViewportSize({width:1440,height:1000});

    const headers={'X-Prometheus-Access-Code':code};
    const base=`/demo/agents/${id}`;
    const before=await (await request.get(`${base}/mission-review`,{headers})).json();
    expect(before.savedMission).toBeFalsy();
    const room=await builder.evaluate(async roomId=>{
      const {savedRoomSelection}=await import('/valerian/mission-rooms.js');
      return savedRoomSelection(localStorage,roomId,1);
    },roomId);
    const denied=await request.post(`${base}/mission-chat`,{
      headers:{'X-Prometheus-Access-Code':'invalid'},data:{room,message:"Find this room's indicator."},
    });
    expect(denied.status()).toBe(401);
    expect(JSON.parse(before.mission).revision).toBe(0);
    const chatSave=`${base}/mission-chat/review`;
    const deniedSave=await request.put(chatSave,{headers:{'X-Prometheus-Access-Code':'invalid'},data:reviewed});
    expect(deniedSave.status()).toBe(401);
    const mismatched=structuredClone(reviewed);
    mismatched.savedMission.room.revision++;
    expect((await request.put(chatSave,{headers,data:mismatched})).status()).toBe(422);
    const tabs=page.context().pages().length;
    await page.getByTestId('mission-chat-save').click();
    await expect(page.getByTestId('saved-mission-summary')).toContainText('Clean flow mission');
    await expect(page.getByTestId('mission-chat')).toHaveCount(0);
    expect(page.context().pages()).toHaveLength(tabs);
    expect((await request.put(chatSave,{headers,data:reviewed})).status()).toBe(409);
    const setup={expectedRevision:0,robot:'ground robot',fields:{
      missionType:'fire_hotspot_inspection',objective:'Find printed fire indicator',location:'Training room',
      environment:'indoor_flat',priority:'low',searchBoundary:'Room interior',risks:'Printed pictures only',
      operatingConditions:'Stop on hazards',safetyAssessment:'safe',
    },platformEvidence:Object.fromEntries(['communications','safeStandoff','platformSuitability','accessClearance','terrainSuitability']
      .map(field=>[field,'confirmed'])),savedMission:{name:'Clean flow mission',room}};
    const configurationUrl=`/demo/agents/${id}/mission-configuration`;
    await page.reload();
    await expect(page.getByTestId('saved-mission-summary')).toContainText('Clean flow mission');
    await expect(page.getByTestId('mission-chat')).toHaveCount(0);
    await page.getByTestId('mission-edit').click();
    await expect(page.getByTestId('mission-saved-room')).toHaveValue(`${roomId}:1`);
    await expect(page.getByTestId('mission-chat-draft')).toContainText('Find printed fire indicator');
    await page.getByRole('button',{name:'Close draft'}).click();
    await page.evaluate(()=>{window.originalOpen=window.open;window.open=()=>null;});
    await page.getByTestId('mission-run-external').click();
    await expect(page.getByTestId('mission-run-status')).toContainText('Allow a new tab');
    await expect(page.getByRole('link',{name:'Open simulation in this tab'})).toHaveAttribute('href',`simulation.html?mission=${id}&v=nearby-20`);
    await page.evaluate(()=>{window.open=window.originalOpen;});
    const simulationPopup=page.waitForEvent('popup');await page.getByTestId('mission-run-external').click();const player=await simulationPopup;
    await expect(player.locator('#player-title')).toHaveText('Clean flow mission');
    await expect(player.locator('#player-room')).toHaveText('Clean flow room · revision 1');
    const reopened=await (await request.get(`${base}/mission-review`,{headers})).json();
    const saved=reopened.savedMission;
    expect(saved).toEqual({...reviewed.savedMission,configuredRevision:1});
    expect(JSON.parse(reopened.mission)).toMatchObject({simulationOnly:true,ready:false});
    expect(JSON.parse(saved.room.configuration).room.obstacleMoves).toEqual(schedule);
    expect(JSON.parse(saved.room.configuration).room.objects).toContainEqual(
      expect.objectContaining({type:'fire_picture',candidatePositions:[{x:4,y:1},{x:5,y:4}]}));
    expect(JSON.parse(saved.room.configuration).room.objects).toContainEqual(
      expect.objectContaining({type:'door',x:3,y:3,locked:true,open:false,toolsCanOpen:true}));
    expect(player.url()).not.toContain(code);expect(await player.evaluate(()=>window.opener)).toBeNull();
    await expect(player.locator('#player-phase')).toHaveText('Ready');await expect(player.locator('#timeline li')).toHaveCount(0);
    await expect(player.locator('#scene [data-x="0"][data-y="0"]')).toHaveAttribute('data-icon','robot_east');
    const originalPicture=player.locator('#scene [data-x="4"][data-y="1"]');
    const alternatePicture=player.locator('#scene [data-x="5"][data-y="4"]');
    await expect(originalPicture).toHaveAttribute('data-icon','fire_candidate');
    await expect(alternatePicture).toHaveAttribute('data-icon','fire_candidate');
    await expect(player.locator('#scene [data-x="2"][data-y="2"]')).toHaveAttribute('data-icon','picture');
    await expect(player.locator('#scene [data-x="4"][data-y="3"]')).toHaveAttribute('data-icon','wall');
    await expect(player.locator('#scene [data-x="5"][data-y="2"]')).toHaveAttribute('title',/bin/);
    await expect(player.locator('#scene [data-x="1"][data-y="5"]')).toHaveAttribute('title',/cabinet/);
    await expect(player.locator('#scene [data-x="4"][data-y="2"]')).toHaveAttribute('title',/door, unlocked, closed, opens toward north/);
    await expect(player.locator('#scene [data-x="2"][data-y="3"]')).toHaveAttribute('title',/door, unlocked, open, opens toward south/);
    const randomDoor=player.locator('#scene [data-x="5"][data-y="3"]');
    const randomTile=player.locator('#scene [data-x="5"][data-y="5"]');
    await expect(randomTile).toHaveAttribute('title',/Random obstacle tile, possible outcomes empty, cabinet/);
    await expect(randomDoor).toHaveAttribute('title',/door, random at run start/);
    await expect(page.getByTestId('cockpit-shell')).toBeVisible();await expect(page.getByTestId('mission-run-external')).toBeVisible();await expect(page.locator('[data-room="start"]')).toHaveCount(0);
    await player.clock.install();
    await player.evaluate(()=>{Math.random=()=>0;});
    await player.locator('#start').click();await player.locator('#pause').click();
    await expect(player.locator('#pose')).toContainText('Door tools: at start');
    const chairSource=player.locator('#scene [data-x="3"][data-y="5"]');
    const chairDestination=player.locator('#scene [data-x="4"][data-y="5"]');
    await expect(chairSource).toHaveAttribute('data-icon','chair');
    await expect(player.locator('#pick-up-tools')).toHaveCount(0);
    await player.locator('#pause').click();await player.clock.runFor(950);await player.locator('#pause').click();
    await expect(chairDestination).toHaveAttribute('data-icon','chair');
    await expect(originalPicture).toHaveAttribute('data-icon','fire_picture');
    await expect(alternatePicture).toBeEmpty();
    await expect(randomDoor).toHaveAttribute('title',/door, unlocked, open/);
    await expect(randomTile).toBeEmpty();
    await expect(player.locator('#player-phase')).toHaveText('Paused');const count=await player.locator('#timeline li').count();
    await player.clock.runFor(2000);await expect(player.locator('#timeline li')).toHaveCount(count);
    await player.locator('#pause').click();await player.clock.runFor(10000);await expect(player.locator('#player-phase')).toHaveText('Completed');
    await expect(player.locator('#timeline')).toContainText('take_photo(');await expect(player.locator('#timeline')).toContainText('report_findings(');
    await expect(player.locator('#timeline')).toContainText('move(direction="east", distanceMeters=1');
    await expect(player.locator('#timeline')).toContainText('recipient="supervisor"');
    await expect(player.locator('.function-outcome').first()).toContainText('succeeded [OK]');
    const report=await saveRunEvidence(player,'reopened-mission-run');
    expect(report.specification.savedMission.id).toBe(id);expect(report.summary.photos).toHaveLength(1);
    expect(report.specification.intent).toEqual(reviewed.savedMission.intent);
    expect(report.specification.simulationOptions).toEqual(reviewed.savedMission.simulationOptions);
    expect(report.specification.room.savedRoomRevision).toBe(reviewed.savedMission.room.revision);
    expect(report.finalState.inventory).toEqual({doorTools:false});
    expect(report.initialRoom.obstacleMoves).toEqual(schedule);
    expect(report.events[1].worldChanges).toMatchObject([{objectId:chairId,action:2,to:{x:4,y:5},status:'applied'}]);
    expect(report.initialRoom.objects.filter(object=>object.type==='fire_picture')).toEqual([
      {id:expect.any(String),type:'fire_picture',x:4,y:1},
    ]);
    expect(report.initialRoom.objects.find(object=>object.x===5&&object.y===3)).toMatchObject({type:'door',open:true,locked:false});
    expect(report.initialRoom.objects.some(object=>object.x===5&&object.y===5)).toBe(false);
    expect(report.actionProtocolVersion).toBe(1);expect(report.events.every(event=>event.call.id===event.response.requestId)).toBe(true);
    expect(report.events.find(event=>event.action==='report_findings').call.parameters.findings).toHaveLength(1);
    await player.screenshot({path:'target/mission-player-desktop.png',fullPage:true});
    await player.setViewportSize({width:390,height:844});expect(await player.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await player.screenshot({path:'target/mission-player-mobile.png',fullPage:true});
    await player.reload();await expect(player.locator('#player-phase')).toHaveText('Ready');await expect(player.locator('#timeline li')).toHaveCount(0);
    await expect(randomDoor).toHaveAttribute('title',/door, random at run start/);
    await expect(randomTile).toHaveAttribute('data-icon','random_obstacle');
    await expect(originalPicture).toHaveAttribute('data-icon','fire_candidate');
    await expect(alternatePicture).toHaveAttribute('data-icon','fire_candidate');
    await player.evaluate(()=>{Math.random=()=>0.99;});
    await player.locator('#start').click();
    await expect(player.locator('#pose')).toContainText('Door tools: at start');
    await expect(player.locator('#pick-up-tools')).toHaveCount(0);
    await expect(chairSource).toHaveAttribute('data-icon','chair');
    await player.clock.runFor(450);
    await expect(chairDestination).toHaveAttribute('data-icon','chair');
    await player.locator('#stop').click();
    await expect(originalPicture).toBeEmpty();
    await expect(alternatePicture).toHaveAttribute('data-icon','fire_picture');
    await expect(randomTile).toHaveAttribute('title',/cabinet/);
    // A new saved revision invalidates the open simulation tab.
    await player.clock.pauseAt(await player.evaluate(()=>Date.now()+100));
    const updated={...setup,expectedRevision:1,savedMission:{...setup.savedMission,
      simulationOptions:{version:1,searchGoal:'first',evidence:'observation',doors:'open_unlocked',stepLimit:1}}};
    expect((await request.put(configurationUrl,{headers,data:updated})).ok()).toBe(true);
    // Starting an old chat-backed player checks the revision even before its next poll.
    await player.locator('#start').click();
    await expect(player.locator('#player-status')).toContainText('Mission changed');
    await expect(player.locator('#player-phase')).toHaveText('Stopped');
    await page.reload();
    await expect(page.getByTestId('saved-mission-summary')).toContainText('task revision 2');
    const nextPopup=page.waitForEvent('popup');await page.getByTestId('mission-run-external').click();const next=await nextPopup;
    await expect(next.locator('#player-title')).toHaveText('Clean flow mission');
    await player.clock.runFor(3500);await expect(player.locator('#player-status')).toContainText('Mission changed');await expect(player.locator('#start')).toBeDisabled();
    await next.locator('#start').click();await next.locator('#stop').click();await expect(next.locator('#player-phase')).toHaveText('Stopped');
    await builder.close();await player.close();await next.close();
  }finally{if(id)expect((await request.delete(`/demo/agents/${id}`,{headers:{'X-Prometheus-Access-Code':code}})).ok()).toBe(true);}
});

test('player shows scheduled obstacle changes, replans and exports repeatable evidence',async({page})=>{
  const room=createRoom();place(room,'chair',3,3);place(room,'fire_picture',5,0);place(room,'picture',1,1);
  room.obstacleMoves=[{action:2,objectId:'object-1',x:1,y:0}];
  const review={mission:JSON.stringify({missionType:'fire_hotspot_inspection',objective:'Find printed fire indicator',environment:'indoor_flat',revision:1,missingInformation:[],approvalState:'awaiting_supervisor_approval'}),
    savedMission:{name:'Moving obstacle',configuredRevision:1,room:{id:'00000000-0000-0000-0000-000000000001',name:'Scheduled room',revision:1,configuration:JSON.stringify(scenarioDocument(room))}}};
  await page.route('**/demo/agents/*/mission-review',route=>route.fulfill({json:review}));
  await page.goto('/');await page.evaluate(()=>sessionStorage.setItem('prometheus.valerian.accessCode','test-access'));
  await page.goto('/valerian/simulation.html?mission=00000000-0000-0000-0000-000000000001');
  await expect(page.locator('#player-phase')).toHaveText('Ready');await page.clock.install();
  await page.evaluate(()=>{Math.random=()=>0;});
  for(let repeat=0;repeat<2;repeat++){
    await page.locator('#start').click();await page.clock.runFor(20000);
    await expect(page.locator('#player-phase')).toHaveText('Completed');
    await expect(page.locator('#timeline')).toContainText('Obstacle object-1 to (1, 0): applied');
    await expect(page.locator('#timeline')).toContainText('OBSTACLE_BLOCKED');
    const decision=page.locator('#timeline details').filter({has:page.getByText('Replanned after obstacle blocked',{exact:true})});
    await decision.locator('summary').click();
    await expect(decision.getByText(/Observed .*chair \(1, 0\)/)).toBeVisible();
    await expect(decision.getByText(/previous next step was to head east/)).toBeVisible();
    const download=page.waitForEvent('download');await page.locator('#export-run').click();
    const report=JSON.parse(await readFile(await(await download).path(),'utf8'));
    expect(report.initialRoom.objects[0]).toMatchObject({x:3,y:3});
    expect(report.initialRoom.obstacleMoves).toEqual(room.obstacleMoves);
    expect(report.events[1].worldChanges[0]).toMatchObject({status:'applied',to:{x:1,y:0}});
    expect(report.events[2].decision.replan).toMatchObject({afterSequence:2,feedback:'OBSTACLE_BLOCKED',previousStep:{heading:1}});
  }
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

// Pin speed for cost comparisons. The default high speed can make walking cheaper than moving a bin.
function balancedSearch(roomId){
  return {version:1,roomId,roomRevision:1,objective:'Find printed fire indicator',target:'printed_fire_indicator',
    preferences:{speed:'balanced',thoroughness:'balanced',carefulness:'balanced'},
    hardConstraints:{avoidClosedDoors:false,skipLockedDoors:false}};
}

for(const doorX of [1,2]){
  test(`player and report explain the route tradeoff with a lock ${doorX} tiles from start`,async({page})=>{
    const room=createRoom();
    place(room,'chair',doorX-1,1);
    // Keep the side passage out of sight until the robot reaches the lock.
    if(doorX===2){place(room,'wall',0,1);place(room,'wall',1,2);}
    place(room,'door',doorX,0,{locked:true,toolsCanOpen:true});place(room,'fire_picture',5,0);
    room.obstacleMoves=[{action:doorX+1,objectId:room.objects[0].id,x:4,y:4}];
    const review={
      mission:JSON.stringify({missionType:'fire_hotspot_inspection',objective:'Find printed fire indicator',environment:'indoor_flat',
        revision:1,missingInformation:[],approvalState:'awaiting_supervisor_approval'}),
      savedMission:{name:'Compare routes',configuredRevision:1,intent:balancedSearch('00000000-0000-0000-0000-000000000001'),room:{id:'00000000-0000-0000-0000-000000000001',
        name:'Detour room',revision:1,configuration:JSON.stringify(scenarioDocument(room))}},
    };
    await page.route('**/demo/agents/*/mission-review',route=>route.fulfill({json:review}));
    await page.goto('/');await page.evaluate(()=>sessionStorage.setItem('prometheus.valerian.accessCode','test-access'));
    await page.goto('/valerian/simulation.html?mission=00000000-0000-0000-0000-000000000001');
    await expect(page.locator('#player-phase')).toHaveText('Ready');
    await page.evaluate(()=>{Math.random=()=>0;});await page.clock.install();
    await page.locator('#start').click();await page.clock.runFor(20000);
    await expect(page.locator('#player-phase')).toHaveText('Completed');
    const decision=page.locator('#timeline details').filter({has:page.getByText('Replanned after door locked',{exact:true})});
    await decision.locator('summary').click();
    await expect(decision.getByText(/Lowest time estimate/)).toBeVisible();
    await expect(decision.getByText(doorX===1?/Chosen · Approach a lock with tools.*8 estimated units/:/Chosen · Explore more of the room.*12 estimated units/)).toBeVisible();
    await expect(decision.getByText(doorX===1?/Alternative · Explore more of the room.*10 estimated units/:/Alternative · Approach a lock with tools.*14 estimated units/)).toBeVisible();
    const downloaded=page.waitForEvent('download');await page.locator('#export-run').click();
    const report=JSON.parse(await readFile(await (await downloaded).path(),'utf8'));
    const replan=report.events.find(event=>event.decision?.replan?.feedback==='DOOR_LOCKED').decision;
    expect(replan.selected).toMatchObject(doorX===1?{strategy:'tools',time:8,uncertainty:4}:{strategy:'explore',time:12,uncertainty:8});
    expect(JSON.stringify(replan)).not.toContain('toolsCanOpen');
    expect(report.summary.replanCount).toBe(1);
  });
}

for(const detour of [true,false]){
  test(`skip-locked policy ${detour?'takes a detour':'reports a blockage'} in paired player runs`,async({page})=>{
    const room=createRoom();
    place(room,'door',1,0,{locked:true,toolsCanOpen:true});
    if(!detour)place(room,'wall',0,1);
    place(room,'fire_picture',5,0);
    const roomId='00000000-0000-0000-0000-000000000001';
    const constraint={avoidClosedDoors:false,skipLockedDoors:false};
    const review={
      mission:JSON.stringify({missionType:'fire_hotspot_inspection',objective:'Find printed fire indicator',environment:'indoor_flat',
        revision:1,missingInformation:[],approvalState:'awaiting_supervisor_approval'}),
      savedMission:{name:'Compare skip-locked policy',configuredRevision:1,
        room:{id:roomId,name:'Locked door room',revision:1,configuration:JSON.stringify(scenarioDocument(room))},
        intent:{version:1,roomId,roomRevision:1,objective:'Find printed fire indicator',target:'printed_fire_indicator',
          preferences:{speed:'balanced',thoroughness:'balanced',carefulness:'balanced'},hardConstraints:constraint}},
    };
    await page.route('**/demo/agents/*/mission-review',route=>route.fulfill({json:review}));
    await page.goto('/');await page.evaluate(()=>sessionStorage.setItem('prometheus.valerian.accessCode','test-access'));
    await page.clock.install();
    let initialRoom;
    for(const skip of [false,true]){
      constraint.skipLockedDoors=skip;
      await page.goto(`/valerian/simulation.html?mission=${roomId}`);
      await page.evaluate(()=>{Math.random=()=>0;});
      await expect(page.locator('#player-phase')).toHaveText('Ready');
      await page.locator('#start').click();
      await expect(page.locator('#pick-up-tools')).toHaveCount(0);
      await page.clock.runFor(35000);
      await expect(page.locator('#player-phase')).toHaveText(skip&&!detour?'Blocked':'Completed');
      const report=await saveRunEvidence(page,skip?'skip-locked':'tools-allowed');
      if(skip)expect(report.initialRoom).toEqual(initialRoom);
      else initialRoom=report.initialRoom;
      expect(report.specification.intent.hardConstraints.skipLockedDoors).toBe(skip);
      const doorActions=report.events.filter(event=>['open_door','use_door_tools','pick_up'].includes(event.action));
      if(skip){
        expect(doorActions).toEqual([]);
        expect(report.summary.skippedLockedDoorIds).toEqual([room.objects[0].id]);
        if(detour)expect(report.events.some(event=>event.action==='move'&&event.pose.y>0)).toBe(true);
        else expect(report.events.at(-1)).toMatchObject({response:{code:'DOOR_POLICY',message:expect.stringContaining('skipping locked doors')}});
      }else if(!detour){
        expect(doorActions.map(event=>event.action)).toEqual(['open_door','pick_up','use_door_tools']);
        expect(doorActions.at(-1).response.code).toBe('OK');
      }
    }
  });
}

test('paired speed and thoroughness settings change exported time and smoke coverage',async({page})=>{
  const room=createRoom();room.smoke=true;
  place(room,'door',1,0,{locked:true,toolsCanOpen:true});
  // A full scan reveals the picture in the south-west recess.
  place(room,'fire_picture',0,1);place(room,'fire_picture',0,5);
  place(room,'wall',1,5);place(room,'wall',3,5);
  const roomId='00000000-0000-0000-0000-000000000001';
  const preferences={speed:'low',thoroughness:'high',carefulness:'balanced'};
  const review={
    mission:JSON.stringify({missionType:'fire_hotspot_inspection',objective:'Find printed fire indicator',environment:'indoor_flat',
      revision:1,missingInformation:[],approvalState:'awaiting_supervisor_approval'}),
    savedMission:{name:'Compare search preferences',configuredRevision:1,
      room:{id:roomId,name:'Smoke room',revision:1,configuration:JSON.stringify(scenarioDocument(room))},
      simulationOptions:{version:1,searchGoal:'all',evidence:'observation',doors:'open_unlocked',stepLimit:512},
      intent:{version:1,roomId,roomRevision:1,objective:'Find printed fire indicator',target:'printed_fire_indicator',
        preferences,hardConstraints:{avoidClosedDoors:false,skipLockedDoors:true}}},
  };
  await page.route('**/demo/agents/*/mission-review',route=>route.fulfill({json:review}));
  await page.goto('/');await page.evaluate(()=>sessionStorage.setItem('prometheus.valerian.accessCode','test-access'));
  await page.clock.install();
  async function play(speed,thoroughness){
    Object.assign(preferences,{speed,thoroughness});
    await page.goto(`/valerian/simulation.html?mission=${roomId}`);
    await page.evaluate(()=>{Math.random=()=>0;});
    await expect(page.locator('#player-phase')).toHaveText('Ready');
    await page.locator('#start').click();await page.clock.runFor(115000);
    await expect(page.locator('#player-phase')).toHaveText('Partial results');
    await expect(page.locator('#timeline .step').last()).toContainText('simulated seconds');
    return saveRunEvidence(page,`speed-${speed}-thoroughness-${thoroughness}`);
  }
  const slow=await play('low','high'),fast=await play('high','high'),limited=await play('high','low');
  expect(slow.initialRoom).toEqual(fast.initialRoom);
  expect(limited.initialRoom).toEqual(fast.initialRoom);
  expect(slow.events.find(event=>event.action==='move').durationSeconds).toBe(2);
  expect(fast.events.find(event=>event.action==='move').durationSeconds).toBe(0.5);
  expect(fast.summary.elapsedSeconds).toBeLessThan(slow.summary.elapsedSeconds);
  expect(limited.summary.scannedHeadings).toBeLessThan(fast.summary.scannedHeadings);
  expect(limited.summary.observedCells).toBeLessThan(fast.summary.observedCells);
  expect(limited.summary.findings).toHaveLength(1);
  expect(fast.summary.findings).toHaveLength(2);
  expect(slow.summary.findings).toEqual(fast.summary.findings);
  expect(limited.events.at(-1).response.data.coverage).toBe('incomplete');
  expect(fast.events.at(-1).response.data.coverage).toBe('reachable_observed_cells');
  for(const report of [slow,fast,limited]){
    expect(report.summary.elapsedSeconds).toBe(report.events.reduce((sum,event)=>sum+event.durationSeconds,0));
    expect(report.summary.photos).toEqual([]);
    expect(report.summary.skippedLockedDoorIds).toEqual([room.objects[0].id]);
    expect(report.events.some(event=>['open_door','use_door_tools','pick_up'].includes(event.action))).toBe(false);
  }
});

test('player displays function arguments and typed blocked results from a locked-door simulation',async({page})=>{
  const room=createRoom();place(room,'door',1,0,{locked:true,opensToward:'west'});place(room,'wall',0,1);place(room,'fire_picture',5,0);
  const review={mission:JSON.stringify({missionType:'fire_hotspot_inspection',objective:'Find printed fire indicator',environment:'indoor_flat',revision:1,missingInformation:[],approvalState:'awaiting_supervisor_approval'}),
    savedMission:{name:'Door function check',configuredRevision:1,room:{id:'00000000-0000-0000-0000-000000000001',name:'Locked door room',revision:1,configuration:JSON.stringify(scenarioDocument(room))}}};
  await page.route('**/demo/agents/*/mission-review',route=>route.fulfill({json:review}));
  await page.goto('/');await page.evaluate(()=>sessionStorage.setItem('prometheus.valerian.accessCode','test-access'));
  await page.goto('/valerian/simulation.html?mission=00000000-0000-0000-0000-000000000001');
  await expect(page.locator('#player-phase')).toHaveText('Ready');await page.clock.install();
  await page.locator('#start').click();await page.clock.runFor(10000);
  await expect(page.locator('#player-phase')).toHaveText('Blocked');
  const call=page.locator('#timeline li').filter({hasText:'open_door('});
  await expect(call.locator('.function-call')).toContainText('doorId="object-1"');
  await expect(call.locator('.function-call')).toContainText('force=false');
  await expect(call.locator('.function-call')).toContainText('method="pull"');
  await expect(call.locator('.function-outcome')).toHaveText('→ blocked [DOOR_LOCKED]');
  await call.getByText('Result',{exact:true}).click();await expect(call.locator('pre')).toContainText('"open": false');
  const retry=page.locator('#timeline li').filter({hasText:'use_door_tools('});
  await expect(retry).toHaveCount(1);
  await expect(retry.locator('.function-outcome')).toContainText('DOOR_TOOL_RESISTED');
  await expect(page.locator('#timeline')).toContainText('stop(reason="locked_doors")');
  await page.screenshot({path:'target/function-calls-locked-door.png',fullPage:true});
});

for(const permitsTools of [true,false]){
  test(`player reports a simulated tool ${permitsTools?'success':'resistance'}`,async({page})=>{
    const room=createRoom();place(room,'door',1,0,{locked:true,toolsCanOpen:permitsTools,opensToward:'east'});
    const review={
      mission:JSON.stringify({missionType:'fire_hotspot_inspection',objective:'Find printed fire indicator',environment:'indoor_flat',
        revision:1,missingInformation:[],approvalState:'awaiting_supervisor_approval'}),
      savedMission:{name:'Door tools check',configuredRevision:1,simulationOptions:{version:1,searchGoal:'first',doors:'open_unlocked',evidence:'photo',stepLimit:512,startWithDoorTools:true},room:{id:'00000000-0000-0000-0000-000000000001',
        name:'Door tools room',revision:1,configuration:JSON.stringify(scenarioDocument(room))}},
    };
    await page.route('**/demo/agents/*/mission-review',route=>route.fulfill({json:review}));
    await page.goto('/');await page.evaluate(()=>sessionStorage.setItem('prometheus.valerian.accessCode','test-access'));
    await page.goto('/valerian/simulation.html?mission=00000000-0000-0000-0000-000000000001');
    await expect(page.locator('#player-phase')).toHaveText('Ready');await page.clock.install();
    await page.locator('#start').click();await page.locator('#pause').click();
    await expect(page.locator('#pick-up-tools')).toHaveCount(0);
    await expect(page.locator('#pose')).toContainText('Door tools: carried');
    await expect(page.getByLabel('Nearby locked door').locator('option')).toHaveText('Door (1, 0)');
    const door=page.locator('#scene [data-x="1"][data-y="0"]');
    await expect(door).toHaveAttribute('title',/door, locked, closed, opens toward east/);
    await page.locator('#use-door-tools').click();
    const outcome=permitsTools?'succeeded [OK]':'blocked [DOOR_TOOL_RESISTED]';
    const action=page.locator('#timeline li').filter({hasText:'use_door_tools('});
    await expect(action.locator('.function-outcome')).toContainText(outcome);
    await expect(page.locator('#player-status')).toContainText(permitsTools?'Opened the lock':'could not open this lock');
    await expect(door).toHaveAttribute('title',permitsTools?/door, unlocked, open/:/door, locked, closed/);
  });
}

test('the player rejects a contested relocation and clears the approach on retry',async({page})=>{
  const room=createRoom();place(room,'robot',0,1);place(room,'bin',1,1);place(room,'door',1,2,{open:true});
  place(room,'chair',4,4);place(room,'wall',0,2);
  room.obstacleMoves=[{action:2,objectId:room.objects[2].id,x:1,y:0}];
  const review={
    mission:JSON.stringify({missionType:'fire_hotspot_inspection',objective:'Find printed fire indicator',environment:'indoor_flat',
      revision:1,missingInformation:[],approvalState:'awaiting_supervisor_approval'}),
    savedMission:{name:'Relocate a bin',configuredRevision:1,room:{id:'00000000-0000-0000-0000-000000000001',
      name:'Door approach',revision:1,configuration:JSON.stringify(scenarioDocument(room))}},
  };
  await page.route('**/demo/agents/*/mission-review',route=>route.fulfill({json:review}));
  await page.goto('/');await page.evaluate(()=>sessionStorage.setItem('prometheus.valerian.accessCode','test-access'));
  await page.goto('/valerian/simulation.html?mission=00000000-0000-0000-0000-000000000001');
  await expect(page.locator('#player-phase')).toHaveText('Ready');await page.clock.install();
  await page.locator('#start').click();await page.locator('#pause').click();
  await expect(page.getByLabel('Nearby obstacle').locator('option')).toHaveText('bin (1, 1)');
  const destination=page.getByLabel('Move to tile');
  await expect(destination.locator('option')).toHaveText(['(1, 0)','(2, 1)']);
  await destination.selectOption('1,0');
  await page.getByRole('button',{name:'Move obstacle'}).click();
  await expect(page.locator('#timeline')).toContainText('blocked [DESTINATION_OCCUPIED]');
  await expect(page.locator('#player-status')).toContainText('The obstacle stayed in place.');
  await expect(page.locator('#scene [data-x="1"][data-y="1"]')).toHaveAttribute('data-icon','bin');
  await expect(page.locator('#scene [data-x="1"][data-y="0"]')).toHaveAttribute('data-icon','chair');
  await expect(destination.locator('option')).toHaveText('(2, 1)');
  await page.getByRole('button',{name:'Move obstacle'}).click();
  await expect(page.locator('#scene [data-x="1"][data-y="1"]')).toBeEmpty();
  await expect(page.locator('#scene [data-x="2"][data-y="1"]')).toHaveAttribute('data-icon','bin');
  await expect(page.locator('#timeline')).toContainText('in 2 simulated seconds');
  const downloaded=page.waitForEvent('download');await page.locator('#export-run').click();
  const report=JSON.parse(await readFile(await (await downloaded).path(),'utf8'));
  expect(report.events[1].response.code).toBe('DESTINATION_OCCUPIED');
  expect(report.events[1].worldChanges[0]).toMatchObject({to:{x:1,y:0},status:'applied'});
  expect(report.events.at(-1).response.data).toMatchObject({from:{x:1,y:1},to:{x:2,y:1},elapsedSeconds:2});
  expect(report.initialRoom.objects[0]).toMatchObject({x:1,y:1});
  expect(report.finalState.objects[0]).toMatchObject({x:2,y:1});
  await page.locator('#pause').click();await page.clock.runFor(450);
  await expect(page.locator('#scene [data-x="1"][data-y="1"]')).toHaveClass(/robot/);
});

for(const type of ['bin','table','cabinet']){
  test(`autonomous doorway planning compares a detour with relocating a ${type}`,async({page})=>{
    const room=createRoom();place(room,type,1,0);place(room,'door',2,0,{open:true});place(room,'fire_picture',5,0);
    const review={
      mission:JSON.stringify({missionType:'fire_hotspot_inspection',objective:'Find printed fire indicator',environment:'indoor_flat',
        revision:1,missingInformation:[],approvalState:'awaiting_supervisor_approval'}),
      savedMission:{name:'Doorway route comparison',configuredRevision:1,intent:balancedSearch('00000000-0000-0000-0000-000000000001'),room:{id:'00000000-0000-0000-0000-000000000001',
        name:'Door approach',revision:1,configuration:JSON.stringify(scenarioDocument(room))}},
    };
    await page.route('**/demo/agents/*/mission-review',route=>route.fulfill({json:review}));
    await page.goto('/');await page.evaluate(()=>sessionStorage.setItem('prometheus.valerian.accessCode','test-access'));
    await page.goto('/valerian/simulation.html?mission=00000000-0000-0000-0000-000000000001');
    await expect(page.locator('#player-phase')).toHaveText('Ready');await page.clock.install();
    await page.evaluate(()=>{Math.random=()=>0;});
    await page.locator('#start').click();await page.clock.runFor(20000);
    await expect(page.locator('#player-phase')).toHaveText('Completed');
    const decision=page.locator('#timeline details[data-detail-key="2-route"]');
    await decision.locator('summary').click();
    if(type==='cabinet'){
      await expect(decision).toContainText('Chosen · Explore more of the room');
      await expect(decision).not.toContainText('fire picture');
    }else{
      await expect(decision).toContainText(type==='bin'?'Chosen · Relocate an obstacle':'Chosen · Reach the observed target');
      await expect(decision).toContainText(type==='bin'?'6 estimated units':'4 for relocation risk');
    }
    const downloaded=page.waitForEvent('download');await page.locator('#export-run').click();
    const report=JSON.parse(await readFile(await (await downloaded).path(),'utf8'));
    expect(report.events[1].decision.selected.strategy).toBe(type==='bin'?'relocate':type==='cabinet'?'explore':'evidence');
    expect(report.events[1].action).toBe(type==='bin'?'relocate_obstacle':'turn');
  });
}

test('paired carefulness settings trade a relocation shortcut for a detour',async({page})=>{
  const room=createRoom();place(room,'bin',1,0);place(room,'door',2,0,{open:true});place(room,'fire_picture',5,0);
  place(room,'door',2,2,{locked:true,toolsCanOpen:true});
  const roomId='00000000-0000-0000-0000-000000000001';
  const preferences={speed:'balanced',thoroughness:'balanced',carefulness:'low'};
  const review={
    mission:JSON.stringify({missionType:'fire_hotspot_inspection',objective:'Find printed fire indicator',environment:'indoor_flat',
      revision:1,missingInformation:[],approvalState:'awaiting_supervisor_approval'}),
    savedMission:{name:'Compare carefulness',configuredRevision:1,
      room:{id:roomId,name:'Door approach',revision:1,configuration:JSON.stringify(scenarioDocument(room))},
      intent:{version:1,roomId,roomRevision:1,objective:'Find printed fire indicator',target:'printed_fire_indicator',preferences,
        hardConstraints:{avoidClosedDoors:false,skipLockedDoors:true}}},
  };
  await page.route('**/demo/agents/*/mission-review',route=>route.fulfill({json:review}));
  await page.goto('/');await page.evaluate(()=>sessionStorage.setItem('prometheus.valerian.accessCode','test-access'));
  await page.clock.install();
  const reports=[];
  for(const carefulness of ['low','high']){
    preferences.carefulness=carefulness;
    await page.goto(`/valerian/simulation.html?mission=${roomId}`);
    await page.evaluate(()=>{Math.random=()=>0;});
    await expect(page.locator('#player-phase')).toHaveText('Ready');
    await page.locator('#start').click();await page.clock.runFor(25000);
    await expect(page.locator('#player-phase')).toHaveText('Completed');
    const decision=page.locator('#timeline details[data-detail-key="2-route"]');
    await decision.locator('summary').click();
    await expect(decision).toContainText(`Carefulness: ${carefulness}`);
    if(carefulness==='high')await expect(decision).toContainText('4 for relocation risk');
    reports.push(await saveRunEvidence(page,`carefulness-${carefulness}`));
  }
  const [low,high]=reports;
  expect(high.initialRoom).toEqual(low.initialRoom);
  expect(low.events[1]).toMatchObject({action:'relocate_obstacle',decision:{carefulness:'low',selected:{strategy:'relocate',risk:0}}});
  expect(high.events[1]).toMatchObject({action:'turn',decision:{carefulness:'high',selected:{strategy:'evidence'}}});
  expect(high.events[1].decision.alternatives).toContainEqual(expect.objectContaining({strategy:'relocate',risk:4}));
  expect(high.summary.visitedCells).toBeGreaterThan(low.summary.visitedCells);
  expect(high.summary.elapsedSeconds).toBeGreaterThan(low.summary.elapsedSeconds);
  expect(high.summary.photos).toEqual(low.summary.photos);
  expect(high.summary.photos).toHaveLength(1);
  for(const report of reports){
    expect(report.summary.skippedLockedDoorIds).toEqual([room.objects[3].id]);
    expect(report.events.some(event=>['open_door','use_door_tools','pick_up'].includes(event.action))).toBe(false);
  }
});

test('the player reports heavy relocation time and records robot damage',async({page})=>{
  const room=createRoom();place(room,'table',1,0);
  const review={
    mission:JSON.stringify({missionType:'fire_hotspot_inspection',objective:'Find printed fire indicator',environment:'indoor_flat',
      revision:1,missingInformation:[],approvalState:'awaiting_supervisor_approval'}),
    savedMission:{name:'Move table',configuredRevision:1,room:{id:'00000000-0000-0000-0000-000000000001',
      name:'Heavy furniture',revision:1,configuration:JSON.stringify(scenarioDocument(room))}},
  };
  await page.route('**/demo/agents/*/mission-review',route=>route.fulfill({json:review}));
  await page.goto('/');await page.evaluate(()=>sessionStorage.setItem('prometheus.valerian.accessCode','test-access'));
  await page.goto('/valerian/simulation.html?mission=00000000-0000-0000-0000-000000000001');
  await expect(page.locator('#player-phase')).toHaveText('Ready');await page.clock.install();
  await page.evaluate(()=>{const draws=[0.5,0.025];Math.random=()=>draws.shift();});
  await page.locator('#start').click();await page.locator('#pause').click();
  await page.getByLabel('Move to tile').selectOption('1,1');
  await page.getByRole('button',{name:'Move obstacle'}).click();
  await expect(page.locator('#timeline')).toContainText('in 6 simulated seconds');
  await expect(page.locator('#timeline')).toContainText('The robot was damaged.');
  await expect(page.locator('#pose')).toContainText('Robot damage: 1');
  const downloaded=page.waitForEvent('download');await page.locator('#export-run').click();
  const report=JSON.parse(await readFile(await (await downloaded).path(),'utf8'));
  expect(report.finalState.damage).toEqual({robot:1,objects:{}});
  expect(report.events.at(-1).response.data).toMatchObject({elapsedSeconds:6,damage:{object:false,robot:true}});
});

test('the player stops with a blockage after a heavy obstacle proves immovable',async({page})=>{
  const room=createRoom();place(room,'cabinet',1,0);place(room,'fire_picture',5,0);place(room,'wall',0,1);
  const review={
    mission:JSON.stringify({missionType:'fire_hotspot_inspection',objective:'Find printed fire indicator',environment:'indoor_flat',
      revision:1,missingInformation:[],approvalState:'awaiting_supervisor_approval'}),
    savedMission:{name:'Immovable obstacle',configuredRevision:1,room:{id:'00000000-0000-0000-0000-000000000001',
      name:'Blocked room',revision:1,configuration:JSON.stringify(scenarioDocument(room))}},
  };
  await page.route('**/demo/agents/*/mission-review',route=>route.fulfill({json:review}));
  await page.goto('/');await page.evaluate(()=>sessionStorage.setItem('prometheus.valerian.accessCode','test-access'));
  await page.goto('/valerian/simulation.html?mission=00000000-0000-0000-0000-000000000001');
  await expect(page.locator('#player-phase')).toHaveText('Ready');await page.clock.install();
  await page.evaluate(()=>{Math.random=()=>0;});
  await page.locator('#start').click();await page.clock.runFor(2000);
  await expect(page.locator('#player-phase')).toHaveText('Blocked');
  await expect(page.locator('#timeline li').filter({hasText:'relocate_obstacle('})).toHaveCount(1);
  await expect(page.locator('#timeline')).toContainText('OBSTACLE_IMMOVABLE');
  await expect(page.locator('#timeline')).toContainText('RELOCATION_BLOCKED');
  await expect(page.getByText('Replanned after obstacle immovable',{exact:true})).toBeVisible();
  await expect(page.locator('#scene [data-x="1"][data-y="0"]')).toHaveAttribute('data-icon','cabinet');
});

test('simulation refuses missing mission data or invalid access without a fallback room',async({page})=>{
  await page.goto('/valerian/simulation.html');await expect(page.locator('#player-status')).toContainText('Open a saved mission');await expect(page.locator('#player')).toBeHidden();
  await page.evaluate(()=>sessionStorage.setItem('prometheus.valerian.accessCode','INVALID'));
  await page.goto('/valerian/simulation.html?mission=00000000-0000-0000-0000-000000000001');
  await expect(page.locator('#player-access')).toBeVisible();await expect(page.locator('#player-status')).toContainText('valid access code');
  await expect(page.locator('#scene .cell')).toHaveCount(0);
  let review={mission:JSON.stringify({revision:1}),savedMission:null};
  await page.route('**/demo/agents/*/mission-review',route=>route.fulfill({json:review}));
  await page.reload();await expect(page.locator('#player-status')).toContainText('no saved room');
  review={mission:JSON.stringify({revision:1}),savedMission:{configuredRevision:1,name:'Invalid room mission',room:{configuration:'{}'}}};
  await page.reload();await expect(page.locator('#player-status')).toContainText('version 1 room');
  await expect(page.locator('#player')).toBeHidden();await expect(page.locator('#scene .cell')).toHaveCount(0);
});

for(const fire of [false,true])test((fire?'nearby window check':'mixed search')+' survives room selection, chat, save, reopen and run export',async({page,request})=>{
  const code=process.env.PROMETHEUS_ROOM_ACCESS_CODE;
  test.skip(!code,'Requires the isolated room access scope.');
  let id;
  try{
    await page.goto('/');
    const room=fire?JSON.parse(await readFile('.doc/nearby-windows.json','utf8')).room:createRoom('custom',{width:4,height:3});
    if(!fire){
      room.sightRange=3;
      place(room,'window',1,0,{side:'north'});
      place(room,'first_aid_kit',1,0);
      place(room,'fire_picture',3,0);
    }
    const target=fire?'Printed fire indicator':'window, first aid kit';
    const saved=await page.evaluate(async room=>{
      const {saveLibraryRoom}=await import('/valerian/room-library.js');
      return saveLibraryRoom(localStorage,{name:'Supply room',room});
    },room);
    await page.locator('#start-mission').click();
    await page.locator('#access-code').fill(code);
    await page.getByRole('button',{name:'Continue',exact:true}).click();
    await expect(page.getByTestId('mission-chat')).toBeVisible();
    id=new URL(page.url()).searchParams.get('agentId');
    await page.getByTestId('mission-saved-room').selectOption(saved.id+':1');
    if(!fire)await expect(page.getByTestId('mission-room-preview').locator('[data-icon="first_aid_kit"] [data-window="north"]')).toBeVisible();
    await page.getByTestId('mission-chat-input').fill(fire?
      "Find all fire pictures. Report what's around each one and check for windows within 2 tiles. Return to the start.":
      'Photograph every window and first aid kit. Check for fire signs within two tiles.');
    await page.getByTestId('mission-chat-send').click();
    await expect(page.getByTestId('mission-chat-review')).toContainText(target);
    await expect(page.getByTestId('mission-chat-review')).toContainText('Within 2 tiles of each finding');
    await page.getByTestId('mission-chat-save').click();
    await expect(page.getByTestId('mission-run-external')).toBeVisible();
    await page.reload();
    await page.getByTestId('mission-edit').click();
    await expect(page.getByTestId('mission-chat-draft')).toContainText(target);
    await expect(page.getByTestId('mission-chat-draft')).toContainText('Within 2 tiles of each finding');
    await page.getByRole('button',{name:'Close draft'}).click();
    const popup=page.waitForEvent('popup');
    await page.getByTestId('mission-run-external').click();
    const player=await popup;
    if(!fire)await expect(player.locator('#player-room')).toContainText(target);
    await player.locator('#start').click();
    await expect(player.locator('#player-phase')).toHaveText('Completed',{timeout:20000});
    if(fire){
      await expect(player.locator('#nearby-findings')).toContainText('Nearby window? Yes. 1 seen, nearest 2 tiles away.');
      await expect(player.locator('#nearby-findings')).toContainText('Nearby window? No.');
      await expect(player.locator('#nearby-findings')).toContainText('north wall');
      const download=player.waitForEvent('download');
      await player.locator('#save-thinking').click();
      expect(await readFile(await (await download).path(),'utf8')).toContain('Nearby window? No.');
    }else await expect(player.locator('#nearby-findings strong')).toHaveText([/Nearby fire picture.*Yes.*2 tiles/,/Nearby fire picture.*Yes.*2 tiles/]);
    const report=await saveRunEvidence(player,'supply-room');
    expect(report.summary.findingDetails.map(f=>f.nearby.checks[0].status).sort()).toEqual(fire?['no','yes']:['yes','yes']);
    expect(report.initialRoom).toEqual(room);
    expect(report.events.at(-1).call.parameters.findings.map(f=>f.type).sort()).toEqual(
      fire?['printed_fire_indicator','printed_fire_indicator']:['first_aid_kit','window']);
    await player.close();
  }finally{if(id)expect((await request.delete(`/demo/agents/${id}`,{headers:{'X-Prometheus-Access-Code':code}})).ok()).toBe(true);}
});
