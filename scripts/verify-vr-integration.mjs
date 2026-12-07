/** Headless Godot with isolated simulator and offline mirror fixtures. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { command, root, scratch, start, stop, cleanup } from './engine-test-harness.mjs';

async function godot(test, url, timeoutMs) {
  const child = spawn(process.env.GODOT_BIN || 'godot', ['--headless','--path',join(root,'apps/vr'),'--xr-mode','off','--log-file',join(scratch,`${test}.log`),'--script','tests/'+test,'--','--desktop'], {
    cwd: root, env: {...process.env, BANSAYO_ENGINE_URL:url, XDG_DATA_HOME:join(scratch,'vr-data'), XDG_CONFIG_HOME:join(scratch,'vr-config')}, stdio:['ignore','pipe','pipe'],
  });
  let errors = false;
  let tail = '';
  const capture = (data, output) => {
    output.write(data);
    tail = (tail + data).slice(-16000);
    if (/SCRIPT ERROR:|Parse Error:/.test(tail)) errors = true;
  };
  child.stdout.on('data',data=>capture(data,process.stdout));
  child.stderr.on('data',data=>capture(data,process.stderr));
  const timeout = setTimeout(()=>child.kill('SIGKILL'),timeoutMs);
  try {
    const code = await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve);});
    assert.equal(code,0,test+' failed');
    assert.equal(errors,false,test+' emitted a script error');
    assert.ok(tail.includes('smoke passed'),test+' never reached its success marker');
  } finally { clearTimeout(timeout); }
}
try {
  await command(['build','-p','bansayo-engine']);
  await godot('pose_mirror_smoke.gd','http://127.0.0.1:1',30000);
  const rig = await start('sim-training','vr-clinic');
  await godot('clinic_smoke.gd',rig.base.replace(/\/api\/v1$/,''),360000);
  await stop(rig.child);
} finally { await cleanup(); }
