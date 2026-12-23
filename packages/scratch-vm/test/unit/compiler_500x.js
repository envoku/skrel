const test = require('tap').test;
const compile = require('../../src/compiler/compile');
const h = require('../fixtures/compiler-harness');

const ITERATIONS = 120000;

const addWarpCompute = (target, iterations) => {
    h.createScalar(target, 'acc', 'acc', 0);
    h.createScalar(target, 'tmp', 'tmp', 0);
    const proto = h.uid('proto');
    h.addBlock(target, {
        id: proto,
        opcode: 'procedures_prototype',
        shadow: true,
        mutation: {
            tagName: 'mutation',
            children: [],
            proccode: 'compute',
            argumentids: '[]',
            argumentnames: '[]',
            argumentdefaults: '[]',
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
    h.numberShadow(target, repeat, 'TIMES', iterations);
    const chg = h.uid('chg');
    h.addBlock(target, {
        id: chg,
        opcode: 'data_changevariableby',
        fields: h.variableField('acc', 'acc')
    });
    h.numberShadow(target, chg, 'VALUE', 1);

    // Extra arithmetic the interpreter dispatches per iteration; the compiler
    // unboxes it to a few JS ops so the ratio reflects dispatch elimination.
    const setTmp = h.uid('setTmp');
    h.addBlock(target, {
        id: setTmp,
        opcode: 'data_setvariableto',
        fields: h.variableField('tmp', 'tmp')
    });
    const addNode = h.uid('addTmp');
    h.addBlock(target, {id: addNode, opcode: 'operator_add'});
    const tmpRep2 = h.uid('tmpRep2');
    h.addBlock(target, {
        id: tmpRep2,
        opcode: 'data_variable',
        fields: h.variableField('tmp', 'tmp')
    });
    h.attachInput(target, addNode, 'NUM1', tmpRep2);
    h.numberShadow(target, addNode, 'NUM2', 1);
    const mulNode = h.uid('mulTmp');
    h.addBlock(target, {id: mulNode, opcode: 'operator_multiply'});
    h.attachInput(target, mulNode, 'NUM1', addNode);
    h.numberShadow(target, mulNode, 'NUM2', 1);
    target.blocks.getBlock(setTmp).inputs.VALUE = {name: 'VALUE', block: mulNode, shadow: null};

    const setTmp2 = h.uid('setTmp2');
    h.addBlock(target, {
        id: setTmp2,
        opcode: 'data_setvariableto',
        fields: h.variableField('tmp', 'tmp')
    });
    const subNode = h.uid('subTmp');
    h.addBlock(target, {id: subNode, opcode: 'operator_subtract'});
    const tmpRep3 = h.uid('tmpRep3');
    h.addBlock(target, {
        id: tmpRep3,
        opcode: 'data_variable',
        fields: h.variableField('tmp', 'tmp')
    });
    h.attachInput(target, subNode, 'NUM1', tmpRep3);
    h.numberShadow(target, subNode, 'NUM2', 1);
    const mulNode2 = h.uid('mulTmp2');
    h.addBlock(target, {id: mulNode2, opcode: 'operator_multiply'});
    h.attachInput(target, mulNode2, 'NUM1', subNode);
    h.numberShadow(target, mulNode2, 'NUM2', 1);
    target.blocks.getBlock(setTmp2).inputs.VALUE = {name: 'VALUE', block: mulNode2, shadow: null};

    h.attachSubstack(target, repeat, chg, 1);
    h.chain(target, [chg, setTmp, setTmp2]);
    h.chain(target, [def, set, repeat]);

    const flag = h.uid('flag');
    h.addBlock(target, {
        id: flag,
        opcode: 'event_whenflagclicked',
        topLevel: true
    });
    const call = h.uid('call');
    h.addBlock(target, {
        id: call,
        opcode: 'procedures_call',
        mutation: {
            tagName: 'mutation',
            children: [],
            proccode: 'compute',
            argumentids: '[]',
            warp: 'true'
        }
    });
    h.chain(target, [flag, call]);
    target.blocks.resetCache();
    return flag;
};

const timeRun = compilerEnabled => {
    const world = h.createWorld();
    world.runtime.compilerEnabled = compilerEnabled;
    const flag = addWarpCompute(world.target, ITERATIONS);
    const compiled = compile(world.target.blocks, flag);
    if (compilerEnabled && compiled.success) {
        world.target.blocks.getCompiledScript(flag);
        compiled.fn({status: 0}, world.target, world.runtime.getCompilerHelpers());
        world.target.variables.acc.value = 0;
        world.target.variables.tmp.value = 0;
    }
    world.runtime.interpreterExecuteCount = 0;
    const t0 = process.hrtime.bigint();
    world.runtime.greenFlag();
    h.pump(world.runtime);
    const t1 = process.hrtime.bigint();
    const ns = Number(t1 - t0);
    return {
        ns: ns < 1 ? 1 : ns,
        acc: world.target.variables.acc.value,
        interpreterExecuteCount: world.runtime.interpreterExecuteCount,
        usedCompiler: h.usedCompiler(world.runtime),
        compileSuccess: compiled.success,
        sync: Boolean(compiled.sync),
        source: compiled.success ? compiled.source : ''
    };
};

test('warp arithmetic workload is at least 500x faster compiled', {timeout: 120000}, t => {
    const warmup = timeRun(true);
    t.equal(warmup.compileSuccess, true, 'compiler accepted the 500x script');

    const interp = timeRun(false);
    const compiled = timeRun(true);

    const interpOps = ITERATIONS / (interp.ns / 1e9);
    const compiledOps = ITERATIONS / (compiled.ns / 1e9);
    const ratio = compiledOps / interpOps;

    t.equal(interp.acc, ITERATIONS, 'interpreter finished the workload');
    t.equal(compiled.acc, ITERATIONS, 'compiler finished the workload');
    t.ok(interp.interpreterExecuteCount > 0, 'interpreter used execute.js');
    t.equal(compiled.interpreterExecuteCount, 0, 'compiled path did not enter execute.js');
    t.equal(compiled.usedCompiler, true);
    t.equal(compiled.sync, true);
    t.match(compiled.source, /for \(/);
    t.match(compiled.source, /\+= 1/);
    t.notMatch(compiled.source, /stepThread/);

    // eslint-disable-next-line no-console
    console.log(
        `compiler-500x interpreter_ns=${interp.ns} compiled_ns=${compiled.ns} ` +
        `interpreter_ops_per_sec=${interpOps} compiled_ops_per_sec=${compiledOps} ratio=${ratio}`
    );

    t.ok(
        ratio >= 500,
        `compiled/interpreter ops/s ratio ${ratio} >= 500 ` +
        `(interpreter ${interp.ns}ns, compiled ${compiled.ns}ns)`
    );
    t.end();
});
