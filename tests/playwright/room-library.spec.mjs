import {test,expect} from './fixtures/offline-ui-assets.mjs';
import {readFile} from 'node:fs/promises';

// Serve source assets so this feature is checked without rebuilding/running Java.
test.beforeEach(async({page,context})=>{
  await context.route('**/valerian/**',async route=>{
    const name=new URL(route.request().url()).pathname.split('/').pop();
    const allowed=['room-icons.js','robot-map.js','robot-map.css','rooms.html','room-library.css','room-library-page.js','room-library.js','room-workspace.js','room-artifacts.js','room-simulation.js','clearing-planner.js','robot-thinking.js','room-world.js','simulation-actions.js','simulation-action-executor.js','task-specification.js'];
    if(!allowed.includes(name))return route.continue();
    await route.fulfill({contentType:name.endsWith('.html')?'text/html':name.endsWith('.css')?'text/css':'text/javascript',body:await readFile(`src/main/resources/public/valerian/${name}`,'utf8')});
  });
  await page.goto('/valerian/rooms.html');
});
const item=(p,name)=>p.locator(`[data-room="${name}"]`);
const slot=(p,x,y)=>p.locator(`[data-x="${x}"][data-y="${y}"]`);

test('named room revisions retain obstacle schedules and removing furniture clears its moves',async({page})=>{
  await item(page,'tool').selectOption('chair');await slot(page,3,3).click();
  await item(page,'obstacles').locator('summary').click();
  await item(page,'obstacle-object').selectOption('object-1');await item(page,'obstacle-action').fill('2');
  await item(page,'obstacle-add').click();
  await page.locator('#room-name').fill('Moving chair');await page.locator('#save-room').click();
  await expect(page.locator('#library-status')).toHaveText('Saved Moving chair, revision 1.');
  const id=await page.locator('#saved-rooms').inputValue();await page.reload();
  await page.locator('#saved-rooms').selectOption(id);await page.locator('#open-room').click();
  await expect(item(page,'obstacle-list')).toContainText('Before action 2: object-1 to (1, 0)');
  await item(page,'tool').selectOption('erase');await slot(page,3,3).click();
  await expect(item(page,'obstacle-list').locator('li')).toHaveCount(0);
  await page.locator('#save-room').click();await expect(page.locator('#library-status')).toHaveText('Saved Moving chair, revision 2.');
  const previous=await page.evaluate(async id=>(await import('/valerian/room-library.js')).loadLibraryRoom(localStorage,id,1),id);
  expect(previous.room.obstacleMoves).toEqual([{action:2,objectId:'object-1',x:1,y:0}]);
  await page.setViewportSize({width:390,height:844});await item(page,'obstacles').locator('summary').click();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('build two named rooms without a mission and restore all state after reload',async({page})=>{
  let backendRequests=0;page.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/demo/'))backendRequests++;});
  await expect(item(page,'start')).toBeHidden();await expect(item(page,'save')).toBeHidden();
  await item(page,'shape').selectOption('l_shaped');await item(page,'smoke').check();
  await item(page,'heading').selectOption('3');
  await item(page,'tool').selectOption('robot');await slot(page,0,1).click();
  await item(page,'tool').selectOption('door');await item(page,'door-state').selectOption('locked');
  await item(page,'door-swing').selectOption('west');
  await item(page,'door-tools').check();await slot(page,1,0).click();
  await item(page,'door-tools').uncheck();await item(page,'door-swing').selectOption('east');await slot(page,2,1).click();
  await item(page,'door-state').selectOption('open');await expect(item(page,'door-tools')).toBeHidden();
  await slot(page,2,0).click();
  await item(page,'door-state').selectOption('random');await slot(page,3,1).click();
  await item(page,'tool').selectOption('window');
  await page.getByRole('button',{name:'Add window on north wall at (3, 0)'}).click();
  for(const [tool,x,y] of [['picture',4,0],['fire_picture',5,0],['chair',2,2],['table',3,2],['fire_picture',1,2],['picture',1,3],['bin',3,4],['cabinet',3,5]]){
    await item(page,'tool').selectOption(tool);await slot(page,x,y).click();
  }
  await item(page,'tool').selectOption('random_obstacle');
  for(const type of ['chair','table','bin'])await page.locator(`[data-obstacle-outcome="${type}"]`).uncheck();
  await slot(page,4,1).click();
  await page.locator('#room-name').fill('Training A');await page.locator('#save-room').click();
  await expect(page.locator('#library-status')).toHaveText('Saved Training A, revision 1.');
  const first=await page.locator('#saved-rooms').inputValue();
  const original=await page.evaluate(async id=>(await import('/valerian/room-library.js')).loadLibraryRoom(localStorage,id),first);
  await page.locator('#new-room').click();await item(page,'shape').selectOption('rectangle');
  await page.locator('#room-name').fill('Training B');await page.locator('#save-room').click();
  await expect(page.locator('#library-status')).toHaveText('Saved Training B, revision 1.');
  await page.reload();await expect(page.locator('#saved-rooms option')).toHaveCount(3);
  await page.locator('#saved-rooms').selectOption(first);await page.locator('#open-room').click();
  await expect(item(page,'shape')).toHaveValue('l_shaped');await expect(item(page,'smoke')).toBeChecked();
  await expect(item(page,'heading')).toHaveValue('3');await expect(slot(page,6,6)).toBeHidden();
  await expect(slot(page,1,0)).toHaveAttribute('aria-label',/locked, closed, tools can open, opens toward west/);
  await expect(slot(page,2,1)).toHaveAttribute('aria-label',/locked, closed, tools cannot open, opens toward east/);
  await expect(slot(page,2,0)).toHaveAttribute('aria-label',/unlocked, open/);
  await expect(slot(page,3,1)).toHaveAttribute('aria-label',/Door, random at run start/);
  await expect(slot(page,1,2)).toHaveAttribute('aria-label',/Fire picture/);
  await expect(slot(page,1,3)).toHaveAttribute('aria-label',/Non-fire picture/);
  await expect(slot(page,3,4)).toHaveAttribute('aria-label',/Bin/);
  await expect(slot(page,3,5)).toHaveAttribute('aria-label',/Cabinet/);
  await expect(slot(page,4,1)).toHaveAttribute('aria-label',/Random obstacle tile, possible outcomes empty, cabinet/);
  const downloadPromise=page.waitForEvent('download');await item(page,'export').click();
  const restored=JSON.parse(await readFile(await (await downloadPromise).path(),'utf8'));
  expect(restored.room).toEqual(original.room);
  await item(page,'smoke').uncheck();await page.locator('#save-room').click();
  await expect(page.locator('#library-status')).toHaveText('Saved Training A, revision 2.');
  expect(await page.evaluate(async id=>(await import('/valerian/room-library.js')).loadLibraryRoom(localStorage,id,1),first)).toEqual(original);
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(backendRequests).toBe(0);
});

test('import/export work before login and invalid saves/imports retain the draft',async({page})=>{
  await item(page,'shape').selectOption('rectangle');
  await item(page,'tool').selectOption('wall');await slot(page,2,2).click();
  await item(page,'tool').selectOption('fire_picture');await slot(page,3,1).click();
  await item(page,'fire-candidates').locator('summary').click();
  await item(page,'candidate-picture').selectOption({label:'Fire picture (3, 1)'});
  await item(page,'candidate-x').fill('2');await item(page,'candidate-y').fill('2');
  await item(page,'candidate-add').click();
  await expect(item(page,'status')).toContainText('free slots');
  await item(page,'candidate-x').fill('4');await item(page,'candidate-add').click();
  await expect(slot(page,4,2)).toHaveAttribute('data-icon','fire_candidate');
  await expect(slot(page,4,2)).toBeDisabled();
  await page.locator('#save-room').click();await expect(page.locator('#library-status')).toContainText('room name');
  await expect(item(page,'shape')).toHaveValue('rectangle');
  await item(page,'import').setInputFiles({name:'invalid.json',mimeType:'application/json',buffer:Buffer.from('{}')});
  await expect(item(page,'status')).toContainText('version 1 room scenario');await expect(item(page,'shape')).toHaveValue('rectangle');
  const downloadPromise=page.waitForEvent('download');await item(page,'export').click();
  const exported=await readFile(await (await downloadPromise).path());
  await page.locator('#new-room').click();
  await item(page,'import').setInputFiles({name:'room.json',mimeType:'application/json',buffer:exported});
  await expect(item(page,'shape')).toHaveValue('rectangle');
  await expect(slot(page,2,2)).toHaveAttribute('aria-label',/Interior wall/);
  await expect(slot(page,4,2)).toHaveAttribute('aria-label',/Fire picture candidate for \(3, 1\)/);
  await page.locator('#room-name').fill('Imported');await page.locator('#save-room').click();
  await expect(page.locator('#library-status')).toHaveText('Saved Imported, revision 1.');
  const id=await page.locator('#saved-rooms').inputValue();
  await page.reload();await page.locator('#saved-rooms').selectOption(id);await page.locator('#open-room').click();
  await expect(slot(page,2,2)).toHaveAttribute('data-icon','wall');
  await expect(slot(page,4,2)).toHaveAttribute('data-icon','fire_candidate');
  await item(page,'fire-candidates').locator('summary').click();
  await item(page,'candidate-picture').selectOption({label:'Fire picture (3, 1)'});
  await item(page,'candidate-list').getByRole('button',{name:'Remove candidate'}).click();
  await expect(slot(page,4,2)).toBeEnabled();
  await expect(slot(page,3,1)).toHaveAttribute('data-icon','fire_picture');
});

test('another tab cannot silently overwrite a newer revision',async({page,context})=>{
  await page.locator('#room-name').fill('Shared');await page.locator('#save-room').click();
  await expect(page.locator('#library-status')).toHaveText('Saved Shared, revision 1.');
  const id=await page.locator('#saved-rooms').inputValue();
  const other=await context.newPage();await other.goto('/valerian/rooms.html');
  await other.locator('#saved-rooms').selectOption(id);await other.locator('#open-room').click();
  await item(other,'smoke').check();await other.locator('#room-name').fill('Shared updated');await other.locator('#save-room').click();
  await expect(other.locator('#library-status')).toHaveText('Saved Shared updated, revision 2.');
  await page.locator('#save-room').click();await expect(page.locator('#library-status')).toContainText('newer saved revision');
  await expect(item(page,'smoke')).not.toBeChecked();
  await page.locator('#save-copy').click();await expect(page.locator('#library-status')).toHaveText('Saved Shared, revision 1.');
  await expect(page.locator('#saved-rooms option')).toHaveCount(3);
  await other.close();
});

test('full browser storage reports failure and retains the working layout',async({page})=>{
  await item(page,'shape').selectOption('l_shaped');await page.locator('#room-name').fill('Keep this');
  await page.evaluate(()=>{Storage.prototype.setItem=function(){throw new DOMException('Full','QuotaExceededError');};});
  await page.locator('#save-room').click();await expect(page.locator('#library-status')).toContainText('could not be saved');
  await expect(item(page,'shape')).toHaveValue('l_shaped');await expect(page.locator('#room-name')).toHaveValue('Keep this');
  await expect(page.locator('#room-identity')).toHaveText('Unsaved room');
});

test('custom room keeps wall windows independent of objects and randomized positions',async({page})=>{
  const tool=item(page,'tool');
  const edge=(action,side,x,y)=>page.getByRole('button',{name:`${action} window on ${side} wall at (${x}, ${y})`});
  await item(page,'shape').selectOption('custom');
  for(const [name,value] of [['width','9'],['height','4'],['sight-range','3']]){
    await item(page,name).fill(value);await item(page,name).press('Tab');
  }
  await tool.selectOption('wall');await slot(page,4,2).click();
  await tool.selectOption('window');
  await expect(slot(page,3,2)).toBeDisabled();
  await edge('Add','east',3,2).click();
  await edge('Add','north',0,0).click();await edge('Add','west',0,0).click();
  await tool.selectOption('extinguisher');await slot(page,3,2).click();
  await item(page,'fire-candidates').locator('summary').click();
  await item(page,'candidate-picture').selectOption({label:'Fire extinguisher (3, 2)'});
  await item(page,'candidate-x').fill('7');await item(page,'candidate-y').fill('1');
  await item(page,'candidate-add').click();
  await page.locator('#room-name').fill('Variable layout');await page.locator('#save-room').click();
  await expect(page.locator('#library-status')).toContainText('Saved Variable layout');
  await page.reload();await page.locator('#saved-rooms').selectOption({index:1});await page.locator('#open-room').click();
  await expect(item(page,'width')).toHaveValue('9');await expect(item(page,'height')).toHaveValue('4');
  await expect(item(page,'sight-range')).toHaveValue('3');
  await expect(slot(page,7,1)).toHaveAttribute('data-icon','extinguisher_candidate');
  await expect(slot(page,3,2).locator('[data-window="east"]')).toBeVisible();
  await expect(slot(page,0,0).locator('[data-window]')).toHaveCount(2);
  await tool.selectOption('erase');await edge('Remove','west',0,0).click();
  await expect(slot(page,0,0).locator('[data-window]')).toHaveCount(1);
  await slot(page,4,2).click();
  await expect(slot(page,3,2).locator('[data-window]')).toHaveCount(0);
  await expect(slot(page,3,2)).toHaveAttribute('data-icon','extinguisher_candidate');
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
