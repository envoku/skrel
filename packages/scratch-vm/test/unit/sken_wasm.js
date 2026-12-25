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

test('fused single WebAssembly.Module ABI (memory+tick exports, env.abort import)', t => {
    const {SkenStore} = require('../../src/compiler/sken/soa');
    const {createProjectModule} = require('../../src/compiler/sken/module');
    if (!wasmgen.simdSupported()) {
        t.end();
        return;
    }
    const mk = () => {
        const s = new SkenStore({costumes: [{name: 'a', size: [20, 20]}], clones: [{}]});
        s.alive[0] = 1; s.visible[0] = 1; s.size[0] = 100; s.liveCount = 1;
        for (let i = 1; i < 64; i++) s.appendFrom(0);
        s.ensureHats(1); s.hatActive[0].fill(1, 0, 64);
        return s;
    };
    const s1 = mk();
    const s2 = mk();
    const mod = createProjectModule([
        {store: s1, hats: [{id: 0, pc: 0, kernel: true, ops: [{kind: 'changeX', value: {kind: 'const', value: 7}}]}]},
        {store: s2, hats: [{id: 0, pc: 0, kernel: true, ops: [{kind: 'changeY', value: {kind: 'const', value: -3}}]}]}
    ]);
    t.ok(mod && mod.wasmModule instanceof WebAssembly.Module);
    const exp = WebAssembly.Module.exports(mod.wasmModule).map(e => e.name).sort();
    const imp = WebAssembly.Module.imports(mod.wasmModule).map(i => i.module + '.' + i.name);
    t.same(exp, ['memory', 'tick']);
    t.same(imp, ['env.abort']);
    mod.tick(1 / 60, {});
    t.equal(s1.x[63], 7);
    t.equal(s2.y[63], -3);
    t.end();
});

test('wasm glide, ifOnEdgeBounce, edge/mouse touching, deleteClone, stop', t => {
    const {SkenStore} = require('../../src/compiler/sken/soa');
    const {tick} = require('../../src/compiler/sken/tick');
    if (!wasmgen.simdSupported()) {
        t.end();
        return;
    }
    const sprite = {costumes: [{name: 'a', size: [20, 20]}], clones: [{}]};

    const stGlide = new SkenStore(sprite);
    stGlide.liveCount = 1; stGlide.alive[0] = 1; stGlide.visible[0] = 1; stGlide.size[0] = 100;
    stGlide.ensureHats(1); stGlide.hatActive[0][0] = 1;
    const gHat = {id: 0, pc: 0, ops: [{kind: 'glide', duration: {kind: 'const', value: 1}, x: {kind: 'const', value: 100}, y: {kind: 'const', value: 50}}]};
    tick(stGlide, gHat, 1, 0.5, {turboMode: false});
    t.ok(Math.abs(stGlide.x[0] - 50) < 1e-6);
    t.ok(Math.abs(stGlide.y[0] - 25) < 1e-6);
    tick(stGlide, gHat, 1, 0.5, {turboMode: false});
    t.equal(stGlide.x[0], 100);
    t.equal(stGlide.y[0], 50);

    const st = new SkenStore(sprite);
    st.liveCount = 3; st.alive.set([1, 1, 1]); st.visible.set([1, 1, 1]);
    st.size.set([100, 100, 100]); st.direction.set([90, 90, 90]);
    st.x.set([239, 10, 100]); st.y.set([0, 20, 100]);
    st.ensureHats(1); st.hatActive[0].set([1, 1, 1]);
    tick(st, {id: 0, pc: 0, ops: [
        {kind: 'ifOnEdgeBounce'},
        {kind: 'if', condition: {kind: 'touching', object: {kind: 'const', value: '_mouse_'}}, then: [
            {kind: 'setY', value: {kind: 'const', value: 99}}
        ]},
        {kind: 'deleteClone'},
        {kind: 'stop', option: 'this script'}
    ]}, 3, 1 / 60, {turboMode: false, mouseX: 12, mouseY: 22});
    t.equal(st.direction[0], -90);
    t.equal(st.y[1], 99);
    t.equal(st.alive[0], 1);
    t.equal(st.alive[1], 0);
    t.equal(st.hatActive[0][0], 0);
    t.end();
});

test('wgsl emitter and runner mock dispatch on shared SoA layout', t => {
    const wgsl = require('../../src/compiler/sken/wgsl');
    const runner = require('../../src/compiler/sken/wgsl_runner');
    const ops = [
        {kind: 'changeX', value: {kind: 'const', value: 2}},
        {kind: 'hide'}
    ];
    t.equal(wgsl.canEmitWgsl(ops), true);
    const code = wgsl.emitWgsl(ops);
    t.ok(code.includes('@compute @workgroup_size(64)'));
    t.ok(code.includes('visible[i] = 0u;'));
    let workgroups = 0;
    let submitted = 0;
    const mockDevice = {
        createShaderModule: () => ({}),
        createComputePipeline: () => ({getBindGroupLayout: () => ({})}),
        createBindGroup: () => ({}),
        createCommandEncoder: () => ({
            beginComputePass: () => ({
                setPipeline: () => {},
                setBindGroup: () => {},
                dispatchWorkgroups: n => { workgroups = n; },
                end: () => {}
            }),
            finish: () => ({})
        }),
        queue: {writeBuffer: () => {}, submit: () => { submitted++; }}
    };
    const k = runner.createWgslKernel(mockDevice, ops);
    t.ok(k);
    k.dispatch({params: {}, x: {}, y: {}, direction: {}, size: {}, visible: {}, alive: {}, flags: {}, hatActive: {}}, 128, 1 / 60);
    t.equal(workgroups, 2);
    t.equal(submitted, 1);
    t.end();
});
