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

test('broadcast stamp, mailbox, packed numeric lists, and PAUSE_IO stepper', t => {
    const {SkenStore} = require('../../src/compiler/sken/soa');
    const {tick} = require('../../src/compiler/sken/tick');
    const {pauseRow, isPaused, stepPauseQueue} = require('../../src/compiler/sken/pause_io');
    const recvHat = {id: 1, opcode: 'event_whenbroadcastreceived', broadcastName: 'go', kernel: true, pc: 0, ops: []};
    const sprite = {getSkenIR: () => ({hats: [recvHat]})};
    const store = new SkenStore(sprite);
    store.liveCount = 2;
    store.alive.set([1, 1]);
    store.ensureHats(2);
    store.hatActive[0].set([1, 1]);
    const rt = {sken: true, turboMode: false, getSken: () => store, _skenBroadcastMailbox: []};
    tick(store, {id: 0, pc: 0, ops: [
        {kind: 'broadcast', message: {kind: 'const', value: 'go'}},
        {kind: 'listAdd', listId: 'nums', item: {kind: 'const', value: 10}},
        {kind: 'listReplace', listId: 'nums', index: {kind: 'const', value: 1}, item: {kind: 'const', value: 42}}
    ]}, 2, 1 / 60, rt);
    t.equal(store.hatActive[1][0], 1);
    t.equal(store.hatActive[1][1], 1);
    t.equal(rt._skenBroadcastMailbox.length, 1);
    t.equal(store.listColumns.nums.length, 2);
    t.equal(store.listColumns.nums.data[0], 42);
    store.hatActive[0].set([1, 1]);
    tick(store, {id: 0, pc: 0, ops: [{kind: 'listDeleteAll', listId: 'nums'}]}, 2, 1 / 60, rt);
    t.equal(store.listColumns.nums.length, 0);

    t.equal(pauseRow(store, 1, {kind: 'ask'}), true);
    t.equal(isPaused(store, 1), true);
    t.equal(stepPauseQueue(store, () => false), 0);
    t.equal(stepPauseQueue(store, (r, m) => r === 1 && m.kind === 'ask'), 1);
    t.equal(isPaused(store, 1), false);
    t.end();
});
