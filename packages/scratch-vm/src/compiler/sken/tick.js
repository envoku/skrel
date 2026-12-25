const {KERNEL_BUDGET_MS, TURBO_KERNEL_ITERS, STAGE_X, STAGE_Y} = require('./ir');
const {FLAG_PAUSE_IO, EFFECT_COUNT, ROTATION_ALL_AROUND, ROTATION_LEFT_RIGHT, ROTATION_NONE} = require('./soa');
const collide = require('./collide');
const skenHats = require('./hats');
const wasmgen = require('./wasmgen');

let backend = 'js-scan';

const getSkenBackend = () => backend;
const setSkenBackend = b => { backend = b; };

const YIELD = 1;
const CONT = 0;

const toNum = v => {
    const n = +v;
    return Number.isNaN(n) ? 0 : n;
};

const clampX = x => (x > STAGE_X ? STAGE_X : x < -STAGE_X ? -STAGE_X : x);
const clampY = y => (y > STAGE_Y ? STAGE_Y : y < -STAGE_Y ? -STAGE_Y : y);

const truthy = v => {
    if (v === true) return true;
    if (v === false || v === null || typeof v === 'undefined') return false;
    if (typeof v === 'number') return v !== 0 && !Number.isNaN(v);
    const s = String(v).toLowerCase();
    return s !== '' && s !== '0' && s !== 'false';
};

const evalExpr = (ctx, node, i) => {
    if (!node) return 0;
    const store = ctx.store;
    switch (node.kind) {
    case 'const':
        return node.valueType === 'boolean' ? node.value : node.value;
    case 'x':
        return store.x[i];
    case 'y':
        return store.y[i];
    case 'direction':
        return store.direction[i];
    case 'size':
        return store.size[i];
    case 'costumeNumber':
        return (store.costume[i] | 0) + 1;
    case 'var': {
        const col = store.ensureVar(node.varId);
        return col[i];
    }
    case 'binary': {
        const l = toNum(evalExpr(ctx, node.left, i));
        const r = toNum(evalExpr(ctx, node.right, i));
        switch (node.op) {
        case '+': return l + r;
        case '-': return l - r;
        case '*': return l * r;
        case '/': return l / r;
        case 'mod': return l % r;
        default: return 0;
        }
    }
    case 'unary':
        return Math.round(toNum(evalExpr(ctx, node.value, i)));
    case 'mathop': {
        const v = toNum(evalExpr(ctx, node.value, i));
        switch (node.operator) {
        case 'abs': return Math.abs(v);
        case 'floor': return Math.floor(v);
        case 'ceiling': return Math.ceil(v);
        case 'sqrt': return Math.sqrt(v);
        case 'sin': return Math.sin(v * Math.PI / 180);
        case 'cos': return Math.cos(v * Math.PI / 180);
        case 'tan': return Math.tan(v * Math.PI / 180);
        default: return v;
        }
    }
    case 'compare': {
        const l = evalExpr(ctx, node.left, i);
        const r = evalExpr(ctx, node.right, i);
        if (node.op === '<') return toNum(l) < toNum(r);
        if (node.op === '>') return toNum(l) > toNum(r);
        return l === r || toNum(l) === toNum(r);
    }
    case 'logic': {
        const l = truthy(evalExpr(ctx, node.left, i));
        if (node.op === '&&') return l && truthy(evalExpr(ctx, node.right, i));
        return l || truthy(evalExpr(ctx, node.right, i));
    }
    case 'not':
        return !truthy(evalExpr(ctx, node.value, i));
    case 'random': {
        const a = toNum(evalExpr(ctx, node.from, i));
        const b = toNum(evalExpr(ctx, node.to, i));
        const lo = a < b ? a : b;
        const hi = a < b ? b : a;
        if (!store.rngSeed || store.rngSeed.length < store.capacity) {
            store.rngSeed = new Uint32Array(store.capacity);
        }
        let s = store.rngSeed[i];
        if (!s) s = (i + 1) * 0x9e3779b9;
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        store.rngSeed[i] = s;
        const u = s / 4294967296;
        if (Number.isInteger(lo) && Number.isInteger(hi)) {
            return lo + Math.floor(u * (hi - lo + 1));
        }
        return lo + u * (hi - lo);
    }
    case 'opaque':
        return 0;
    case 'touching': {
        let kind = '_edge_';
        if (node.object) {
            kind = node.object.kind === 'const' ?
                String(node.object.value) :
                String(evalExpr(ctx, node.object, i));
        }
        const other = collide.resolveStore(ctx.runtime, kind, store);
        return collide.touching(store, i, kind, other, ctx.runtime);
    }
    default:
        return 0;
    }
};

const storesOk = (ctx, i, mask) => (
    mask[i] &&
    ctx.store.alive[i] &&
    !(ctx.store.flags[i] & FLAG_PAUSE_IO)
);

const applyWait = (ctx, op, mask) => {
    const store = ctx.store;
    const n = ctx.n;
    let still = false;
    for (let i = 0; i < n; i++) {
        if (!mask[i] || !store.alive[i]) continue;
        if (store.waitRemaining[i] <= 0) {
            store.waitRemaining[i] = toNum(evalExpr(ctx, op.duration, i));
        }
        store.waitRemaining[i] -= ctx.dtSec;
        if (store.waitRemaining[i] > 1e-12) still = true;
        else store.waitRemaining[i] = 0;
    }
    return still;
};

const execOps = (ctx, ops, mask) => {
    for (let i = 0; i < ops.length; i++) {
        if (execOp(ctx, ops[i], mask) === YIELD) return YIELD;
    }
    return CONT;
};

const boundedLoop = (ctx, mask, body, pred) => {
    const n = ctx.n;
    const turbo = ctx.runtime.turboMode;
    const start = Date.now();
    let iters = 0;
    for (;;) {
        if (!turbo && (iters & 31) === 0 && Date.now() - start >= KERNEL_BUDGET_MS) break;
        if (turbo && iters >= TURBO_KERNEL_ITERS) break;
        const bodyMask = new Uint8Array(n);
        let any = 0;
        for (let i = 0; i < n; i++) {
            if (mask[i] && pred(i)) {
                bodyMask[i] = 1;
                any = 1;
            }
        }
        if (!any) break;
        if (execOps(ctx, body, bodyMask) === YIELD) return YIELD;
        iters++;
    }
    return CONT;
};

const execOp = (ctx, op, mask) => {
    const store = ctx.store;
    const n = ctx.n;
    switch (op.kind) {
    case 'foreverStart':
        return CONT;
    case 'foreverEnd':
        return YIELD;
    case 'wait':
        return applyWait(ctx, op, mask) ? YIELD : CONT;
    case 'if': {
        const thenMask = new Uint8Array(n);
        const elseMask = new Uint8Array(n);
        for (let i = 0; i < n; i++) {
            if (!mask[i]) continue;
            if (truthy(evalExpr(ctx, op.condition, i))) thenMask[i] = 1;
            else elseMask[i] = 1;
        }
        if (execOps(ctx, op.then || [], thenMask) === YIELD) return YIELD;
        if (op.else && op.else.length) return execOps(ctx, op.else, elseMask);
        return CONT;
    }
    case 'repeat': {
        const rem = store.pcBounded;
        for (let i = 0; i < n; i++) {
            if (!mask[i]) {
                rem[i] = 0;
                continue;
            }
            let t = Math.round(toNum(evalExpr(ctx, op.times, i)));
            if (!(t > 0)) t = 0;
            rem[i] = t;
        }
        return boundedLoop(ctx, mask, op.body || [], i => {
            if (rem[i] <= 0) return false;
            rem[i]--;
            return true;
        });
    }
    case 'while':
        return boundedLoop(ctx, mask, op.body || [], i => truthy(evalExpr(ctx, op.condition, i)));
    case 'repeatUntil':
        return boundedLoop(ctx, mask, op.body || [], i => !truthy(evalExpr(ctx, op.condition, i)));
    case 'seq':
        return execOps(ctx, op.body || [], mask);
    case 'changeX':
        for (let i = 0; i < n; i++) {
            if (!storesOk(ctx, i, mask)) continue;
            store.x[i] = clampX(store.x[i] + toNum(evalExpr(ctx, op.value, i)));
        }
        return CONT;
    case 'changeY':
        for (let i = 0; i < n; i++) {
            if (!storesOk(ctx, i, mask)) continue;
            store.y[i] = clampY(store.y[i] + toNum(evalExpr(ctx, op.value, i)));
        }
        return CONT;
    case 'setX':
        for (let i = 0; i < n; i++) {
            if (!storesOk(ctx, i, mask)) continue;
            store.x[i] = clampX(toNum(evalExpr(ctx, op.value, i)));
        }
        return CONT;
    case 'setY':
        for (let i = 0; i < n; i++) {
            if (!storesOk(ctx, i, mask)) continue;
            store.y[i] = clampY(toNum(evalExpr(ctx, op.value, i)));
        }
        return CONT;
    case 'gotoXY':
        for (let i = 0; i < n; i++) {
            if (!storesOk(ctx, i, mask)) continue;
            store.x[i] = clampX(toNum(evalExpr(ctx, op.x, i)));
            store.y[i] = clampY(toNum(evalExpr(ctx, op.y, i)));
        }
        return CONT;
    case 'pointInDirection':
        for (let i = 0; i < n; i++) {
            if (!storesOk(ctx, i, mask)) continue;
            let d = toNum(evalExpr(ctx, op.direction, i));
            d = ((((d + 179) % 360) + 360) % 360) - 179;
            store.direction[i] = d;
        }
        return CONT;
    case 'turnRight':
        for (let i = 0; i < n; i++) {
            if (!storesOk(ctx, i, mask)) continue;
            let d = store.direction[i] + toNum(evalExpr(ctx, op.degrees, i));
            d = ((((d + 179) % 360) + 360) % 360) - 179;
            store.direction[i] = d;
        }
        return CONT;
    case 'turnLeft':
        for (let i = 0; i < n; i++) {
            if (!storesOk(ctx, i, mask)) continue;
            let d = store.direction[i] - toNum(evalExpr(ctx, op.degrees, i));
            d = ((((d + 179) % 360) + 360) % 360) - 179;
            store.direction[i] = d;
        }
        return CONT;
    case 'moveSteps':
        for (let i = 0; i < n; i++) {
            if (!storesOk(ctx, i, mask)) continue;
            const steps = toNum(evalExpr(ctx, op.steps, i));
            const rad = (90 - store.direction[i]) * Math.PI / 180;
            store.x[i] = clampX(store.x[i] + steps * Math.cos(rad));
            store.y[i] = clampY(store.y[i] + steps * Math.sin(rad));
        }
        return CONT;
    case 'setRotationStyle': {
        const rs = op.style === 'left-right' ? ROTATION_LEFT_RIGHT :
            (op.style === "don't rotate" ? ROTATION_NONE : ROTATION_ALL_AROUND);
        for (let i = 0; i < n; i++) {
            if (!storesOk(ctx, i, mask)) continue;
            store.rotationStyle[i] = rs;
        }
        return CONT;
    }
    case 'ifOnEdgeBounce':
        for (let i = 0; i < n; i++) {
            if (!storesOk(ctx, i, mask)) continue;
            const r = collide.radius(store, i);
            let dx = Math.sin(store.direction[i] * Math.PI / 180);
            let dy = Math.cos(store.direction[i] * Math.PI / 180);
            let bounced = false;
            if (store.x[i] - r < -STAGE_X) {
                store.x[i] = -STAGE_X + r;
                dx = Math.abs(dx);
                bounced = true;
            } else if (store.x[i] + r > STAGE_X) {
                store.x[i] = STAGE_X - r;
                dx = -Math.abs(dx);
                bounced = true;
            }
            if (store.y[i] - r < -STAGE_Y) {
                store.y[i] = -STAGE_Y + r;
                dy = Math.abs(dy);
                bounced = true;
            } else if (store.y[i] + r > STAGE_Y) {
                store.y[i] = STAGE_Y - r;
                dy = -Math.abs(dy);
                bounced = true;
            }
            if (bounced) {
                store.direction[i] = Math.atan2(dx, dy) * 180 / Math.PI;
            }
        }
        return CONT;
    case 'glide': {
        let anyActive = false;
        for (let i = 0; i < n; i++) {
            if (!storesOk(ctx, i, mask)) continue;
            if (!store.glideActive[i]) {
                const dur = toNum(evalExpr(ctx, op.duration, i));
                const tx = clampX(toNum(evalExpr(ctx, op.x, i)));
                const ty = clampY(toNum(evalExpr(ctx, op.y, i)));
                if (!(dur > 0)) {
                    store.x[i] = tx;
                    store.y[i] = ty;
                    continue;
                }
                store.glideActive[i] = 1;
                store.glideDuration[i] = dur;
                store.glideStartX[i] = store.x[i];
                store.glideStartY[i] = store.y[i];
                store.glideTargetX[i] = tx;
                store.glideTargetY[i] = ty;
                store.waitRemaining[i] = dur;
            }
            const rem = store.waitRemaining[i] - ctx.dtSec;
            if (rem <= 0) {
                store.x[i] = store.glideTargetX[i];
                store.y[i] = store.glideTargetY[i];
                store.waitRemaining[i] = 0;
                store.glideActive[i] = 0;
            } else {
                store.waitRemaining[i] = rem;
                const t = 1 - (rem / store.glideDuration[i]);
                store.x[i] = store.glideStartX[i] + (store.glideTargetX[i] - store.glideStartX[i]) * t;
                store.y[i] = store.glideStartY[i] + (store.glideTargetY[i] - store.glideStartY[i]) * t;
                anyActive = true;
            }
        }
        return anyActive ? YIELD : CONT;
    }
    case 'show':
        for (let i = 0; i < n; i++) {
            if (!storesOk(ctx, i, mask)) continue;
            store.visible[i] = 1;
        }
        return CONT;
    case 'hide':
        for (let i = 0; i < n; i++) {
            if (!storesOk(ctx, i, mask)) continue;
            store.visible[i] = 0;
        }
        return CONT;
    case 'setSize':
        for (let i = 0; i < n; i++) {
            if (!storesOk(ctx, i, mask)) continue;
            const s = toNum(evalExpr(ctx, op.size, i));
            store.size[i] = s < 5 ? 5 : s;
        }
        return CONT;
    case 'changeSize':
        for (let i = 0; i < n; i++) {
            if (!storesOk(ctx, i, mask)) continue;
            const s = store.size[i] + toNum(evalExpr(ctx, op.delta, i));
            store.size[i] = s < 5 ? 5 : s;
        }
        return CONT;
    case 'switchCostume': {
        const costumes = store.sprite && store.sprite.costumes;
        const count = costumes && costumes.length ? costumes.length : 1;
        for (let i = 0; i < n; i++) {
            if (!storesOk(ctx, i, mask)) continue;
            const raw = op.costumeIndex != null ? op.costumeIndex : Math.floor(toNum(evalExpr(ctx, op.costume, i))) - 1;
            store.costume[i] = ((raw % count) + count) % count;
        }
        return CONT;
    }
    case 'nextCostume': {
        const costumes = store.sprite && store.sprite.costumes;
        const count = costumes && costumes.length ? costumes.length : 1;
        for (let i = 0; i < n; i++) {
            if (!storesOk(ctx, i, mask)) continue;
            store.costume[i] = ((store.costume[i] | 0) + 1) % count;
        }
        return CONT;
    }
    case 'setEffect':
        if (op.effectIndex >= 0 && op.effectIndex < EFFECT_COUNT) {
            const col = store.effects[op.effectIndex];
            for (let i = 0; i < n; i++) {
                if (!storesOk(ctx, i, mask)) continue;
                col[i] = toNum(evalExpr(ctx, op.value, i));
            }
        }
        return CONT;
    case 'changeEffect':
        if (op.effectIndex >= 0 && op.effectIndex < EFFECT_COUNT) {
            const col = store.effects[op.effectIndex];
            for (let i = 0; i < n; i++) {
                if (!storesOk(ctx, i, mask)) continue;
                col[i] += toNum(evalExpr(ctx, op.value, i));
            }
        }
        return CONT;
    case 'clearEffects':
        for (let e = 0; e < EFFECT_COUNT; e++) {
            const col = store.effects[e];
            for (let i = 0; i < n; i++) {
                if (!storesOk(ctx, i, mask)) continue;
                col[i] = 0;
            }
        }
        return CONT;
    case 'broadcast': {
        const msg = op.message && op.message.kind === 'const' ? String(op.message.value) : '';
        if (msg && store.sprite) {
            skenHats.stampBroadcast(ctx.runtime, store.sprite, msg);
            if (ctx.runtime && ctx.runtime._skenBroadcastMailbox) {
                ctx.runtime._skenBroadcastMailbox.push({message: msg, fromSprite: store.sprite});
            }
        }
        return CONT;
    }
    case 'broadcastAndWait': {
        const msg = op.message && op.message.kind === 'const' ? String(op.message.value) : '';
        let anyWaiting = false;
        for (let i = 0; i < n; i++) {
            if (!storesOk(ctx, i, mask)) continue;
            if (store.broadcastWait[i] === 0 && msg && store.sprite) {
                const count = skenHats.stampBroadcast(ctx.runtime, store.sprite, msg);
                store.broadcastWait[i] = count > 0 ? 1 : 0;
                if (count > 0) anyWaiting = true;
            } else if (store.broadcastWait[i] > 0) {
                store.broadcastWait[i]--;
                if (store.broadcastWait[i] > 0) anyWaiting = true;
            }
        }
        return anyWaiting ? YIELD : CONT;
    }
    case 'listAdd': {
        if (!op.listId) return CONT;
        const list = store.ensureNumericList(op.listId);
        for (let i = 0; i < n; i++) {
            if (!storesOk(ctx, i, mask)) continue;
            if (list.length >= list.data.length) {
                const next = new Float64Array(list.data.length * 2);
                next.set(list.data);
                list.data = next;
            }
            list.data[list.length++] = toNum(evalExpr(ctx, op.item, i));
        }
        return CONT;
    }
    case 'listReplace': {
        if (!op.listId) return CONT;
        const list = store.ensureNumericList(op.listId);
        for (let i = 0; i < n; i++) {
            if (!storesOk(ctx, i, mask)) continue;
            const idx = (Math.floor(toNum(evalExpr(ctx, op.index, i))) - 1) | 0;
            if (idx >= 0 && idx < list.length) {
                list.data[idx] = toNum(evalExpr(ctx, op.item, i));
            }
        }
        return CONT;
    }
    case 'listDeleteAll': {
        if (!op.listId) return CONT;
        const list = store.ensureNumericList(op.listId);
        list.length = 0;
        return CONT;
    }
    case 'setVar': {
        if (!op.local || !op.varId) return CONT;
        const col = store.ensureVar(op.varId);
        for (let i = 0; i < n; i++) {
            if (!storesOk(ctx, i, mask)) continue;
            col[i] = toNum(evalExpr(ctx, op.value, i));
        }
        return CONT;
    }
    case 'changeVar': {
        if (!op.local || !op.varId) return CONT;
        const col = store.ensureVar(op.varId);
        for (let i = 0; i < n; i++) {
            if (!storesOk(ctx, i, mask)) continue;
            col[i] += toNum(evalExpr(ctx, op.value, i));
        }
        return CONT;
    }
    case 'createClone': {
        const option = op.option && op.option.kind === 'const' ? op.option.value : '_myself_';
        const original = store.sprite && store.sprite.clones[0];
        for (let i = 0; i < n; i++) {
            if (!storesOk(ctx, i, mask)) continue;
            ctx.runtime.enqueueSpawn(original, option, i);
        }
        return CONT;
    }
    case 'deleteClone':
        for (let i = 0; i < n; i++) {
            if (!storesOk(ctx, i, mask) || i === 0) continue;
            store.alive[i] = 0;
        }
        return CONT;
    case 'stop':
        if (op.option === 'this script' || op.option === 'other scripts in sprite') {
            const col = store.hatActive[ctx.hatId];
            if (col) {
                for (let i = 0; i < n; i++) {
                    if (!mask[i]) continue;
                    col[i] = 0;
                    mask[i] = 0;
                }
            }
        }
        return CONT;
    case 'opaque':
        return CONT;
    default:
        return CONT;
    }
};

const ensureWasm = hat => {
    if (hat._skenWasm === null) return null;
    if (hat._skenWasm) return hat._skenWasm;
    if (!wasmgen.simdSupported() || !wasmgen.canEmit(hat.ops)) {
        hat._skenWasm = null;
        return null;
    }
    try {
        hat._skenWasm = wasmgen.createKernel(hat.ops);
    } catch (e) {
        hat._skenWasm = null;
        return null;
    }
    return hat._skenWasm;
};

const tickWasm = (kernel, store, hat, live, dtSec, runtime) => {
    kernel.sync(store, hat, live, runtime);
    kernel.tick(hat.id | 0, live, dtSec);
    kernel.syncOut(store, hat, live, runtime);
    backend = 'wasm';
};

/**
 * Scan KernelOp[] for one hat. n is liveCount. dtSec is seconds.
 * @param {object} store SkenStore
 * @param {object} hat Lowered hat
 * @param {number} n liveCount
 * @param {number} dtSec currentStepTime/1000
 * @param {object} runtime Runtime
 */
const tick = (store, hat, n, dtSec, runtime) => {
    const live = n < store.liveCount ? n : store.liveCount;
    if (live <= 0 || !hat || !hat.ops) return;
    store.ensureHats(hat.id + 1);
    const active = store.hatActive[hat.id];
    const mask = new Uint8Array(live);
    let any = 0;
    for (let i = 0; i < live; i++) {
        const on = active[i] ? 1 : 0;
        mask[i] = on;
        any |= on;
    }
    if (!any) return;

    const wasm = ensureWasm(hat);
    if (wasm) {
        tickWasm(wasm, store, hat, live, dtSec, runtime);
        return;
    }

    const ctx = {
        store,
        n: live,
        dtSec,
        runtime,
        hatId: hat.id
    };
    const ops = hat.ops;
    let pc = hat.pc | 0;
    if (pc < 0 || pc >= ops.length) pc = 0;

    while (pc < ops.length) {
        const op = ops[pc];
        if (op.kind === 'foreverEnd') {
            pc = op.start | 0;
            hat.pc = pc;
            return;
        }
        if (op.kind === 'foreverStart') {
            pc++;
            continue;
        }
        const r = execOp(ctx, op, mask);
        if (r === YIELD) {
            hat.pc = pc;
            return;
        }
        pc++;
    }
    hat.pc = 0;
    for (let i = 0; i < live; i++) active[i] = 0;
};

module.exports = {
    tick,
    getSkenBackend,
    setSkenBackend
};
