/**
 * v1.1 whole-frame WASM kernel module.
 * Single WebAssembly.Module, single WebAssembly.Memory.
 * Exports: memory, tick(dtSec). Imports: env.abort only.
 *
 * Each kernel hat is compiled as its own WASM function inside the module.
 * A descriptor slot table at DESC_BASE stores each hat's header (DATA bytes)
 * plus (hatId, liveCount). tick(dtSec) swaps each descriptor into addr 0 via
 * bulk memory.copy, calls the hat function, and copies the header back.
 */
const wasmgen = require('./wasmgen');
const {setSkenBackend} = require('./tick');
const collide = require('./collide');

const {W, Gen, H, DATA, computeLayout, collectVarIds, countMasks, ensurePages, copyF64, copyU8, copyU32, syncCircleHash, findTouchingTarget} = wasmgen;
const DESC_STRIDE = DATA + 16; // DATA header bytes + [hatId(i32), liveCount(i32), active(i32), pad(i32)]

const compileFusedModule = compiled => {
    const w = new W();
    w.raw([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);

    // Type section:
    // 0: (i32) -> ()         env.abort
    // 1: (i32, i32, f64)->() hat_i
    // 2: (f64) -> ()         tick(dtSec)
    w.section(1, b => {
        b.leb(3);
        b.u8(0x60); b.leb(1); b.u8(0x7f); b.leb(0);
        b.u8(0x60); b.leb(3); b.u8(0x7f); b.u8(0x7f); b.u8(0x7c); b.leb(0);
        b.u8(0x60); b.leb(1); b.u8(0x7c); b.leb(0);
    });

    // Import section: env.abort (func 0)
    w.section(2, b => {
        b.leb(1);
        b.leb(3); b.raw([0x65, 0x6e, 0x76]);
        b.leb(5); b.raw([0x61, 0x62, 0x6f, 0x72, 0x74]);
        b.u8(0x00); b.leb(0);
    });

    // Function section: hat_0..hat_{k-1} (type 1), then dispatcher tick (type 2)
    const k = compiled.length;
    w.section(3, b => {
        b.leb(k + 1);
        for (let i = 0; i < k; i++) b.leb(1);
        b.leb(2);
    });

    // Memory section: 1 exported linear memory, initial 1 page
    w.section(5, b => {
        b.leb(1);
        b.u8(0x00); b.leb(1);
    });

    // Export section: memory, tick (func index k + 1)
    w.section(7, b => {
        b.leb(2);
        b.leb(6); b.raw([0x6d, 0x65, 0x6d, 0x6f, 0x72, 0x79]); b.u8(0x02); b.leb(0);
        b.leb(4); b.raw([0x74, 0x69, 0x63, 0x6b]); b.u8(0x00); b.leb(k + 1);
    });

    // Code section
    w.section(10, b => {
        b.leb(k + 1);
        // Each hat function
        for (let i = 0; i < k; i++) {
            const c = compiled[i];
            const g = new Gen(c.hat.ops, c.varIds, c.nMasks);
            const locals = new W();
            locals.leb(6);
            locals.leb(8); locals.u8(0x7f);
            locals.leb(2); locals.u8(0x7c);
            locals.leb(4); locals.u8(0x7b);
            locals.leb(2); locals.u8(0x7f);
            locals.leb(2); locals.u8(0x7c);
            locals.leb(4); locals.u8(0x7f);
            g.body();
            const func = new W();
            func.raw(locals.buf);
            func.raw(g.buf);
            b.leb(func.buf.length);
            b.raw(func.buf);
        }

        // Dispatcher: tick(dtSec)
        const d = new W();
        d.leb(0); // 0 locals
        for (let i = 0; i < k; i++) {
            const descOff = DATA + i * DESC_STRIDE;
            // if (i32.load(descOff + DATA + 8) != 0) // active flag
            d.i32c(descOff + DATA + 8);
            d.i32load();
            d.if0();
            // memory.copy(dst=0, src=descOff, len=DATA)
            d.i32c(0);
            d.i32c(descOff);
            d.i32c(DATA);
            d.u8(0xfc); d.leb(0x0a); d.u8(0x00); d.u8(0x00);
            // call hat_i(hatId, liveCount, dtSec)
            d.i32c(descOff + DATA);
            d.i32load();
            d.i32c(descOff + DATA + 4);
            d.i32load();
            d.get(0); // dtSec param
            d.u8(0x10); d.leb(i + 1); // call func (i + 1)
            // memory.copy(dst=descOff, src=0, len=DATA)
            d.i32c(descOff);
            d.i32c(0);
            d.i32c(DATA);
            d.u8(0xfc); d.leb(0x0a); d.u8(0x00); d.u8(0x00);
            d.end();
        }
        d.end();
        b.leb(d.buf.length);
        b.raw(d.buf);
    });

    return new Uint8Array(w.buf);
};

/**
 * Compile a single fused whole-frame WebAssembly.Module across all sprite stores.
 * @param {Array<{store: object, hats: Array<object>}>} entries Sprite store + kernel hats
 * @returns {?object} Whole-frame module handle
 */
const createProjectModule = entries => {
    if (!wasmgen.simdSupported()) return null;
    const compiled = [];
    for (let s = 0; s < entries.length; s++) {
        const {store, hats} = entries[s];
        if (!store || !hats) continue;
        for (let h = 0; h < hats.length; h++) {
            const hat = hats[h];
            if (!hat || !hat.kernel || !wasmgen.canEmit(hat.ops)) continue;
            compiled.push({
                store,
                hat,
                varIds: collectVarIds(hat.ops),
                nMasks: countMasks(hat.ops),
                layout: null
            });
        }
    }
    if (!compiled.length) return null;

    const bytes = compileFusedModule(compiled);
    const abort = () => {
        throw new Error('sken abort');
    };
    const wasmModule = new WebAssembly.Module(bytes);
    const inst = new WebAssembly.Instance(wasmModule, {env: {abort}});
    const memory = inst.exports.memory;
    const wasmTick = inst.exports.tick;
    const descTableEnd = DATA + compiled.length * DESC_STRIDE;

    return {
        memory,
        wasmModule,
        hatCount: compiled.length,
        entries: compiled,
        /**
         * Sync all sprite tables into the shared linear memory, call the single
         * exported tick(dtSec), and sync outputs back.
         * @param {number} dtSec Step duration in seconds
         * @param {object=} runtime Runtime (for mouse + spawn ring drain)
         * @returns {number} Number of active hats executed
         */
        tick (dtSec, runtime) {
            // 1. Compute contiguous offsets for every hat table after descriptor table
            let cursor = (descTableEnd + 7) & ~7;
            let activeCount = 0;
            const activeFlags = new Array(compiled.length);
            for (let i = 0; i < compiled.length; i++) {
                const c = compiled[i];
                const {store, hat} = c;
                const n = store.liveCount;
                let any = 0;
                if (n > 0) {
                    store.ensureHats(hat.id + 1);
                    const col = store.hatActive[hat.id];
                    for (let r = 0; r < n; r++) {
                        if (col[r]) {
                            any = 1;
                            break;
                        }
                    }
                }
                activeFlags[i] = any;
                if (!any) continue;
                activeCount++;
                const cap = store.capacity;
                const rawLayout = computeLayout(cap, c.varIds.length, c.nMasks);
                const shift = cursor - DATA;
                cursor = (cursor + (rawLayout.byteSize - DATA) + 7) & ~7;
                c.layout = {
                    shift,
                    raw: rawLayout,
                    byteSize: rawLayout.byteSize - DATA
                };
            }
            if (activeCount === 0) return 0;

            ensurePages(memory, cursor);
            const buf = memory.buffer;
            const i32 = new Int32Array(buf);
            const mxy = collide.mouseXY(runtime);

            // 2. Sync descriptors + columns into shared linear memory
            for (let i = 0; i < compiled.length; i++) {
                const descOff = DATA + i * DESC_STRIDE;
                const descIdx = descOff >> 2;
                const c = compiled[i];
                if (!activeFlags[i]) {
                    i32[(descOff + DATA + 8) >> 2] = 0;
                    continue;
                }
                const {store, hat, varIds, nMasks} = c;
                const n = store.liveCount;
                const cap = store.capacity;
                const sh = c.layout.shift;
                const L = c.layout.raw;

                i32[descIdx + (H.PC >> 2)] = hat.pc | 0;
                i32[descIdx + (H.X >> 2)] = L.x + sh;
                i32[descIdx + (H.Y >> 2)] = L.y + sh;
                i32[descIdx + (H.WAIT >> 2)] = L.wait + sh;
                i32[descIdx + (H.FLAGS >> 2)] = L.flags + sh;
                i32[descIdx + (H.ALIVE >> 2)] = L.alive + sh;
                i32[descIdx + (H.HAT >> 2)] = L.hat + sh;
                i32[descIdx + (H.DIR >> 2)] = L.dir + sh;
                i32[descIdx + (H.SIZE >> 2)] = L.size + sh;
                i32[descIdx + (H.VIS >> 2)] = L.vis + sh;
                i32[descIdx + (H.COSTUME >> 2)] = L.costume + sh;
                i32[descIdx + (H.ROT >> 2)] = L.rot + sh;
                i32[descIdx + (H.PCBOUND >> 2)] = L.pcBound + sh;
                i32[descIdx + (H.RNG >> 2)] = L.rng + sh;
                const costumes = store.sprite && store.sprite.costumes;
                i32[descIdx + (H.COSTUME_COUNT >> 2)] = costumes && costumes.length ? costumes.length : 1;
                i32[descIdx + (H.SPAWN_COUNT >> 2)] = 0;
                i32[descIdx + (H.SPAWN_RING >> 2)] = L.spawnRing + sh;
                i32[descIdx + (H.SPAWN_CAP >> 2)] = cap;
                i32[descIdx + (H.GLIDE_ACTIVE >> 2)] = L.glideActive + sh;
                i32[descIdx + (H.GLIDE_DUR >> 2)] = L.glideDur + sh;
                i32[descIdx + (H.GLIDE_SX >> 2)] = L.glideSX + sh;
                i32[descIdx + (H.GLIDE_SY >> 2)] = L.glideSY + sh;
                i32[descIdx + (H.GLIDE_TX >> 2)] = L.glideTX + sh;
                i32[descIdx + (H.GLIDE_TY >> 2)] = L.glideTY + sh;
                i32[descIdx + (H.RADIUS_FACTOR >> 2)] = L.radiusFactor + sh;
                i32[descIdx + (H.MOUSE_X >> 2)] = L.mouseX + sh;
                i32[descIdx + (H.MOUSE_Y >> 2)] = L.mouseY + sh;
                for (let e = 0; e < 7; e++) i32[descIdx + (H.EFF >> 2) + e] = L.effects[e] + sh;
                for (let s = 0; s < nMasks; s++) i32[descIdx + (H.MASK >> 2) + s] = L.masks[s] + sh;
                for (let v = 0; v < varIds.length; v++) i32[descIdx + (H.MASK >> 2) + nMasks + v] = L.vars[v] + sh;

                i32[(descOff + DATA) >> 2] = hat.id | 0;
                i32[(descOff + DATA + 4) >> 2] = n | 0;
                i32[(descOff + DATA + 8) >> 2] = 1;

                const diag = collide.costumeDiagonal(store, 0) || collide.DEFAULT_DIAGONAL;
                new Float64Array(buf, L.radiusFactor + sh, 1)[0] = 0.5 * diag / 100;
                new Float64Array(buf, L.mouseX + sh, 1)[0] = mxy.x;
                new Float64Array(buf, L.mouseY + sh, 1)[0] = mxy.y;
                syncCircleHash(buf, i32, descIdx, L, sh, store, findTouchingTarget(hat.ops), runtime);

                copyF64(buf, L.x + sh, store.x, n);
                copyF64(buf, L.y + sh, store.y, n);
                copyF64(buf, L.wait + sh, store.waitRemaining, n);
                copyF64(buf, L.glideDur + sh, store.glideDuration, n);
                copyF64(buf, L.glideSX + sh, store.glideStartX, n);
                copyF64(buf, L.glideSY + sh, store.glideStartY, n);
                copyF64(buf, L.glideTX + sh, store.glideTargetX, n);
                copyF64(buf, L.glideTY + sh, store.glideTargetY, n);
                copyF64(buf, L.dir + sh, store.direction, n);
                copyF64(buf, L.size + sh, store.size, n);
                for (let e = 0; e < 7; e++) copyF64(buf, L.effects[e] + sh, store.effects[e], n);
                copyU32(buf, L.flags + sh, store.flags, n);
                copyU32(buf, L.costume + sh, store.costume, n);
                copyU32(buf, L.pcBound + sh, store.pcBounded, n);
                if (!store.rngSeed || store.rngSeed.length < cap) store.rngSeed = new Uint32Array(cap);
                copyU32(buf, L.rng + sh, store.rngSeed, n);
                copyU8(buf, L.glideActive + sh, store.glideActive, n);
                copyU8(buf, L.vis + sh, store.visible, n);
                copyU8(buf, L.rot + sh, store.rotationStyle, n);
                copyU8(buf, L.alive + sh, store.alive, n);
                copyU8(buf, L.hat + sh, store.hatActive[hat.id], n);
                for (let v = 0; v < varIds.length; v++) {
                    copyF64(buf, L.vars[v] + sh, store.ensureVar(varIds[v]), n);
                }
            }

            // 3. Single call into fused WebAssembly module!
            wasmTick(dtSec);

            // 4. Sync outputs + spawn rings back
            const outBuf = memory.buffer;
            const outI32 = new Int32Array(outBuf);
            for (let i = 0; i < compiled.length; i++) {
                if (!activeFlags[i]) continue;
                const c = compiled[i];
                const {store, hat, varIds} = c;
                const n = store.liveCount;
                const sh = c.layout.shift;
                const L = c.layout.raw;
                const descIdx = (DATA + i * DESC_STRIDE) >> 2;

                store.x.set(new Float64Array(outBuf, L.x + sh, n));
                store.y.set(new Float64Array(outBuf, L.y + sh, n));
                store.waitRemaining.set(new Float64Array(outBuf, L.wait + sh, n));
                store.glideDuration.set(new Float64Array(outBuf, L.glideDur + sh, n));
                store.glideStartX.set(new Float64Array(outBuf, L.glideSX + sh, n));
                store.glideStartY.set(new Float64Array(outBuf, L.glideSY + sh, n));
                store.glideTargetX.set(new Float64Array(outBuf, L.glideTX + sh, n));
                store.glideTargetY.set(new Float64Array(outBuf, L.glideTY + sh, n));
                store.direction.set(new Float64Array(outBuf, L.dir + sh, n));
                store.size.set(new Float64Array(outBuf, L.size + sh, n));
                for (let e = 0; e < 7; e++) {
                    store.effects[e].set(new Float64Array(outBuf, L.effects[e] + sh, n));
                }
                store.glideActive.set(new Uint8Array(outBuf, L.glideActive + sh, n));
                store.visible.set(new Uint8Array(outBuf, L.vis + sh, n));
                store.rotationStyle.set(new Uint8Array(outBuf, L.rot + sh, n));
                store.alive.set(new Uint8Array(outBuf, L.alive + sh, n));
                store.costume.set(new Int32Array(outBuf, L.costume + sh, n));
                store.pcBounded.set(new Int32Array(outBuf, L.pcBound + sh, n));
                store.rngSeed.set(new Uint32Array(outBuf, L.rng + sh, n));
                store.hatActive[hat.id].set(new Uint8Array(outBuf, L.hat + sh, n));
                for (let v = 0; v < varIds.length; v++) {
                    store.ensureVar(varIds[v]).set(new Float64Array(outBuf, L.vars[v] + sh, n));
                }
                const spawnCount = outI32[descIdx + (H.SPAWN_COUNT >> 2)] | 0;
                if (spawnCount > 0 && runtime && typeof runtime.enqueueSpawn === 'function') {
                    const ring = new Int32Array(outBuf, L.spawnRing + sh, spawnCount);
                    const original = store.sprite && store.sprite.clones && store.sprite.clones[0];
                    for (let s = 0; s < spawnCount; s++) {
                        runtime.enqueueSpawn(original, '_myself_', ring[s]);
                    }
                }
                hat.pc = outI32[descIdx + (H.PC >> 2)] | 0;
            }
            setSkenBackend('wasm');
            return activeCount;
        }
    };
};

module.exports = {
    createProjectModule,
    compileFusedModule
};
