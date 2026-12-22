// Runtime capability detection, benchmark receipt contract (LAB-004),
// and cross-origin OPFS isolation / offline asset distribution planner (LAB-005).

export const BENCHMARK_SCHEMA = 'pagevm.benchmark-receipt/v1';
export const DISTRIBUTION_SCHEMA = 'pagevm.asset-distribution/v1';

const VALID_TIERS = new Set(['webgpu', 'wasm-threads', 'wasm-single', 'unsupported']);
const VALID_DEVICE_CLASSES = new Set(['desktop-gpu', 'desktop-cpu', 'android-mid', 'ios-safari', 'ci-headless']);

export function detectRuntimeCapabilities(env = globalThis) {
  const nav = env?.navigator || {};
  const webgpu = Boolean(nav.gpu);
  const wasm = typeof env?.WebAssembly === 'object';
  const crossOriginIsolated = Boolean(env?.crossOriginIsolated);
  const sharedArrayBuffer = crossOriginIsolated && typeof env?.SharedArrayBuffer === 'function';
  const opfs = Boolean(nav.storage && typeof nav.storage.getDirectory === 'function');
  const deviceMemoryGb = Number.isFinite(Number(nav.deviceMemory)) ? Number(nav.deviceMemory) : null;
  const hardwareConcurrency = Number.isInteger(Number(nav.hardwareConcurrency)) && Number(nav.hardwareConcurrency) > 0
    ? Number(nav.hardwareConcurrency)
    : 1;

  let tier = 'unsupported';
  if (webgpu) tier = 'webgpu';
  else if (wasm && sharedArrayBuffer) tier = 'wasm-threads';
  else if (wasm) tier = 'wasm-single';

  return {
    tier,
    webgpu,
    wasm,
    crossOriginIsolated,
    sharedArrayBuffer,
    opfs,
    deviceMemoryGb,
    hardwareConcurrency,
  };
}

export function createBenchmarkReceipt({
  modelId,
  revision,
  deviceClass,
  runtimeTier,
  prompts,
  totalMs,
  peakMemoryMb = null,
  measured = false,
}) {
  if (typeof modelId !== 'string' || !modelId.trim()) throw new Error('modelId is required');
  if (typeof revision !== 'string' || !revision.trim()) throw new Error('revision is required');
  if (!VALID_DEVICE_CLASSES.has(deviceClass)) throw new Error(`Unsupported deviceClass: ${deviceClass}`);
  if (!VALID_TIERS.has(runtimeTier) || runtimeTier === 'unsupported') {
    throw new Error(`Unsupported runtimeTier: ${runtimeTier}`);
  }
  if (!Number.isInteger(prompts) || prompts <= 0) throw new Error('prompts must be a positive integer');
  if (measured && (!Number.isFinite(totalMs) || totalMs <= 0)) {
    throw new Error('measured benchmark must provide positive totalMs');
  }
  return {
    schema: BENCHMARK_SCHEMA,
    modelId: modelId.trim(),
    revision: revision.trim(),
    deviceClass,
    runtimeTier,
    prompts,
    totalMs: measured ? Number(totalMs) : null,
    msPerPrompt: measured ? Math.round((Number(totalMs) / prompts) * 100) / 100 : null,
    peakMemoryMb: measured && Number.isFinite(Number(peakMemoryMb)) ? Number(peakMemoryMb) : null,
    measured: Boolean(measured),
    status: measured ? 'measured' : 'unverified',
  };
}

function normalizeOrigin(raw) {
  const u = new URL(String(raw));
  if (u.protocol !== 'https:' && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') {
    throw new Error(`Origin must use https:// (got ${u.origin})`);
  }
  return u.origin;
}

/**
 * Enforces browser Same-Origin OPFS isolation: separate origins NEVER share
 * an OPFS directory directly and must use explicit verified export/import or
 * same-origin mirrored assets with SHA-256 verification.
 */
export function planOriginAssetDistribution({ sourceOrigin, targetOrigin, manifestEntry }) {
  const src = normalizeOrigin(sourceOrigin);
  const dst = normalizeOrigin(targetOrigin);
  if (!manifestEntry || typeof manifestEntry.id !== 'string' || !/^[0-9a-f]{64}$/.test(String(manifestEntry.sha256 || ''))) {
    throw new Error('manifestEntry with valid id and 64-hex sha256 is required');
  }
  const sameOrigin = src === dst;
  return {
    schema: DISTRIBUTION_SCHEMA,
    modelId: manifestEntry.id,
    sha256: manifestEntry.sha256,
    sourceOrigin: src,
    targetOrigin: dst,
    sharedOpfsPossible: sameOrigin,
    mode: sameOrigin ? 'same-origin-opfs' : 'explicit-export-import',
    requiresSha256RehashOnImport: !sameOrigin,
    requiresCoopCoepHeaders: true,
  };
}
