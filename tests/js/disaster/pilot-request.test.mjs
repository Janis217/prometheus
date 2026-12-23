import {test} from 'node:test';
import assert from 'node:assert/strict';
import {askPilot} from '../../../src/main/resources/public/valerian/pilot-request.js';
const reply=(status,body={})=>({ok:status===200,status,json:async()=>body});
function server(...replies){
  const send=async()=>{send.calls++;const next=replies.shift();if(next instanceof Error)throw next;return next;};
  send.calls=0;return send;
}
const quick={pause:async()=>{}};

test('a short AI outage is retried without stopping the mission',async()=>{
  const send=server(reply(502),new TypeError('Failed to fetch'),reply(200,{choice:1,reason:'New tiles.'}));
  assert.deepEqual(await askPilot(send,quick),{choice:1,reason:'New tiles.'});
  assert.equal(send.calls,3);
});
test('a lasting outage is waited out for 15 seconds, then pauses the mission without picking an action',async()=>{
  const waits=[],send=server(...Array.from({length:5},()=>reply(502)),reply(200,{choice:0}));
  await assert.rejects(askPilot(send,{pause:async milliseconds=>{waits.push(milliseconds);}}),/AI pilot paused \(502\)\. Resume to retry\./);
  assert.equal(send.calls,5);
  assert.deepEqual(waits,[1000,2000,4000,8000]);
});
test('errors a retry cannot fix are reported at once',async()=>{
  for(const status of [400,401,409,503]){
    const send=server(reply(status));
    await assert.rejects(askPilot(send,quick),new RegExp(`\\(${status}\\)`));
    assert.equal(send.calls,1);
  }
});
test('stopping the mission ends the retries',async()=>{
  const control=new AbortController(),send=server(reply(502),reply(200,{choice:0}));
  await assert.rejects(askPilot(send,{signal:control.signal,pause:async()=>control.abort()}));
  assert.equal(send.calls,1);
});
