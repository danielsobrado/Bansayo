/** Isolated multi-camera/IMU simulator soak; Node 22+, no dependencies. */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { performance } from 'node:perf_hooks';
import os from 'node:os';
import { evaluateSoak, SOAK_RIGS } from './soak-evidence.mjs';
import { root, command, start, stop, stream, cleanup } from './engine-test-harness.mjs';

const args = process.argv.slice(2);
function option(name, fallback) {
  const index = args.indexOf(name);
  return index < 0 ? fallback : args[index + 1];
}
function integer(name, fallback, min, max) {
  const n = Number(option(name, String(fallback)));
  assert.ok(Number.isSafeInteger(n) && n >= min && n <= max, name + ' out of range');
  return n;
}
const seconds = integer('--seconds', 300, 30, 86400);
const warmup = integer('--warmup', 15, 8, 120);
const periodMs = 5000;
const maxGrowthMiB = integer('--max-growth-mib', 128, 1, 65536);
const minFps = integer('--min-fps', 45, 1, 60);
const minCameraFps = integer('--min-camera-fps', 20, 1, 30);
const output = resolve(root, option('--out', 'tmp/engine-soak/report.json'));
const rigName = option('--rig', 'sim-multi-camera');
assert.ok(['sim-multi-camera', 'sim-six-trackers'].includes(rigName), 'Unknown simulator rig');
const report = {
  format: 'bansayo-engine-soak-v1',
  origin: 'simulated',
  started_utc: new Date().toISOString(),
  rig: rigName, seconds, warmup, limits: { max_growth_mib: maxGrowthMiB, min_fps: minFps, min_camera_fps: minCameraFps },
  revision: process.env.GITHUB_SHA ?? null,
  host: { platform: os.platform(), cpu: os.cpus()[0]?.model, cores: os.cpus().length, memory_bytes: os.totalmem() },
  samples: [], failures: [],
};
const sockets = new Set();
let rig;
async function api(path) {
  const t = performance.now();
  const res = await rig.api(path);
  assert.ok(res.status === 200 && res.body.ok, path + ' failed');
  return { value: res.body.data, elapsed_ms: performance.now() - t };
}
async function openStream(query) {
  const connection = await stream(rig.base, query);
  sockets.add(connection.ws);
  connection.ws.addEventListener('close', () => sockets.delete(connection.ws), { once: true });
  return connection;
}
async function closeStream(connection) {
  const ws = connection.ws;
  if (ws.readyState === WebSocket.CLOSED) return;
  const done = new Promise(resolve => ws.addEventListener('close', resolve, { once: true }));
  ws.close();
  await Promise.race([done, delay(2000)]);
}
let totalFrames = 0;
let cameraFrames = 0;
const cameraCounts = new Map();
let gaps = 0;
let lastSeq = null;
let connectionClosed = false;
try {
  await command(['build', '-p', 'bansayo-engine']);
  rig = await start(rigName, 'engine-soak', yaml =>
    yaml.replace('schema_version: 1', 'schema_version: 2') +
    '\ndiagnostics:\n  timing: true\n  resources: true\n  reliability: true\n');
  const persistent = await openStream('topics=frame,state,diagnostics,landmarks_2d,training');
  persistent.ws.addEventListener('close', () => { connectionClosed = true; });
  persistent.ws.addEventListener('message', event => {
    let m;
    try { m = JSON.parse(event.data); } catch { return; }
    if (m.type === 'landmarks_2d') {
      cameraFrames++;
      const id = m.landmarks?.frame_meta?.device_id;
      if (typeof id === 'string') cameraCounts.set(id, (cameraCounts.get(id) ?? 0) + 1);
    }
    if (m.type !== 'frame') return;
    if (lastSeq !== null) gaps += Math.max(0, m.seq - lastSeq - 1);
    lastSeq = m.seq;
    totalFrames++;
  });
  await delay(warmup * 1000);
  gaps = 0;
  cameraFrames = 0;
  cameraCounts.clear();
  let priorCameras = new Map();
  let priorFrames = totalFrames;
  let priorAt = performance.now();
  const startAt = priorAt;
  let churn = 0;
  do {
    await delay(Math.max(0, periodMs - (performance.now() - priorAt)));
    persistent.assertOpen();
    assert.ok(!connectionClosed && rig.child.exitCode === null && rig.child.signalCode === null, 'Persistent connection or engine stopped');
    const before = performance.now();
    const health = await api('/health');
    const resources = await api('/inspection/performance');
    const state = await api('/state');
    const current = resources.value.samples.at(-1);
    assert.ok(current && Number.isFinite(current.resident_bytes) && current.resident_bytes > 0, 'Resident memory unavailable');
    assert.ok(state.value.devices.length === SOAK_RIGS[rigName].devices, 'Unexpected simulator device count');
    const now = performance.now();
    const elapsed = (now - priorAt) / 1000;
    const camera_fps = Object.fromEntries([...cameraCounts].map(([id, count]) => [id, (count - (priorCameras.get(id) ?? 0)) / elapsed]));
    report.samples.push({
      elapsed_s: (now - startAt) / 1000,
      frame_fps: (totalFrames - priorFrames) / elapsed,
      camera_fps,
      frame_sequence_gaps: gaps,
      health_ms: health.elapsed_ms,
      api_cycle_ms: now - before,
      resident_bytes: current.resident_bytes,
      cpu_percent_one_core: current.cpu_percent_one_core,
      stages: resources.value.stages,
      devices: state.value.devices.map(d => ({ id: d.descriptor.id, state: d.state, rate_hz: d.stream.measured_rate_hz, received: d.stream.received, dropped: d.stream.dropped })),
    });
    priorCameras = new Map(cameraCounts);
    priorAt = now;
    priorFrames = totalFrames;
    const extra = await openStream(churn++ % 2 === 0 ? 'topics=state' : 'topics=frame,state&max_rate_hz=20');
    if (churn % 2 === 0) await extra.until(messages => messages.find(m => m.type === 'frame'));
    await closeStream(extra);
    persistent.assertOpen();
    assert.ok(!connectionClosed && rig.child.exitCode === null && rig.child.signalCode === null, 'Persistent connection or engine stopped during subscription churn');
  } while (priorAt - startAt < seconds * 1000);
  const samples = report.samples;
  assert.ok(samples.length >= 2, "Insufficient resource samples");
  const rss = samples.map(s => s.resident_bytes);
  const growth = rss.at(-1) - rss[0];
  report.summary = {
    samples: samples.length, churn_connections: churn, camera_frames: cameraFrames,
    camera_ids: [...cameraCounts.keys()].sort(),
    rss_start_bytes: rss[0], rss_end_bytes: rss.at(-1), rss_peak_bytes: Math.max(...rss),
    rss_growth_bytes: growth, rss_peak_growth_bytes: Math.max(...rss) - rss[0], frame_sequence_gaps: samples.at(-1).frame_sequence_gaps,
    min_sample_fps: Math.min(...samples.map(s => s.frame_fps)),
    max_api_cycle_ms: Math.max(...samples.map(s => s.api_cycle_ms)),
  };
  const issues = evaluateSoak(report);
  assert.equal(issues.length, 0, issues.join('; '));
  await closeStream(persistent);
  await stop(rig.child);
} catch (error) {
  report.failures.push(String(error.stack ?? error));
  process.exitCode = 1;
} finally {
  for (const ws of sockets) ws.close();
  try { await cleanup(); }
  catch (error) { report.failures.push(String(error.stack ?? error)); process.exitCode = 1; }
  report.finished_utc = new Date().toISOString();
  report.passed = report.failures.length === 0;
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ output, passed: report.passed, summary: report.summary, failures: report.failures }, null, 2));
}
