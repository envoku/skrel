const test = require('tap').test;
const collide = require('../../src/compiler/sken/collide');
const h = require('../fixtures/compiler-harness');

const makeRenderer = () => {
    let next = 10;
    const created = [];
    const destroyed = [];
    const batches = [];
    return {
        created,
        destroyed,
        batches,
        createDrawable (group) {
            const id = next++;
            created.push({id, group});
            return id;
        },
        destroyDrawable (id, group) {
            destroyed.push({id, group});
        },
        updateDrawableSkinId () {},
        updateDrawableBatch (ids, soa) {
            batches.push({ids, soa, n: ids.length});
        },
        draw () {}
    };
};

const fillRows = (runtime, target, n) => {
    const store = runtime.getSken(target.sprite);
    for (let i = store.liveCount; i < n; i++) {
        runtime.enqueueSpawn(target, '_myself_');
    }
    runtime.drainSpawnQueue();
};

test('two circles overlap and miss', t => {
    const world = h.createWorld();
    const store = world.runtime.getSken(world.sprite);
    world.runtime.enqueueSpawn(world.target, '_myself_');
    world.runtime.drainSpawnQueue();
    store.size[0] = 100;
    store.size[1] = 100;
    store.visible[0] = 1;
    store.visible[1] = 1;
    store.x[0] = 0;
    store.y[0] = 0;
    store.x[1] = 10;
    store.y[1] = 0;
    collide.beginFrame();
    t.equal(collide.touching(store, 0, 'Sprite1', store), true);
    store.x[1] = 200;
    collide.beginFrame();
    t.equal(collide.touching(store, 0, 'Sprite1', store), false);
    t.end();
});

test('touching edge', t => {
    const world = h.createWorld();
    const store = world.runtime.getSken(world.sprite);
    store.size[0] = 100;
    store.visible[0] = 1;
    store.x[0] = 0;
    store.y[0] = 0;
    collide.beginFrame();
    t.equal(collide.touching(store, 0, '_edge_'), false);
    store.x[0] = 240;
    collide.beginFrame();
    t.equal(collide.touching(store, 0, '_edge_'), true);
    store.x[0] = 0;
    store.y[0] = -180;
    collide.beginFrame();
    t.equal(collide.touching(store, 0, '_edge_'), true);
    t.end();
});

test('touching mouse', t => {
    const world = h.createWorld();
    const store = world.runtime.getSken(world.sprite);
    store.size[0] = 100;
    store.visible[0] = 1;
    store.x[0] = 0;
    store.y[0] = 0;
    collide.beginFrame();
    t.equal(collide.touching(store, 0, '_mouse_', null, {mouseX: 10, mouseY: 0}), true);
    t.equal(collide.touching(store, 0, '_mouse_', null, {mouseX: 200, mouseY: 0}), false);
    t.end();
});

test('2000-row hash query is SoA only', t => {
    const world = h.createWorld();
    const runtime = world.runtime;
    const store = runtime.getSken(world.sprite);
    fillRows(runtime, world.target, 2000);
    t.equal(store.liveCount, 2000);
    t.ok(store.x instanceof Float64Array);
    t.ok(store.drawableId instanceof Int32Array);
    for (let i = 0; i < 2000; i++) {
        store.x[i] = 0;
        store.y[i] = 0;
        store.size[i] = 100;
        store.visible[i] = 1;
        store.alive[i] = 1;
    }
    store.x[0] = 10000;
    collide.beginFrame();
    t.equal(collide.touching(store, 0, 'Sprite1', store), false);
    store.x[7] = 10010;
    collide.beginFrame();
    t.equal(collide.touching(store, 0, 'Sprite1', store), true);
    t.end();
});

test('2000-row upload shape via stub renderer', t => {
    const world = h.createWorld();
    const renderer = makeRenderer();
    world.target.drawableID = 1;
    world.runtime.renderer = renderer;
    const store = world.runtime.getSken(world.sprite);
    t.equal(store.drawableId[0], 1);
    fillRows(world.runtime, world.target, 2000);
    t.equal(store.liveCount, 2000);
    t.equal(renderer.created.length, 1999);
    world.runtime._uploadSkenDrawables();
    t.equal(renderer.batches.length, 1);
    const batch = renderer.batches[0];
    t.equal(batch.n, 2000);
    t.ok(batch.ids instanceof Int32Array);
    t.ok(batch.soa.x instanceof Float64Array);
    t.ok(batch.soa.y instanceof Float64Array);
    t.ok(batch.soa.direction instanceof Float64Array);
    t.ok(batch.soa.size instanceof Float64Array);
    t.ok(batch.soa.visible instanceof Uint8Array);
    t.ok(batch.soa.costume instanceof Int32Array);
    t.ok(batch.soa.rotationStyle instanceof Uint8Array);
    t.equal(batch.ids[0], 1);
    t.ok(batch.ids[1] >= 0);
    t.end();
});

test('compact destroys clone drawables; skip upload without renderer', t => {
    const world = h.createWorld();
    const renderer = makeRenderer();
    world.target.drawableID = 1;
    world.runtime.renderer = renderer;
    const store = world.runtime.getSken(world.sprite);
    world.runtime.enqueueSpawn(world.target, '_myself_');
    world.runtime.enqueueSpawn(world.target, '_myself_');
    world.runtime.drainSpawnQueue();
    t.equal(store.liveCount, 3);
    t.equal(renderer.created.length, 2);
    const dropId = store.drawableId[1];
    store.alive[1] = 0;
    world.runtime._compactSkenStores();
    t.equal(store.liveCount, 2);
    t.equal(renderer.destroyed.length, 1);
    t.equal(renderer.destroyed[0].id, dropId);

    world.runtime.renderer = null;
    world.runtime._uploadSkenDrawables();
    t.equal(renderer.batches.length, 0);
    t.end();
});

test('wasm spatial-hash circle touching matches named sprite rows (1024 rows)', t => {
    const {SkenStore} = require('../../src/compiler/sken/soa');
    const {createProjectModule} = require('../../src/compiler/sken/module');
    const wasmgen = require('../../src/compiler/sken/wasmgen');
    if (!wasmgen.simdSupported()) {
        t.end();
        return;
    }
    const makeS = name => {
        const sp = {name, costumes: [{name: 'a', size: [20, 20]}], clones: [{}]};
        const st = new SkenStore(sp);
        st.alive[0] = 1; st.visible[0] = 1; st.size[0] = 100; st.liveCount = 1;
        return st;
    };
    const sSelf = makeS('Self');
    const sOther = makeS('Target');
    for (let i = 1; i < 1024; i++) {
        sSelf.appendFrom(0);
        sSelf.x[i] = 100; sSelf.y[i] = 100;
    }
    sSelf.x[0] = 5; sSelf.y[0] = 0;
    sSelf.x[500] = -48; sSelf.y[500] = 50;
    sOther.x[0] = 0; sOther.y[0] = 0;
    const r2 = sOther.appendFrom(0);
    sOther.x[r2] = -50; sOther.y[r2] = 50;
    sSelf.ensureHats(1); sSelf.hatActive[0].fill(1, 0, 1024);

    const ops = [
        {kind: 'if', condition: {kind: 'touching', object: {kind: 'const', value: 'Target'}}, then: [
            {kind: 'setX', value: {kind: 'const', value: 77}}
        ]}
    ];
    t.equal(wasmgen.canEmit(ops), true);
    const rt = {
        turboMode: false,
        getSpriteTargetByName: n => (n === 'Target' ? {sprite: sOther.sprite} : null),
        getSken: sp => (sp === sOther.sprite ? sOther : sSelf)
    };
    const mod = createProjectModule([{store: sSelf, hats: [{id: 0, pc: 0, kernel: true, ops}]}]);
    mod.tick(1 / 60, rt);
    t.equal(sSelf.x[0], 77);
    t.equal(sSelf.x[1], 100);
    t.equal(sSelf.x[500], 77);
    t.equal(sSelf.x[1023], 100);
    t.end();
});
