/**
 * WGSL compute backend emitter sharing the sken SoA column layout.
 * Produces @compute @workgroup_size(64) shaders operating on identical
 * column buffers (x, y, direction, size, visible, alive, flags, hatActive).
 *
 * Numeric values use f32 in WebGPU v1 (or f64 when shader-f64 is enabled).
 */
const {STAGE_X, STAGE_Y} = require('./ir');
const {FLAG_PAUSE_IO} = require('./soa');

const WGSL_STMT = {
    foreverStart: true,
    foreverEnd: true,
    seq: true,
    if: true,
    changeX: true,
    changeY: true,
    setX: true,
    setY: true,
    gotoXY: true,
    pointInDirection: true,
    turnRight: true,
    turnLeft: true,
    show: true,
    hide: true,
    setSize: true,
    changeSize: true,
    deleteClone: true,
    stop: true
};

const WGSL_EXPR = {
    const: true,
    x: true,
    y: true,
    direction: true,
    size: true,
    binary: true,
    unary: true,
    mathop: true,
    compare: true,
    logic: true,
    not: true
};

const canEmitExpr = node => {
    if (!node) return true;
    if (!WGSL_EXPR[node.kind]) return false;
    if (node.left && !canEmitExpr(node.left)) return false;
    if (node.right && !canEmitExpr(node.right)) return false;
    if (node.value && typeof node.value === 'object' && node.value.kind && !canEmitExpr(node.value)) {
        return false;
    }
    return true;
};

const canEmitOp = op => {
    if (!op || !WGSL_STMT[op.kind]) return false;
    if (op.body && !canEmitWgsl(op.body)) return false;
    if (op.then && !canEmitWgsl(op.then)) return false;
    if (op.else && !canEmitWgsl(op.else)) return false;
    if (op.value && typeof op.value === 'object' && op.value.kind && !canEmitExpr(op.value)) return false;
    if (op.condition && !canEmitExpr(op.condition)) return false;
    if (op.x && !canEmitExpr(op.x)) return false;
    if (op.y && !canEmitExpr(op.y)) return false;
    if (op.direction && !canEmitExpr(op.direction)) return false;
    if (op.degrees && !canEmitExpr(op.degrees)) return false;
    if (op.size && !canEmitExpr(op.size)) return false;
    if (op.delta && !canEmitExpr(op.delta)) return false;
    return true;
};

const canEmitWgsl = ops => {
    if (!ops) return true;
    for (let i = 0; i < ops.length; i++) {
        if (!canEmitOp(ops[i])) return false;
    }
    return true;
};

const fLit = v => {
    const n = +v;
    if (!Number.isFinite(n)) return '0.0';
    return Number.isInteger(n) ? (n + '.0') : String(n);
};

const emitExpr = node => {
    if (!node) return '0.0';
    switch (node.kind) {
    case 'const':
        return node.valueType === 'boolean' ? (node.value ? '1.0' : '0.0') : fLit(node.value);
    case 'x': return 'x[i]';
    case 'y': return 'y[i]';
    case 'direction': return 'direction[i]';
    case 'size': return 'size[i]';
    case 'binary': {
        const l = emitExpr(node.left);
        const r = emitExpr(node.right);
        if (node.op === 'mod') return '(' + l + ' - ' + r + ' * floor(' + l + ' / ' + r + '))';
        return '(' + l + ' ' + node.op + ' ' + r + ')';
    }
    case 'unary':
        return 'round(' + emitExpr(node.value) + ')';
    case 'mathop': {
        const v = emitExpr(node.value);
        switch (node.operator) {
        case 'abs': return 'abs(' + v + ')';
        case 'floor': return 'floor(' + v + ')';
        case 'ceiling': return 'ceil(' + v + ')';
        case 'sqrt': return 'sqrt(' + v + ')';
        case 'sin': return 'sin(' + v + ' * 0.017453292519943295)';
        case 'cos': return 'cos(' + v + ' * 0.017453292519943295)';
        case 'tan': return 'tan(' + v + ' * 0.017453292519943295)';
        default: return v;
        }
    }
    case 'compare': {
        const l = emitExpr(node.left);
        const r = emitExpr(node.right);
        const op = node.op === '<' ? '<' : (node.op === '>' ? '>' : '==');
        return 'select(0.0, 1.0, ' + l + ' ' + op + ' ' + r + ')';
    }
    case 'logic': {
        const l = '(' + emitExpr(node.left) + ' != 0.0)';
        const r = '(' + emitExpr(node.right) + ' != 0.0)';
        return 'select(0.0, 1.0, ' + l + ' ' + node.op + ' ' + r + ')';
    }
    case 'not':
        return 'select(0.0, 1.0, ' + emitExpr(node.value) + ' == 0.0)';
    default:
        return '0.0';
    }
};

const emitStmts = (ops, indent, out) => {
    for (let k = 0; k < ops.length; k++) {
        const op = ops[k];
        switch (op.kind) {
        case 'foreverStart':
        case 'foreverEnd':
            break;
        case 'seq':
            emitStmts(op.body || [], indent, out);
            break;
        case 'if':
            out.push(indent + 'if (' + emitExpr(op.condition) + ' != 0.0) {');
            emitStmts(op.then || [], indent + '    ', out);
            if (op.else && op.else.length) {
                out.push(indent + '} else {');
                emitStmts(op.else, indent + '    ', out);
            }
            out.push(indent + '}');
            break;
        case 'changeX':
            out.push(indent + 'x[i] = clamp(x[i] + ' + emitExpr(op.value) + ', -' + fLit(STAGE_X) + ', ' + fLit(STAGE_X) + ');');
            break;
        case 'changeY':
            out.push(indent + 'y[i] = clamp(y[i] + ' + emitExpr(op.value) + ', -' + fLit(STAGE_Y) + ', ' + fLit(STAGE_Y) + ');');
            break;
        case 'setX':
            out.push(indent + 'x[i] = clamp(' + emitExpr(op.value) + ', -' + fLit(STAGE_X) + ', ' + fLit(STAGE_X) + ');');
            break;
        case 'setY':
            out.push(indent + 'y[i] = clamp(' + emitExpr(op.value) + ', -' + fLit(STAGE_Y) + ', ' + fLit(STAGE_Y) + ');');
            break;
        case 'gotoXY':
            out.push(indent + 'x[i] = clamp(' + emitExpr(op.x) + ', -' + fLit(STAGE_X) + ', ' + fLit(STAGE_X) + ');');
            out.push(indent + 'y[i] = clamp(' + emitExpr(op.y) + ', -' + fLit(STAGE_Y) + ', ' + fLit(STAGE_Y) + ');');
            break;
        case 'pointInDirection':
            out.push(indent + 'direction[i] = ' + emitExpr(op.direction) + ';');
            break;
        case 'turnRight':
            out.push(indent + 'direction[i] = direction[i] + ' + emitExpr(op.degrees) + ';');
            break;
        case 'turnLeft':
            out.push(indent + 'direction[i] = direction[i] - ' + emitExpr(op.degrees) + ';');
            break;
        case 'show':
            out.push(indent + 'visible[i] = 1u;');
            break;
        case 'hide':
            out.push(indent + 'visible[i] = 0u;');
            break;
        case 'setSize':
            out.push(indent + 'size[i] = max(' + emitExpr(op.size) + ', 5.0);');
            break;
        case 'changeSize':
            out.push(indent + 'size[i] = max(size[i] + ' + emitExpr(op.delta) + ', 5.0);');
            break;
        case 'deleteClone':
            out.push(indent + 'if (i > 0u) { alive[i] = 0u; }');
            break;
        case 'stop':
            out.push(indent + 'hatActive[i] = 0u; return;');
            break;
        default:
            break;
        }
    }
};

/**
 * Emit a WGSL compute shader for a kernel hat on the shared SoA layout.
 * @param {Array<object>} ops Lowered KernelOp[]
 * @returns {string} WGSL shader source
 */
const emitWgsl = ops => {
    const out = [
        'struct Params { n: u32, dt: f32 };',
        '@group(0) @binding(0) var<uniform> params: Params;',
        '@group(0) @binding(1) var<storage, read_write> x: array<f32>;',
        '@group(0) @binding(2) var<storage, read_write> y: array<f32>;',
        '@group(0) @binding(3) var<storage, read_write> direction: array<f32>;',
        '@group(0) @binding(4) var<storage, read_write> size: array<f32>;',
        '@group(0) @binding(5) var<storage, read_write> visible: array<u32>;',
        '@group(0) @binding(6) var<storage, read_write> alive: array<u32>;',
        '@group(0) @binding(7) var<storage, read_write> flags: array<u32>;',
        '@group(0) @binding(8) var<storage, read_write> hatActive: array<u32>;',
        '',
        '@compute @workgroup_size(64)',
        'fn main(@builtin(global_invocation_id) gid: vec3<u32>) {',
        '    let i = gid.x;',
        '    if (i >= params.n) { return; }',
        '    if (hatActive[i] == 0u || alive[i] == 0u || (flags[i] & ' + FLAG_PAUSE_IO + 'u) != 0u) { return; }'
    ];
    emitStmts(ops || [], '    ', out);
    out.push('}');
    return out.join('\n');
};

module.exports = {
    canEmitWgsl,
    emitWgsl
};
