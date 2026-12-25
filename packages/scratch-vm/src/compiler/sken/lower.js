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
    pointInDirection: true,
    turnRight: true,
    turnLeft: true,
    moveSteps: true,
    setRotationStyle: true,
    ifOnEdgeBounce: true,
    glide: true,
    show: true,
    hide: true,
    setSize: true,
    changeSize: true,
    switchCostume: true,
    nextCostume: true,
    setEffect: true,
    changeEffect: true,
    clearEffects: true,
    broadcast: true,
    broadcastAndWait: true,
    createClone: true,
    deleteClone: true,
    setVar: true,
    changeVar: true,
    listAdd: true,
    listReplace: true,
    listDeleteAll: true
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
    direction: true,
    size: true,
    costumeNumber: true,
    param: true,
    touching: true
};

const isSpriteLocalVar = (sprite, varId) => {
    if (!sprite || !varId) return false;
    const original = sprite.clones[0];
    if (!original) return false;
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
    if ((op.kind === 'broadcast' || op.kind === 'broadcastAndWait') && (!op.message || op.message.kind !== 'const')) return false;
    if (op.kind === 'listAdd' && (!op.item || !isKernelExpr(op.item))) return false;
    if (op.kind === 'listReplace' && (!op.index || !isKernelExpr(op.index) || !op.item || !isKernelExpr(op.item))) return false;
    if (op.body && !isKernelOps(op.body)) return false;
    if (op.then && !isKernelOps(op.then)) return false;
    if (op.else && !isKernelOps(op.else)) return false;
    if (op.value && typeof op.value === 'object' && op.value.kind && !isKernelExpr(op.value)) return false;
    if (op.times && !isKernelExpr(op.times)) return false;
    if (op.duration && !isKernelExpr(op.duration)) return false;
    if (op.condition && !isKernelExpr(op.condition)) return false;
    if (op.x && !isKernelExpr(op.x)) return false;
    if (op.y && !isKernelExpr(op.y)) return false;
    if (op.direction && !isKernelExpr(op.direction)) return false;
    if (op.degrees && !isKernelExpr(op.degrees)) return false;
    if (op.steps && !isKernelExpr(op.steps)) return false;
    if (op.size && !isKernelExpr(op.size)) return false;
    if (op.delta && !isKernelExpr(op.delta)) return false;
    if (op.kind === 'switchCostume') {
        if (!op.costume || !isKernelExpr(op.costume)) return false;
        if (op.costume.kind === 'const' && typeof op.costume.value === 'string' && op.costumeIndex == null) return false;
    }
    if ((op.kind === 'setEffect' || op.kind === 'changeEffect') && op.effectIndex < 0) return false;
    if (op.option && op.option.kind && op.option.kind !== 'const' && !isKernelExpr(op.option)) return false;
    return true;
};

const substExpr = (node, paramMap) => {
    if (!node || typeof node !== 'object') return node;
    if (node.kind === 'param') {
        const key = node.name != null ? node.name : node.index;
        return Object.prototype.hasOwnProperty.call(paramMap, key) ? paramMap[key] : node;
    }
    const out = Object.assign({}, node);
    if (node.left) out.left = substExpr(node.left, paramMap);
    if (node.right) out.right = substExpr(node.right, paramMap);
    if (node.value && typeof node.value === 'object' && node.value.kind) out.value = substExpr(node.value, paramMap);
    if (node.from) out.from = substExpr(node.from, paramMap);
    if (node.to) out.to = substExpr(node.to, paramMap);
    if (node.object && typeof node.object === 'object' && node.object.kind) out.object = substExpr(node.object, paramMap);
    return out;
};

const substStmt = (stmt, paramMap) => {
    if (!stmt || typeof stmt !== 'object') return stmt;
    const out = Object.assign({}, stmt);
    if (stmt.value && typeof stmt.value === 'object' && stmt.value.kind) out.value = substExpr(stmt.value, paramMap);
    if (stmt.times) out.times = substExpr(stmt.times, paramMap);
    if (stmt.duration) out.duration = substExpr(stmt.duration, paramMap);
    if (stmt.condition) out.condition = substExpr(stmt.condition, paramMap);
    if (stmt.x) out.x = substExpr(stmt.x, paramMap);
    if (stmt.y) out.y = substExpr(stmt.y, paramMap);
    if (stmt.direction) out.direction = substExpr(stmt.direction, paramMap);
    if (stmt.degrees) out.degrees = substExpr(stmt.degrees, paramMap);
    if (stmt.steps) out.steps = substExpr(stmt.steps, paramMap);
    if (stmt.size) out.size = substExpr(stmt.size, paramMap);
    if (stmt.delta) out.delta = substExpr(stmt.delta, paramMap);
    if (stmt.costume && typeof stmt.costume === 'object' && stmt.costume.kind) out.costume = substExpr(stmt.costume, paramMap);
    if (stmt.item && typeof stmt.item === 'object' && stmt.item.kind) out.item = substExpr(stmt.item, paramMap);
    if (stmt.index && typeof stmt.index === 'object' && stmt.index.kind) out.index = substExpr(stmt.index, paramMap);
    if (stmt.args) out.args = stmt.args.map(a => substExpr(a, paramMap));
    if (stmt.body) out.body = stmt.body.map(s => substStmt(s, paramMap));
    if (stmt.then) out.then = stmt.then.map(s => substStmt(s, paramMap));
    if (stmt.else) out.else = stmt.else.map(s => substStmt(s, paramMap));
    return out;
};

const lowerStmts = (stmts, sprite, procedures, depth) => {
    if (!stmts) return [];
    const out = [];
    for (let i = 0; i < stmts.length; i++) {
        lowerStmt(stmts[i], sprite, out, procedures, depth || 0);
    }
    return out;
};

const lowerStmt = (stmt, sprite, out, procedures, depth) => {
    if (!stmt) return;
    if (stmt.kind === 'call') {
        const proc = procedures && procedures[stmt.proccode];
        const args = stmt.args || [];
        if (!proc || !proc.body || (depth | 0) > 8 || args.some(a => !isKernelExpr(a))) {
            out.push({kind: 'opaque', opcode: 'procedures_call'});
            return;
        }
        const paramMap = Object.create(null);
        const params = proc.params || [];
        for (let p = 0; p < params.length; p++) {
            const val = args[p] || {kind: 'const', value: 0, valueType: 'number'};
            paramMap[params[p]] = val;
            paramMap[p] = val;
        }
        const substituted = proc.body.map(s => substStmt(s, paramMap));
        lowerStmts(substituted, sprite, procedures, (depth | 0) + 1).forEach(op => out.push(op));
        return;
    }
    if (stmt.kind === 'seq') {
        lowerStmts(stmt.body, sprite, procedures, depth).forEach(op => out.push(op));
        return;
    }
    if (stmt.kind === 'forever') {
        const start = out.length;
        out.push({kind: 'foreverStart', end: start});
        const body = lowerStmts(stmt.body, sprite, procedures, depth);
        for (let i = 0; i < body.length; i++) out.push(body[i]);
        out.push({kind: 'foreverEnd', start});
        out[start].end = out.length;
        return;
    }
    const op = Object.assign({}, stmt);
    if (stmt.body) op.body = lowerStmts(stmt.body, sprite, procedures, depth);
    if (stmt.then) op.then = lowerStmts(stmt.then, sprite, procedures, depth);
    if (stmt.else) op.else = lowerStmts(stmt.else, sprite, procedures, depth);
    if (stmt.kind === 'setVar' || stmt.kind === 'changeVar') {
        op.local = isSpriteLocalVar(sprite, stmt.varId);
    }
    if (stmt.kind === 'switchCostume' && stmt.costume && stmt.costume.kind === 'const' && typeof stmt.costume.value === 'string') {
        const costumes = sprite && sprite.costumes;
        if (costumes && costumes.length) {
            const idx = costumes.findIndex(c => c && c.name === stmt.costume.value);
            if (idx >= 0) op.costumeIndex = idx;
        }
    }
    if (stmt.kind === 'setEffect' || stmt.kind === 'changeEffect') {
        const EFFECT_NAMES = ['color', 'fisheye', 'whirl', 'pixelate', 'mosaic', 'brightness', 'ghost'];
        op.effectIndex = EFFECT_NAMES.indexOf(String(stmt.effect || '').toLowerCase());
    }
    out.push(op);
};

const lowerHat = (blocks, topId, sprite) => {
    const gen = new IRGenerator(blocks, skenOpcodes);
    try {
        const ir = gen.generateScript(topId);
        const ops = lowerStmts(ir.body, sprite, ir.procedures, 0);
        const top = blocks.getBlock(topId);
        const broadcastName = (ir.hat === 'event_whenbroadcastreceived' && top && top.fields && top.fields.BROADCAST_OPTION) ?
            String(top.fields.BROADCAST_OPTION.value || '') : null;
        return {
            topId,
            opcode: ir.hat,
            broadcastName,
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
