import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_RUNTIME_VERSION } from '../app/manifest.mjs';
import { createSystemOneAdapter } from '../app/system-one-adapter.mjs';
import { createWllamaEngineFactory } from '../app/engine-factory.mjs';

// Smallest GGUF v3 that inspect() accepts: one F32 tensor, optional decision type.
function gguf(decisionType) {
  const parts = [];
  const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); parts.push(b); };
  const u64 = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); parts.push(b); };
  const str = s => { u64(Buffer.byteLength(s)); parts.push(Buffer.from(s)); };
  parts.push(Buffer.from('GGUF')); u32(3); u64(1); u64(decisionType ? 1 : 0);
  if (decisionType) { str('lfm2.decision.type'); u32(8); str(decisionType); }
  str('t'); u32(1); u64(1); u32(0); u64(0);
  const head = Buffer.concat(parts);
  return new Uint8Array(Buffer.concat([head, Buffer.alloc(32 - head.length % 32 + 32)]));
}

function stub({ answer, loadError, failures = Infinity, onLoad } = {}) {
  const calls = { exits: 0, loads: 0 };
  class Wllama {
    constructor(paths) { calls.paths = paths; }
    setCompat(value) { calls.compat = value; }
    async loadModel(files, options) {
      calls.files = files; calls.options = options;
      onLoad?.();
      if (loadError && ++calls.loads <= failures) throw loadError;
    }
    async createSystemOne(payload) { calls.payload = payload; return { answers: { choice: answer } }; }
    async exit() { calls.exits++; }
  }
  return { Wllama, calls };
}

const data = gguf('lfm2-d1-omni');
const spec = { id: 'd1-omni-600m', bytes: data.length, data };
const choices = ['Turn on the mouse', 'Turn off the mouse'];
const answer = { type: 'choice', choice: choices[1], probabilities: { [choices[0]]: 0.1, [choices[1]]: 0.9 }, confidence: 0.8 };
const open = async (stubbed, model = spec, options) => {
  const adapter = createSystemOneAdapter({
    engineFactory: createWllamaEngineFactory({ Wllama: stubbed.Wllama, wasmUrl: '/wllama.wasm', retryDelayMs: 0 }),
  });
  await adapter.open(model, options);
  return adapter;
};

test('factory loads the verified model and maps a decision', async () => {
  const s = stub({ answer });
  const adapter = await open(s);
  assert.deepEqual(s.calls.paths, { default: '/wllama.wasm' });
  assert.equal(s.calls.compat, null);
  assert.equal(s.calls.files[0].size, data.length);
  assert.deepEqual(
    [s.calls.options.n_ctx, s.calls.options.n_batch, s.calls.options.n_ubatch, s.calls.options.n_threads],
    [2048, 2048, 2048, 1],
  );
  assert.deepEqual(await adapter.choose('turn it off', choices), { kind: 'choice', choice: choices[1], score: 0.9 });
  assert.equal(s.calls.payload.state, 'turn it off');
  assert.deepEqual(Object.keys(s.calls.payload.questions.choice.criteria), choices);
  await assert.rejects(adapter.extract('x', ['a']), /do not support extract/);
  await adapter.close();
  assert.equal(s.calls.exits, 1);
});

test('an uncertain decision abstains', async () => {
  const probabilities = { [choices[0]]: 0.45, [choices[1]]: 0.4 };
  const adapter = await open(stub({ answer: { choice: choices[0], probabilities } }));
  assert.equal((await adapter.choose('weather?', choices)).kind, 'noul');
});

test('factory rejects wrong input before it starts the runtime', async () => {
  const s = stub();
  const plain = gguf('');
  await assert.rejects(open(s, { ...spec, data: plain, bytes: plain.length }), /not a System One decision model/);
  await assert.rejects(open(s, { ...spec, bytes: spec.bytes + 1 }), /does not match/);
  await assert.rejects(open(s, { id: 'x', bytes: 1 }), /Blob or Uint8Array/);
  assert.equal(s.calls.paths, undefined);
  assert.throws(() => createWllamaEngineFactory({ wasmUrl: '/w' }), /Wllama class/);
  assert.throws(() => createWllamaEngineFactory({ Wllama: s.Wllama }), /wasmUrl/);
});

test('factory stops the runtime after a failed or cancelled load', async () => {
  const failed = stub({ loadError: new Error('out of memory') });
  await assert.rejects(open(failed), /out of memory/);
  assert.equal(failed.calls.exits, 1);
  assert.equal(failed.calls.loads, 1);

  const controller = new AbortController();
  const cancelled = stub({ onLoad: () => controller.abort() });
  await assert.rejects(open(cancelled, spec, { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(cancelled.calls.exits, 1);
});

test('factory repeats the load for a limited time while Chrome moves the Blob to disk', async () => {
  const loadError = new Error('File read failed: NotReadableError: The requested file could not be read');
  const settles = stub({ answer, loadError, failures: 2 });
  const adapter = await open(settles);
  assert.equal((await adapter.choose('turn it off', choices)).choice, choices[1]);
  assert.deepEqual([settles.calls.loads, settles.calls.exits], [3, 2]);

  const never = stub({ loadError });
  await assert.rejects(open(never), /NotReadableError/);
  assert.deepEqual([never.calls.loads, never.calls.exits], [10, 10]);
});

test('the manifest names the wllama version that build.py packages', () => {
  const build = readFileSync(new URL('../app/build.py', import.meta.url), 'utf8');
  assert.equal(DEFAULT_RUNTIME_VERSION, 'wllama/' + build.match(/wllama-(\d+\.\d+\.\d+)\.tgz/)[1]);
});
