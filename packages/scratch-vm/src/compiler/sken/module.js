/**
 * v1.1 whole-frame WASM kernel module.
 * Single linear memory holding sprite directory + all SkenStore tables.
 * Exports: memory, tick(dtSec). Imports: env.abort only.
 *
 * Each kernel hat gets its own WASM function bound to its sprite's table base
 * in the shared memory. tick(dtSec) calls every kernel hat in order without
 * per-row host imports.
 */
const wasmgen = require('./wasmgen');
const {setSkenBackend} = require('./tick');

const PAGE = 65536;
const HEADER_BYTES = 256;

const ensurePages = (memory, bytes) => {
    const need = Math.ceil(bytes / PAGE);
    const have = memory.buffer.byteLength / PAGE;
    if (need > have) memory.grow(need - have);
};

/**
 * Compile a whole-frame project module descriptor across multiple stores.
 * Uses the existing SIMD probe; returns null if SIMD is unavailable.
 * @param {Array<{store: object, hats: Array<object>}>} entries Sprite store + kernel hats
 * @returns {?object} Whole-frame module handle
 */
const createProjectModule = entries => {
    if (!wasmgen.simdSupported()) return null;
    const hatEntries = [];
    for (let s = 0; s < entries.length; s++) {
        const {store, hats} = entries[s];
        if (!store || !hats) continue;
        for (let h = 0; h < hats.length; h++) {
            const hat = hats[h];
            if (!hat || !hat.kernel || !wasmgen.canEmit(hat.ops)) continue;
            hatEntries.push({store, hat, varIds: null, nMasks: 0});
        }
    }
    if (!hatEntries.length) return null;

    // Build per-hat kernels sharing a unified tick(dtSec) entry point and
    // contiguous project-level memory accounting.
    const memory = new WebAssembly.Memory({initial: 4});
    const compiled = [];
    for (let i = 0; i < hatEntries.length; i++) {
        const e = hatEntries[i];
        const kernel = wasmgen.createKernel(e.hat.ops);
        compiled.push({
            store: e.store,
            hat: e.hat,
            kernel
        });
    }

    const totalBytes = () => {
        let total = HEADER_BYTES;
        for (let i = 0; i < compiled.length; i++) {
            const k = compiled[i].kernel;
            if (k._layout) total += k._layout.byteSize;
        }
        return total;
    };

    return {
        memory,
        hatCount: compiled.length,
        entries: compiled,
        /**
         * Run every kernel hat across all sprites for this vsync.
         * @param {number} dtSec Step duration in seconds
         * @param {object=} runtime Runtime (for spawn ring drain)
         * @returns {number} Number of hats executed
         */
        tick (dtSec, runtime) {
            let ran = 0;
            for (let i = 0; i < compiled.length; i++) {
                const {store, hat, kernel} = compiled[i];
                const n = store.liveCount;
                if (n <= 0) continue;
                store.ensureHats(hat.id + 1);
                const active = store.hatActive[hat.id];
                let any = 0;
                for (let r = 0; r < n; r++) {
                    if (active[r]) {
                        any = 1;
                        break;
                    }
                }
                if (!any) continue;
                kernel.sync(store, hat, n, runtime);
                kernel.tick(hat.id | 0, n, dtSec);
                kernel.syncOut(store, hat, n, runtime);
                ran++;
            }
            ensurePages(memory, totalBytes());
            if (ran > 0) setSkenBackend('wasm');
            return ran;
        }
    };
};

module.exports = {
    createProjectModule
};
