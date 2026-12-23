// node --test scripts/check-collaboration-scheduler.mjs
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {scheduleSync} from '../studio/src/collaboration/scheduler.js';

async function setup(t) {
  t.mock.timers.enable({apis:['setTimeout','Date'], now:0});
  t.mock.method(performance,'now',Date.now);
  const advance = async ms => {
    t.mock.timers.tick(ms);
    await new Promise(resolve => setImmediate(resolve));
  };
  const messages = [], received = [], states = [];
  let edits = 0, ack = 0, send = async () => {};
  const scheduler = scheduleSync({
    status:value=>states.push(value),
    wait:async()=>{}, pollDelay:()=>6000,
    dirty:()=>edits !== ack,
    disconnected:()=>{},
    conflict:()=>states.push('conflict'),
    request:write=>({through:write ? edits : ack, write}),
    exchange:body=>{ messages.push(body); return send(body); },
    receive:(_,body)=>{ ack=body.through; received.push(body); return {}; },
  });
  t.after(scheduler.stop);
  await advance(0);
  messages.length = received.length = 0;
  return {scheduler, advance, states, messages, received,
    edit:()=>{edits++;scheduler.changed();}, respond:fn=>{send=fn;}};
}

test('cursor updates and incoming pushes do not flush a partial word or delay its deadline', async t=>{
  const {scheduler,edit,advance,messages}=await setup(t);
  edit();
  scheduler.cursor();
  await advance(149);
  assert.equal(messages.length,0);
  await advance(1);
  edit();
  scheduler.wake('changed');
  await advance(0);
  await advance(299);
  assert.deepEqual(messages.map(m=>m.write),[false,false]);
  await advance(1);
  assert.deepEqual(messages.at(-1),{through:2,write:true});
});

test('continuous input gets a bounded wait, followed by a fresh trailing batch', async t=>{
  const {edit,advance,messages}=await setup(t);
  for(let i=0;i<10;i++){ edit();await advance(100); }
  assert.deepEqual(messages,[{through:10,write:true}]);
  edit();
  await advance(300);
  assert.equal(messages[1].through,11);
});

test('flush drains later edits after a lost acknowledgement using the original body exactly once', async t=>{
  const {scheduler,respond,edit,advance,messages,states}=await setup(t);
  edit();
  respond(async()=>{throw Error('offline')});
  await advance(300);
  assert.equal(states.at(-1),'未保存');
  let release;
  respond(()=>new Promise(resolve=>{release=resolve;}));
  const done=scheduler.flush();
  await advance(0);
  edit();
  await advance(500);
  assert.equal(messages.length,2);
  assert.equal(messages[1],messages[0]);
  respond(async()=>{});
  release();
  await advance(0);
  await advance(0);
  assert.equal(await done,true);
  assert.equal(messages[2].through,2);
  assert.equal(states.at(-1),'已保存');
});

test('composition defers both remote dispatch and local writes until commit',async t=>{
  const {scheduler,edit,advance,respond,received,messages}=await setup(t);
  let release;
  respond(()=>new Promise(resolve=>{release=resolve;}));
  scheduler.wake('changed');
  await advance(0);
  scheduler.composition(true);
  edit();
  release();
  await advance(1500);
  assert.equal(received.length,0);
  assert.equal(messages.length,1);
  respond(async()=>{});
  scheduler.composition(false);
  await advance(0);
  await advance(0);
  assert.deepEqual(received.map(m=>m.write),[false,true]);
});

test('access revoked stops retries and leaves the draft unconfirmed',async t=>{
  const {scheduler,edit,advance,respond,received,messages,states}=await setup(t);
  respond(async()=>{throw Object.assign(Error(),{status:403})});
  edit();
  await advance(300);
  await advance(10000);
  assert.equal(await scheduler.flush(),false);
  assert.equal(messages.length,1);
  assert.equal(received.length,0);
  assert.equal(states.at(-1),'conflict');
});
