const Runtime = require('../../src/engine/runtime');
const Sprite = require('../../src/sprites/sprite');
const RenderedTarget = require('../../src/sprites/rendered-target');
const Variable = require('../../src/engine/variable');
const Thread = require('../../src/engine/thread');

let nextId = 0;
const uid = prefix => `${prefix}_${nextId++}`;

const createWorld = (opts = {}) => {
    const runtime = new Runtime();
    runtime.currentStepTime = Runtime.THREAD_STEP_INTERVAL;
    runtime.compilerEnabled = true;
    if (opts.sken === false) runtime.setSken(false);
    runtime.interpreterExecuteCount = 0;

    const stageSprite = new Sprite(null, runtime);
    stageSprite.name = 'Stage';
    const stage = new RenderedTarget(stageSprite, runtime);
    stage.isStage = true;
    runtime.addTarget(stage);

    const sprite = new Sprite(null, runtime);
    sprite.name = 'Sprite1';
    const target = sprite.createClone();
    runtime.addTarget(target);

    return {runtime, stage, target, sprite};
};

const addBlock = (target, spec) => {
    const block = {
        id: spec.id,
        opcode: spec.opcode,
        inputs: spec.inputs || {},
        fields: spec.fields || {},
        next: spec.next || null,
        parent: spec.parent || null,
        shadow: Boolean(spec.shadow),
        topLevel: Boolean(spec.topLevel),
        x: 0,
        y: 0
    };
    if (spec.mutation) {
        block.mutation = spec.mutation;
    }
    target.blocks.createBlock(block);
    return block.id;
};

const numberShadow = (target, parentId, name, value) => {
    const id = uid('num');
    addBlock(target, {
        id,
        opcode: 'math_number',
        shadow: true,
        parent: parentId,
        fields: {NUM: {name: 'NUM', value: String(value)}}
    });
    target.blocks.getBlock(parentId).inputs[name] = {name, block: id, shadow: id};
    return id;
};

const textShadow = (target, parentId, name, value) => {
    const id = uid('text');
    addBlock(target, {
        id,
        opcode: 'text',
        shadow: true,
        parent: parentId,
        fields: {TEXT: {name: 'TEXT', value: String(value)}}
    });
    target.blocks.getBlock(parentId).inputs[name] = {name, block: id, shadow: id};
    return id;
};

const variableField = (id, name) => ({
    VARIABLE: {name: 'VARIABLE', id, value: name}
});

const listField = (id, name) => ({
    LIST: {name: 'LIST', id, value: name}
});

const chain = (target, ids) => {
    for (let i = 0; i < ids.length - 1; i++) {
        const cur = target.blocks.getBlock(ids[i]);
        const nxt = target.blocks.getBlock(ids[i + 1]);
        cur.next = ids[i + 1];
        nxt.parent = ids[i];
    }
};

const attachSubstack = (target, parentId, childId, branchNum) => {
    const name = branchNum > 1 ? `SUBSTACK${branchNum}` : 'SUBSTACK';
    target.blocks.getBlock(parentId).inputs[name] = {name, block: childId, shadow: null};
    target.blocks.getBlock(childId).parent = parentId;
};

const attachInput = (target, parentId, name, childId) => {
    target.blocks.getBlock(parentId).inputs[name] = {name, block: childId, shadow: null};
    target.blocks.getBlock(childId).parent = parentId;
};

const createScalar = (target, id, name, value) => {
    const variable = new Variable(id, name, Variable.SCALAR_TYPE, false);
    if (typeof value !== 'undefined') {
        variable.value = value;
    }
    target.variables[id] = variable;
    return variable;
};

const createList = (target, id, name, value) => {
    const variable = new Variable(id, name, Variable.LIST_TYPE, false);
    if (value) variable.value = value;
    target.variables[id] = variable;
    return variable;
};

const hasActiveThreads = runtime => {
    const threads = runtime.threads;
    for (let i = 0; i < threads.length; i++) {
        if (!threads[i].updateMonitor && threads[i].status !== Thread.STATUS_DONE) {
            return true;
        }
    }
    return false;
};

const pump = (runtime, limit) => {
    const max = typeof limit === 'undefined' ? 1000000 : limit;
    let steps = 0;
    while (hasActiveThreads(runtime) && steps < max) {
        runtime._step();
        steps++;
    }
    return steps;
};

const collectSays = runtime => {
    const messages = [];
    runtime.on('SAY', (target, type, text) => {
        messages.push(String(text));
    });
    return messages;
};

const runFlag = runtime => {
    runtime.interpreterExecuteCount = 0;
    runtime.greenFlag();
    pump(runtime);
};

const usedCompiler = runtime => {
    const done = runtime._lastStepDoneThreads || [];
    const all = runtime.threads.concat(done);
    return all.some(thread => thread.usedCompiler);
};

module.exports = {
    uid,
    createWorld,
    addBlock,
    numberShadow,
    textShadow,
    variableField,
    listField,
    chain,
    attachSubstack,
    attachInput,
    createScalar,
    createList,
    pump,
    collectSays,
    runFlag,
    usedCompiler,
    hasActiveThreads
};
