const test = require('tap').test;
const wasmgen = require('../../src/compiler/sken/wasmgen');
const h = require('../fixtures/compiler-harness');

const addFlag = target => {
    const id = h.uid('flag');
    h.addBlock(target, {
        id,
        opcode: 'event_whenflagclicked',
        topLevel: true
    });
    return id;
};

const addForeverChangeX = (target, dx) => {
    const flag = addFlag(target);
    const forever = h.uid('forever');
    h.addBlock(target, {id: forever, opcode: 'control_forever'});
    const chx = h.uid('chx');
    h.addBlock(target, {id: chx, opcode: 'motion_changexby'});
    h.numberShadow(target, chx, 'DX', dx);
    h.attachSubstack(target, forever, chx, 1);
    h.chain(target, [flag, forever]);
    return flag;
};

test('validate f64x2 path or JS fallback', t => {
    t.equal(typeof WebAssembly.validate, 'function');
    const probe = wasmgen.SIMD_PROBE;
    t.ok(probe instanceof Uint8Array);
    t.equal(wasmgen.simdSupported(), WebAssembly.validate(probe));
    t.end();
});

test('forever change-x matches JS; backend wasm|js-scan', t => {
    const world = h.createWorld();
    const runtime = world.runtime;
    const target = world.target;
    const sprite = world.sprite;
    const vx = 3;
    addForeverChangeX(target, vx);

    const store = runtime.getSken(sprite);
    for (let i = 0; i < 4; i++) {
        runtime.enqueueSpawn(target, '_myself_');
    }
    runtime.drainSpawnQueue();
    t.equal(store.liveCount, 5);

    for (let i = 0; i < 5; i++) store.x[i] = 10;

    const ir = sprite.getSkenIR();
    t.ok(ir);
    t.equal(ir.hats[0].kernel, true);
    t.equal(wasmgen.canEmit(ir.hats[0].ops), true);

    runtime.startHats('event_whenflagclicked');
    runtime._step();
    for (let i = 0; i < 5; i++) {
        t.equal(store.x[i], 13);
    }

    const b = runtime.getSkenStats().backend;
    t.ok(b === 'wasm' || b === 'js-scan');
    if (wasmgen.simdSupported()) t.equal(b, 'wasm');
    t.end();
});
