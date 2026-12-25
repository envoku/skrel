const test = require('tap').test;
const VirtualMachine = require('../../src/virtual-machine');
const RenderedTarget = require('../../src/sprites/rendered-target');
const h = require('../fixtures/compiler-harness');

test('sken defaults on with 32768 cap; setSken false restores 300', t => {
    const runtime = h.createWorld().runtime;
    t.equal(runtime.sken, true);
    t.equal(runtime.skenDebug, false);
    t.equal(runtime.MAX_CLONES, 32768);
    t.equal(runtime.MAX_CLONES_LEGACY, 300);
    t.equal(runtime.clonesAvailable(), true);

    const vm = new VirtualMachine();
    t.equal(vm.runtime.sken, true);
    t.equal(vm.runtime.MAX_CLONES, 32768);
    vm.setSken(false);
    t.equal(vm.runtime.sken, false);
    t.equal(vm.runtime.MAX_CLONES, 300);
    t.end();
});

test('store starts cap 64 and grows x2', t => {
    const world = h.createWorld();
    const store = world.runtime.getSken(world.sprite);
    t.equal(store.capacity, 64);
    t.equal(store.liveCount, 1);

    for (let i = 0; i < 63; i++) {
        world.runtime.enqueueSpawn(world.target, '_myself_');
    }
    world.runtime.drainSpawnQueue();
    t.equal(store.liveCount, 64);
    t.equal(store.capacity, 64);

    world.runtime.enqueueSpawn(world.target, '_myself_');
    world.runtime.drainSpawnQueue();
    t.equal(store.liveCount, 65);
    t.equal(store.capacity, 128);
    t.end();
});

test('original is RenderedTarget; create clone appends a row', t => {
    const world = h.createWorld();
    t.ok(world.target instanceof RenderedTarget);
    t.equal(world.target.isOriginal, true);
    t.equal(world.sprite.clones.length, 1);
    t.equal(world.sprite.getSkenIR(), null);

    t.equal(world.sprite.createClone(), null);
    const store = world.runtime.getSken(world.sprite);
    t.equal(store.liveCount, 1);
    t.equal(world.sprite.clones.length, 1);

    world.runtime.drainSpawnQueue();
    t.equal(store.liveCount, 2);
    t.equal(world.runtime._cloneCounter, 1);
    t.equal(world.runtime.getSkenStats().liveCount, 2);
    const backend = world.runtime.getSkenStats().backend;
    t.ok(backend === 'wasm' || backend === 'js-scan');
    t.ok(world.target instanceof RenderedTarget);
    t.end();
});

test('compact swap-remove on delete', t => {
    const world = h.createWorld();
    const store = world.runtime.getSken(world.sprite);
    world.runtime.enqueueSpawn(world.target, '_myself_');
    world.runtime.enqueueSpawn(world.target, '_myself_');
    world.runtime.enqueueSpawn(world.target, '_myself_');
    world.runtime.drainSpawnQueue();
    t.equal(store.liveCount, 4);
    store.x[1] = 111;
    store.x[2] = 222;
    store.x[3] = 333;
    store.alive[1] = 0;
    t.equal(store.compact(), 1);
    t.equal(store.liveCount, 3);
    t.equal(store.x[1], 333);
    t.equal(store.alive[1], 1);
    t.equal(store.x[2], 222);

    store.removeRow(1);
    t.equal(store.liveCount, 2);
    t.equal(store.x[1], 222);
    store.removeRow(0);
    t.equal(store.liveCount, 2);
    t.end();
});

test('global cap 32768 under sken; cloneLimitOverride for a small world', t => {
    const world = h.createWorld();
    t.equal(world.runtime.MAX_CLONES, 32768);
    world.runtime.cloneLimitOverride = 2;
    const store = world.runtime.getSken(world.sprite);

    world.runtime.enqueueSpawn(world.target, '_myself_');
    world.runtime.enqueueSpawn(world.target, '_myself_');
    world.runtime.enqueueSpawn(world.target, '_myself_');
    world.runtime.drainSpawnQueue();
    t.equal(store.liveCount, 3);
    t.equal(world.runtime._cloneCounter, 2);
    t.equal(world.runtime.clonesAvailable(), false);

    world.runtime.enqueueSpawn(world.target, '_myself_');
    world.runtime.drainSpawnQueue();
    t.equal(store.liveCount, 3);
    t.end();
});

test('facade on original reads and writes row 0; prototype untouched', t => {
    const world = h.createWorld();
    const store = world.runtime.getSken(world.sprite);
    t.equal(Object.getOwnPropertyDescriptor(RenderedTarget.prototype, 'x'), void 0);
    t.equal(Object.getOwnPropertyDescriptor(RenderedTarget.prototype, 'y'), void 0);
    t.ok(Object.getOwnPropertyDescriptor(world.target, 'x').get);

    world.target.x = 12;
    world.target.y = -8;
    world.target.direction = 45;
    world.target.size = 80;
    world.target.visible = false;
    world.target.currentCostume = 2;
    t.equal(store.x[0], 12);
    t.equal(store.y[0], -8);
    t.equal(store.direction[0], 45);
    t.equal(store.size[0], 80);
    t.equal(store.visible[0], 0);
    t.equal(store.costume[0], 2);

    store.x[0] = 90;
    store.visible[0] = 1;
    t.equal(world.target.x, 90);
    t.equal(world.target.visible, true);

    const other = new RenderedTarget(world.sprite, world.runtime);
    other.x = 5;
    t.equal(other.x, 5);
    t.equal(store.x[0], 90);
    t.end();
});

test('stage has 1-row store; green flag resets clone rows', t => {
    const world = h.createWorld();
    const stageStore = world.runtime.getSken(world.stage.sprite);
    t.ok(stageStore);
    t.equal(stageStore.isStage, true);
    t.equal(stageStore.liveCount, 1);
    world.runtime.enqueueSpawn(world.stage, '_myself_');
    world.runtime.drainSpawnQueue();
    t.equal(stageStore.liveCount, 1);
    const store = world.runtime.getSken(world.sprite);
    world.target.x = 15;
    world.runtime.enqueueSpawn(world.target, '_myself_');
    world.runtime.drainSpawnQueue();
    t.equal(store.liveCount, 2);
    world.runtime.greenFlag();
    t.equal(store.liveCount, 1);
    t.equal(store.x[0], 15);
    t.equal(world.runtime._cloneCounter, 0);
    t.end();
});
