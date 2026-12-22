import { sha256Hex } from './manifest.mjs';

export const CACHE_SCHEMA = 'pagevm.opfs-cache/v1';
const SHA256_RE = /^[0-9a-f]{64}$/;

export function contentKey(sha256) {
  const norm = String(sha256 || '').toLowerCase();
  if (!SHA256_RE.test(norm)) throw new Error('Invalid sha256 content key');
  return `gguf-${norm}.bin`;
}

/**
 * In-memory or OPFS-backed content-addressed transactional weight cache
 * with SHA-256 verification and LRU quota eviction.
 */
export class TransactionalModelCache {
  constructor(store, { maxBytes = 1024 * 1024 * 1024, now = () => Date.now() } = {}) {
    if (!store) throw new Error('Cache store adapter is required');
    if (!Number.isInteger(maxBytes) || maxBytes <= 0) throw new Error('maxBytes must be a positive integer');
    this.store = store;
    this.maxBytes = maxBytes;
    this.now = now;
    this.index = new Map();
  }

  usage() {
    let total = 0;
    for (const meta of this.index.values()) total += meta.bytes;
    return { schema: CACHE_SCHEMA, usedBytes: total, maxBytes: this.maxBytes, count: this.index.size };
  }

  list() {
    return Array.from(this.index.values())
      .map(m => ({ ...m }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  async _evictFor(neededBytes) {
    if (neededBytes > this.maxBytes) {
      throw new Error(`Quota exceeded: model (${neededBytes} B) exceeds maxBytes (${this.maxBytes} B)`);
    }
    while (this.usage().usedBytes + neededBytes > this.maxBytes) {
      const candidates = Array.from(this.index.values())
        .filter(m => !m.pinned)
        .sort((a, b) => a.lastUsedAt - b.lastUsedAt || a.sha256.localeCompare(b.sha256));
      if (candidates.length === 0) {
        throw new Error('Quota exceeded: no evictable unpinned cache entries');
      }
      await this.evict(candidates[0].sha256);
    }
  }

  async put(entry, bytes, { pinned = false } = {}) {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const key = contentKey(entry.sha256);
    const tmpKey = `${key}.tmp`;
    if (data.byteLength !== entry.bytes) {
      throw new Error(`Byte size mismatch: expected ${entry.bytes}, got ${data.byteLength}`);
    }
    const actualSha = await sha256Hex(data);
    if (actualSha !== entry.sha256.toLowerCase()) {
      throw new Error(`SHA-256 mismatch: expected ${entry.sha256}, got ${actualSha}`);
    }

    const existing = this.index.get(entry.sha256.toLowerCase());
    if (!existing) {
      await this._evictFor(data.byteLength);
    }

    try {
      await this.store.write(tmpKey, data);
      await this.store.rename(tmpKey, key);
    } catch (err) {
      await this.store.remove(tmpKey).catch(() => {});
      throw err;
    }

    const meta = {
      id: entry.id,
      sha256: entry.sha256.toLowerCase(),
      key,
      bytes: data.byteLength,
      pinned: Boolean(pinned),
      lastUsedAt: this.now(),
    };
    this.index.set(meta.sha256, meta);
    return { ...meta };
  }

  async get(sha256) {
    const norm = String(sha256 || '').toLowerCase();
    const meta = this.index.get(norm);
    if (!meta) return null;
    const data = await this.store.read(meta.key);
    if (!data) {
      this.index.delete(norm);
      return null;
    }
    const actualSha = await sha256Hex(data);
    if (actualSha !== norm) {
      await this.evict(norm);
      throw new Error('Corrupt cached model evicted after SHA-256 verification failure');
    }
    meta.lastUsedAt = this.now();
    return data;
  }

  async evict(sha256) {
    const norm = String(sha256 || '').toLowerCase();
    const meta = this.index.get(norm);
    if (!meta) return false;
    await this.store.remove(meta.key);
    this.index.delete(norm);
    return true;
  }
}

export function createMemoryCacheStore() {
  const files = new Map();
  return {
    files,
    async write(name, bytes) { files.set(name, new Uint8Array(bytes)); },
    async read(name) { return files.has(name) ? new Uint8Array(files.get(name)) : null; },
    async rename(from, to) {
      if (!files.has(from)) throw new Error(`Missing staging file: ${from}`);
      files.set(to, files.get(from));
      files.delete(from);
    },
    async remove(name) { files.delete(name); },
  };
}
