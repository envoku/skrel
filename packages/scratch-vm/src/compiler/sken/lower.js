const {IRGenerator} = require('../irgen');
const skenOpcodes = require('./opcodes');

const KERNEL_STMT = {
    forever: true,
    foreverStart: true,
    foreverEnd: true,
    wait: true,
    if: true,
    repeat: true,
    repeatUntil: true,
    while: true,
    seq: true,
    stop: true,
    changeX: true,
    changeY: true,
    setX: true,
    setY: true,
    gotoXY: true,
    createClone: true,
    deleteClone: true,
    setVar: true,
    changeVar: true
};

const KERNEL_EXPR = {
    const: true,
    binary: true,
    unary: true,
    mathop: true,
    compare: true,
    logic: true,
    not: true,
    random: true,
    var: true,
    x: true,
    y: true,
    param: true,
    touching: true
};

const isSpriteLocalVar = (sprite, varId) => {
    if (!sprite || !varId) return false;
    const original = sprite.clones[0];
    if (!original || original.isStage) return false;
    const v = original.variables[varId];
    return Boolean(v) && !v.isCloud;
};

const isKernelExpr = node => {
    if (!node) return true;
    if (node.kind === 'opaque' || !KERNEL_EXPR[node.kind]) return false;
    if (node.left && !isKernelExpr(node.left)) return false;
    if (node.right && !isKernelExpr(node.right)) return false;
    if (node.value && typeof node.value === 'object' && node.value.kind && !isKernelExpr(node.value)) {
        return false;
    }
    if (node.from && !isKernelExpr(node.from)) return false;
    if (node.to && !isKernelExpr(node.to)) return false;
    if (node.object && typeof node.object === 'object' && node.object.kind && !isKernelExpr(node.object)) {
        return false;
    }
    return true;
};

const isKernelOps = ops => {
    if (!ops) return true;
    for (let i = 0; i < ops.length; i++) {
        if (!isKernelOp(ops[i])) return false;
    }
    return true;
};

const isKernelOp = op => {
    if (!op || op.kind === 'opaque' || !KERNEL_STMT[op.kind]) return false;
    if ((op.kind === 'setVar' || op.kind === 'changeVar') && !op.local) return false;
    if (op.kind === 'createClone' && (!op.option || op.option.kind !== 'const')) return false;
    if (op.body && !isKernelOps(op.body)) return false;
    if (op.then && !isKernelOps(op.then)) return false;
    if (op.else && !isKernelOps(op.else)) return false;
    if (op.value && typeof op.value === 'object' && op.value.kind && !isKernelExpr(op.value)) return false;
    if (op.times && !isKernelExpr(op.times)) return false;
    if (op.duration && !isKernelExpr(op.duration)) return false;
    if (op.condition && !isKernelExpr(op.condition)) return false;
    if (op.x && !isKernelExpr(op.x)) return false;
    if (op.y && !isKernelExpr(op.y)) return false;
    if (op.option && op.option.kind && op.option.kind !== 'const' && !isKernelExpr(op.option)) return false;
    return true;
};

const lowerStmts = (stmts, sprite) => {
    if (!stmts) return [];
    const out = [];
    for (let i = 0; i < stmts.length; i++) {
        lowerStmt(stmts[i], sprite, out);
    }
    return out;
};

const lowerStmt = (stmt, sprite, out) => {
    if (!stmt) return;
    if (stmt.kind === 'seq') {
        lowerStmts(stmt.body, sprite).forEach(op => out.push(op));
        return;
    }
    if (stmt.kind === 'forever') {
        const start = out.length;
        out.push({kind: 'foreverStart', end: start});
        const body = lowerStmts(stmt.body, sprite);
        for (let i = 0; i < body.length; i++) out.push(body[i]);
        out.push({kind: 'foreverEnd', start});
        out[start].end = out.length;
        return;
    }
    const op = Object.assign({}, stmt);
    if (stmt.body) op.body = lowerStmts(stmt.body, sprite);
    if (stmt.then) op.then = lowerStmts(stmt.then, sprite);
    if (stmt.else) op.else = lowerStmts(stmt.else, sprite);
    if (stmt.kind === 'setVar' || stmt.kind === 'changeVar') {
        op.local = isSpriteLocalVar(sprite, stmt.varId);
    }
    out.push(op);
};

const lowerHat = (blocks, topId, sprite) => {
    const gen = new IRGenerator(blocks, skenOpcodes);
    try {
        const ir = gen.generateScript(topId);
        const ops = lowerStmts(ir.body, sprite);
        return {
            topId,
            opcode: ir.hat,
            ops,
            kernel: isKernelOps(ops),
            pc: 0
        };
    } catch (e) {
        return {
            topId,
            opcode: null,
            ops: [{kind: 'opaque', opcode: e.opcode || null}],
            kernel: false,
            pc: 0
        };
    }
};

const lowerSprite = sprite => {
    if (!sprite || !sprite.blocks) return {hats: []};
    const blocks = sprite.blocks;
    const scripts = blocks.getScripts();
    const hats = [];
    for (let i = 0; i < scripts.length; i++) {
        const topId = scripts[i];
        const top = blocks.getBlock(topId);
        if (!top) continue;
        if (!skenOpcodes.isHat(top.opcode)) continue;
        const hat = lowerHat(blocks, topId, sprite);
        hat.id = hats.length;
        hats.push(hat);
    }
    return {hats};
};

module.exports = {
    lowerSprite,
    lowerHat,
    isKernelOps
};
