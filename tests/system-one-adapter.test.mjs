import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADAPTER_SCHEMA,
  DEFAULT_RUNTIME_OPTS,
  createSystemOneAdapter,
} from '../app/system-one-adapter.mjs';

function makeMockEngine() {
  let closed = false;
  return {
    get closed() { return closed; },
    async choose({ prompt }) {
      if (prompt.includes('enable')) return { choice: 'ENABLE', score: 0.92 };
      if (prompt.includes('hallucinate')) return { choice: 'DROP_TABLE', score: 0.99 };
      return { choice: 'DISABLE', score: 0.2 };
    },
    async extract({ prompt }) {
      if (prompt.includes('empty')) return { data: {}, score: 0.9 };
      return { data: { device: 'mouse-1', action: 'ENABLE', extraEvil: 'blocked' }, score: 0.88 };
    },
    async close() { closed = true; },
  };
}

test('System One adapter enforces memory budget, defaults to 2048 ctx/batch, and inspects cleanly', async () => {
  let receivedOpts = null;
  const mock = makeMockEngine();
  const adapter = createSystemOneAdapter({
    memoryBudgetBytes: 300_000_000,
    engineFactory: async (opts) => { receivedOpts = opts; return mock; },
  });

  await assert.rejects(
    () => adapter.open({ id: 'too-big', bytes: 400_000_000 }),
    /Memory budget exceeded/,
  );

  const info = await adapter.open({ id: 'granite4-h-350m', revision: 'ddc201ef', bytes: 222_662_560 });
  assert.equal(info.schema, ADAPTER_SCHEMA);
  assert.equal(info.open, true);
  assert.equal(receivedOpts.n_ctx, DEFAULT_RUNTIME_OPTS.n_ctx);
  assert.equal(receivedOpts.n_batch, DEFAULT_RUNTIME_OPTS.n_batch);
  assert.equal(receivedOpts.n_ubatch, DEFAULT_RUNTIME_OPTS.n_ubatch);

  await adapter.close();
  assert.equal(mock.closed, true);
  assert.equal(adapter.inspect().closed, true);
  await assert.rejects(() => adapter.choose('enable', ['ENABLE']), /not open/);
});

test('System One adapter returns typed choice/noul/extract and filters unknown fields', async () => {
  const adapter = createSystemOneAdapter({ engineFactory: async () => makeMockEngine() });
  await adapter.open({ id: 'smol135', bytes: 105_454_432 });

  const ok = await adapter.choose('enable mouse', ['ENABLE', 'DISABLE']);
  assert.deepEqual(ok, { kind: 'choice', choice: 'ENABLE', score: 0.92 });

  const hallucinated = await adapter.choose('hallucinate cmd', ['ENABLE', 'DISABLE']);
  assert.equal(hallucinated.kind, 'noul');
  assert.equal(hallucinated.choice, null);
  assert.equal(hallucinated.reason, 'not_in_allowlist');

  const lowConf = await adapter.choose('uncertain', ['ENABLE', 'DISABLE'], { minScore: 0.5 });
  assert.equal(lowConf.kind, 'noul');
  assert.equal(lowConf.reason, 'below_min_score');

  const ext = await adapter.extract('enable mouse-1', ['device', 'action']);
  assert.equal(ext.kind, 'extract');
  assert.deepEqual(ext.data, { device: 'mouse-1', action: 'ENABLE' });
  assert.equal('extraEvil' in ext.data, false);

  const emptyExt = await adapter.extract('empty', ['device']);
  assert.equal(emptyExt.kind, 'noul');

  // AbortSignal cancellation
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(() => adapter.choose('enable', ['ENABLE'], { signal: ac.signal }), /cancelled/i);

  await adapter.close();
});
