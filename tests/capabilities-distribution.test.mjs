import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BENCHMARK_SCHEMA,
  DISTRIBUTION_SCHEMA,
  createBenchmarkReceipt,
  detectRuntimeCapabilities,
  planOriginAssetDistribution,
} from '../app/capabilities-distribution.mjs';

test('detectRuntimeCapabilities selects safe tier based on WebGPU, COOP/COEP, and WASM', () => {
  const gpu = detectRuntimeCapabilities({
    navigator: { gpu: {}, storage: { getDirectory() {} }, deviceMemory: 8, hardwareConcurrency: 8 },
    WebAssembly: {},
    crossOriginIsolated: true,
    SharedArrayBuffer: function SharedArrayBuffer() {},
  });
  assert.equal(gpu.tier, 'webgpu');
  assert.equal(gpu.opfs, true);

  const threads = detectRuntimeCapabilities({
    navigator: { hardwareConcurrency: 4 },
    WebAssembly: {},
    crossOriginIsolated: true,
    SharedArrayBuffer: function SharedArrayBuffer() {},
  });
  assert.equal(threads.tier, 'wasm-threads');

  const single = detectRuntimeCapabilities({
    navigator: {},
    WebAssembly: {},
    crossOriginIsolated: false,
  });
  assert.equal(single.tier, 'wasm-single');
  assert.equal(single.sharedArrayBuffer, false);

  const none = detectRuntimeCapabilities({ navigator: {} });
  assert.equal(none.tier, 'unsupported');
});

test('createBenchmarkReceipt separates measured vs unverified device performance', () => {
  const measured = createBenchmarkReceipt({
    modelId: 'd1-omni',
    revision: '09816acd5d99df7be770d85ea30822623dab342c',
    deviceClass: 'desktop-cpu',
    runtimeTier: 'wasm-threads',
    prompts: 3,
    totalMs: 16760,
    peakMemoryMb: 420,
    measured: true,
  });
  assert.equal(measured.schema, BENCHMARK_SCHEMA);
  assert.equal(measured.status, 'measured');
  assert.equal(measured.msPerPrompt, 5586.67);

  const unverifiedMobile = createBenchmarkReceipt({
    modelId: 'd1-omni',
    revision: '09816acd5d99df7be770d85ea30822623dab342c',
    deviceClass: 'android-mid',
    runtimeTier: 'wasm-single',
    prompts: 3,
    totalMs: null,
    measured: false,
  });
  assert.equal(unverifiedMobile.status, 'unverified');
  assert.equal(unverifiedMobile.totalMs, null);

  assert.throws(
    () => createBenchmarkReceipt({
      modelId: 'd1-omni',
      revision: 'rev1',
      deviceClass: 'android-mid',
      runtimeTier: 'wasm-single',
      prompts: 3,
      totalMs: 0,
      measured: true,
    }),
    /positive totalMs/,
  );
});

test('planOriginAssetDistribution forbids cross-origin OPFS sharing and enforces SHA-256 rehash', () => {
  const entry = { id: 'smol135', sha256: 'a'.repeat(64) };

  const same = planOriginAssetDistribution({
    sourceOrigin: 'https://hid.onmykey.com',
    targetOrigin: 'https://hid.onmykey.com/install.html',
    manifestEntry: entry,
  });
  assert.equal(same.schema, DISTRIBUTION_SCHEMA);
  assert.equal(same.sharedOpfsPossible, true);
  assert.equal(same.mode, 'same-origin-opfs');
  assert.equal(same.requiresSha256RehashOnImport, false);

  const cross = planOriginAssetDistribution({
    sourceOrigin: 'https://lab.pagevm.com',
    targetOrigin: 'https://hid.onmykey.com',
    manifestEntry: entry,
  });
  assert.equal(cross.sharedOpfsPossible, false);
  assert.equal(cross.mode, 'explicit-export-import');
  assert.equal(cross.requiresSha256RehashOnImport, true);

  assert.throws(
    () => planOriginAssetDistribution({
      sourceOrigin: 'http://insecure.example.com',
      targetOrigin: 'https://hid.onmykey.com',
      manifestEntry: entry,
    }),
    /must use https:\/\//,
  );
});
