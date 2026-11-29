/** Mixed-input recovery against an isolated engine process. */
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { command, start, stop, stream, cleanup } from './engine-test-harness.mjs';
const ok = r => { assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.ok, true); return r.body.data; };
const device = (s,id) => s.devices.find(d => d.descriptor.id === id);
async function waitState(engine, predicate) {
  for (let i=0;i<100;i++) {
    const state = ok(await engine.api('/state'));
    if (predicate(state)) return state;
    await delay(100);
  }
  throw new Error('Device recovery deadline exceeded');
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
      const before = device(ok(await engine.api('/state')),peer).stream.received;
      const seq = live.messages.filter(m=>m.type==='frame').at(-1)?.seq ?? -1;
      ok(await engine.api('/simulation/devices/'+id+'/fault','POST',{action:'disconnect'}));
      await waitState(engine,s=>device(s,id)?.state==='disconnected' && device(s,peer)?.stream.received>before);
      await live.until(list=>list.find(m=>m.type==='frame'&&m.seq>seq&&m.pose));
      const received = device(ok(await engine.api('/state')),id).stream.received;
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
