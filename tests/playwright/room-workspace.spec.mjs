import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';

const mission={missionType:'fire_hotspot_inspection',objective:'Find printed fire indicator',environment:'indoor_flat',
  revision:1,location:'R-204',searchBoundary:'R-204 interior only',missingInformation:[],approvalState:'awaiting_supervisor_approval'};

test.beforeEach(async({page})=>{
  await page.route('**/valerian/*',async route=>{
    const name=new URL(route.request().url()).pathname.split('/').pop();
    const allowed=['mission-scoring.js','mission-coordination.js','mission-coordination.css','pilot-request.js','room-icons.js','simulation.html','simulation-player.js','thinking-panel.js','robot-thinking.css','mission-flow.css','robot-map.js','robot-map.css','room-workspace.js','room-simulation.js','clearing-planner.js','robot-thinking.js','room-world.js','simulation-actions.js','simulation-action-executor.js','room-artifacts.js','task-specification.js','mission-review.js','mission-chat.js','mission-wizard.js','mission-presentation.js','mission-rooms.js','room-library.js'];
    if(!allowed.includes(name))return route.abort();
    await route.fulfill({contentType:name.endsWith('.html')?'text/html':name.endsWith('.css')?'text/css':'text/javascript',body:await readFile(`src/main/resources/public/valerian/${name}`,'utf8')});
  });
  await page.route('**/__room_test',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html><body><main id="root"></main></body></html>'}));
  await page.goto('/__room_test');
  // Keep exact timeline fixtures reproducible. Variation cases override this draw.
  await page.evaluate(()=>{Math.random=()=>0;});
});
async function mount(page){
  await page.evaluate(async mission=>{
    window.mission=mission;
    const {mountRoomWorkspace}=await import('/valerian/room-workspace.js');
    window.scope={agentId:'room-test-agent'};
    window.workspace=mountRoomWorkspace(document.querySelector('#root'),()=>window.mission,{getScope:()=>window.scope});
  },mission);
}
const room=(page,name)=>page.locator(`[data-room="${name}"]`);
const slot=(page,x,y)=>page.locator(`[data-x="${x}"][data-y="${y}"]`);

test('scheduled furniture moves persist, block the planned path and reset with a fresh run',async({page})=>{
  await mount(page);
  await room(page,'tool').selectOption('chair');await slot(page,3,3).click();
  await room(page,'tool').selectOption('fire_picture');await slot(page,5,0).click();
  await room(page,'obstacles').locator('summary').click();
  await room(page,'obstacle-object').selectOption('object-1');
  await room(page,'obstacle-action').fill('2');
  await room(page,'obstacle-add').click();
  await expect(room(page,'obstacle-list')).toContainText('Before action 2: object-1 to (1, 0)');
  await room(page,'save').click();await page.reload();await mount(page);await room(page,'load').click();
  await expect(room(page,'obstacle-list')).toContainText('Before action 2: object-1');
  await room(page,'generate').click();await room(page,'start').click();await room(page,'pause').click();
  await expect(room(page,'obstacle-editor')).toBeHidden();
  await room(page,'step').click();
  await expect(room(page,'timeline')).toContainText('OBSTACLE_BLOCKED');
  await expect(room(page,'timeline')).toContainText('Obstacle object-1 to (1, 0): applied');
  await expect(slot(page,1,0)).toHaveAttribute('aria-label',/Chair/);
  await room(page,'edit').click();await expect(slot(page,3,3)).toHaveAttribute('aria-label',/Chair/);
  await room(page,'obstacles').locator('summary').click();
  await room(page,'obstacle-list').getByRole('button',{name:'Remove move'}).click();
  await expect(room(page,'obstacle-list').locator('li')).toHaveCount(0);
});

test('builder, locked door, smoke and mission invalidation use the visible workflow',async({page})=>{
  await mount(page);
  await room(page,'shape').selectOption('l_shaped');
  await expect(slot(page,6,6)).toBeHidden();
  await room(page,'shape').selectOption('rectangle');
  await room(page,'shape').selectOption('square');
  await room(page,'tool').selectOption('door');await room(page,'door-state').selectOption('locked');
  await slot(page,1,0).click();
  await room(page,'tool').selectOption('fire_picture');await slot(page,5,0).click();
  await room(page,'smoke').check();
  await room(page,'generate').click();await room(page,'start').click();
  await room(page,'pause').click();
  await expect(room(page,'pose')).toContainText('(0, 0)');
  await room(page,'target').selectOption({label:'Door (1, 0)'});
  await page.locator('[data-room-action="open_door"]').click();
  await expect(room(page,'timeline')).toContainText('blocked [DOOR_LOCKED]');
  await expect(room(page,'target').locator('option')).toHaveCount(2);
  await page.evaluate(()=>{window.mission.revision=2;window.workspace.refresh();});
  await expect(room(page,'status')).toContainText('Task revision changed');
  await expect(room(page,'step')).toBeDisabled();
  await page.evaluate(()=>window.workspace.clear());
  await expect(room(page,'timeline').locator('li')).toHaveCount(0);
});

test('start executes autonomously without further action clicks and reports matching evidence',async({page})=>{
  await mount(page);await room(page,'tool').selectOption('fire_picture');await slot(page,5,0).click();
  await room(page,'generate').click();await room(page,'start').click();
  await expect(room(page,'pose')).toContainText('Phase: completed');
  await expect(room(page,'timeline')).toContainText('take_photo(');
  await expect(room(page,'timeline')).toContainText('report_findings(');
  await expect(slot(page,0,0)).toHaveAttribute('data-icon','robot_west');
  await page.screenshot({path:'target/room-simulation-desktop.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});
  await expect(room(page,'grid')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await page.screenshot({path:'target/room-simulation-mobile.png',fullPage:true});
});

test('a chair and table leave the target visible while blocking the first move',async({page})=>{
  await mount(page);
  for(const [type,x] of [['chair',1],['table',2],['fire_picture',3]]){
    await room(page,'tool').selectOption(type);await slot(page,x,0).click();
  }
  await room(page,'generate').click();await room(page,'start').click();await room(page,'pause').click();
  await expect(slot(page,3,0)).toHaveAttribute('aria-label',/Fire picture, visible to robot/);
  await page.locator('[data-room-action="move"]').click();
  await expect(room(page,'timeline')).toContainText('blocked [OBSTACLE_BLOCKED]');
  await expect(room(page,'pose')).toContainText('(0, 0)');
});

test('autonomous search takes the open detour around a row of closed doors',async({page})=>{
  await mount(page);
  await slot(page,0,2).click();
  await room(page,'tool').selectOption('door');
  for(const x of [1,2,3,4])await slot(page,x,2).click();
  await room(page,'tool').selectOption('fire_picture');await slot(page,5,2).click();
  await page.clock.install();
  await room(page,'generate').click();await room(page,'start').click();await page.clock.runFor(20000);
  await expect(room(page,'pose')).toContainText('Phase: completed');
  await expect(room(page,'timeline')).toContainText('take_photo(');
  await expect(room(page,'timeline')).not.toContainText('open_door(');
  await expect(slot(page,1,2)).toHaveAttribute('aria-label',/unlocked, closed/);
});

test('a fully surveyed empty room needs no movement',async({page})=>{
  await mount(page);await slot(page,2,2).click();
  await room(page,'generate').click();await room(page,'start').click();
  await expect(room(page,'pose')).toContainText('Phase: not_found');
  await expect(room(page,'pose')).toContainText('(2, 2)');
  await expect(room(page,'timeline')).not.toContainText('move(');
});

test('autonomous search returns for tools and opens the only exit',async({page})=>{
  await mount(page);
  await expect(page.locator('[data-room="pick-up-tools"], [data-room-action="pick_up"]')).toHaveCount(0);
  await room(page,'tool').selectOption('wall');await slot(page,0,1).click();await slot(page,1,1).click();
  await room(page,'tool').selectOption('door');await room(page,'door-state').selectOption('locked');
  await room(page,'door-tools').check();await slot(page,2,0).click();
  await room(page,'tool').selectOption('fire_picture');await slot(page,5,0).click();
  await page.clock.install();
  await room(page,'generate').click();await room(page,'start').click();await page.clock.runFor(20000);
  await expect(room(page,'pose')).toContainText('Phase: completed');
  await expect(room(page,'timeline')).toContainText('blocked [DOOR_LOCKED]');
  await expect(room(page,'timeline').locator('li').filter({hasText:'pick_up('})).toContainText('Robot (0, 0)');
  await expect(room(page,'timeline').locator('li').filter({hasText:'use_door_tools('})).toContainText('Opened the lock');
});

test('the room controls show a wrong door method and accept the prompted retry',async({page})=>{
  await mount(page);
  await room(page,'tool').selectOption('door');await room(page,'door-swing').selectOption('east');await slot(page,1,0).click();
  await room(page,'generate').click();await room(page,'start').click();await room(page,'pause').click();
  await room(page,'target').selectOption({label:'Door (1, 0)'});
  const open=page.locator('[data-room-action="open_door"]');
  await room(page,'door-method').selectOption('pull');await open.click();
  await expect(room(page,'timeline')).toContainText('blocked [DOOR_WRONG_METHOD]');
  await expect(room(page,'timeline')).toContainText('Use push from this side.');
  await expect(slot(page,1,0)).toHaveAttribute('aria-label',/closed/);
  await room(page,'door-method').selectOption('push');await open.click();
  await expect(slot(page,1,0)).toHaveAttribute('aria-label',/unlocked, open/);
});

for(const separateSimulation of [false,true])test(`mission workspace never mounts a room builder (separateSimulation=${separateSimulation})`,async({page})=>{
  const builderRequests=[];page.on('request',request=>{if(new URL(request.url()).pathname.endsWith('/room-workspace.js'))builderRequests.push(request.url());});
  await page.evaluate(async({mission,separateSimulation})=>{
    window.scope={agentId:'test-agent',accessCode:'test'};
    window.fetch=async url=>new Response(JSON.stringify(String(url).endsWith('/mission-review')
      ?{mission:JSON.stringify(mission),reviewVersion:0,safetyReference:'fixture'}:null),
      {status:String(url).endsWith('/mission-execution')?404:200,headers:{'Content-Type':'application/json'}});
    const {mountMissionReview}=await import('/valerian/mission-review.js');
    window.review=mountMissionReview(document.querySelector('#root'),()=>window.scope,{separateSimulation});
    await window.review.refresh();
  },{mission,separateSimulation});
  await expect(page.getByTestId('task-specification-readable')).toContainText('Required sensing');
  await expect(page.getByTestId('mission-build-room')).toHaveAttribute('target','_blank');
  await expect(page.locator('[data-room]')).toHaveCount(0);expect(builderRequests).toEqual([]);
  await page.evaluate(()=>{window.scope={};window.review.clear();});
  await expect(page.getByTestId('task-specification-json')).toBeEmpty();
  await expect(page.locator('[data-room]')).toHaveCount(0);
});

test('pause freezes execution, resume continues, and disconnect cancels the timer',async({page})=>{
  await page.clock.install();await mount(page);
  await room(page,'tool').selectOption('fire_picture');await slot(page,5,0).click();
  await room(page,'generate').click();await room(page,'start').click();
  await room(page,'pause').click();
  await page.clock.runFor(2000);
  await expect(room(page,'timeline').locator('li')).toHaveCount(1);
  await room(page,'pause').click();await page.clock.runFor(500);
  await expect(room(page,'timeline').locator('li')).toHaveCount(2);
  await page.evaluate(()=>window.workspace.clear());await page.clock.runFor(10000);
  await expect(room(page,'timeline').locator('li')).toHaveCount(0);
  await expect(room(page,'pose')).toContainText('Place the robot');
});

test('dropdowns and text define a complete task which then executes without further instructions',async({page})=>{
  await page.clock.install();
  await page.evaluate(async()=>{
    const {mountMissionWizard}=await import('/valerian/mission-wizard.js');
    const {mountRoomWorkspace}=await import('/valerian/room-workspace.js');
    const root=document.querySelector('#root');root.innerHTML='<div id="wizard"></div><div id="room"></div>';
    window.saved=null;window.mission=null;
    mountMissionWizard(document.querySelector('#wizard'),{getMission:()=>window.mission,save:async body=>{
      window.saved=body;
      // Mission-configuration API acceptance is covered by the backend integration suite.
      window.mission={...body.fields,revision:1,missingInformation:[],approvalState:'awaiting_supervisor_approval'};
    }});
    window.workspace=mountRoomWorkspace(document.querySelector('#room'),()=>window.mission);
  });
  await page.getByTestId('mission-create').click();
  const answers=['fire_hotspot_inspection','Find printed fire indicator','Training room A','indoor_flat','ground robot',
    'low','Training room A interior','printed image; no actual fire','stop on hazards or lost link','safe',
    'confirmed','confirmed','confirmed','confirmed','confirmed'];
  for(const answer of answers){
    const control=page.getByTestId('mission-answer');
    if(await control.evaluate(el=>el.tagName==='SELECT'))await control.selectOption(answer);
    else await control.fill(answer);
    await page.getByTestId('mission-next').click();
  }
  await page.getByTestId('mission-confirm').check();await page.getByTestId('mission-next').click();
  expect(await page.evaluate(()=>window.saved.fields.location)).toBe('Training room A');
  await room(page,'tool').selectOption('door');await slot(page,1,0).click();
  await room(page,'tool').selectOption('wall');await slot(page,0,1).click();
  await room(page,'tool').selectOption('fire_picture');await slot(page,5,0).click();
  await room(page,'generate').click();await room(page,'start').click();
  await page.clock.runFor(10000);
  await expect(room(page,'pose')).toContainText('Phase: completed');
  await expect(room(page,'timeline')).toContainText('open_door(doorId="object-1"');
  await expect(room(page,'timeline')).toContainText('report_findings(');
});

test('saved layout survives reload and stays isolated from another mission instance',async({page})=>{
  await mount(page);
  await room(page,'shape').selectOption('rectangle');
  await room(page,'tool').selectOption('door');await room(page,'door-state').selectOption('locked');await slot(page,1,0).click();
  await room(page,'smoke').check();await room(page,'heading').selectOption('2');
  await room(page,'save').click();await expect(room(page,'status')).toContainText('Room saved');
  await page.reload();await mount(page);await room(page,'load').click();
  await expect(room(page,'shape')).toHaveValue('rectangle');
  await expect(room(page,'smoke')).toBeChecked();await expect(room(page,'heading')).toHaveValue('2');
  await expect(slot(page,1,0)).toHaveAttribute('aria-label',/locked, closed/);
  await expect(room(page,'start')).toBeDisabled(); // Loading never starts a task or marks it reviewed.
  await page.evaluate(()=>{window.scope={agentId:'another-agent'};window.workspace.clear();});
  await room(page,'load').click();await expect(room(page,'status')).toContainText('No room has been saved');
  await expect(room(page,'shape')).toHaveValue('square');
  await page.evaluate(()=>{window.scope={agentId:'room-test-agent'};window.workspace.clear();});
  await room(page,'load').click();await expect(room(page,'shape')).toHaveValue('rectangle');
});

test('portable room import and report downloads preserve the original scene and actual outcomes',async({page})=>{
  await page.clock.install();await mount(page);
  await room(page,'tool').selectOption('door');await slot(page,1,0).click();
  await room(page,'tool').selectOption('wall');await slot(page,0,1).click();
  await room(page,'tool').selectOption('fire_picture');await slot(page,5,0).click();
  const roomDownload=page.waitForEvent('download');await room(page,'export').click();
  const document=JSON.parse(await readFile(await (await roomDownload).path(),'utf8'));
  expect(document.format).toBe('prometheus.room-scenario');expect(document.room.objects).toHaveLength(3);
  await room(page,'shape').selectOption('rectangle');
  await room(page,'import').setInputFiles({name:'room.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(document))});
  await expect(room(page,'status')).toContainText('Room loaded');await expect(room(page,'shape')).toHaveValue('square');
  const invalid=structuredClone(document);invalid.room.objects[0].x=-1;
  await room(page,'import').setInputFiles({name:'bad-room.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(invalid))});
  await expect(room(page,'status')).toContainText('Invalid room object');
  await expect(slot(page,1,0)).toHaveAttribute('data-icon','door_closed'); // Rejected import leaves the current layout intact.
  await room(page,'generate').click();await room(page,'start').click();await page.clock.runFor(10000);
  await expect(room(page,'pose')).toContainText('Phase: completed');
  const reportDownload=page.waitForEvent('download');await room(page,'report').click();
  const report=JSON.parse(await readFile(await (await reportDownload).path(),'utf8'));
  expect(report.phase).toBe('completed');expect(report.operationalReady).toBe(false);
  expect(report.initialRoom.objects[0].open).toBe(false);expect(report.finalState.objects[0].open).toBe(true);
  expect(report.events.some(e=>e.action==='open_door'&&e.success)).toBe(true);
  expect(report.events.at(-1).action).toBe('report_findings');expect(report.summary.photos).toHaveLength(1);
  expect(JSON.stringify(report)).not.toContain('X-Prometheus');
  await room(page,'edit').click();
  await room(page,'import').setInputFiles({name:'run.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(report))});
  await expect(room(page,'status')).toContainText('not a run report');
  await expect(room(page,'start')).toBeEnabled(); // The existing generated room is unchanged.
  await expect(room(page,'timeline').locator('li')).toHaveCount(0);
});

for(const required of [false,true])test(`supervisor review and simulator start honour password-required=${required}`,async({page})=>{
  await page.evaluate(async({mission,required})=>{
    let current={...mission,phase:'safety_and_approval',ready:false};let run=null;
    window.requests=[];
    window.fetch=async(url,options={})=>{
      const path=String(url);
      if(options.method==='POST'){
        window.requests.push({path,headers:options.headers,body:JSON.parse(options.body)});
        if(path.endsWith('/mission-review'))current={...current,ready:true,phase:'execution_ready',approvalState:'supervisor_approved'};
        else run={phase:'awaiting_acceptance',revision:1,sequence:0,variant:'ordinary'};
      }
      const body=path.endsWith('/mission-review')?{mission:JSON.stringify(current),reviewVersion:1,safetyReference:'fixture',supervisorCredentialRequired:required}
        :path.endsWith('/storage')?[]:run;
      return new Response(JSON.stringify(body),{status:path.endsWith('/mission-execution')&&!run?404:200,headers:{'Content-Type':'application/json'}});
    };
    const {mountMissionReview}=await import('/valerian/mission-review.js');
    window.review=mountMissionReview(document.querySelector('#root'),()=>({agentId:'test-agent',accessCode:'test'}));
    await window.review.refresh();
  },{mission,required});
  await page.getByText('Mission supervisor review',{exact:true}).click();
  const input=page.getByTestId('mission-review-token');
  if(required){
    await expect(input).toBeVisible();await page.locator('[data-decision="approve"]').click();
    await expect(page.getByTestId('mission-review-status')).toContainText('Enter your supervisor credential');
    expect(await page.evaluate(()=>window.requests.length)).toBe(0);
    await input.fill('synthetic-browser-token');
  }else{
    await expect(input).toBeHidden();await expect(page.getByTestId('mission-review-password-mode')).toBeVisible();
  }
  await page.locator('[data-decision="approve"]').click();
  await expect(page.getByTestId('mission-review-status')).toContainText('Recorded: approve');
  if(required)await input.fill('synthetic-browser-token');
  await page.locator('[data-execution="start"]').click();
  await expect(page.getByTestId('mission-execution-readable')).toContainText('Simulation started');
  const requests=await page.evaluate(()=>window.requests);
  expect(requests).toHaveLength(2);
  for(const request of requests)expect(request.headers['X-Prometheus-Supervisor-Token']).toBe(required?'synthetic-browser-token':undefined);
});

test('saved missions run exact snapshots repeatedly, export identity and reject changed or corrupt bindings',async({page})=>{
  await page.clock.install();
  await page.evaluate(async mission=>{
    window.mission=mission;window.scope={agentId:'saved-a'};
    const {createRoom,place}=await import('/valerian/room-simulation.js');
    const {scenarioDocument}=await import('/valerian/room-artifacts.js');
    const room=createRoom();place(room,'door',1,0,{locked:false});place(room,'wall',0,1);place(room,'fire_picture',5,0);
    window.saved={name:'Mission A',configuredRevision:1,room:{id:'room-a',name:'Room A',revision:3,configuration:JSON.stringify(scenarioDocument(room))}};
    window.original=JSON.stringify(window.saved);
    const {mountRoomWorkspace}=await import('/valerian/room-workspace.js');
    window.workspace=mountRoomWorkspace(document.querySelector('#root'),()=>window.mission,{getScope:()=>window.scope,getSavedMission:()=>window.saved});
    window.workspace.refresh();
  },mission);
  await expect(room(page,'start')).toHaveText('Run saved mission');
  await expect(slot(page,1,0)).toHaveAttribute('data-icon','door_closed');
  await expect(room(page,'shape')).toBeHidden();
  await room(page,'start').click();await page.clock.fastForward(15000);
  await expect(room(page,'pose')).toContainText('Phase: completed');
  const download=page.waitForEvent('download');await room(page,'report').click();
  const report=JSON.parse(await readFile(await (await download).path(),'utf8'));
  expect(report.specification.savedMission).toEqual({id:'saved-a',name:'Mission A',configuredRevision:1});
  expect(report.specification.room.savedRoomRevision).toBe(3);
  expect(report.initialRoom.objects[0].open).toBe(false);
  expect(report.finalState.objects[0].open).toBe(true);
  expect(await page.evaluate(()=>JSON.stringify(window.saved)===window.original)).toBe(true);
  await room(page,'start').click();await room(page,'pause').click();
  await expect(room(page,'pose')).toContainText('(0, 0)');
  await page.evaluate(()=>{window.mission.revision=2;window.workspace.refresh();});
  await expect(room(page,'start')).toBeDisabled();
  await expect(room(page,'status')).toContainText('save this mission again');
  await page.evaluate(async()=>{
    const {createRoom}=await import('/valerian/room-simulation.js');
    const {scenarioDocument}=await import('/valerian/room-artifacts.js');
    window.scope.agentId='saved-b';window.saved={name:'Mission B',configuredRevision:2,room:{id:'room-b',name:'Room B',revision:1,configuration:JSON.stringify(scenarioDocument(createRoom('rectangle')))}};
    window.workspace.refresh();
  });
  await expect(room(page,'grid').locator('button')).toHaveCount(40);
  await expect(room(page,'start')).toBeEnabled();
  await page.evaluate(()=>{window.saved.room.configuration='{}';window.workspace.refresh();});
  await expect(room(page,'start')).toBeDisabled();
  await expect(room(page,'status')).toContainText('Unable to run saved mission');
});

test('Start explains missing task and generation requirements and recovers after task setup',async({page})=>{
  await page.evaluate(async()=>{
    window.mission=null;
    const {mountRoomWorkspace}=await import('/valerian/room-workspace.js');
    window.workspace=mountRoomWorkspace(document.querySelector('#root'),()=>window.mission);
  });
  await room(page,'generate').click();
  await expect(room(page,'start')).toBeDisabled();
  await expect(room(page,'readiness')).toContainText('Create task');
  await page.evaluate(mission=>{window.mission=mission;window.workspace.refresh();},mission);
  await expect(room(page,'start')).toBeEnabled();
  await room(page,'tool').selectOption('fire_picture');await slot(page,5,0).click();
  await expect(room(page,'start')).toBeDisabled();
  await expect(room(page,'readiness')).toContainText('Generate room');
  await room(page,'generate').click();await room(page,'start').click();
  await expect(room(page,'pose')).toContainText('Phase: completed');
});

test('Start readiness follows incomplete, unsafe and unsupported task updates',async({page})=>{
  await mount(page);await room(page,'generate').click();await expect(room(page,'start')).toBeEnabled();
  await page.evaluate(()=>{window.mission.missingInformation=['location'];window.workspace.refresh();});
  await expect(room(page,'start')).toBeDisabled();await expect(room(page,'readiness')).toContainText('Missing: location');
  await page.evaluate(()=>{window.mission.missingInformation=[];window.mission.approvalState='blocked';window.workspace.refresh();});
  await expect(room(page,'start')).toBeDisabled();await expect(room(page,'readiness')).toContainText('Task blocked');
  await page.evaluate(()=>{window.mission.approvalState='awaiting_supervisor_approval';window.mission.environment='outdoor_open';window.workspace.refresh();});
  await expect(room(page,'start')).toBeDisabled();await expect(room(page,'readiness')).toContainText('flat indoor terrain');
  await page.evaluate(()=>{window.mission.environment='indoor_flat';window.workspace.refresh();});
  await expect(room(page,'start')).toBeEnabled();
});

test('green follows the camera and tiles behind the robot stay blue after a left turn',async({page})=>{
  await page.clock.install();await mount(page);
  await slot(page,2,3).click();
  await room(page,'generate').click();await room(page,'start').click();await room(page,'pause').click();
  await expect(slot(page,5,5)).toHaveCSS('background-color','rgb(212, 237, 218)');
  await expect(slot(page,0,0)).toHaveCSS('background-color','rgb(227, 227, 227)');
  await page.locator('[data-room-action="turn_left"]').click();
  await expect(slot(page,2,3)).toHaveAttribute('data-icon','robot_north');
  await expect(room(page,'robot-map').locator('[data-tile="5,5"]')).toHaveAttribute('data-state','remembered');
  await expect(slot(page,5,5)).toHaveCSS('background-color','rgb(219, 234, 254)');
  await expect(slot(page,0,0)).toHaveCSS('background-color','rgb(212, 237, 218)');
});

test('saved player keeps robot memory separate across pause, restart and revision change',async({page})=>{
  const {createRoom,place}=await import('../../src/main/resources/public/valerian/room-world.js');
  const {scenarioDocument}=await import('../../src/main/resources/public/valerian/room-artifacts.js');
  const layout=createRoom();place(layout,'robot',1,2);place(layout,'fire_picture',5,2);place(layout,'chair',0,1);
  const review={mission:JSON.stringify(mission),savedMission:{name:'Entry search',configuredRevision:1,
    room:{id:'room-1',revision:1,name:'Training room',configuration:JSON.stringify(scenarioDocument(layout))}}};
  await page.route('**/demo/agents/*/mission-review',route=>route.fulfill({json:review}));
  await page.evaluate(()=>sessionStorage.setItem('prometheus.valerian.accessCode','offline'));
  await page.goto('/valerian/simulation.html?mission=local');
  await expect(page.locator('#player-phase')).toHaveText('Ready');
  await page.clock.install();
  const map=page.locator('#robot-map'),start=page.locator('#start'),pause=page.locator('#pause');
  await expect(map.locator('[data-tile]')).toHaveCount(0);
  await start.click();await pause.click();
  await expect(page.locator('#scene [data-x="0"][data-y="1"]')).toHaveAttribute('data-icon','chair');
  await expect(map.locator('[data-tile="0,1"]')).toHaveAttribute('aria-label','(0, 1), unknown');
  await expect(map.locator('.entry.at-robot')).toHaveCount(1);
  const initial=await map.innerHTML();
  await page.clock.runFor(1000);
  expect(await map.innerHTML()).toBe(initial);
  await pause.click();await page.clock.runFor(500);await pause.click();
  await expect(map.locator('polyline')).toHaveCount(1);
  await expect(map.locator('.visited')).toHaveCount(2);
  const overview=await page.locator('#scene').boundingBox(),memory=await map.boundingBox();
  expect(memory.x).toBeGreaterThan(overview.x+overview.width);
  expect(memory.y).toBeCloseTo(overview.y,0);
  await page.screenshot({path:'target/robot-map-desktop.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});
  expect((await map.boundingBox()).y).toBeGreaterThan((await page.locator('#scene').boundingBox()).y);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:'target/robot-map-mobile.png',fullPage:true});
  await pause.click();await page.clock.runFor(8000);
  await expect(page.locator('#player-phase')).toHaveText('Completed');
  await expect(map.locator('.entry.at-robot')).toHaveCount(1);
  await expect(map.locator('polyline')).toHaveCount(0);
  await start.click();await pause.click();
  expect(await map.innerHTML()).toBe(initial);
  await page.locator('#stop').click();
  expect(await map.innerHTML()).toBe(initial);
  review.savedMission.configuredRevision++;
  await page.clock.runFor(3500);
  await expect(map.locator('[data-tile]')).toHaveCount(0);
});

test('player shows room icons and updates a door in both views as it opens',async({page})=>{
  const {createRoom,place}=await import('../../src/main/resources/public/valerian/room-world.js');
  const {scenarioDocument}=await import('../../src/main/resources/public/valerian/room-artifacts.js');
  const layout=createRoom();
  place(layout,'door',1,0);place(layout,'door',1,2,{open:true});
  place(layout,'door',3,2,{locked:true});place(layout,'door',5,2,{randomizeOnStart:true});
  for(const [x,type] of ['chair','table','cabinet','bin','picture','window'].entries())place(layout,type,x,4);
  place(layout,'fire_picture',5,0);place(layout,'wall',0,1);
  place(layout,'random_obstacle',3,5,{outcomes:['chair','empty']});
  const review={mission:JSON.stringify(mission),savedMission:{name:'Room inspection',configuredRevision:1,
    room:{id:'room-1',revision:1,name:'Training room',configuration:JSON.stringify(scenarioDocument(layout))}}};
  await page.route('**/demo/agents/*/mission-review',route=>route.fulfill({json:review}));
  await page.evaluate(()=>sessionStorage.setItem('prometheus.valerian.accessCode','offline'));
  await page.goto('/valerian/simulation.html?mission=local');
  await expect(page.locator('#player-phase')).toHaveText('Ready');
  for(const type of ['robot_east','door_closed','door_open','door_locked','door_random','chair','table','cabinet',
    'bin','picture','wall','fire_picture','random_obstacle']){
    await expect(page.locator(`#scene [data-icon="${type}"] svg.room-icon`)).toBeVisible();
  }
  await expect(page.locator('#scene [data-window="east"]')).toBeVisible();
  await page.locator('#scene').screenshot({path:'target/room-icons.png'});
  await page.clock.install();await page.locator('#start').click();
  const door=page.locator('#scene [data-x="1"][data-y="0"], #robot-map [data-tile="1,0"]');
  await expect(door).toHaveCount(2);
  for(const cell of await door.all())await expect(cell).toHaveAttribute('data-door','closed');
  await page.clock.runFor(450);
  for(const cell of await door.all())await expect(cell).toHaveAttribute('data-door','open');
  await page.screenshot({path:'target/room-icons-live.png'});
});

test('mission settings let the operator choose starting equipment and preserve it on edit',async({page})=>{
  await page.evaluate(async()=>{
    const {mountMissionRoomPicker}=await import('/valerian/mission-rooms.js');
    const {createRoom}=await import('/valerian/room-world.js');
    const {scenarioDocument}=await import('/valerian/room-artifacts.js');
    const saved={name:'Search',room:{id:'00000000-0000-0000-0000-000000000001',revision:1,name:'Training',
      configuration:JSON.stringify(scenarioDocument(createRoom()))}};
    const root=document.querySelector('#root');
    window.edit=details=>{window.picker=mountMissionRoomPicker(root,details);};
    window.edit(saved);
  });
  const tools=page.getByRole('combobox',{name:'Door tools',exact:true});
  await expect(tools).toHaveValue('false');
  await tools.selectOption('true');
  await page.evaluate(()=>window.edit(window.picker.read()));
  await expect(tools).toHaveValue('true');
  await tools.selectOption('false');
  expect(await page.evaluate(()=>window.picker.read().simulationOptions.startWithDoorTools)).toBe(false);
});
