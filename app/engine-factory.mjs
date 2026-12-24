import { inspect } from './gguf.mjs';

export const DEFAULT_INSTRUCTIONS = 'Which action does the user request?';

const silent = Object.freeze({ debug() {}, log() {}, warn() {}, error() {} });

// Chrome moves a large Blob made from bytes to disk. Until that ends, reads fail with
// NotReadableError, so repeat the load for a limited time.
async function whileBlobSettles(load, signal, delayMs) {
  for (let attempt = 1; ; attempt++) {
    signal?.throwIfAborted();
    try {
      return await load();
    } catch (error) {
      if (attempt === 10 || !/NotReadableError/.test(String(error))) throw error;
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
  }
}

/**
 * Connects wllama's createSystemOne to createSystemOneAdapter.
 *
 * `Wllama` is the class from the pinned wllama package (see build.py) and `wasmUrl`
 * its WebAssembly file. The model spec needs `data`: a Blob or Uint8Array with the
 * GGUF whose digest the caller has already verified.
 *
 * The model reads the choices themselves, so use short descriptions such as
 * "Turn on the MX Master mouse" instead of opaque IDs.
 */
export function createWllamaEngineFactory({ Wllama, wasmUrl, instructions = DEFAULT_INSTRUCTIONS, retryDelayMs = 1000 } = {}) {
  if (typeof Wllama !== 'function') throw new Error('Wllama class is required');
  if (typeof wasmUrl !== 'string' || !wasmUrl) throw new Error('wasmUrl is required');

  return async function engineFactory({ model, n_ctx, n_batch, n_ubatch, signal }) {
    const data = model.data instanceof Uint8Array ? new Blob([model.data]) : model.data;
    if (!(data instanceof Blob)) throw new Error('model.data must be a Blob or Uint8Array');
    if (data.size !== model.bytes) throw new Error('model.data size does not match model.bytes');

    const runtime = await whileBlobSettles(async () => {
      if (!(await inspect(data)).decision) throw new Error('The model is not a System One decision model');
      signal?.throwIfAborted();
      const next = new Wllama({ default: wasmUrl }, { logger: silent });
      next.setCompat(null); // No fallback runtime from a CDN.
      try {
        await next.loadModel([data], {
          n_ctx, n_batch, n_ubatch, n_threads: 1, n_parallel: 1, n_gpu_layers: 0, seed: 42,
        });
        signal?.throwIfAborted();
        return next;
      } catch (error) {
        await next.exit().catch(() => {});
        throw error;
      }
    }, signal, retryDelayMs);

    return {
      async choose({ prompt, choices }) {
        const { answers } = await runtime.createSystemOne({
          state: prompt,
          questions: {
            choice: { type: 'choice', instructions, criteria: Object.fromEntries(choices.map(c => [c, c])) },
          },
        });
        const { choice, probabilities } = answers.choice;
        return { choice, score: probabilities[choice] };
      },
      async extract() {
        throw new Error('System One decision models do not support extract');
      },
      close: () => runtime.exit(),
    };
  };
}
