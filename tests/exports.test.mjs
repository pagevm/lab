import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as pagevm from '../app/index.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('app/index.mjs exposes pinned ESM contract, all declared modules, and licenses file', async () => {
  assert.equal(pagevm.EXPORT_CONTRACT.schema, 'pagevm.lab-exports/v1');
  assert.equal(pagevm.EXPORT_CONTRACT.repository, 'pagevm/lab');
  assert.ok(Array.isArray(pagevm.models) && pagevm.models.length > 0);
  assert.equal(typeof pagevm.exportModelManifest, 'function');
  assert.equal(typeof pagevm.validateModelManifest, 'function');
  assert.equal(typeof pagevm.TransactionalModelCache, 'function');
  assert.equal(typeof pagevm.createSystemOneAdapter, 'function');
  assert.equal(typeof pagevm.createWllamaEngineFactory, 'function');

  for (const rel of pagevm.EXPORT_CONTRACT.modules) {
    assert.equal(existsSync(resolve(ROOT, rel)), true, `Missing exported module: ${rel}`);
  }
  const licPath = resolve(ROOT, pagevm.EXPORT_CONTRACT.licensesFile);
  assert.equal(existsSync(licPath), true, 'Missing app/licenses.txt');
  assert.ok(readFileSync(licPath, 'utf8').trim().length > 0, 'Empty app/licenses.txt');

  // End-to-end consumer smoke: export manifest -> open System One adapter
  const manifest = await pagevm.exportModelManifest(pagevm.models);
  const first = manifest.models[0];
  const adapter = pagevm.createSystemOneAdapter({
    engineFactory: async () => ({
      async choose() { return { choice: 'OK', score: 0.95 }; },
      async extract() { return { data: { ok: true }, score: 0.95 }; },
      async close() {},
    }),
  });
  const info = await adapter.open(first);
  assert.equal(info.modelId, first.id);
  const res = await adapter.choose('check', ['OK', 'NO']);
  assert.equal(res.kind, 'choice');
  assert.equal(res.choice, 'OK');
  await adapter.close();
});
