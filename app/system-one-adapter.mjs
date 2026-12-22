export const ADAPTER_SCHEMA = 'pagevm.system-one-adapter/v1';

export const DEFAULT_RUNTIME_OPTS = Object.freeze({
  n_ctx: 2048,
  n_batch: 2048,
  n_ubatch: 2048,
  maxMemoryBytes: 512 * 1024 * 1024,
});

function checkAbort(signal) {
  if (signal && signal.aborted) {
    const err = new Error('Operation cancelled by AbortSignal');
    err.name = 'AbortError';
    throw err;
  }
}

/**
 * Wraps an upstream createSystemOne-compatible engine factory with bounded
 * choice allowlists, typed noul/choice/extract outputs, AbortSignal cancellation,
 * and strict memory budget enforcement (LAB-002 / PLF-002).
 */
export function createSystemOneAdapter({
  engineFactory,
  runtimeOpts = {},
  memoryBudgetBytes = DEFAULT_RUNTIME_OPTS.maxMemoryBytes,
} = {}) {
  if (typeof engineFactory !== 'function') {
    throw new Error('engineFactory function is required');
  }
  if (!Number.isInteger(memoryBudgetBytes) || memoryBudgetBytes <= 0) {
    throw new Error('memoryBudgetBytes must be a positive integer');
  }

  const opts = Object.freeze({
    n_ctx: Number(runtimeOpts.n_ctx ?? DEFAULT_RUNTIME_OPTS.n_ctx),
    n_batch: Number(runtimeOpts.n_batch ?? DEFAULT_RUNTIME_OPTS.n_batch),
    n_ubatch: Number(runtimeOpts.n_ubatch ?? DEFAULT_RUNTIME_OPTS.n_ubatch),
  });

  let engine = null;
  let activeModel = null;
  let closed = false;

  function assertOpen() {
    if (closed || !engine || !activeModel) {
      throw new Error('System One adapter is not open');
    }
  }

  return {
    async open(modelSpec, { signal } = {}) {
      checkAbort(signal);
      if (closed) throw new Error('System One adapter is already closed');
      if (!modelSpec || typeof modelSpec.id !== 'string' || !modelSpec.id.trim()) {
        throw new Error('modelSpec.id is required');
      }
      const bytes = Number(modelSpec.bytes ?? modelSpec.size ?? 0);
      if (!Number.isInteger(bytes) || bytes <= 0) {
        throw new Error('modelSpec.bytes must be a positive integer');
      }
      if (bytes > memoryBudgetBytes) {
        throw new Error(`Memory budget exceeded: model (${bytes} B) > budget (${memoryBudgetBytes} B)`);
      }
      engine = await engineFactory({ model: modelSpec, ...opts, signal });
      checkAbort(signal);
      activeModel = {
        id: modelSpec.id.trim(),
        revision: String(modelSpec.revision || ''),
        bytes,
      };
      return this.inspect();
    },

    inspect() {
      return {
        schema: ADAPTER_SCHEMA,
        open: Boolean(engine && activeModel && !closed),
        closed,
        modelId: activeModel ? activeModel.id : null,
        revision: activeModel ? activeModel.revision : null,
        bytes: activeModel ? activeModel.bytes : 0,
        memoryBudgetBytes,
        runtimeOpts: { ...opts },
      };
    },

    async choose(prompt, choices, { signal, minScore = 0.5 } = {}) {
      assertOpen();
      checkAbort(signal);
      if (typeof prompt !== 'string' || !prompt.trim()) {
        throw new Error('prompt must be a non-empty string');
      }
      if (!Array.isArray(choices) || choices.length === 0 || choices.length > 64) {
        throw new Error('choices must contain 1..64 allowlisted strings');
      }
      const allowlist = new Set(choices.map(c => String(c)));
      const raw = await engine.choose({ prompt, choices: Array.from(allowlist), signal });
      checkAbort(signal);

      const candidate = raw && typeof raw.choice === 'string' ? raw.choice : null;
      const score = raw && Number.isFinite(Number(raw.score)) ? Math.max(0, Math.min(1, Number(raw.score))) : 0;
      if (!candidate || !allowlist.has(candidate) || score < minScore) {
        return {
          kind: 'noul',
          choice: null,
          score,
          reason: !candidate || !allowlist.has(candidate) ? 'not_in_allowlist' : 'below_min_score',
        };
      }
      return { kind: 'choice', choice: candidate, score };
    },

    async extract(prompt, schemaFields, { signal, minScore = 0.5 } = {}) {
      assertOpen();
      checkAbort(signal);
      if (typeof prompt !== 'string' || !prompt.trim()) {
        throw new Error('prompt must be a non-empty string');
      }
      if (!Array.isArray(schemaFields) || schemaFields.length === 0 || schemaFields.length > 32) {
        throw new Error('schemaFields must contain 1..32 field names');
      }
      const allowedFields = schemaFields.map(String).filter(f => f && f !== '__proto__' && f !== 'constructor' && f !== 'prototype');
      const raw = await engine.extract({ prompt, fields: allowedFields, signal });
      checkAbort(signal);

      const score = raw && Number.isFinite(Number(raw.score)) ? Math.max(0, Math.min(1, Number(raw.score))) : 0;
      if (!raw || typeof raw.data !== 'object' || raw.data === null || score < minScore) {
        return { kind: 'noul', data: null, score, reason: 'abstain' };
      }
      const filtered = Object.create(null);
      let count = 0;
      for (const field of allowedFields) {
        if (Object.prototype.hasOwnProperty.call(raw.data, field)) {
          filtered[field] = raw.data[field];
          ++count;
        }
      }
      if (count === 0) {
        return { kind: 'noul', data: null, score, reason: 'empty_extraction' };
      }
      return { kind: 'extract', data: { ...filtered }, score };
    },

    async close() {
      if (closed) return;
      closed = true;
      const prev = engine;
      engine = null;
      activeModel = null;
      if (prev && typeof prev.close === 'function') {
        await prev.close();
      }
    },
  };
}
