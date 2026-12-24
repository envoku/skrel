const test = require('tap').test;
const compile = require('../../src/compiler/compile');
const Thread = require('../../src/engine/thread');
const h = require('../fixtures/compiler-harness');

const runBoth = build => {
    const interp = h.createWorld({sken: false});
    interp.runtime.compilerEnabled = false;
    const interpSays = h.collectSays(interp.runtime);
    build(interp);
    interp.target.blocks.resetCache();
    h.runFlag(interp.runtime);

    const compiled = h.createWorld({sken: false});
    compiled.runtime.compilerEnabled = true;
    const compiledSays = h.collectSays(compiled.runtime);
    build(compiled);
    compiled.target.blocks.resetCache();
    const compileResult = compile(compiled.target.blocks, compiled.flagId);
    h.runFlag(compiled.runtime);

    return {interp, compiled, interpSays, compiledSays, compileResult};
};

const addFlag = target => {
    const id = h.uid('flag');
    h.addBlock(target, {
        id,
        opcode: 'event_whenflagclicked',
        topLevel: true
    });
    return id;
};

test('hats sequential if operators variables match interpreter', t => {
    const {interp, compiled, interpSays, compiledSays, compileResult} = runBoth(world => {
        const target = world.target;
        h.createScalar(target, 'acc', 'acc', 0);
        world.flagId = addFlag(target);
        const set = h.uid('set');
        h.addBlock(target, {
            id: set,
            opcode: 'data_setvariableto',
            fields: h.variableField('acc', 'acc')
        });
        const add = h.uid('add');
        h.addBlock(target, {id: add, opcode: 'operator_add'});
        h.numberShadow(target, add, 'NUM1', 2);
        h.numberShadow(target, add, 'NUM2', 3);
        h.attachInput(target, set, 'VALUE', add);
        const iff = h.uid('if');
        h.addBlock(target, {id: iff, opcode: 'control_if'});
        const eq = h.uid('eq');
        h.addBlock(target, {id: eq, opcode: 'operator_equals'});
        const accRep = h.uid('accRep');
        h.addBlock(target, {
            id: accRep,
            opcode: 'data_variable',
            fields: h.variableField('acc', 'acc')
        });
        h.attachInput(target, eq, 'OPERAND1', accRep);
        h.numberShadow(target, eq, 'OPERAND2', 5);
        h.attachInput(target, iff, 'CONDITION', eq);
        const say = h.uid('say');
        h.addBlock(target, {id: say, opcode: 'looks_say'});
        h.textShadow(target, say, 'MESSAGE', 'pass if');
        h.attachSubstack(target, iff, say, 1);
        h.chain(target, [world.flagId, set, iff]);
    });

    t.equal(compileResult.success, true);
    t.equal(compiled.runtime.interpreterExecuteCount, 0);
    t.equal(interp.target.variables.acc.value, 5);
    t.equal(compiled.target.variables.acc.value, 5);
    t.same(compiledSays, interpSays);
    t.end();
});

test('repeat until and if-else match interpreter', t => {
    const {interp, compiled, compileResult} = runBoth(world => {
        const target = world.target;
        h.createScalar(target, 'n', 'n', 0);
        world.flagId = addFlag(target);
        const set = h.uid('set');
        h.addBlock(target, {
            id: set,
            opcode: 'data_setvariableto',
            fields: h.variableField('n', 'n')
        });
        h.numberShadow(target, set, 'VALUE', 0);
        const until = h.uid('until');
        h.addBlock(target, {id: until, opcode: 'control_repeat_until'});
        const gt = h.uid('gt');
        h.addBlock(target, {id: gt, opcode: 'operator_gt'});
        const nRep = h.uid('nRep');
        h.addBlock(target, {
            id: nRep,
            opcode: 'data_variable',
            fields: h.variableField('n', 'n')
        });
        h.attachInput(target, gt, 'OPERAND1', nRep);
        h.numberShadow(target, gt, 'OPERAND2', 3);
        h.attachInput(target, until, 'CONDITION', gt);
        const change = h.uid('chg');
        h.addBlock(target, {
            id: change,
            opcode: 'data_changevariableby',
            fields: h.variableField('n', 'n')
        });
        h.numberShadow(target, change, 'VALUE', 1);
        h.attachSubstack(target, until, change, 1);
        const iff = h.uid('ifelse');
        h.addBlock(target, {id: iff, opcode: 'control_if_else'});
        const eq = h.uid('eq');
        h.addBlock(target, {id: eq, opcode: 'operator_equals'});
        const nRep2 = h.uid('nRep2');
        h.addBlock(target, {
            id: nRep2,
            opcode: 'data_variable',
            fields: h.variableField('n', 'n')
        });
        h.attachInput(target, eq, 'OPERAND1', nRep2);
        h.numberShadow(target, eq, 'OPERAND2', 4);
        h.attachInput(target, iff, 'CONDITION', eq);
        const sayT = h.uid('sayT');
        h.addBlock(target, {id: sayT, opcode: 'looks_say'});
        h.textShadow(target, sayT, 'MESSAGE', 'then');
        const sayE = h.uid('sayE');
        h.addBlock(target, {id: sayE, opcode: 'looks_say'});
        h.textShadow(target, sayE, 'MESSAGE', 'else');
        h.attachSubstack(target, iff, sayT, 1);
        h.attachSubstack(target, iff, sayE, 2);
        h.chain(target, [world.flagId, set, until, iff]);
    });

    t.equal(compileResult.success, true);
    t.equal(compiled.runtime.interpreterExecuteCount, 0);
    t.equal(interp.target.variables.n.value, compiled.target.variables.n.value);
    t.equal(compiled.target.variables.n.value, 4);
    t.end();
});

test('lists match interpreter', t => {
    const {interp, compiled, compileResult} = runBoth(world => {
        const target = world.target;
        h.createList(target, 'lst', 'lst', []);
        h.createScalar(target, 'out', 'out', 0);
        world.flagId = addFlag(target);
        const add = h.uid('add');
        h.addBlock(target, {
            id: add,
            opcode: 'data_addtolist',
            fields: h.listField('lst', 'lst')
        });
        h.textShadow(target, add, 'ITEM', 'a');
        const add2 = h.uid('add2');
        h.addBlock(target, {
            id: add2,
            opcode: 'data_addtolist',
            fields: h.listField('lst', 'lst')
        });
        h.numberShadow(target, add2, 'ITEM', 2);
        const set = h.uid('set');
        h.addBlock(target, {
            id: set,
            opcode: 'data_setvariableto',
            fields: h.variableField('out', 'out')
        });
        const item = h.uid('item');
        h.addBlock(target, {
            id: item,
            opcode: 'data_itemoflist',
            fields: h.listField('lst', 'lst')
        });
        h.numberShadow(target, item, 'INDEX', 2);
        h.attachInput(target, set, 'VALUE', item);
        h.chain(target, [world.flagId, add, add2, set]);
    });

    t.equal(compileResult.success, true);
    t.equal(compiled.runtime.interpreterExecuteCount, 0);
    t.same(compiled.target.variables.lst.value, interp.target.variables.lst.value);
    t.equal(String(compiled.target.variables.out.value), String(interp.target.variables.out.value));
    t.end();
});

test('warp custom procedure matches interpreter', t => {
    const {interp, compiled, compileResult} = runBoth(world => {
        const target = world.target;
        h.createScalar(target, 'acc', 'acc', 0);
        const proto = h.uid('proto');
        h.addBlock(target, {
            id: proto,
            opcode: 'procedures_prototype',
            shadow: true,
            mutation: {
                tagName: 'mutation',
                children: [],
                proccode: 'compute %n',
                argumentids: '["arg0"]',
                argumentnames: '["times"]',
                argumentdefaults: '["1"]',
                warp: 'true'
            }
        });
        const def = h.uid('def');
        h.addBlock(target, {
            id: def,
            opcode: 'procedures_definition',
            topLevel: true,
            inputs: {
                custom_block: {name: 'custom_block', block: proto, shadow: proto}
            }
        });
        target.blocks.getBlock(proto).parent = def;
        const set = h.uid('set');
        h.addBlock(target, {
            id: set,
            opcode: 'data_setvariableto',
            fields: h.variableField('acc', 'acc')
        });
        h.numberShadow(target, set, 'VALUE', 0);
        const repeat = h.uid('rep');
        h.addBlock(target, {id: repeat, opcode: 'control_repeat'});
        const arg = h.uid('arg');
        h.addBlock(target, {
            id: arg,
            opcode: 'argument_reporter_string_number',
            fields: {VALUE: {name: 'VALUE', value: 'times'}}
        });
        h.attachInput(target, repeat, 'TIMES', arg);
        const chg = h.uid('chg');
        h.addBlock(target, {
            id: chg,
            opcode: 'data_changevariableby',
            fields: h.variableField('acc', 'acc')
        });
        h.numberShadow(target, chg, 'VALUE', 1);
        h.attachSubstack(target, repeat, chg, 1);
        h.chain(target, [def, set, repeat]);

        world.flagId = addFlag(target);
        const call = h.uid('call');
        h.addBlock(target, {
            id: call,
            opcode: 'procedures_call',
            mutation: {
                tagName: 'mutation',
                children: [],
                proccode: 'compute %n',
                argumentids: '["arg0"]',
                warp: 'true'
            }
        });
        h.numberShadow(target, call, 'arg0', 7);
        h.chain(target, [world.flagId, call]);
    });

    t.equal(compileResult.success, true);
    t.equal(compiled.runtime.interpreterExecuteCount, 0);
    t.equal(interp.target.variables.acc.value, 7);
    t.equal(compiled.target.variables.acc.value, 7);
    t.end();
});

test('boolean coercion and string join match interpreter', t => {
    const {interp, compiled, interpSays, compiledSays, compileResult} = runBoth(world => {
        const target = world.target;
        world.flagId = addFlag(target);
        const iff = h.uid('if');
        h.addBlock(target, {id: iff, opcode: 'control_if'});
        const not = h.uid('not');
        h.addBlock(target, {id: not, opcode: 'operator_not'});
        const and = h.uid('and');
        h.addBlock(target, {id: and, opcode: 'operator_and'});
        h.textShadow(target, and, 'OPERAND1', '0');
        h.textShadow(target, and, 'OPERAND2', 'false');
        h.attachInput(target, not, 'OPERAND', and);
        h.attachInput(target, iff, 'CONDITION', not);
        const say = h.uid('say');
        h.addBlock(target, {id: say, opcode: 'looks_say'});
        const join = h.uid('join');
        h.addBlock(target, {id: join, opcode: 'operator_join'});
        h.textShadow(target, join, 'STRING1', 'ok');
        h.numberShadow(target, join, 'STRING2', 1);
        h.attachInput(target, say, 'MESSAGE', join);
        h.attachSubstack(target, iff, say, 1);
        h.chain(target, [world.flagId, iff]);
    });

    t.equal(compileResult.success, true);
    t.equal(compiled.runtime.interpreterExecuteCount, 0);
    t.same(compiledSays, interpSays);
    t.equal(compiledSays[0], 'ok1');
    t.end();
});

test('clones without sensing match interpreter', t => {
    const {interp, compiled, compileResult} = runBoth(world => {
        const target = world.target;
        h.createScalar(world.stage, 'clones', 'clones', 0);
        world.flagId = addFlag(target);
        const create = h.uid('clone');
        h.addBlock(target, {id: create, opcode: 'control_create_clone_of'});
        const menu = h.uid('menu');
        h.addBlock(target, {
            id: menu,
            opcode: 'control_create_clone_of_menu',
            shadow: true,
            parent: create,
            fields: {CLONE_OPTION: {name: 'CLONE_OPTION', value: '_myself_'}}
        });
        target.blocks.getBlock(create).inputs.CLONE_OPTION = {
            name: 'CLONE_OPTION',
            block: menu,
            shadow: menu
        };
        h.chain(target, [world.flagId, create]);

        const hat = h.uid('clonehat');
        h.addBlock(target, {
            id: hat,
            opcode: 'control_start_as_clone',
            topLevel: true
        });
        const chg = h.uid('chg');
        h.addBlock(target, {
            id: chg,
            opcode: 'data_changevariableby',
            fields: h.variableField('clones', 'clones')
        });
        h.numberShadow(target, chg, 'VALUE', 1);
        h.chain(target, [hat, chg]);
    });

    t.equal(compileResult.success, true);
    t.equal(interp.stage.variables.clones.value, 1);
    t.equal(compiled.stage.variables.clones.value, 1);
    t.end();
});

test('unsupported opcode stays on interpreter', t => {
    const world = h.createWorld({sken: false});
    world.runtime.compilerEnabled = true;
    const says = h.collectSays(world.runtime);
    const target = world.target;
    h.createScalar(target, 'acc', 'acc', 0);
    const flag = addFlag(target);
    const iff = h.uid('if');
    h.addBlock(target, {id: iff, opcode: 'control_if'});
    const sensing = h.uid('sense');
    h.addBlock(target, {id: sensing, opcode: 'sensing_mousedown'});
    h.attachInput(target, iff, 'CONDITION', sensing);
    const sayFail = h.uid('sayFail');
    h.addBlock(target, {id: sayFail, opcode: 'looks_say'});
    h.textShadow(target, sayFail, 'MESSAGE', 'fail');
    h.attachSubstack(target, iff, sayFail, 1);
    const set = h.uid('set');
    h.addBlock(target, {
        id: set,
        opcode: 'data_setvariableto',
        fields: h.variableField('acc', 'acc')
    });
    h.numberShadow(target, set, 'VALUE', 9);
    const say = h.uid('say');
    h.addBlock(target, {id: say, opcode: 'looks_say'});
    h.textShadow(target, say, 'MESSAGE', 'interpreter-fallback');
    h.chain(target, [flag, iff, set, say]);
    target.blocks.resetCache();

    const result = compile(target.blocks, flag);
    t.equal(result.success, false);
    t.equal(result.opcode, 'sensing_mousedown');
    h.runFlag(world.runtime);
    t.ok(world.runtime.interpreterExecuteCount > 0);
    t.equal(Number(target.variables.acc.value), 9);
    t.ok(says.indexOf('interpreter-fallback') !== -1);
    t.end();
});

const FRAMES = 12;

// Interpreter forever returns RUNNING and WORK_TIME re-enters stepThread.
// Compiled yields YIELD_TICK once per generator turn. Expire the sequencer
// timer after the first inner pass so both paths do one body per real _step.
const onePassPerStep = runtime => {
    const timer = runtime.sequencer.timer;
    let checks = 0;
    timer.start = function () {
        checks = 0;
        this.startTime = this.nowObj.now();
    };
    timer.timeElapsed = function () {
        checks += 1;
        return checks === 1 ? 0 : 1e9;
    };
};

const stepRuntimeFrames = (runtime, n) => {
    onePassPerStep(runtime);
    for (let i = 0; i < n; i++) {
        runtime._step();
    }
};

const liveThreadCount = runtime => {
    let count = 0;
    const threads = runtime.threads;
    for (let i = 0; i < threads.length; i++) {
        if (!threads[i].updateMonitor && threads[i].status !== Thread.STATUS_DONE) {
            count++;
        }
    }
    return count;
};

const addForeverChange = (target, varId) => {
    const forever = h.uid('forever');
    h.addBlock(target, {id: forever, opcode: 'control_forever'});
    const chg = h.uid('chg');
    h.addBlock(target, {
        id: chg,
        opcode: 'data_changevariableby',
        fields: h.variableField(varId, varId)
    });
    h.numberShadow(target, chg, 'VALUE', 1);
    h.attachSubstack(target, forever, chg, 1);
    return forever;
};

test('set then forever matches interpreter after real _step frames', t => {
    const build = world => {
        const target = world.target;
        h.createScalar(target, 'n', 'n', 99);
        world.flagId = addFlag(target);
        const set = h.uid('set');
        h.addBlock(target, {
            id: set,
            opcode: 'data_setvariableto',
            fields: h.variableField('n', 'n')
        });
        h.numberShadow(target, set, 'VALUE', 0);
        const forever = addForeverChange(target, 'n');
        h.chain(target, [world.flagId, set, forever]);
    };

    const interp = h.createWorld({sken: false});
    interp.runtime.compilerEnabled = false;
    build(interp);
    interp.target.blocks.resetCache();
    interp.runtime.greenFlag();
    stepRuntimeFrames(interp.runtime, FRAMES);

    const compiled = h.createWorld({sken: false});
    compiled.runtime.compilerEnabled = true;
    build(compiled);
    compiled.target.blocks.resetCache();
    const compileResult = compile(compiled.target.blocks, compiled.flagId);
    compiled.runtime.greenFlag();
    stepRuntimeFrames(compiled.runtime, FRAMES);

    const interpN = Number(interp.target.variables.n.value);
    const compiledN = Number(compiled.target.variables.n.value);
    t.equal(compileResult.success, true);
    t.match(compileResult.source, /function\*/);
    t.match(compileResult.source, /while \(true\)/);
    t.match(compileResult.source, /yield;/);
    t.equal(compiled.runtime.interpreterExecuteCount, 0);
    t.equal(interpN, FRAMES);
    t.equal(compiledN, FRAMES);
    t.equal(interpN, compiledN);
    t.ok(interpN > 1);
    t.equal(liveThreadCount(interp.runtime), 1);
    t.equal(liveThreadCount(compiled.runtime), 1);
    console.log(`forever-set interp=${interpN} compiled=${compiledN} frames=${FRAMES}`);
    t.end();
});

test('two forever scripts match interpreter after real _step frames', t => {
    const build = world => {
        const target = world.target;
        h.createScalar(target, 'n', 'n', 0);
        world.flagId = addFlag(target);
        world.flagId2 = addFlag(target);
        const forever1 = addForeverChange(target, 'n');
        const forever2 = addForeverChange(target, 'n');
        h.chain(target, [world.flagId, forever1]);
        h.chain(target, [world.flagId2, forever2]);
    };

    const interp = h.createWorld({sken: false});
    interp.runtime.compilerEnabled = false;
    build(interp);
    interp.target.blocks.resetCache();
    interp.runtime.greenFlag();
    stepRuntimeFrames(interp.runtime, FRAMES);

    const compiled = h.createWorld({sken: false});
    compiled.runtime.compilerEnabled = true;
    build(compiled);
    compiled.target.blocks.resetCache();
    const compileResult = compile(compiled.target.blocks, compiled.flagId);
    const compileResult2 = compile(compiled.target.blocks, compiled.flagId2);
    compiled.runtime.greenFlag();
    stepRuntimeFrames(compiled.runtime, FRAMES);

    const interpN = Number(interp.target.variables.n.value);
    const compiledN = Number(compiled.target.variables.n.value);
    t.equal(compileResult.success, true);
    t.equal(compileResult2.success, true);
    t.equal(compiled.runtime.interpreterExecuteCount, 0);
    t.equal(interpN, FRAMES * 2);
    t.equal(compiledN, FRAMES * 2);
    t.equal(interpN, compiledN);
    t.equal(liveThreadCount(interp.runtime), 2);
    t.equal(liveThreadCount(compiled.runtime), 2);
    console.log(`forever-two interp=${interpN} compiled=${compiledN} frames=${FRAMES}`);
    t.end();
});
