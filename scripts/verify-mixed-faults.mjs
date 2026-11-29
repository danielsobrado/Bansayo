/** Mixed-input recovery against an isolated engine process. */
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { command, start, stop, stream, cleanup } from './engine-test-harness.mjs';
const ok = r => { assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.ok, true); return r.body.data; };
const device = (s,id) => s.devices.find(d => d.descriptor.id === id);
async function waitState(engine, predicate) {
  let state;
  for (let i=0;i<100;i++) {
    state = ok(await engine.api('/state'));
    if (predicate(state)) return state;
    await delay(100);
  }
  throw new Error('Device recovery deadline exceeded: '+JSON.stringify(state?.devices.map(d=>({id:d.descriptor.id,state:d.state,received:d.stream.received}))));
}
let live;
try {
  await command(['build','-p','bansayo-engine']);
  const engine = await start('sim-multi-camera');
  live = await stream(engine.base,'topics=frame,state,landmarks_2d&max_rate_hz=60');
  const active = id => waitState(engine,s => ['tracking','degraded'].includes(device(s,id)?.state) && device(s,id).stream.received > 0);
  for (const id of ['SIM-T04','SIM-T05','SIM-CAM1','SIM-CAM2']) await active(id);
  for (const id of ['SIM-T04','SIM-CAM1']) {
    const peer = id === 'SIM-T04' ? 'SIM-T05' : 'SIM-CAM2';
    for (let cycle=0;cycle<3;cycle++) {
      ok(await engine.api('/simulation/devices/'+id+'/fault','POST',{action:'disconnect'}));
      const disconnected = await waitState(engine,s=>device(s,id)?.state==='disconnected');
      const received = device(disconnected,id).stream.received;
      const before = device(disconnected,peer).stream.received;
      const seq = live.messages.filter(m=>m.type==='frame').at(-1)?.seq ?? -1;
      // The state endpoint publishes counter-only changes at one-second cadence.
      const next = await waitState(engine,s=>s.rev>disconnected.rev&&device(s,peer)?.stream.received>before);
      assert.equal(device(next,id).state,'disconnected',id+' unexpectedly reconnected');
      assert.equal(device(next,id).stream.received,received,id+' accepted observations after disconnect');
      await live.until(list=>list.find(m=>m.type==='frame'&&m.seq>seq&&m.pose));
      live.assertOpen();
      ok(await engine.api('/simulation/devices/'+id+'/fault','POST',{action:'reconnect'}));
      await waitState(engine,s=>['tracking','degraded'].includes(device(s,id)?.state)&&device(s,id).stream.received>received);
      console.log('PASS',id,'recovery',cycle+1);
    }
  }
  live.ws.close();
  await stop(engine.child);
} finally {
  live?.ws.close();
  await cleanup();
}
