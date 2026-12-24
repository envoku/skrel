const test = require('tap').test;
const Thread = require('../../src/engine/thread');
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

const addWaitThenChangeX = (target, seconds, dx) => {
    const flag = addFlag(target);
    const wait = h.uid('wait');
    h.addBlock(target, {id: wait, opcode: 'control_wait'});
    h.numberShadow(target, wait, 'DURATION', seconds);
    const chx = h.uid('chx');
    h.addBlock(target, {id: chx, opcode: 'motion_changexby'});
    h.numberShadow(target, chx, 'DX', dx);
    h.chain(target, [flag, wait, chx]);
    return flag;
};

const hasGeneratorThread = runtime => {
    const lists = [runtime.threads, runtime._lastStepDoneThreads || []];
    for (let L = 0; L < lists.length; L++) {
        const arr = lists[L];
        for (let i = 0; i < arr.length; i++) {
            const th = arr[i];
            if (th.updateMonitor) continue;
            if (th.status === Thread.STATUS_DONE) continue;
            if (th.compiled && th.compiled.success && !th.compiled.sync) return true;
            if (th.isCompiledYielding) return true;
        }
    }
    return false;
};

test('1024 rows forever change x; no Thread, no generator', t => {
    const world = h.createWorld();
    const runtime = world.runtime;
    const target = world.target;
    const sprite = world.sprite;
    const vx = 3;
    addForeverChangeX(target, vx);

    const store = runtime.getSken(sprite);
    for (let i = 0; i < 1023; i++) {
        runtime.enqueueSpawn(target, '_myself_');
    }
    runtime.drainSpawnQueue();
    t.equal(store.liveCount, 1024);

    for (let i = 0; i < 1024; i++) store.x[i] = 10;

    const ir = sprite.getSkenIR();
    t.ok(ir);
    t.equal(ir.hats[0].kernel, true);

    runtime.startHats('event_whenflagclicked');
    t.equal(runtime.threads.filter(th => !th.updateMonitor).length, 0);

    runtime._step();
    for (let i = 0; i < 1024; i++) {
        t.equal(store.x[i], 13);
    }
    t.equal(runtime.threads.filter(th => !th.updateMonitor).length, 0);
    t.equal(hasGeneratorThread(runtime), false);
    t.end();
});

test('wait 1 is 60 frames at 60Hz before change x', t => {
    const world = h.createWorld();
    const runtime = world.runtime;
    runtime.currentStepTime = 1000 / 60;
    const target = world.target;
    const store = runtime.getSken(world.sprite);
    addWaitThenChangeX(target, 1, 5);
    store.x[0] = 0;

    runtime.startHats('event_whenflagclicked');
    for (let f = 0; f < 59; f++) {
        runtime._step();
        t.equal(store.x[0], 0);
        t.ok(store.waitRemaining[0] > 0);
    }
    runtime._step();
    t.ok(store.waitRemaining[0] <= 1e-9);
    t.equal(store.x[0], 5);
    t.end();
});

test('runtime.sken true; getSkenStats backend wasm or js-scan', t => {
    const world = h.createWorld();
    t.equal(world.runtime.sken, true);
    const b = world.runtime.getSkenStats().backend;
    t.ok(b === 'wasm' || b === 'js-scan');
    t.end();
});
