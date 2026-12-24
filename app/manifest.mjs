import { models } from './models.mjs';

export const MANIFEST_SCHEMA = 'pagevm.model-manifest/v1';
export const DEFAULT_RUNTIME_VERSION = 'wllama/4.1.0';

const SHA256_RE = /^[0-9a-f]{64}$/;
const REVISION_RE = /^([0-9a-f]{40}|sha256:[0-9a-f]{16})$/;

function bytesToHex(buf) {
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(input) {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return bytesToHex(digest);
}

export function extractRevision(url, sha256 = '') {
  const m = typeof url === 'string' ? url.match(/\/resolve\/([0-9a-f]{40})\//) : null;
  if (m) return m[1];
  const norm = String(sha256 || '').toLowerCase();
  return SHA256_RE.test(norm) ? `sha256:${norm.slice(0, 16)}` : '';
}

function inferFamily(model) {
  const id = String(model.id || '').toLowerCase();
  if (id.startsWith('granite')) return 'granite';
  if (id.startsWith('lfm')) return 'lfm';
  if (id.startsWith('qwen')) return 'qwen';
  if (id.startsWith('gemma')) return 'gemma';
  if (id.startsWith('smol')) return 'smollm';
  return id.split('-')[0] || 'unknown';
}

function inferDecisionType(model) {
  if (model.decision === true) return 'decision';
  if (model.routing === true) return 'routing';
  return 'general';
}

export function normalizeModelEntry(model, runtimeVersion = DEFAULT_RUNTIME_VERSION) {
  const revision = model.revision || extractRevision(model.url, model.sha256);
  const quant = String(model.quant || 'Q4_K_M').toLowerCase();
  return {
    id: String(model.id || '').trim(),
    revision,
    bytes: Number(model.size ?? model.bytes ?? 0),
    sha256: String(model.sha256 || '').toLowerCase(),
    license: String(model.license || '').trim(),
    family: String(model.family || inferFamily(model)),
    decisionType: String(model.decisionType || inferDecisionType(model)),
    runtimeVersion: String(model.runtimeVersion || runtimeVersion),
    operators: Array.isArray(model.operators) && model.operators.length
      ? [...new Set(model.operators.map(String))].sort()
      : ['gguf', quant].sort(),
    source: {
      provider: String(model.provider || 'Hugging Face'),
      page: String(model.page || ''),
      url: String(model.url || ''),
    },
  };
}

export function canonicalManifestJson(manifest) {
  const { manifestSha256: _ignored, ...body } = manifest;
  return JSON.stringify(body);
}

export async function exportModelManifest(modelList = models, runtimeVersion = DEFAULT_RUNTIME_VERSION) {
  const entries = modelList
    .map(m => normalizeModelEntry(m, runtimeVersion))
    .sort((a, b) => a.id.localeCompare(b.id));
  const body = {
    schema: MANIFEST_SCHEMA,
    weightsSeparatedFromRuntime: true,
    runtimeVersion,
    count: entries.length,
    models: entries,
  };
  const manifestSha256 = await sha256Hex(JSON.stringify(body));
  const manifest = { ...body, manifestSha256 };
  await validateModelManifest(manifest);
  return manifest;
}

export async function validateModelManifest(manifest) {
  if (!manifest || typeof manifest !== 'object') throw new Error('Manifest must be an object');
  if (manifest.schema !== MANIFEST_SCHEMA) throw new Error(`Unsupported manifest schema: ${manifest.schema}`);
  if (manifest.weightsSeparatedFromRuntime !== true) throw new Error('Weights must be separated from runtime');
  if (!Array.isArray(manifest.models) || manifest.models.length === 0) throw new Error('Manifest models must be non-empty');
  if (manifest.count !== manifest.models.length) throw new Error('Manifest count mismatch');

  const seen = new Set();
  for (let i = 0; i < manifest.models.length; i++) {
    const m = manifest.models[i];
    if (!m || typeof m.id !== 'string' || !m.id || seen.has(m.id)) {
      throw new Error(`Invalid or duplicate model id: ${m?.id}`);
    }
    if (i > 0 && manifest.models[i - 1].id.localeCompare(m.id) > 0) {
      throw new Error('Manifest models must be deterministically sorted by id');
    }
    seen.add(m.id);
    if (!REVISION_RE.test(String(m.revision || ''))) throw new Error(`Invalid revision for ${m.id}`);
    if (!Number.isInteger(m.bytes) || m.bytes <= 0) throw new Error(`Invalid bytes for ${m.id}`);
    if (!SHA256_RE.test(String(m.sha256 || ''))) throw new Error(`Invalid sha256 for ${m.id}`);
    if (!m.license || !m.family || !m.decisionType || !m.runtimeVersion) {
      throw new Error(`Missing required metadata for ${m.id}`);
    }
    if (!Array.isArray(m.operators) || m.operators.length === 0) throw new Error(`Missing operators for ${m.id}`);
    if (!m.source || typeof m.source.url !== 'string' || !m.source.url.startsWith('https://')) {
      throw new Error(`Model source URL must use https:// for ${m.id}`);
    }
  }

  const expected = await sha256Hex(canonicalManifestJson(manifest));
  if (manifest.manifestSha256 !== expected) {
    throw new Error('Manifest manifestSha256 mismatch');
  }
  return true;
}
