/**
 * Hand-written WASM bytes for a hat's KernelOp[]. f64x2 pairs, scalar tail.
 * Loops, clone, random, mathop stay JS (canEmit returns false).
 */
const {STAGE_X, STAGE_Y, TURBO_KERNEL_ITERS} = require('./ir');
const {FLAG_PAUSE_IO} = require('./soa');
const collide = require('./collide');

const PAGE = 65536;
const DATA = 384;
const H = {
    PC: 0,
    X: 4,
    Y: 8,
    WAIT: 12,
    FLAGS: 16,
    ALIVE: 20,
    HAT: 24,
    DIR: 28,
    SIZE: 32,
    VIS: 36,
    COSTUME: 40,
    ROT: 44,
    PCBOUND: 48,
    RNG: 52,
    COSTUME_COUNT: 56,
    SPAWN_COUNT: 60,
    SPAWN_RING: 64,
    SPAWN_CAP: 68,
    EFF: 72, // 7 * 4 = 28 bytes (72..99)
    GLIDE_ACTIVE: 100,
    GLIDE_DUR: 104,
    GLIDE_SX: 108,
    GLIDE_SY: 112,
    GLIDE_TX: 116,
    GLIDE_TY: 120,
    RADIUS_FACTOR: 124, // ptr to f64 scalar (0.5 * diag / 100)
    MOUSE_X: 128,       // ptr to f64 scalar
    MOUSE_Y: 132,       // ptr to f64 scalar
    HASH_HEAD: 136,     // ptr to Int32Array[1024]
    HASH_NEXT: 140,     // ptr to Int32Array[otherCount]
    OTHER_X: 144,       // ptr to Float64Array[otherCount]
    OTHER_Y: 148,       // ptr to Float64Array[otherCount]
    OTHER_R: 152,       // ptr to Float64Array[otherCount]
    OTHER_COUNT: 156,   // i32 scalar
    OTHER_MAXR: 160,    // ptr to f64 scalar
    OTHER_IS_SELF: 164, // i32 scalar (1 if querying self)
    MASK: 168
};
const HASH_SLOTS = 1024;
const HASH_MASK = 1023;
const CELL = 64;
const hashCell = (cx, cy) => (((Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663)) >>> 0) & HASH_MASK);

const P_N = 1;
const P_DT = 2;
const L_I = 3;
const L_STILL = 4;
const L_OK0 = 5;
const L_OK1 = 6;
const L_ADDR = 7;
const L_YIELDED = 8;
const L_PC = 9;
const L_TMP = 10;
const L_F = 11;
const L_F2 = 12;
const L_V = 13;
const L_M = 14;
const L_A = 15;
const L_B = 16;
const L_ANY = 17;
const L_ITER = 18;
const L_S1 = 19;
const L_S2 = 20;
const L_CX = 21;
const L_CY = 22;
const L_DX = 23;
const L_DY = 24;

const WASM_STMT = {
    foreverStart: true,
    foreverEnd: true,
    wait: true,
    if: true,
    repeat: true,
    while: true,
    repeatUntil: true,
    seq: true,
    changeX: true,
    changeY: true,
    setX: true,
    setY: true,
    gotoXY: true,
    pointInDirection: true,
    turnRight: true,
    turnLeft: true,
    moveSteps: true,
    setRotationStyle: true,
    ifOnEdgeBounce: true,
    glide: true,
    show: true,
    hide: true,
    setSize: true,
    changeSize: true,
    nextCostume: true,
    switchCostume: true,
    setEffect: true,
    changeEffect: true,
    clearEffects: true,
    setVar: true,
    changeVar: true,
    deleteClone: true,
    createClone: true,
    stop: true
};
const WASM_EXPR = {
    const: true,
    x: true,
    y: true,
    direction: true,
    size: true,
    costumeNumber: true,
    var: true,
    binary: true,
    unary: true,
    mathop: true,
    compare: true,
    logic: true,
    not: true,
    random: true,
    touching: true
};
const WASM_MATHOP = {
    abs: true,
    floor: true,
    ceiling: true,
    sqrt: true,
    sin: true,
    cos: true,
    tan: true
};
const BIN_OPS = {
    '+': true,
    '-': true,
    '*': true,
    '/': true,
    mod: true
};

const uleb = (n, out) => {
    n = n >>> 0;
    while (n > 0x7f) {
        out.push((n & 0x7f) | 0x80);
        n >>>= 7;
    }
    out.push(n);
};

const sleb = (n, out) => {
    n = n | 0;
    for (;;) {
        const b = n & 0x7f;
        n >>= 7;
        if ((n === 0 && (b & 0x40) === 0) || (n === -1 && (b & 0x40) !== 0)) {
            out.push(b);
            return;
        }
        out.push(b | 0x80);
    }
};

class W {
    constructor () {
        this.buf = [];
        this.depth = 0;
    }

    u8 (n) {
        this.buf.push(n & 0xff);
    }

    raw (arr) {
        for (let i = 0; i < arr.length; i++) this.buf.push(arr[i]);
    }

    leb (n) {
        uleb(n, this.buf);
    }

    sleb (n) {
        sleb(n, this.buf);
    }

    f64 (n) {
        const u = new Uint8Array(8);
        new DataView(u.buffer).setFloat64(0, n, true);
        this.raw(u);
    }

    section (id, fill) {
        const body = new W();
        fill(body);
        this.u8(id);
        this.leb(body.buf.length);
        this.raw(body.buf);
    }

    simd (op) {
        this.u8(0xfd);
        this.leb(op);
    }

    memarg (align, offset) {
        this.leb(align);
        this.leb(offset);
    }

    i32c (n) {
        this.u8(0x41);
        this.sleb(n);
    }

    i64c (n) {
        this.u8(0x42);
        sleb(n, this.buf);
    }

    f64c (n) {
        this.u8(0x44);
        this.f64(n);
    }

    get (i) {
        this.u8(0x20);
        this.leb(i);
    }

    set (i) {
        this.u8(0x21);
        this.leb(i);
    }

    tee (i) {
        this.u8(0x22);
        this.leb(i);
    }

    block () {
        this.u8(0x02);
        this.u8(0x40);
        this.depth++;
    }

    loop () {
        this.u8(0x03);
        this.u8(0x40);
        this.depth++;
    }

    if0 () {
        this.u8(0x04);
        this.u8(0x40);
        this.depth++;
    }

    ify (vt) {
        this.u8(0x04);
        this.u8(vt);
        this.depth++;
    }

    else0 () {
        this.u8(0x05);
    }

    end () {
        this.u8(0x0b);
        this.depth--;
    }

    br (d) {
        this.u8(0x0c);
        this.leb(d);
    }

    brif (d) {
        this.u8(0x0d);
        this.leb(d);
    }

    ret () {
        this.u8(0x0f);
    }

    i32load () {
        this.u8(0x28);
        this.memarg(2, 0);
    }

    i32load8u () {
        this.u8(0x2d);
        this.memarg(0, 0);
    }

    i32store () {
        this.u8(0x36);
        this.memarg(2, 0);
    }

    i32store8 () {
        this.u8(0x3a);
        this.memarg(0, 0);
    }

    f64load () {
        this.u8(0x2b);
        this.memarg(3, 0);
    }

    f64store () {
        this.u8(0x39);
        this.memarg(3, 0);
    }

    v128load () {
        this.simd(0x00);
        this.memarg(3, 0);
    }

    v128store () {
        this.simd(0x0b);
        this.memarg(3, 0);
    }

    i32add () {
        this.u8(0x6a);
    }

    i32and () {
        this.u8(0x71);
    }

    i32eqz () {
        this.u8(0x45);
    }

    i32lts () {
        this.u8(0x48);
    }

    i32ges () {
        this.u8(0x4e);
    }

    i32shl () {
        this.u8(0x74);
    }

    f64add () {
        this.u8(0xa0);
    }

    f64sub () {
        this.u8(0xa1);
    }

    f64mul () {
        this.u8(0xa2);
    }

    f64div () {
        this.u8(0xa3);
    }

    f64min () {
        this.u8(0xa4);
    }

    f64max () {
        this.u8(0xa5);
    }

    f64eq () {
        this.u8(0x61);
    }

    f64ne () {
        this.u8(0x62);
    }

    f64lt () {
        this.u8(0x63);
    }

    f64gt () {
        this.u8(0x64);
    }

    f64le () {
        this.u8(0x65);
    }

    i32sub () { this.u8(0x6b); }
    i32mul () { this.u8(0x6c); }
    i32remu () { this.u8(0x70); }
    i32gts () { this.u8(0x4a); }
    f64convI32u () { this.u8(0xb8); }
    f64convI32s () { this.u8(0xb7); }
    i32truncF64s () { this.u8(0xaa); }
    f64abs () { this.u8(0x99); }
    f64ceil () { this.u8(0x9b); }
    f64floor () { this.u8(0x9c); }
    f64trunc () { this.u8(0x9d); }
    f64nearest () { this.u8(0x9e); }
    f64sqrt () { this.u8(0x9f); }
    f64x2abs () { this.simd(0xec); }
    f64x2ceil () { this.simd(0x74); }
    f64x2floor () { this.simd(0x75); }
    f64x2nearest () { this.simd(0x94); }
    f64x2sqrt () { this.simd(0xef); }

    bitselect () {
        this.simd(0x52);
    }

    anyTrue () {
        this.simd(0x53);
    }

    splatF64 () {
        this.simd(0x14);
    }

    replaceI64 (lane) {
        this.simd(0x1e);
        this.u8(lane);
    }

    f64x2add () {
        this.simd(0xf0);
    }

    f64x2sub () {
        this.simd(0xf1);
    }

    f64x2mul () {
        this.simd(0xf2);
    }

    f64x2div () {
        this.simd(0xf3);
    }

    f64x2min () {
        this.simd(0xf4);
    }

    f64x2max () {
        this.simd(0xf5);
    }

    f64x2eq () {
        this.simd(0x47);
    }

    f64x2ne () {
        this.simd(0x48);
    }

    f64x2lt () {
        this.simd(0x49);
    }

    f64x2gt () {
        this.simd(0x4a);
    }

    f64x2le () {
        this.simd(0x4b);
    }

    f64x2ge () {
        this.simd(0x4c);
    }

    f64x2trunc () {
        this.simd(0x7a);
    }

    vand () {
        this.simd(0x4e);
    }

    vor () {
        this.simd(0x50);
    }

    vnot () {
        this.simd(0x4d);
    }

    brExit () {
        this.br(this.depth - 1);
    }

    loadPtr (off) {
        this.i32c(off);
        this.i32load();
    }

    addrU8 (ptrOff, idxLocal) {
        this.loadPtr(ptrOff);
        this.get(idxLocal);
        this.i32add();
    }

    addrF64 (ptrOff, idxLocal) {
        this.loadPtr(ptrOff);
        this.get(idxLocal);
        this.i32c(3);
        this.i32shl();
        this.i32add();
    }

    addrI32 (ptrOff, idxLocal) {
        this.loadPtr(ptrOff);
        this.get(idxLocal);
        this.i32c(2);
        this.i32shl();
        this.i32add();
    }

    loadU8 (ptrOff, idxLocal) {
        this.addrU8(ptrOff, idxLocal);
        this.i32load8u();
    }

    storeU8 (ptrOff, idxLocal) {
        this.addrU8(ptrOff, idxLocal);
        this.get(L_TMP);
        this.i32store8();
    }

    emitOk (idxLocal, maskOff, checkFlags) {
        this.loadU8(maskOff, idxLocal);
        this.i32eqz();
        this.i32eqz();
        this.loadU8(H.ALIVE, idxLocal);
        this.i32eqz();
        this.i32eqz();
        this.i32and();
        if (checkFlags) {
            this.addrI32(H.FLAGS, idxLocal);
            this.i32load();
            this.i32c(FLAG_PAUSE_IO);
            this.i32and();
            this.i32eqz();
            this.i32and();
        }
    }

    okPair (maskOff, checkFlags) {
        this.emitOk(L_I, maskOff, checkFlags);
        this.set(L_OK0);
        this.get(L_I);
        this.i32c(1);
        this.i32add();
        this.set(L_TMP);
        this.emitOk(L_TMP, maskOff, checkFlags);
        this.set(L_OK1);
        this.f64c(0);
        this.splatF64();
        this.set(L_M);
        this.get(L_OK0);
        this.if0();
        this.get(L_M);
        this.i64c(-1);
        this.replaceI64(0);
        this.set(L_M);
        this.end();
        this.get(L_OK1);
        this.if0();
        this.get(L_M);
        this.i64c(-1);
        this.replaceI64(1);
        this.set(L_M);
        this.end();
    }

    forPairs (pairFn, tailFn) {
        this.i32c(0);
        this.set(L_I);
        this.block();
        this.loop();
        this.get(L_I);
        this.i32c(1);
        this.i32add();
        this.get(P_N);
        this.i32ges();
        this.brif(1);
        pairFn();
        this.get(L_I);
        this.i32c(2);
        this.i32add();
        this.set(L_I);
        this.br(0);
        this.end();
        this.end();
        this.get(L_I);
        this.get(P_N);
        this.i32lts();
        this.if0();
        tailFn();
        this.end();
    }

    nan0 () {
        this.set(L_F);
        this.get(L_F);
        this.get(L_F);
        this.f64eq();
        this.ify(0x7c);
        this.get(L_F);
        this.else0();
        this.f64c(0);
        this.end();
    }

    nan0v () {
        this.set(L_V);
        this.get(L_V);
        this.f64c(0);
        this.splatF64();
        this.get(L_V);
        this.get(L_V);
        this.f64x2eq();
        this.bitselect();
    }

    clampX () {
        this.f64c(STAGE_X);
        this.f64min();
        this.f64c(-STAGE_X);
        this.f64max();
    }

    clampY () {
        this.f64c(STAGE_Y);
        this.f64min();
        this.f64c(-STAGE_Y);
        this.f64max();
    }

    clampXv () {
        this.f64c(STAGE_X);
        this.splatF64();
        this.f64x2min();
        this.f64c(-STAGE_X);
        this.splatF64();
        this.f64x2max();
    }

    clampYv () {
        this.f64c(STAGE_Y);
        this.splatF64();
        this.f64x2min();
        this.f64c(-STAGE_Y);
        this.splatF64();
        this.f64x2max();
    }

    truthyF () {
        this.set(L_F);
        this.get(L_F);
        this.get(L_F);
        this.f64eq();
        this.get(L_F);
        this.f64c(0);
        this.f64ne();
        this.i32and();
    }

    truthyV () {
        this.set(L_V);
        this.get(L_V);
        this.get(L_V);
        this.f64x2eq();
        this.get(L_V);
        this.f64c(0);
        this.splatF64();
        this.f64x2ne();
        this.vand();
    }

    bitsTo01 () {
        this.f64c(1);
        this.splatF64();
        this.f64c(0);
        this.splatF64();
        this.get(L_V);
        this.bitselect();
    }

    maskedStoreF64 (ptrOff) {
        this.set(L_F);
        this.addrF64(ptrOff, L_I);
        this.tee(L_ADDR);
        this.get(L_F);
        this.f64store();
    }

    maskedStoreF64x2 (ptrOff) {
        this.set(L_V);
        this.addrF64(ptrOff, L_I);
        this.tee(L_ADDR);
        this.get(L_V);
        this.get(L_ADDR);
        this.v128load();
        this.get(L_M);
        this.bitselect();
        this.v128store();
    }
}

const SIMD_PROBE = (() => {
    const w = new W();
    w.raw([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
    w.section(1, b => {
        b.leb(1);
        b.u8(0x60);
        b.leb(0);
        b.leb(1);
        b.u8(0x7b);
    });
    w.section(3, b => {
        b.leb(1);
        b.leb(0);
    });
    w.section(10, b => {
        b.leb(1);
        const body = new W();
        body.leb(0);
        body.f64c(0);
        body.splatF64();
        body.u8(0x0b);
        b.leb(body.buf.length);
        b.raw(body.buf);
    });
    return new Uint8Array(w.buf);
})();

let simdCache;

const simdSupported = () => {
    if (typeof simdCache === 'boolean') return simdCache;
    simdCache = typeof WebAssembly === 'object' &&
        typeof WebAssembly.validate === 'function' &&
        WebAssembly.validate(SIMD_PROBE);
    return simdCache;
};

const walkOps = (ops, fn) => {
    if (!ops) return true;
    for (let i = 0; i < ops.length; i++) {
        if (!fn(ops[i])) return false;
    }
    return true;
};

const canEmitExpr = node => {
    if (!node) return true;
    if (!WASM_EXPR[node.kind]) return false;
    if (node.kind === 'binary' && !BIN_OPS[node.op]) return false;
    if (node.kind === 'mathop' && !WASM_MATHOP[node.operator]) return false;
    if (node.kind === 'var' && !node.varId) return false;
    if (node.kind === 'touching') {
        const obj = node.object;
        if (!obj || obj.kind !== 'const') return false;
    }
    if (node.left && !canEmitExpr(node.left)) return false;
    if (node.right && !canEmitExpr(node.right)) return false;
    if (node.from && !canEmitExpr(node.from)) return false;
    if (node.to && !canEmitExpr(node.to)) return false;
    if (node.value && typeof node.value === 'object' && node.value.kind && !canEmitExpr(node.value)) {
        return false;
    }
    return true;
};

const canEmitOp = op => {
    if (!op || !WASM_STMT[op.kind]) return false;
    if ((op.kind === 'setVar' || op.kind === 'changeVar') && (!op.local || !op.varId)) return false;
    if (op.body && !canEmit(op.body)) return false;
    if (op.then && !canEmit(op.then)) return false;
    if (op.else && !canEmit(op.else)) return false;
    if (op.value && typeof op.value === 'object' && op.value.kind && !canEmitExpr(op.value)) return false;
    if (op.duration && !canEmitExpr(op.duration)) return false;
    if (op.times && !canEmitExpr(op.times)) return false;
    if (op.condition && !canEmitExpr(op.condition)) return false;
    if (op.x && !canEmitExpr(op.x)) return false;
    if (op.y && !canEmitExpr(op.y)) return false;
    if (op.direction && !canEmitExpr(op.direction)) return false;
    if (op.degrees && !canEmitExpr(op.degrees)) return false;
    if (op.steps && !canEmitExpr(op.steps)) return false;
    if (op.size && !canEmitExpr(op.size)) return false;
    if (op.delta && !canEmitExpr(op.delta)) return false;
    if (op.kind === 'switchCostume') {
        if (op.costumeIndex == null && (!op.costume || !canEmitExpr(op.costume))) return false;
    }
    if ((op.kind === 'setEffect' || op.kind === 'changeEffect') && (op.effectIndex < 0 || op.effectIndex >= 7)) return false;
    if (op.kind === 'createClone' && op.option && op.option.kind === 'const' && op.option.value !== '_myself_') return false;
    return true;
};

const canEmit = ops => walkOps(ops, canEmitOp);

const collectVarIds = ops => {
    const ids = [];
    const seen = Object.create(null);
    const add = id => {
        if (!id || seen[id]) return;
        seen[id] = 1;
        ids.push(id);
    };
    const walkE = node => {
        if (!node) return;
        if (node.kind === 'var') add(node.varId);
        if (node.left) walkE(node.left);
        if (node.right) walkE(node.right);
        if (node.from) walkE(node.from);
        if (node.to) walkE(node.to);
        if (node.value && typeof node.value === 'object' && node.value.kind) walkE(node.value);
    };
    const walk = list => {
        if (!list) return;
        for (let i = 0; i < list.length; i++) {
            const op = list[i];
            if (op.varId) add(op.varId);
            walkE(op.value);
            walkE(op.duration);
            walkE(op.times);
            walkE(op.condition);
            walkE(op.x);
            walkE(op.y);
            walkE(op.direction);
            walkE(op.degrees);
            walkE(op.steps);
            walkE(op.size);
            walkE(op.delta);
            walkE(op.costume);
            walk(op.body);
            walk(op.then);
            walk(op.else);
        }
    };
    walk(ops);
    return ids;
};

const countMasks = ops => {
    let n = 1;
    const walk = list => {
        if (!list) return;
        for (let i = 0; i < list.length; i++) {
            const op = list[i];
            if (op.kind === 'if') {
                n += 2;
                walk(op.then);
                walk(op.else);
            } else if (op.kind === 'repeat' || op.kind === 'while' || op.kind === 'repeatUntil') {
                n += 1;
                walk(op.body);
            } else if (op.kind === 'seq') walk(op.body);
        }
    };
    walk(ops);
    return n;
};

const maskPtr = slot => H.MASK + (slot << 2);
const varPtr = (nMasks, vi) => H.MASK + (nMasks << 2) + (vi << 2);

const computeLayout = (cap, nVars, nMasks) => {
    let o = DATA;
    const x = o; o += cap * 8;
    const y = o; o += cap * 8;
    const wait = o; o += cap * 8;
    const glideDur = o; o += cap * 8;
    const glideSX = o; o += cap * 8;
    const glideSY = o; o += cap * 8;
    const glideTX = o; o += cap * 8;
    const glideTY = o; o += cap * 8;
    const radiusFactor = o; o += 8;
    const mouseX = o; o += 8;
    const mouseY = o; o += 8;
    const otherMaxR = o; o += 8;
    const otherX = o; o += cap * 8;
    const otherY = o; o += cap * 8;
    const otherR = o; o += cap * 8;
    const dir = o; o += cap * 8;
    const size = o; o += cap * 8;
    const effects = [];
    for (let e = 0; e < 7; e++) {
        effects.push(o);
        o += cap * 8;
    }
    const vars = [];
    for (let i = 0; i < nVars; i++) {
        vars.push(o);
        o += cap * 8;
    }
    o = (o + 3) & ~3;
    const flags = o; o += cap * 4;
    const costume = o; o += cap * 4;
    const pcBound = o; o += cap * 4;
    const rng = o; o += cap * 4;
    const spawnRing = o; o += cap * 4;
    const hashHead = o; o += HASH_SLOTS * 4;
    const hashNext = o; o += cap * 4;
    const glideActive = o; o += cap;
    const vis = o; o += cap;
    const rot = o; o += cap;
    const alive = o; o += cap;
    const hat = o; o += cap;
    const masks = [];
    for (let i = 0; i < nMasks; i++) {
        masks.push(o);
        o += cap;
    }
    return {byteSize: o, x, y, wait, glideDur, glideSX, glideSY, glideTX, glideTY, radiusFactor, mouseX, mouseY, otherMaxR, otherX, otherY, otherR, dir, size, effects, vars, flags, costume, pcBound, rng, spawnRing, hashHead, hashNext, glideActive, vis, rot, alive, hat, masks};
};

class Gen extends W {
    constructor (ops, varIds, nMasks) {
        super();
        this.ops = ops;
        this.varIds = varIds;
        this.varIndex = Object.create(null);
        for (let i = 0; i < varIds.length; i++) this.varIndex[varIds[i]] = i;
        this.nMasks = nMasks;
        this.nextMask = 1;
        this.topPc = 0;
    }

    yieldPc () {
        this.i32c(0);
        this.get(L_PC);
        this.i32store();
        this.i32c(1);
        this.set(L_YIELDED);
        this.brExit();
    }

    copyHatToMask0 () {
        this.i32c(0);
        this.set(L_I);
        this.block();
        this.loop();
        this.get(L_I);
        this.get(P_N);
        this.i32ges();
        this.brif(1);
        this.loadU8(H.HAT, L_I);
        this.set(L_TMP);
        this.storeU8(maskPtr(0), L_I);
        this.get(L_I);
        this.i32c(1);
        this.i32add();
        this.set(L_I);
        this.br(0);
        this.end();
        this.end();
    }

    expr (node, simd) {
        if (!node) {
            if (simd) {
                this.f64c(0);
                this.splatF64();
            } else this.f64c(0);
            return;
        }
        switch (node.kind) {
        case 'const': {
            let v = node.value;
            if (node.valueType === 'boolean') v = v ? 1 : 0;
            else {
                v = +v;
                if (v !== v) v = 0;
            }
            this.f64c(v);
            if (simd) this.splatF64();
            return;
        }
        case 'x':
            return simd ? this.loadColV(H.X) : this.loadCol(H.X);
        case 'y':
            return simd ? this.loadColV(H.Y) : this.loadCol(H.Y);
        case 'direction':
            return simd ? this.loadColV(H.DIR) : this.loadCol(H.DIR);
        case 'size':
            return simd ? this.loadColV(H.SIZE) : this.loadCol(H.SIZE);
        case 'costumeNumber':
            if (simd) {
                this.addrI32(H.COSTUME, L_I);
                this.i32load();
                this.i32c(1);
                this.i32add();
                this.f64convI32s();
                this.splatF64();
                this.get(L_I);
                this.i32c(1);
                this.i32add();
                this.set(L_TMP);
                this.addrI32(H.COSTUME, L_TMP);
                this.i32load();
                this.i32c(1);
                this.i32add();
                this.f64convI32s();
                this.u8(0xfd); this.leb(0x1a); this.u8(1); // f64x2.replace_lane 1
            } else {
                this.addrI32(H.COSTUME, L_I);
                this.i32load();
                this.i32c(1);
                this.i32add();
                this.f64convI32s();
            }
            return;
        case 'unary':
            this.expr(node.value, simd);
            if (simd) this.f64x2nearest();
            else this.f64nearest();
            return;
        case 'mathop':
            if (node.operator === 'sin' || node.operator === 'cos' || node.operator === 'tan') {
                this.expr(node.value, false);
                if (node.operator === 'cos') {
                    this.f64c(90);
                    this.f64add();
                    this.emitSinDeg();
                } else if (node.operator === 'sin') {
                    this.emitSinDeg();
                } else {
                    this.set(L_S2);
                    this.get(L_S2);
                    this.emitSinDeg();
                    this.get(L_S2);
                    this.f64c(90);
                    this.f64add();
                    this.emitSinDeg();
                    this.f64div();
                }
                if (simd) this.splatF64();
                return;
            }
            this.expr(node.value, simd);
            switch (node.operator) {
            case 'abs': if (simd) this.f64x2abs(); else this.f64abs(); break;
            case 'floor': if (simd) this.f64x2floor(); else this.f64floor(); break;
            case 'ceiling': if (simd) this.f64x2ceil(); else this.f64ceil(); break;
            case 'sqrt': if (simd) this.f64x2sqrt(); else this.f64sqrt(); break;
            default: break;
            }
            return;
        case 'touching': {
            const kind = node.object && node.object.value;
            const emitTouchScalar = () => {
                // Hidden rows never touch
                this.loadU8(H.VIS, L_I);
                this.ify(0x7c);
                // L_S1 = radius = size[i] * radiusFactor
                this.loadCol(H.SIZE);
                this.i32c(H.RADIUS_FACTOR);
                this.i32load();
                this.f64load();
                this.f64mul();
                this.set(L_S1);
                if (kind === '_edge_') {
                    this.loadCol(H.X);
                    this.f64abs();
                    this.get(L_S1);
                    this.f64add();
                    this.f64c(STAGE_X);
                    this.f64gt();
                    this.loadCol(H.Y);
                    this.f64abs();
                    this.get(L_S1);
                    this.f64add();
                    this.f64c(STAGE_Y);
                    this.f64gt();
                    this.u8(0x72); // i32.or
                } else if (kind !== '_mouse_') {
                    this.i32c(0);
                    this.set(L_TMP);
                    this.get(L_S1);
                    this.i32c(H.OTHER_MAXR);
                    this.i32load();
                    this.f64load();
                    this.f64add();
                    this.f64c(CELL);
                    this.f64div();
                    this.f64ceil();
                    this.f64c(1);
                    this.f64max();
                    this.i32truncF64s();
                    this.set(L_ITER);
                    this.loadCol(H.X);
                    this.f64c(CELL);
                    this.f64div();
                    this.f64floor();
                    this.i32truncF64s();
                    this.set(L_CX);
                    this.loadCol(H.Y);
                    this.f64c(CELL);
                    this.f64div();
                    this.f64floor();
                    this.i32truncF64s();
                    this.set(L_CY);
                    this.i32c(0);
                    this.get(L_ITER);
                    this.i32sub();
                    this.set(L_DY);
                    this.block();
                    this.loop();
                    this.get(L_DY);
                    this.get(L_ITER);
                    this.i32gts();
                    this.brif(1);
                    this.get(L_TMP);
                    this.brif(1);
                    this.i32c(0);
                    this.get(L_ITER);
                    this.i32sub();
                    this.set(L_DX);
                    this.block();
                    this.loop();
                    this.get(L_DX);
                    this.get(L_ITER);
                    this.i32gts();
                    this.brif(1);
                    this.get(L_TMP);
                    this.brif(1);
                    this.get(L_CX);
                    this.get(L_DX);
                    this.i32add();
                    this.i32c(73856093);
                    this.i32mul();
                    this.get(L_CY);
                    this.get(L_DY);
                    this.i32add();
                    this.i32c(19349663);
                    this.i32mul();
                    this.u8(0x73);
                    this.i32c(HASH_MASK);
                    this.i32and();
                    this.set(L_ADDR);
                    this.addrI32(H.HASH_HEAD, L_ADDR);
                    this.i32load();
                    this.set(L_ANY);
                    this.block();
                    this.loop();
                    this.get(L_ANY);
                    this.i32c(0);
                    this.i32lts();
                    this.brif(1);
                    this.i32c(H.OTHER_IS_SELF);
                    this.i32load();
                    this.get(L_ANY);
                    this.get(L_I);
                    this.u8(0x46);
                    this.i32and();
                    this.i32eqz();
                    this.if0();
                    this.loadCol(H.X);
                    this.addrF64(H.OTHER_X, L_ANY);
                    this.f64load();
                    this.f64sub();
                    this.tee(L_S2);
                    this.get(L_S2);
                    this.f64mul();
                    this.loadCol(H.Y);
                    this.addrF64(H.OTHER_Y, L_ANY);
                    this.f64load();
                    this.f64sub();
                    this.tee(L_S2);
                    this.get(L_S2);
                    this.f64mul();
                    this.f64add();
                    this.get(L_S1);
                    this.addrF64(H.OTHER_R, L_ANY);
                    this.f64load();
                    this.f64add();
                    this.tee(L_S2);
                    this.get(L_S2);
                    this.f64mul();
                    this.f64le();
                    this.if0();
                    this.i32c(1);
                    this.set(L_TMP);
                    this.br(3);
                    this.end();
                    this.end();
                    this.addrI32(H.HASH_NEXT, L_ANY);
                    this.i32load();
                    this.set(L_ANY);
                    this.br(0);
                    this.end();
                    this.end();
                    this.get(L_DX);
                    this.i32c(1);
                    this.i32add();
                    this.set(L_DX);
                    this.br(0);
                    this.end();
                    this.end();
                    this.get(L_DY);
                    this.i32c(1);
                    this.i32add();
                    this.set(L_DY);
                    this.br(0);
                    this.end();
                    this.end();
                    this.get(L_TMP);
                } else {
                    // _mouse_: dx*dx + dy*dy <= r*r
                    this.loadCol(H.X);
                    this.i32c(H.MOUSE_X);
                    this.i32load();
                    this.f64load();
                    this.f64sub();
                    this.tee(L_S2);
                    this.get(L_S2);
                    this.f64mul();
                    this.loadCol(H.Y);
                    this.i32c(H.MOUSE_Y);
                    this.i32load();
                    this.f64load();
                    this.f64sub();
                    this.tee(L_S2);
                    this.get(L_S2);
                    this.f64mul();
                    this.f64add();
                    this.get(L_S1);
                    this.get(L_S1);
                    this.f64mul();
                    this.f64le();
                }
                this.ify(0x7c);
                this.f64c(1);
                this.else0();
                this.f64c(0);
                this.end();
                this.else0();
                this.f64c(0);
                this.end();
            };
            emitTouchScalar();
            if (simd) this.splatF64();
            return;
        }
        case 'random': {
            const emitOneRng = idxLocal => {
                this.addrI32(H.RNG, idxLocal);
                this.tee(L_ADDR);
                this.i32load();
                this.tee(L_TMP);
                this.i32eqz();
                this.if0();
                this.get(idxLocal);
                this.i32c(1);
                this.i32add();
                this.i32c(0x9e3779b9 | 0);
                this.i32mul();
                this.set(L_TMP);
                this.end();
                this.get(L_TMP);
                this.i32c(1664525);
                this.i32mul();
                this.i32c(1013904223);
                this.i32add();
                this.set(L_TMP);
                this.get(L_ADDR);
                this.get(L_TMP);
                this.i32store();
                this.get(L_TMP);
                this.f64convI32u();
                this.f64c(4294967296);
                this.f64div();
            };
            if (simd) {
                this.expr(node.from, false);
                this.set(L_F);
                this.expr(node.to, false);
                this.set(L_F2);
                emitOneRng(L_I);
                this.get(L_F2);
                this.get(L_F);
                this.f64sub();
                this.f64mul();
                this.get(L_F);
                this.f64add();
                this.splatF64();
            } else {
                this.expr(node.from, false);
                this.set(L_F);
                this.expr(node.to, false);
                this.set(L_F2);
                emitOneRng(L_I);
                this.get(L_F2);
                this.get(L_F);
                this.f64sub();
                this.f64mul();
                this.get(L_F);
                this.f64add();
            }
            return;
        }
        case 'var': {
            const off = varPtr(this.nMasks, this.varIndex[node.varId] || 0);
            return simd ? this.loadColV(off) : this.loadCol(off);
        }
        case 'binary':
            return this.binary(node, simd);
        case 'compare':
            return this.compare(node, simd);
        case 'logic':
            return this.logic(node, simd);
        case 'not':
            if (simd) {
                this.expr(node.value, true);
                this.truthyV();
                this.vnot();
                this.set(L_V);
                this.bitsTo01();
            } else {
                this.expr(node.value, false);
                this.truthyF();
                this.i32eqz();
                this.ify(0x7c);
                this.f64c(1);
                this.else0();
                this.f64c(0);
                this.end();
            }
            return;
        default:
            if (simd) {
                this.f64c(0);
                this.splatF64();
            } else this.f64c(0);
        }
    }

    loadCol (ptrOff) {
        this.addrF64(ptrOff, L_I);
        this.f64load();
        this.nan0();
    }

    loadColV (ptrOff) {
        this.addrF64(ptrOff, L_I);
        this.v128load();
        this.nan0v();
    }

    binary (node, simd) {
        this.expr(node.left, simd);
        this.expr(node.right, simd);
        if (node.op === 'mod') {
            if (simd) {
                this.set(L_B);
                this.tee(L_A);
                this.get(L_B);
                this.f64x2div();
                this.f64x2trunc();
                this.get(L_B);
                this.f64x2mul();
                this.set(L_V);
                this.get(L_A);
                this.get(L_V);
                this.f64x2sub();
            } else {
                this.set(L_F2);
                this.tee(L_F);
                this.get(L_F2);
                this.f64div();
                this.f64trunc();
                this.get(L_F2);
                this.f64mul();
                this.set(L_F2);
                this.get(L_F);
                this.get(L_F2);
                this.f64sub();
            }
            return;
        }
        if (simd) {
            if (node.op === '+') this.f64x2add();
            else if (node.op === '-') this.f64x2sub();
            else if (node.op === '*') this.f64x2mul();
            else this.f64x2div();
        } else if (node.op === '+') this.f64add();
        else if (node.op === '-') this.f64sub();
        else if (node.op === '*') this.f64mul();
        else this.f64div();
    }

    compare (node, simd) {
        this.expr(node.left, simd);
        this.expr(node.right, simd);
        if (simd) {
            if (node.op === '<') this.f64x2lt();
            else if (node.op === '>') this.f64x2gt();
            else this.f64x2eq();
            this.set(L_V);
            this.bitsTo01();
        } else {
            if (node.op === '<') this.f64lt();
            else if (node.op === '>') this.f64gt();
            else this.f64eq();
            this.ify(0x7c);
            this.f64c(1);
            this.else0();
            this.f64c(0);
            this.end();
        }
    }

    logic (node, simd) {
        if (simd) {
            this.expr(node.left, true);
            this.truthyV();
            this.set(L_A);
            this.expr(node.right, true);
            this.truthyV();
            if (node.op === '&&') {
                this.get(L_A);
                this.vand();
            } else {
                this.get(L_A);
                this.vor();
            }
            this.set(L_V);
            this.bitsTo01();
        } else {
            this.expr(node.left, false);
            this.truthyF();
            this.set(L_TMP);
            this.expr(node.right, false);
            this.truthyF();
            this.get(L_TMP);
            if (node.op === '&&') this.i32and();
            else this.u8(0x72);
            this.ify(0x7c);
            this.f64c(1);
            this.else0();
            this.f64c(0);
            this.end();
        }
    }

    storePc (pc) {
        this.i32c(pc);
        this.set(L_PC);
        this.yieldPc();
    }

    emitOps (ops, maskSlot) {
        if (!ops) return;
        for (let i = 0; i < ops.length; i++) this.emitOp(ops[i], maskSlot);
    }

    emitOp (op, maskSlot) {
        const m = maskPtr(maskSlot);
        switch (op.kind) {
        case 'foreverStart':
            return;
        case 'foreverEnd':
            this.storePc(op.start | 0);
            return;
        case 'seq':
            this.emitOps(op.body || [], maskSlot);
            return;
        case 'wait':
            this.emitWait(op, m);
            return;
        case 'if':
            this.emitIf(op, maskSlot);
            return;
        case 'repeat':
        case 'while':
        case 'repeatUntil':
            this.emitLoop(op, maskSlot);
            return;
        case 'changeX':
            return this.laneStore(m, true, H.X, (simd, ptr) => {
                this.loadColMaybe(ptr, simd);
                this.expr(op.value, simd);
                if (simd) this.f64x2add();
                else this.f64add();
                if (simd) this.clampXv();
                else this.clampX();
            });
        case 'changeY':
            return this.laneStore(m, true, H.Y, (simd, ptr) => {
                this.loadColMaybe(ptr, simd);
                this.expr(op.value, simd);
                if (simd) this.f64x2add();
                else this.f64add();
                if (simd) this.clampYv();
                else this.clampY();
            });
        case 'setX':
            return this.laneStore(m, true, H.X, simd => {
                this.expr(op.value, simd);
                if (simd) this.clampXv();
                else this.clampX();
            });
        case 'setY':
            return this.laneStore(m, true, H.Y, simd => {
                this.expr(op.value, simd);
                if (simd) this.clampYv();
                else this.clampY();
            });
        case 'gotoXY':
            this.laneStore(m, true, H.X, simd => {
                this.expr(op.x, simd);
                if (simd) this.clampXv();
                else this.clampX();
            });
            this.laneStore(m, true, H.Y, simd => {
                this.expr(op.y, simd);
                if (simd) this.clampYv();
                else this.clampY();
            });
            return;
        case 'pointInDirection':
        case 'turnRight':
        case 'turnLeft': {
            const isTurn = op.kind !== 'pointInDirection';
            const sign = op.kind === 'turnLeft' ? -1 : 1;
            const e = isTurn ? op.degrees : op.direction;
            this.laneStore(m, true, H.DIR, (simd, ptr) => {
                if (isTurn) {
                    this.loadColMaybe(ptr, simd);
                    this.expr(e, simd);
                    if (sign < 0) {
                        if (simd) this.f64x2sub(); else this.f64sub();
                    } else {
                        if (simd) this.f64x2add(); else this.f64add();
                    }
                } else {
                    this.expr(e, simd);
                }
            });
            return;
        }
        case 'show':
        case 'hide': {
            const val = op.kind === 'show' ? 1 : 0;
            this.i32c(0);
            this.set(L_I);
            this.block();
            this.loop();
            this.get(L_I);
            this.get(P_N);
            this.i32ges();
            this.brif(1);
            this.emitOk(L_I, m, true);
            this.if0();
            this.i32c(val);
            this.set(L_TMP);
            this.storeU8(H.VIS, L_I);
            this.end();
            this.get(L_I);
            this.i32c(1);
            this.i32add();
            this.set(L_I);
            this.br(0);
            this.end();
            this.end();
            return;
        }
        case 'setSize':
        case 'changeSize':
            this.laneStore(m, true, H.SIZE, (simd, ptr) => {
                if (op.kind === 'changeSize') {
                    this.loadColMaybe(ptr, simd);
                    this.expr(op.delta, simd);
                    if (simd) this.f64x2add(); else this.f64add();
                } else {
                    this.expr(op.size, simd);
                }
                this.f64c(5);
                if (simd) { this.splatF64(); this.f64x2max(); }
                else this.f64max();
            });
            return;
        case 'setEffect':
        case 'changeEffect': {
            const off = H.EFF + ((op.effectIndex | 0) << 2);
            this.laneStore(m, true, off, (simd, ptr) => {
                if (op.kind === 'changeEffect') {
                    this.loadColMaybe(ptr, simd);
                    this.expr(op.value, simd);
                    if (simd) this.f64x2add(); else this.f64add();
                } else {
                    this.expr(op.value, simd);
                }
            });
            return;
        }
        case 'clearEffects':
            for (let e = 0; e < 7; e++) {
                this.laneStore(m, true, H.EFF + (e << 2), simd => {
                    this.f64c(0);
                    if (simd) this.splatF64();
                });
            }
            return;
        case 'moveSteps':
            this.i32c(0);
            this.set(L_I);
            this.block();
            this.loop();
            this.get(L_I);
            this.get(P_N);
            this.i32ges();
            this.brif(1);
            this.emitOk(L_I, m, true);
            this.if0();
            this.expr(op.steps, false);
            this.set(L_S2);
            // x += steps * sin(dir)
            this.addrF64(H.X, L_I);
            this.addrF64(H.X, L_I);
            this.f64load();
            this.get(L_S2);
            this.loadCol(H.DIR);
            this.emitSinDeg();
            this.f64mul();
            this.f64add();
            this.clampX();
            this.f64store();
            // y += steps * cos(dir)
            this.addrF64(H.Y, L_I);
            this.addrF64(H.Y, L_I);
            this.f64load();
            this.get(L_S2);
            this.loadCol(H.DIR);
            this.f64c(90);
            this.f64add();
            this.emitSinDeg();
            this.f64mul();
            this.f64add();
            this.clampY();
            this.f64store();
            this.end();
            this.get(L_I);
            this.i32c(1);
            this.i32add();
            this.set(L_I);
            this.br(0);
            this.end();
            this.end();
            return;
        case 'ifOnEdgeBounce':
            // Simple edge reflection on x/y bounds with radius = size * radiusFactor
            this.i32c(0);
            this.set(L_I);
            this.block();
            this.loop();
            this.get(L_I);
            this.get(P_N);
            this.i32ges();
            this.brif(1);
            this.emitOk(L_I, m, true);
            this.if0();
            // L_S1 = radius = size[i] * radiusFactor
            this.loadCol(H.SIZE);
            this.i32c(H.RADIUS_FACTOR);
            this.i32load();
            this.f64load();
            this.f64mul();
            this.set(L_S1);
            // X edge check
            this.loadCol(H.X);
            this.get(L_S1);
            this.f64sub();
            this.f64c(-STAGE_X);
            this.f64lt();
            this.if0();
            this.addrF64(H.X, L_I);
            this.f64c(-STAGE_X);
            this.get(L_S1);
            this.f64add();
            this.f64store();
            this.addrF64(H.DIR, L_I);
            this.loadCol(H.DIR);
            this.f64c(-1);
            this.f64mul();
            this.f64store();
            this.else0();
            this.loadCol(H.X);
            this.get(L_S1);
            this.f64add();
            this.f64c(STAGE_X);
            this.f64gt();
            this.if0();
            this.addrF64(H.X, L_I);
            this.f64c(STAGE_X);
            this.get(L_S1);
            this.f64sub();
            this.f64store();
            this.addrF64(H.DIR, L_I);
            this.loadCol(H.DIR);
            this.f64c(-1);
            this.f64mul();
            this.f64store();
            this.end();
            this.end();
            // Y edge check
            this.loadCol(H.Y);
            this.get(L_S1);
            this.f64sub();
            this.f64c(-STAGE_Y);
            this.f64lt();
            this.if0();
            this.addrF64(H.Y, L_I);
            this.f64c(-STAGE_Y);
            this.get(L_S1);
            this.f64add();
            this.f64store();
            this.addrF64(H.DIR, L_I);
            this.f64c(180);
            this.loadCol(H.DIR);
            this.f64sub();
            this.f64store();
            this.else0();
            this.loadCol(H.Y);
            this.get(L_S1);
            this.f64add();
            this.f64c(STAGE_Y);
            this.f64gt();
            this.if0();
            this.addrF64(H.Y, L_I);
            this.f64c(STAGE_Y);
            this.get(L_S1);
            this.f64sub();
            this.f64store();
            this.addrF64(H.DIR, L_I);
            this.f64c(180);
            this.loadCol(H.DIR);
            this.f64sub();
            this.f64store();
            this.end();
            this.end();
            this.end();
            this.get(L_I);
            this.i32c(1);
            this.i32add();
            this.set(L_I);
            this.br(0);
            this.end();
            this.end();
            return;
        case 'glide':
            this.i32c(0);
            this.set(L_STILL);
            this.i32c(0);
            this.set(L_I);
            this.block();
            this.loop();
            this.get(L_I);
            this.get(P_N);
            this.i32ges();
            this.brif(1);
            this.emitOk(L_I, m, true);
            this.if0();
            this.loadU8(H.GLIDE_ACTIVE, L_I);
            this.i32eqz();
            this.if0();
            // Init glide state
            this.expr(op.duration, false);
            this.set(L_S1);
            this.get(L_S1);
            this.f64c(0);
            this.f64gt();
            this.if0();
            this.i32c(1);
            this.set(L_TMP);
            this.storeU8(H.GLIDE_ACTIVE, L_I);
            this.addrF64(H.GLIDE_DUR, L_I);
            this.get(L_S1);
            this.f64store();
            this.addrF64(H.WAIT, L_I);
            this.get(L_S1);
            this.f64store();
            this.addrF64(H.GLIDE_SX, L_I);
            this.loadCol(H.X);
            this.f64store();
            this.addrF64(H.GLIDE_SY, L_I);
            this.loadCol(H.Y);
            this.f64store();
            this.addrF64(H.GLIDE_TX, L_I);
            this.expr(op.x, false);
            this.clampX();
            this.f64store();
            this.addrF64(H.GLIDE_TY, L_I);
            this.expr(op.y, false);
            this.clampY();
            this.f64store();
            this.else0();
            this.addrF64(H.X, L_I);
            this.expr(op.x, false);
            this.clampX();
            this.f64store();
            this.addrF64(H.Y, L_I);
            this.expr(op.y, false);
            this.clampY();
            this.f64store();
            this.end();
            this.end();
            // Step active glide
            this.loadU8(H.GLIDE_ACTIVE, L_I);
            this.if0();
            this.loadCol(H.WAIT);
            this.get(P_DT);
            this.f64sub();
            this.tee(L_S1); // rem
            this.f64c(0);
            this.f64le();
            this.if0();
            this.addrF64(H.X, L_I);
            this.loadCol(H.GLIDE_TX);
            this.f64store();
            this.addrF64(H.Y, L_I);
            this.loadCol(H.GLIDE_TY);
            this.f64store();
            this.addrF64(H.WAIT, L_I);
            this.f64c(0);
            this.f64store();
            this.i32c(0);
            this.set(L_TMP);
            this.storeU8(H.GLIDE_ACTIVE, L_I);
            this.else0();
            this.addrF64(H.WAIT, L_I);
            this.get(L_S1);
            this.f64store();
            // t = 1 - rem / dur
            this.f64c(1);
            this.get(L_S1);
            this.loadCol(H.GLIDE_DUR);
            this.f64div();
            this.f64sub();
            this.set(L_S2);
            // x = sx + (tx - sx) * t
            this.addrF64(H.X, L_I);
            this.loadCol(H.GLIDE_SX);
            this.loadCol(H.GLIDE_TX);
            this.loadCol(H.GLIDE_SX);
            this.f64sub();
            this.get(L_S2);
            this.f64mul();
            this.f64add();
            this.f64store();
            // y = sy + (ty - sy) * t
            this.addrF64(H.Y, L_I);
            this.loadCol(H.GLIDE_SY);
            this.loadCol(H.GLIDE_TY);
            this.loadCol(H.GLIDE_SY);
            this.f64sub();
            this.get(L_S2);
            this.f64mul();
            this.f64add();
            this.f64store();
            this.i32c(1);
            this.set(L_STILL);
            this.end();
            this.end();
            this.end();
            this.get(L_I);
            this.i32c(1);
            this.i32add();
            this.set(L_I);
            this.br(0);
            this.end();
            this.end();
            this.get(L_STILL);
            this.if0();
            this.i32c(1);
            this.set(L_YIELDED);
            this.end();
            return;
        case 'setRotationStyle': {
            const rs = op.style === 'left-right' ? 1 : (op.style === "don't rotate" ? 2 : 0);
            this.i32c(0);
            this.set(L_I);
            this.block();
            this.loop();
            this.get(L_I);
            this.get(P_N);
            this.i32ges();
            this.brif(1);
            this.emitOk(L_I, m, true);
            this.if0();
            this.i32c(rs);
            this.set(L_TMP);
            this.storeU8(H.ROT, L_I);
            this.end();
            this.get(L_I);
            this.i32c(1);
            this.i32add();
            this.set(L_I);
            this.br(0);
            this.end();
            this.end();
            return;
        }
        case 'nextCostume':
            this.i32c(0);
            this.set(L_I);
            this.block();
            this.loop();
            this.get(L_I);
            this.get(P_N);
            this.i32ges();
            this.brif(1);
            this.emitOk(L_I, m, true);
            this.if0();
            this.addrI32(H.COSTUME, L_I);
            this.tee(L_ADDR);
            this.i32load();
            this.i32c(1);
            this.i32add();
            this.i32c(H.COSTUME_COUNT);
            this.i32load();
            this.i32remu();
            this.set(L_TMP);
            this.get(L_ADDR);
            this.get(L_TMP);
            this.i32store();
            this.end();
            this.get(L_I);
            this.i32c(1);
            this.i32add();
            this.set(L_I);
            this.br(0);
            this.end();
            this.end();
            return;
        case 'switchCostume':
            this.i32c(0);
            this.set(L_I);
            this.block();
            this.loop();
            this.get(L_I);
            this.get(P_N);
            this.i32ges();
            this.brif(1);
            this.emitOk(L_I, m, true);
            this.if0();
            this.addrI32(H.COSTUME, L_I);
            if (op.costumeIndex != null) {
                this.i32c(op.costumeIndex | 0);
            } else {
                this.expr(op.costume, false);
                this.f64c(1);
                this.f64sub();
                this.i32truncF64s();
            }
            this.i32c(H.COSTUME_COUNT);
            this.i32load();
            this.i32remu();
            this.i32store();
            this.end();
            this.get(L_I);
            this.i32c(1);
            this.i32add();
            this.set(L_I);
            this.br(0);
            this.end();
            this.end();
            return;
        case 'deleteClone':
            this.i32c(1);
            this.set(L_I);
            this.block();
            this.loop();
            this.get(L_I);
            this.get(P_N);
            this.i32ges();
            this.brif(1);
            this.emitOk(L_I, m, true);
            this.if0();
            this.i32c(0);
            this.set(L_TMP);
            this.storeU8(H.ALIVE, L_I);
            this.end();
            this.get(L_I);
            this.i32c(1);
            this.i32add();
            this.set(L_I);
            this.br(0);
            this.end();
            this.end();
            return;
        case 'createClone':
            this.i32c(0);
            this.set(L_I);
            this.block();
            this.loop();
            this.get(L_I);
            this.get(P_N);
            this.i32ges();
            this.brif(1);
            this.emitOk(L_I, m, true);
            this.if0();
            this.i32c(H.SPAWN_COUNT);
            this.i32load();
            this.tee(L_TMP);
            this.i32c(H.SPAWN_CAP);
            this.i32load();
            this.i32lts();
            this.if0();
            this.i32c(H.SPAWN_RING);
            this.i32load();
            this.get(L_TMP);
            this.i32c(2);
            this.i32shl();
            this.i32add();
            this.get(L_I);
            this.i32store();
            this.i32c(H.SPAWN_COUNT);
            this.get(L_TMP);
            this.i32c(1);
            this.i32add();
            this.i32store();
            this.end();
            this.end();
            this.get(L_I);
            this.i32c(1);
            this.i32add();
            this.set(L_I);
            this.br(0);
            this.end();
            this.end();
            return;
        case 'stop':
            this.i32c(0);
            this.set(L_I);
            this.block();
            this.loop();
            this.get(L_I);
            this.get(P_N);
            this.i32ges();
            this.brif(1);
            this.loadU8(m, L_I);
            this.if0();
            this.i32c(0);
            this.set(L_TMP);
            this.storeU8(H.HAT, L_I);
            this.storeU8(m, L_I);
            this.end();
            this.get(L_I);
            this.i32c(1);
            this.i32add();
            this.set(L_I);
            this.br(0);
            this.end();
            this.end();
            return;
        case 'setVar':
        case 'changeVar': {
            const off = varPtr(this.nMasks, this.varIndex[op.varId] || 0);
            this.laneStore(m, true, off, (simd, ptr) => {
                if (op.kind === 'changeVar') {
                    this.loadColMaybe(ptr, simd);
                    this.expr(op.value, simd);
                    if (simd) this.f64x2add();
                    else this.f64add();
                } else this.expr(op.value, simd);
            });
            return;
        }
        default:
        }
    }

    loadColMaybe (ptr, simd) {
        if (simd) this.loadColV(ptr);
        else this.loadCol(ptr);
    }

    laneStore (maskOff, checkFlags, ptr, emitVal) {
        this.forPairs(() => {
            this.okPair(maskOff, checkFlags);
            emitVal(true, ptr);
            this.maskedStoreF64x2(ptr);
        }, () => {
            this.emitOk(L_I, maskOff, checkFlags);
            this.if0();
            emitVal(false, ptr);
            this.maskedStoreF64(ptr);
            this.end();
        });
    }

    emitWait (op, maskOff) {
        this.i32c(0);
        this.set(L_STILL);
        this.forPairs(() => {
            this.okPair(maskOff, false);
            this.loadColV(H.WAIT);
            this.tee(L_A);
            this.f64c(0);
            this.splatF64();
            this.f64x2le();
            this.set(L_B);
            this.expr(op.duration, true);
            this.nan0v();
            this.get(L_A);
            this.get(L_B);
            this.bitselect();
            this.get(P_DT);
            this.splatF64();
            this.f64x2sub();
            this.tee(L_A);
            this.f64c(1e-12);
            this.splatF64();
            this.f64x2gt();
            this.set(L_B);
            this.get(L_A);
            this.f64c(0);
            this.splatF64();
            this.get(L_B);
            this.bitselect();
            this.maskedStoreF64x2(H.WAIT);
            this.get(L_B);
            this.get(L_M);
            this.vand();
            this.anyTrue();
            this.get(L_STILL);
            this.u8(0x72);
            this.set(L_STILL);
        }, () => {
            this.emitOk(L_I, maskOff, false);
            this.if0();
            this.loadCol(H.WAIT);
            this.tee(L_F);
            this.f64c(0);
            this.f64le();
            this.if0();
            this.expr(op.duration, false);
            this.nan0();
            this.set(L_F);
            this.end();
            this.get(L_F);
            this.get(P_DT);
            this.f64sub();
            this.tee(L_F);
            this.f64c(1e-12);
            this.f64gt();
            this.ify(0x7c);
            this.i32c(1);
            this.set(L_STILL);
            this.get(L_F);
            this.else0();
            this.f64c(0);
            this.end();
            this.set(L_F);
            this.addrF64(H.WAIT, L_I);
            this.get(L_F);
            this.f64store();
            this.end();
        });
        this.get(L_STILL);
        this.if0();
        this.storePc(this.topPc);
        this.end();
    }

    emitLoop (op, maskSlot) {
        const bodySlot = this.nextMask++;
        const bm = maskPtr(bodySlot);
        const pm = maskPtr(maskSlot);
        const isRepeat = op.kind === 'repeat';
        const isUntil = op.kind === 'repeatUntil';

        if (isRepeat) {
            this.i32c(0);
            this.set(L_I);
            this.block();
            this.loop();
            this.get(L_I);
            this.get(P_N);
            this.i32ges();
            this.brif(1);
            this.addrI32(H.PCBOUND, L_I);
            this.loadU8(pm, L_I);
            this.ify(0x7f);
            this.expr(op.times, false);
            this.f64nearest();
            this.f64c(0);
            this.f64max();
            this.i32truncF64s();
            this.else0();
            this.i32c(0);
            this.end();
            this.i32store();
            this.get(L_I);
            this.i32c(1);
            this.i32add();
            this.set(L_I);
            this.br(0);
            this.end();
            this.end();
        }

        this.i32c(0);
        this.set(L_ITER);
        this.block();
        this.loop();
        this.get(L_ITER);
        this.i32c(TURBO_KERNEL_ITERS);
        this.i32ges();
        this.brif(1);

        // Build body mask and track L_ANY
        this.i32c(0);
        this.set(L_ANY);
        this.i32c(0);
        this.set(L_I);
        this.block();
        this.loop();
        this.get(L_I);
        this.get(P_N);
        this.i32ges();
        this.brif(1);
        this.i32c(0);
        this.set(L_TMP);
        this.loadU8(pm, L_I);
        this.if0();
        if (isRepeat) {
            this.addrI32(H.PCBOUND, L_I);
            this.i32load();
            this.i32c(0);
            this.i32gts();
            this.if0();
            this.addrI32(H.PCBOUND, L_I);
            this.addrI32(H.PCBOUND, L_I);
            this.i32load();
            this.i32c(1);
            this.i32sub();
            this.i32store();
            this.i32c(1);
            this.set(L_TMP);
            this.i32c(1);
            this.set(L_ANY);
            this.end();
        } else {
            this.expr(op.condition, false);
            this.truthyF();
            if (isUntil) this.i32eqz();
            this.if0();
            this.i32c(1);
            this.set(L_TMP);
            this.i32c(1);
            this.set(L_ANY);
            this.end();
        }
        this.end();
        this.storeU8(bm, L_I);
        this.get(L_I);
        this.i32c(1);
        this.i32add();
        this.set(L_I);
        this.br(0);
        this.end();
        this.end();

        this.get(L_ANY);
        this.i32eqz();
        this.brif(1);

        this.emitOps(op.body || [], bodySlot);
        this.get(L_ITER);
        this.i32c(1);
        this.i32add();
        this.set(L_ITER);
        this.br(0);
        this.end();
        this.end();
    }

    emitSinDeg () {
        // Input: degrees (f64) on stack. Output: sin(deg) (f64).
        // Wrap to [-180, 180] via d - 360 * nearest(d / 360)
        this.tee(L_S1);
        this.f64c(360);
        this.f64div();
        this.f64nearest();
        this.f64c(360);
        this.f64mul();
        this.set(L_F);
        this.get(L_S1);
        this.get(L_F);
        this.f64sub();
        // Convert to radians x in [-pi, pi]
        this.f64c(Math.PI / 180);
        this.f64mul();
        this.set(L_S1);
        // Fold into [-pi/2, pi/2]
        this.get(L_S1);
        this.f64c(Math.PI / 2);
        this.f64gt();
        this.if0();
        this.f64c(Math.PI);
        this.get(L_S1);
        this.f64sub();
        this.set(L_S1);
        this.else0();
        this.get(L_S1);
        this.f64c(-Math.PI / 2);
        this.f64lt();
        this.if0();
        this.f64c(-Math.PI);
        this.get(L_S1);
        this.f64sub();
        this.set(L_S1);
        this.end();
        this.end();
        // Horner 7th-order Taylor: x * (1 - x^2 * (1/6 - x^2 * (1/120 - x^2 / 5040)))
        this.get(L_S1);
        this.get(L_S1);
        this.f64mul();
        this.set(L_F); // x^2
        this.f64c(1 / 5040);
        this.get(L_F);
        this.f64c(1 / 362880);
        this.f64mul();
        this.f64sub(); // (1/5040 - x^2/362880)
        this.get(L_F);
        this.f64mul();
        this.set(L_F2);
        this.f64c(1 / 120);
        this.get(L_F2);
        this.f64sub(); // (1/120 - ...)
        this.get(L_F);
        this.f64mul(); // x^2 * (...)
        this.set(L_F2);
        this.f64c(1 / 6);
        this.get(L_F2);
        this.f64sub(); // (1/6 - ...)
        this.get(L_F);
        this.f64mul(); // x^2 * (...)
        this.set(L_F2);
        this.f64c(1);
        this.get(L_F2);
        this.f64sub(); // (1 - ...)
        this.get(L_S1);
        this.f64mul();
    }

    emitIf (op, maskSlot) {
        const thenSlot = this.nextMask++;
        const elseSlot = this.nextMask++;
        const tm = maskPtr(thenSlot);
        const em = maskPtr(elseSlot);
        const pm = maskPtr(maskSlot);
        this.i32c(0);
        this.set(L_I);
        this.block();
        this.loop();
        this.get(L_I);
        this.get(P_N);
        this.i32ges();
        this.brif(1);
        this.i32c(0);
        this.set(L_TMP);
        this.storeU8(tm, L_I);
        this.storeU8(em, L_I);
        this.loadU8(pm, L_I);
        this.if0();
        this.expr(op.condition, false);
        this.truthyF();
        this.if0();
        this.i32c(1);
        this.set(L_TMP);
        this.storeU8(tm, L_I);
        this.else0();
        this.i32c(1);
        this.set(L_TMP);
        this.storeU8(em, L_I);
        this.end();
        this.end();
        this.get(L_I);
        this.i32c(1);
        this.i32add();
        this.set(L_I);
        this.br(0);
        this.end();
        this.end();
        this.emitOps(op.then || [], thenSlot);
        if (op.else && op.else.length) this.emitOps(op.else, elseSlot);
    }

    clearHat () {
        this.i32c(0);
        this.set(L_I);
        this.block();
        this.loop();
        this.get(L_I);
        this.get(P_N);
        this.i32ges();
        this.brif(1);
        this.i32c(0);
        this.set(L_TMP);
        this.storeU8(H.HAT, L_I);
        this.get(L_I);
        this.i32c(1);
        this.i32add();
        this.set(L_I);
        this.br(0);
        this.end();
        this.end();
        this.i32c(0);
        this.i32c(0);
        this.i32store();
    }

    dispatcher () {
        const ops = this.ops;
        const n = ops.length;
        this.i32c(0);
        this.i32load();
        this.tee(L_PC);
        this.i32c(0);
        this.i32lts();
        this.get(L_PC);
        this.i32c(n);
        this.i32ges();
        this.u8(0x72);
        this.if0();
        this.i32c(0);
        this.set(L_PC);
        this.end();

        this.i32c(0);
        this.set(L_YIELDED);
        this.block();
        for (let i = n; i >= 0; i--) this.block();
        this.get(L_PC);
        this.u8(0x0e);
        this.leb(n);
        for (let i = 0; i < n; i++) this.leb(i);
        this.leb(n);
        for (let i = 0; i < n; i++) {
            this.end();
            this.topPc = i;
            this.emitOp(ops[i], 0);
        }
        this.end();
        this.get(L_YIELDED);
        this.i32eqz();
        this.if0();
        this.clearHat();
        this.end();
        this.end();
    }

    body () {
        this.get(P_N);
        this.i32c(1);
        this.i32lts();
        this.if0();
        this.ret();
        this.end();
        this.copyHatToMask0();
        this.dispatcher();
        this.u8(0x0b);
    }
}

const compileBytes = (ops, varIds, nMasks) => {
    const g = new Gen(ops, varIds, nMasks);
    const locals = new W();
    locals.leb(6);
    locals.leb(8);
    locals.u8(0x7f);
    locals.leb(2);
    locals.u8(0x7c);
    locals.leb(4);
    locals.u8(0x7b);
    locals.leb(2);
    locals.u8(0x7f);
    locals.leb(2);
    locals.u8(0x7c);
    locals.leb(4);
    locals.u8(0x7f);
    g.body();
    const func = new W();
    func.raw(locals.buf);
    func.raw(g.buf);
    const w = new W();
    w.raw([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
    w.section(1, b => {
        b.leb(2);
        b.u8(0x60);
        b.leb(1);
        b.u8(0x7f);
        b.leb(0);
        b.u8(0x60);
        b.leb(3);
        b.u8(0x7f);
        b.u8(0x7f);
        b.u8(0x7c);
        b.leb(0);
    });
    w.section(2, b => {
        b.leb(1);
        b.leb(3);
        b.raw([0x65, 0x6e, 0x76]);
        b.leb(5);
        b.raw([0x61, 0x62, 0x6f, 0x72, 0x74]);
        b.u8(0x00);
        b.leb(0);
    });
    w.section(3, b => {
        b.leb(1);
        b.leb(1);
    });
    w.section(5, b => {
        b.leb(1);
        b.u8(0x00);
        b.leb(1);
    });
    w.section(7, b => {
        b.leb(2);
        b.leb(6);
        b.raw([0x6d, 0x65, 0x6d, 0x6f, 0x72, 0x79]);
        b.u8(0x02);
        b.leb(0);
        b.leb(4);
        b.raw([0x74, 0x69, 0x63, 0x6b]);
        b.u8(0x00);
        b.leb(1);
    });
    w.section(10, b => {
        b.leb(1);
        b.leb(func.buf.length);
        b.raw(func.buf);
    });
    return new Uint8Array(w.buf);
};

const ensurePages = (memory, bytes) => {
    const need = Math.ceil(bytes / PAGE) || 1;
    const have = memory.buffer.byteLength / PAGE;
    if (need > have) memory.grow(need - have);
};

const copyF64 = (dst, dstOff, src, n) => {
    new Float64Array(dst, dstOff, n).set(src.subarray(0, n));
};

const copyU8 = (dst, dstOff, src, n) => {
    new Uint8Array(dst, dstOff, n).set(src.subarray(0, n));
};

const copyU32 = (dst, dstOff, src, n) => {
    new Uint32Array(dst, dstOff, n).set(src.subarray(0, n));
};

const findTouchingTarget = ops => {
    let found = null;
    const walkE = node => {
        if (!node || found) return;
        if (node.kind === 'touching' && node.object && node.object.kind === 'const') {
            const v = node.object.value;
            if (v && v !== '_edge_' && v !== '_mouse_') found = String(v);
        }
        if (node.left) walkE(node.left);
        if (node.right) walkE(node.right);
        if (node.value && typeof node.value === 'object' && node.value.kind) walkE(node.value);
    };
    const walk = list => {
        if (!list || found) return;
        for (let i = 0; i < list.length; i++) {
            const op = list[i];
            walkE(op.condition);
            walkE(op.value);
            walk(op.body);
            walk(op.then);
            walk(op.else);
        }
    };
    walk(ops);
    return found;
};

const syncCircleHash = (buf, i32, descIdx, layout, shift, selfStore, targetName, runtime) => {
    i32[descIdx + (H.HASH_HEAD >> 2)] = layout.hashHead + shift;
    i32[descIdx + (H.HASH_NEXT >> 2)] = layout.hashNext + shift;
    i32[descIdx + (H.OTHER_X >> 2)] = layout.otherX + shift;
    i32[descIdx + (H.OTHER_Y >> 2)] = layout.otherY + shift;
    i32[descIdx + (H.OTHER_R >> 2)] = layout.otherR + shift;
    i32[descIdx + (H.OTHER_MAXR >> 2)] = layout.otherMaxR + shift;
    const head = new Int32Array(buf, layout.hashHead + shift, HASH_SLOTS);
    head.fill(-1);
    if (!targetName) {
        i32[descIdx + (H.OTHER_COUNT >> 2)] = 0;
        i32[descIdx + (H.OTHER_IS_SELF >> 2)] = 0;
        new Float64Array(buf, layout.otherMaxR + shift, 1)[0] = 0;
        return;
    }
    const other = collide.resolveStore(runtime, targetName, selfStore);
    if (!other) {
        i32[descIdx + (H.OTHER_COUNT >> 2)] = 0;
        i32[descIdx + (H.OTHER_IS_SELF >> 2)] = 0;
        new Float64Array(buf, layout.otherMaxR + shift, 1)[0] = 0;
        return;
    }
    const maxN = Math.min(other.liveCount, selfStore.capacity);
    const ox = new Float64Array(buf, layout.otherX + shift, maxN);
    const oy = new Float64Array(buf, layout.otherY + shift, maxN);
    const or = new Float64Array(buf, layout.otherR + shift, maxN);
    const next = new Int32Array(buf, layout.hashNext + shift, maxN);
    const diag = collide.costumeDiagonal(other, 0) || collide.DEFAULT_DIAGONAL;
    const rf = 0.5 * diag / 100;
    let maxR = 0;
    for (let j = 0; j < maxN; j++) {
        if (!other.alive[j] || !other.visible[j]) {
            or[j] = -1;
            next[j] = -1;
            continue;
        }
        const x = other.x[j];
        const y = other.y[j];
        const r = other.size[j] * rf;
        ox[j] = x;
        oy[j] = y;
        or[j] = r;
        if (r > maxR) maxR = r;
        const slot = hashCell(Math.floor(x / CELL), Math.floor(y / CELL));
        next[j] = head[slot];
        head[slot] = j;
    }
    i32[descIdx + (H.OTHER_COUNT >> 2)] = maxN;
    i32[descIdx + (H.OTHER_IS_SELF >> 2)] = other === selfStore ? 1 : 0;
    new Float64Array(buf, layout.otherMaxR + shift, 1)[0] = maxR;
};

const createKernel = ops => {
    const varIds = collectVarIds(ops);
    const nMasks = countMasks(ops);
    const bytes = compileBytes(ops, varIds, nMasks);
    const abort = () => {
        throw new Error('sken abort');
    };
    const inst = new WebAssembly.Instance(new WebAssembly.Module(bytes), {
        env: {abort}
    });
    const memory = inst.exports.memory;
    const tick = inst.exports.tick;
    return {
        varIds,
        nMasks,
        memory,
        tick,
        sync (store, hat, n, runtime) {
            const cap = store.capacity;
            const layout = computeLayout(cap, varIds.length, nMasks);
            ensurePages(memory, layout.byteSize);
            const buf = memory.buffer;
            const i32 = new Int32Array(buf);
            i32[H.PC >> 2] = hat.pc | 0;
            i32[H.X >> 2] = layout.x;
            i32[H.Y >> 2] = layout.y;
            i32[H.WAIT >> 2] = layout.wait;
            i32[H.FLAGS >> 2] = layout.flags;
            i32[H.ALIVE >> 2] = layout.alive;
            i32[H.HAT >> 2] = layout.hat;
            i32[H.DIR >> 2] = layout.dir;
            i32[H.SIZE >> 2] = layout.size;
            i32[H.VIS >> 2] = layout.vis;
            i32[H.COSTUME >> 2] = layout.costume;
            i32[H.ROT >> 2] = layout.rot;
            i32[H.PCBOUND >> 2] = layout.pcBound;
            i32[H.RNG >> 2] = layout.rng;
            const costumes = store.sprite && store.sprite.costumes;
            i32[H.GLIDE_ACTIVE >> 2] = layout.glideActive;
            i32[H.GLIDE_DUR >> 2] = layout.glideDur;
            i32[H.GLIDE_SX >> 2] = layout.glideSX;
            i32[H.GLIDE_SY >> 2] = layout.glideSY;
            i32[H.GLIDE_TX >> 2] = layout.glideTX;
            i32[H.GLIDE_TY >> 2] = layout.glideTY;
            i32[H.RADIUS_FACTOR >> 2] = layout.radiusFactor;
            i32[H.MOUSE_X >> 2] = layout.mouseX;
            i32[H.MOUSE_Y >> 2] = layout.mouseY;
            const diag = collide.costumeDiagonal(store, 0) || collide.DEFAULT_DIAGONAL;
            new Float64Array(buf, layout.radiusFactor, 1)[0] = 0.5 * diag / 100;
            const mxy = collide.mouseXY(runtime);
            new Float64Array(buf, layout.mouseX, 1)[0] = mxy.x;
            new Float64Array(buf, layout.mouseY, 1)[0] = mxy.y;
            syncCircleHash(buf, i32, 0, layout, 0, store, findTouchingTarget(ops), runtime);
            i32[H.COSTUME_COUNT >> 2] = costumes && costumes.length ? costumes.length : 1;
            i32[H.SPAWN_COUNT >> 2] = 0;
            i32[H.SPAWN_RING >> 2] = layout.spawnRing;
            i32[H.SPAWN_CAP >> 2] = cap;
            for (let e = 0; e < 7; e++) i32[(H.EFF >> 2) + e] = layout.effects[e];
            for (let s = 0; s < nMasks; s++) i32[(H.MASK >> 2) + s] = layout.masks[s];
            for (let v = 0; v < varIds.length; v++) {
                i32[(varPtr(nMasks, v) >> 2)] = layout.vars[v];
            }
            copyF64(buf, layout.x, store.x, n);
            copyF64(buf, layout.y, store.y, n);
            copyF64(buf, layout.wait, store.waitRemaining, n);
            copyF64(buf, layout.glideDur, store.glideDuration, n);
            copyF64(buf, layout.glideSX, store.glideStartX, n);
            copyF64(buf, layout.glideSY, store.glideStartY, n);
            copyF64(buf, layout.glideTX, store.glideTargetX, n);
            copyF64(buf, layout.glideTY, store.glideTargetY, n);
            copyU8(buf, layout.glideActive, store.glideActive, n);
            copyF64(buf, layout.dir, store.direction, n);
            copyF64(buf, layout.size, store.size, n);
            for (let e = 0; e < 7; e++) copyF64(buf, layout.effects[e], store.effects[e], n);
            copyU32(buf, layout.flags, store.flags, n);
            copyU32(buf, layout.costume, store.costume, n);
            copyU32(buf, layout.pcBound, store.pcBounded, n);
            if (!store.rngSeed || store.rngSeed.length < cap) store.rngSeed = new Uint32Array(cap);
            copyU32(buf, layout.rng, store.rngSeed, n);
            copyU8(buf, layout.vis, store.visible, n);
            copyU8(buf, layout.rot, store.rotationStyle, n);
            copyU8(buf, layout.alive, store.alive, n);
            store.ensureHats(hat.id + 1);
            copyU8(buf, layout.hat, store.hatActive[hat.id], n);
            for (let v = 0; v < varIds.length; v++) {
                copyF64(buf, layout.vars[v], store.ensureVar(varIds[v]), n);
            }
            this._layout = layout;
        },
        syncOut (store, hat, n, runtime) {
            const buf = memory.buffer;
            const layout = this._layout;
            const i32 = new Int32Array(buf);
            store.x.set(new Float64Array(buf, layout.x, n));
            store.y.set(new Float64Array(buf, layout.y, n));
            store.waitRemaining.set(new Float64Array(buf, layout.wait, n));
            store.glideDuration.set(new Float64Array(buf, layout.glideDur, n));
            store.glideStartX.set(new Float64Array(buf, layout.glideSX, n));
            store.glideStartY.set(new Float64Array(buf, layout.glideSY, n));
            store.glideTargetX.set(new Float64Array(buf, layout.glideTX, n));
            store.glideTargetY.set(new Float64Array(buf, layout.glideTY, n));
            store.glideActive.set(new Uint8Array(buf, layout.glideActive, n));
            store.direction.set(new Float64Array(buf, layout.dir, n));
            store.size.set(new Float64Array(buf, layout.size, n));
            for (let e = 0; e < 7; e++) {
                store.effects[e].set(new Float64Array(buf, layout.effects[e], n));
            }
            store.visible.set(new Uint8Array(buf, layout.vis, n));
            store.rotationStyle.set(new Uint8Array(buf, layout.rot, n));
            store.alive.set(new Uint8Array(buf, layout.alive, n));
            store.costume.set(new Int32Array(buf, layout.costume, n));
            store.pcBounded.set(new Int32Array(buf, layout.pcBound, n));
            store.rngSeed.set(new Uint32Array(buf, layout.rng, n));
            store.hatActive[hat.id].set(new Uint8Array(buf, layout.hat, n));
            for (let v = 0; v < varIds.length; v++) {
                store.ensureVar(varIds[v]).set(new Float64Array(buf, layout.vars[v], n));
            }
            const spawnCount = i32[H.SPAWN_COUNT >> 2] | 0;
            if (spawnCount > 0 && runtime && typeof runtime.enqueueSpawn === 'function') {
                const ring = new Int32Array(buf, layout.spawnRing, spawnCount);
                const original = store.sprite && store.sprite.clones && store.sprite.clones[0];
                for (let s = 0; s < spawnCount; s++) {
                    runtime.enqueueSpawn(original, '_myself_', ring[s]);
                }
            }
            hat.pc = i32[H.PC >> 2] | 0;
        }
    };
};

module.exports = {
    SIMD_PROBE,
    simdSupported,
    canEmit,
    createKernel,
    compileBytes,
    Gen,
    W,
    H,
    DATA,
    computeLayout,
    collectVarIds,
    countMasks,
    ensurePages,
    copyF64,
    copyU8,
    copyU32,
    syncCircleHash,
    findTouchingTarget
};
