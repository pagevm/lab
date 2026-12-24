// Unified ESM entrypoint for pagevm/lab pinned exports (LAB-001 / PLF-006).
export { models } from './models.mjs';
export {
  MANIFEST_SCHEMA,
  DEFAULT_RUNTIME_VERSION,
  sha256Hex,
  extractRevision,
  normalizeModelEntry,
  canonicalManifestJson,
  exportModelManifest,
  validateModelManifest,
} from './manifest.mjs';
export {
  CACHE_SCHEMA,
  contentKey,
  TransactionalModelCache,
  createMemoryCacheStore,
} from './cache-contract.mjs';
export {
  ADAPTER_SCHEMA,
  DEFAULT_RUNTIME_OPTS,
  createSystemOneAdapter,
} from './system-one-adapter.mjs';
export { DEFAULT_INSTRUCTIONS, createWllamaEngineFactory } from './engine-factory.mjs';

export const EXPORT_CONTRACT = Object.freeze({
  schema: 'pagevm.lab-exports/v1',
  repository: 'pagevm/lab',
  modules: Object.freeze([
    'app/index.mjs',
    'app/models.mjs',
    'app/manifest.mjs',
    'app/cache-contract.mjs',
    'app/system-one-adapter.mjs',
    'app/engine-factory.mjs',
    'app/gguf.mjs',
  ]),
  licensesFile: 'app/licenses.txt',
});
