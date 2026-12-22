import test from 'node:test';
import assert from 'node:assert/strict';
import { models } from '../app/models.mjs';
import {
  MANIFEST_SCHEMA,
  exportModelManifest,
  sha256Hex,
  validateModelManifest,
} from '../app/manifest.mjs';
import {
  TransactionalModelCache,
  contentKey,
  createMemoryCacheStore,
} from '../app/cache-contract.mjs';

test('exportModelManifest produces deterministic sorted SHA-256 contract for all PageVM models', async () => {
  const m1 = await exportModelManifest(models);
  const m2 = await exportModelManifest([...models].reverse());
  assert.equal(m1.schema, MANIFEST_SCHEMA);
  assert.equal(m1.weightsSeparatedFromRuntime, true);
  assert.equal(m1.count, models.length);
  assert.equal(m1.manifestSha256, m2.manifestSha256);
  assert.equal(await validateModelManifest(m1), true);
});

test('validateModelManifest rejects tampered digest, unsorted models, and insecure URLs', async () => {
  const m = await exportModelManifest(models);
  await assert.rejects(
    () => validateModelManifest({ ...m, manifestSha256: '0'.repeat(64) }),
    /manifestSha256 mismatch/,
  );

  const reversed = { ...m, models: [...m.models].reverse() };
  await assert.rejects(
    () => validateModelManifest(reversed),
    /deterministically sorted/,
  );

  const insecure = structuredClone(m);
  insecure.models[0].source.url = 'http://example.com/model.gguf';
  await assert.rejects(
    () => validateModelManifest(insecure),
    /must use https:\/\//,
  );
});

test('TransactionalModelCache verifies SHA-256, rolls back corrupt writes, and evicts LRU on quota', async () => {
  let clock = 1000;
  const store = createMemoryCacheStore();
  const cache = new TransactionalModelCache(store, { maxBytes: 12, now: () => ++clock });

  const b1 = new Uint8Array([1, 2, 3, 4, 5, 6]);
  const b2 = new Uint8Array([7, 8, 9, 10, 11, 12]);
  const b3 = new Uint8Array([13, 14, 15, 16, 17, 18]);
  const e1 = { id: 'm1', bytes: b1.byteLength, sha256: await sha256Hex(b1) };
  const e2 = { id: 'm2', bytes: b2.byteLength, sha256: await sha256Hex(b2) };
  const e3 = { id: 'm3', bytes: b3.byteLength, sha256: await sha256Hex(b3) };

  // Reject wrong digest before writing
  await assert.rejects(() => cache.put(e1, b2), /SHA-256 mismatch/);
  assert.equal(store.files.size, 0);

  await cache.put(e1, b1);
  await cache.put(e2, b2);
  assert.equal(cache.usage().usedBytes, 12);

  // Touch m1 so m2 becomes LRU
  const read1 = await cache.get(e1.sha256);
  assert.deepEqual(read1, b1);

  // Inserting m3 evicts m2 (LRU) while keeping m1
  await cache.put(e3, b3);
  assert.equal(cache.usage().usedBytes, 12);
  assert.equal(await cache.get(e2.sha256), null);
  assert.deepEqual(await cache.get(e3.sha256), b3);

  // Corrupt underlying bytes on disk triggers fail-closed eviction on read
  store.files.set(contentKey(e1.sha256), new Uint8Array([9, 9, 9, 9, 9, 9]));
  await assert.rejects(() => cache.get(e1.sha256), /Corrupt cached model evicted/);
  assert.equal(cache.usage().count, 1);
});
