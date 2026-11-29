/** Isolated real-process test harness. Node 22+; no npm dependencies. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const scratch = await mkdtemp(join(tmpdir(), 'bansayo-gate1-'));
const children = new Set();
const binary = join(resolve(root, process.env.CARGO_TARGET_DIR ?? 'target'), 'debug', process.platform === 'win32' ? 'bansayo-engine.exe' : 'bansayo-engine');

async function command(args) {
  const child = spawn('cargo', args, { cwd: root, stdio: 'inherit' });
  assert.equal((await once(child, 'exit'))[0], 0, `cargo ${args.join(' ')} failed`);
}

async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) {
    children.delete(child);
    assert.equal(child.exitCode, 0, 'engine exited before shutdown');
    assert.equal(child.signalCode, null, 'engine terminated by signal');
    return;
  }
  const exited = once(child, 'exit');
  // Windows cannot signal a child; closing stdin requests the same graceful shutdown.
  if (process.platform === 'win32') child.stdin.end(); else child.kill('SIGINT');
  const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
  try {
    const [code] = await exited;
    assert.equal(code, 0, 'engine should shut down cleanly');
  } finally {
    clearTimeout(timer);
    children.delete(child);
  }
}

async function start(name, dataName = name, transform = yaml => yaml) {
  const port = await freePort();
  let yaml = name === 'empty'
    ? 'schema_version: 1\nengine:\n  data_dir: ./data\napi:\n  bind: 127.0.0.1:7700\n'
    : await readFile(join(root, 'config', `${name}.yaml`), 'utf8');
  yaml = transform(yaml);
  assert.match(yaml, /^\s+data_dir:/m, 'sample must expose data_dir');
  assert.match(yaml, /^\s+bind:/m, 'sample must expose bind');
  yaml = yaml.replace(/^\s+data_dir:.*$/m, `\n  data_dir: ${JSON.stringify(join(scratch, dataName))}`)
    .replace(/^\s+bind:.*$/m, `\n  bind: 127.0.0.1:${port}`);
  const path = join(scratch, `${name}.yaml`);
  await writeFile(path, yaml);
  const child = spawn(binary, ['--config', path, '--shutdown-on-stdin-close'], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] });
  children.add(child);
  let logs = '';
  let spawnError = null;
  child.on('error', error => { spawnError = error; children.delete(child); });
  child.stdin.on('error', error => { logs = (logs + error.message).slice(-8000); });
  child.stdout.on('data', data => { logs = (logs + data).slice(-8000); });
  child.stderr.on('data', data => { logs = (logs + data).slice(-8000); });
  const base = `http://127.0.0.1:${port}/api/v1`;
  const api = async (path, method = 'GET', body, headers = {}) => {
    const response = await fetch(`${base}${path}`, {
      method, headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(5000),
    });
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  for (let attempt = 0; ; attempt++) {
    if (spawnError) throw new Error('Engine could not start', { cause: spawnError });
    assert.ok(child.exitCode === null && child.signalCode === null, `engine exited during startup:\n${logs}`);
    try {
      const health = await api('/health');
      assert.deepEqual(health.body, { ok: true, data: { status: 'ok' } });
      break;
    } catch (error) {
      if (attempt === 100) throw new Error(`engine did not become healthy:\n${logs}`, { cause: error });
      await delay(50);
    }
  }
  return { child, api, base };
}

async function stream(base, query = 'topics=frame,state,landmarks_2d&max_rate_hz=20') {
  const ws = new WebSocket(`${base.replace('http:', 'ws:')}/stream?${query}`);
  const messages = [];
  let failure = null;
  ws.addEventListener('error', () => { failure = new Error('WebSocket transport failed'); });
  ws.addEventListener('close', event => { failure ??= new Error(`WebSocket closed (${event.code})`); });
  ws.addEventListener('message', event => {
    try { messages.push(JSON.parse(event.data)); }
    catch (error) { failure = new Error('Invalid WebSocket message', { cause: error }); return; }
    if (messages.length > 2000) messages.shift();
  });
  const until = async (predicate, timeout = 6000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (failure) throw failure;
      const value = predicate(messages);
      if (value) return value;
      await delay(20);
    }
    throw new Error(`stream condition timed out; message types: ${messages.map(m => m.type).slice(-20)}`);
  };
  try {
    await until(list => list[0]);
    assert.equal(messages[0].type, 'hello', 'hello must be first');
    assert.equal(messages[0].protocol_version, 1);
    return { ws, messages, until, assertOpen: () => { if (failure) throw failure; } };
  } catch (error) {
    ws.close();
    throw error;
  }
}

export async function cleanup() {
  const results = await Promise.allSettled([...children].map(stop));
  await rm(scratch, { recursive: true, force: true });
  const errors = results.filter(r => r.status === 'rejected').map(r => r.reason);
  if (errors.length) throw new AggregateError(errors, 'Engine cleanup failed');
}
export { root, scratch, binary, children, command, start, stop, stream };
