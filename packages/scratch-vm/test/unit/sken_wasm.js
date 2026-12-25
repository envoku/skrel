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

test('v1.1 kernel loops + trig + motion + looks + clone parity (1024 rows)', t => {
    const {SkenStore} = require('../../src/compiler/sken/soa');
    const {tick, getSkenBackend} = require('../../src/compiler/sken/tick');
    const {createProjectModule} = require('../../src/compiler/sken/module');
    if (!wasmgen.simdSupported()) {
        t.end();
        return;
    }

    const ops = [
        {kind: 'repeat', times: {kind: 'const', value: 4}, body: [
            {kind: 'changeX', value: {kind: 'mathop', operator: 'sqrt', value: {kind: 'const', value: 9}}}
        ]},
        {kind: 'repeatUntil', condition: {kind: 'compare', op: '>', left: {kind: 'y'}, right: {kind: 'const', value: 5}}, body: [
            {kind: 'changeY', value: {kind: 'const', value: 3}}
        ]},
        {kind: 'moveSteps', steps: {kind: 'const', value: 10}},
        {kind: 'turnRight', degrees: {kind: 'const', value: 15}},
        {kind: 'setSize', size: {kind: 'const', value: 120}},
        {kind: 'nextCostume'},
        {kind: 'setEffect', effectIndex: 6, value: {kind: 'const', value: 25}},
        {kind: 'createClone', option: {kind: 'const', value: '_myself_'}}
    ];
    t.equal(wasmgen.canEmit(ops), true);

    const makeStore = () => {
        const sprite = {costumes: [{name: 'a'}, {name: 'b'}], clones: [{}]};
        const store = new SkenStore(sprite);
        store.alive[0] = 1;
        store.visible[0] = 1;
        store.direction[0] = 90;
        store.size[0] = 100;
        store.liveCount = 1;
        for (let i = 1; i < 1024; i++) store.appendFrom(0);
        store.ensureHats(1);
        store.hatActive[0].fill(1, 0, 1024);
        return store;
    };

    const sWasm = makeStore();
    const hWasm = {id: 0, pc: 0, kernel: true, ops};
    const spawnsWasm = [];
    const rtWasm = {turboMode: false, enqueueSpawn: (o, opt, r) => spawnsWasm.push(r)};
    const mod = createProjectModule([{store: sWasm, hats: [hWasm]}]);
    t.ok(mod);
    mod.tick(1 / 60, rtWasm);

    const sJs = makeStore();
    const hJs = {id: 0, pc: 0, kernel: true, ops, _skenWasm: null};
    const spawnsJs = [];
    const rtJs = {turboMode: false, enqueueSpawn: (o, opt, r) => spawnsJs.push(r)};
    tick(sJs, hJs, 1024, 1 / 60, rtJs);

    for (const r of [0, 1, 511, 1023]) {
        t.ok(Math.abs(sWasm.x[r] - sJs.x[r]) < 1e-3, 'x parity row ' + r);
        t.ok(Math.abs(sWasm.y[r] - sJs.y[r]) < 1e-3, 'y parity row ' + r);
        t.equal(sWasm.direction[r], sJs.direction[r]);
        t.equal(sWasm.size[r], sJs.size[r]);
        t.equal(sWasm.costume[r], sJs.costume[r]);
        t.equal(sWasm.effects[6][r], sJs.effects[6][r]);
    }
    t.equal(spawnsWasm.length, 1024);
    t.equal(spawnsJs.length, 1024);
    t.equal(getSkenBackend(), 'wasm');
    t.end();
});
