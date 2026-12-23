const {TYPE_NUMBER, TYPE_BOOLEAN} = require('./irgen');

class JSGenerator {
    constructor (ir, options) {
        this.ir = ir;
        this.warp = Boolean(options && options.warp);
        this.numberVars = ir.numberVars || Object.create(null);
        this.varLocals = Object.create(null);
        this.localCount = 0;
        this.loopCount = 0;
        this.procNames = Object.create(null);
        this.procIndex = 0;
        this.source = '';
        this.async = false;
    }

    localFor (varId, varName) {
        if (!varId || !this.numberVars[varId]) return null;
        if (!this.varLocals[varId]) {
            this.varLocals[varId] = {
                name: `v${this.localCount++}`,
                id: varId,
                varName
            };
        }
        return this.varLocals[varId];
    }

    emit (line, indent) {
        this.source += `${'  '.repeat(indent)}${line}\n`;
    }

    jsString (value) {
        return JSON.stringify(value);
    }

    scriptNeedsYield () {
        const procs = this.ir.procedures || {};
        const visit = (stmts, warp) => {
            if (!stmts) return false;
            for (let i = 0; i < stmts.length; i++) {
                const stmt = stmts[i];
                switch (stmt.kind) {
                case 'wait':
                case 'waitUntil':
                    return true;
                case 'forever':
                    break;
                case 'repeat':
                case 'repeatUntil':
                case 'while':
                case 'forEach':
                    if (!warp) return true;
                    if (visit(stmt.body, warp)) return true;
                    break;
                case 'if':
                    if (visit(stmt.then, warp) || visit(stmt.else, warp)) return true;
                    break;
                case 'seq':
                    if (visit(stmt.body, warp)) return true;
                    break;
                case 'call': {
                    const proc = procs[stmt.proccode];
                    if (!proc || !proc.warp) return true;
                    if (visit(proc.body, true)) return true;
                    break;
                }
                default:
                    break;
                }
            }
            return false;
        };
        return visit(this.ir.body, this.warp);
    }

    generate () {
        const procs = this.ir.procedures || {};
        Object.keys(procs).forEach(code => {
            this.procNames[code] = `p${this.procIndex++}`;
        });
        this.async = this.scriptNeedsYield();

        const kind = this.async ? 'function*' : 'function';
        let body = '"use strict";\n';
        body += `return ${kind} (thread, target, rt) {\n`;
        body += this.prologue();
        body += this.procedureDefs(procs);
        body += this.statements(this.ir.body, 1, this.warp);
        body += this.epilogue();
        body += '};\n';
        this.source = body;
        return body;
    }

    prologue () {
        this.collectLocals(this.ir.body);
        Object.keys(procsSafe(this.ir.procedures)).forEach(code => {
            this.collectLocals(this.ir.procedures[code].body);
        });
        let s = '  const params = Object.create(null);\n';
        Object.keys(this.varLocals).forEach(id => {
            const local = this.varLocals[id];
            s += `  let ${local.name} = rt.num(rt.getVar(target, ${this.jsString(local.id)}, ${this.jsString(local.varName)}).value);\n`;
        });
        return s;
    }

    collectLocals (stmts) {
        if (!stmts) return;
        for (let i = 0; i < stmts.length; i++) {
            this.collectLocalsStmt(stmts[i]);
        }
    }

    collectLocalsStmt (stmt) {
        if (!stmt) return;
        switch (stmt.kind) {
        case 'setVar':
        case 'changeVar':
        case 'forEach':
            this.localFor(stmt.varId, stmt.varName);
            break;
        case 'repeat':
        case 'forever':
        case 'repeatUntil':
        case 'while':
        case 'seq':
            this.collectLocals(stmt.body);
            break;
        case 'if':
            this.collectLocals(stmt.then);
            this.collectLocals(stmt.else);
            break;
        default:
            break;
        }
    }

    procedureDefs (procs) {
        if (!procs) return '';
        let s = '';
        const self = this;
        Object.keys(procs).forEach(code => {
            const proc = procs[code];
            const fn = this.procNames[code];
            const params = (proc.params || []).map((_, i) => `a${i}`).join(', ');
            const paramInit = (proc.params || []).map((name, i) =>
                `    params[${self.jsString(name)}] = a${i};\n`
            ).join('');
            if (proc.missing) {
                s += `  const ${fn} = function* () {};\n`;
                return;
            }
            const kind = this.async || !proc.warp ? 'function*' : 'function';
            s += `  const ${fn} = ${kind} (${params}) {\n`;
            s += '    const params = Object.create(null);\n';
            s += paramInit;
            s += self.statements(proc.body, 2, Boolean(proc.warp));
            s += '  };\n';
        });
        return s;
    }

    epilogue () {
        let s = '';
        Object.keys(this.varLocals).forEach(id => {
            const local = this.varLocals[id];
            s += `  rt.getVar(target, ${this.jsString(local.id)}, ${this.jsString(local.varName)}).value = ${local.name};\n`;
        });
        return s;
    }

    storeLocals (indent) {
        Object.keys(this.varLocals).forEach(id => {
            const local = this.varLocals[id];
            this.emit(
                `rt.getVar(target, ${this.jsString(local.id)}, ${this.jsString(local.varName)}).value = ${local.name};`,
                indent
            );
        });
    }

    loadLocals (indent) {
        Object.keys(this.varLocals).forEach(id => {
            const local = this.varLocals[id];
            this.emit(
                `${local.name} = rt.num(rt.getVar(target, ${this.jsString(local.id)}, ${this.jsString(local.varName)}).value);`,
                indent
            );
        });
    }

    statements (stmts, indent, warp) {
        const saved = this.source;
        this.source = '';
        for (let i = 0; i < stmts.length; i++) {
            this.statement(stmts[i], indent, warp);
        }
        const out = this.source;
        this.source = saved;
        return out;
    }

    statement (stmt, indent, warp) {
        switch (stmt.kind) {
        case 'seq':
            this.source += this.statements(stmt.body, indent, warp);
            break;
        case 'repeat': {
            const i = this.loopCount++;
            this.emit(`const n${i} = Math.round(${this.asNumber(stmt.times)});`, indent);
            this.emit(`for (let i${i} = 0; i${i} < n${i}; i${i}++) {`, indent);
            this.source += this.statements(stmt.body, indent + 1, warp);
            if (!warp) {
                this.storeLocals(indent + 1);
                this.emit('thread.status = 3;', indent + 1);
                this.emit('yield;', indent + 1);
                this.loadLocals(indent + 1);
            }
            this.emit('}', indent);
            break;
        }
        case 'forever': {
            // One body iteration per Runtime._step. The interpreter's loop
            // returns with RUNNING, but compiled is fast enough that WORK_TIME
            // would otherwise spin thousands of times in one tick.
            if (this.async) {
                this.emit('while (true) {', indent);
                this.emit('if (rt.oncePerStep(thread)) { thread.status = 3; rt.requestRedraw(); yield; continue; }', indent + 1);
                this.source += this.statements(stmt.body, indent + 1, warp);
                this.storeLocals(indent + 1);
                this.emit('thread.status = 3;', indent + 1);
                this.emit('rt.requestRedraw();', indent + 1);
                this.emit('yield;', indent + 1);
                this.loadLocals(indent + 1);
                this.emit('}', indent);
            } else {
                this.emit('if (rt.oncePerStep(thread)) { thread.status = 3; rt.requestRedraw(); return; }', indent);
                this.source += this.statements(stmt.body, indent, warp);
                this.storeLocals(indent);
                this.emit('thread.status = 3;', indent);
                this.emit('rt.requestRedraw();', indent);
                this.emit('return;', indent);
            }
            break;
        }
        case 'repeatUntil': {
            const cond = this.expr(stmt.condition, TYPE_BOOLEAN);
            this.emit(`while (!rt.bool(${cond})) {`, indent);
            this.source += this.statements(stmt.body, indent + 1, warp);
            if (!warp) {
                this.storeLocals(indent + 1);
                this.emit('thread.status = 3;', indent + 1);
                this.emit('yield;', indent + 1);
                this.loadLocals(indent + 1);
            }
            this.emit('}', indent);
            break;
        }
        case 'while': {
            const cond = this.expr(stmt.condition, TYPE_BOOLEAN);
            this.emit(`while (rt.bool(${cond})) {`, indent);
            this.source += this.statements(stmt.body, indent + 1, warp);
            if (!warp) {
                this.storeLocals(indent + 1);
                this.emit('thread.status = 3;', indent + 1);
                this.emit('yield;', indent + 1);
                this.loadLocals(indent + 1);
            }
            this.emit('}', indent);
            break;
        }
        case 'if': {
            const cond = this.expr(stmt.condition, TYPE_BOOLEAN);
            this.emit(`if (rt.bool(${cond})) {`, indent);
            this.source += this.statements(stmt.then, indent + 1, warp);
            if (stmt.else && stmt.else.length) {
                this.emit('} else {', indent);
                this.source += this.statements(stmt.else, indent + 1, warp);
            }
            this.emit('}', indent);
            break;
        }
        case 'setVar': {
            const local = this.localFor(stmt.varId, stmt.varName);
            if (local) {
                this.emit(`${local.name} = ${this.asNumber(stmt.value)};`, indent);
            } else {
                this.emit(
                    `rt.getVar(target, ${this.jsString(stmt.varId)}, ${this.jsString(stmt.varName)}).value = ${this.expr(stmt.value, null)};`,
                    indent
                );
            }
            break;
        }
        case 'changeVar': {
            const local = this.localFor(stmt.varId, stmt.varName);
            if (local) {
                this.emit(`${local.name} += ${this.asNumber(stmt.value)};`, indent);
            } else {
                this.emit(`{`, indent);
                this.emit(
                    `const _v = rt.getVar(target, ${this.jsString(stmt.varId)}, ${this.jsString(stmt.varName)});`,
                    indent + 1
                );
                this.emit(`_v.value = rt.num(_v.value) + ${this.asNumber(stmt.value)};`, indent + 1);
                this.emit(`}`, indent);
            }
            break;
        }
        case 'forEach': {
            const i = this.loopCount++;
            const local = this.localFor(stmt.varId, stmt.varName);
            this.emit(`const end${i} = ${this.asNumber(stmt.value)};`, indent);
            this.emit(`for (let k${i} = 1; k${i} <= end${i}; k${i}++) {`, indent);
            if (local) this.emit(`${local.name} = k${i};`, indent + 1);
            else {
                this.emit(
                    `rt.getVar(target, ${this.jsString(stmt.varId)}, ${this.jsString(stmt.varName)}).value = k${i};`,
                    indent + 1
                );
            }
            this.source += this.statements(stmt.body, indent + 1, warp);
            if (!warp) {
                this.storeLocals(indent + 1);
                this.emit('thread.status = 3;', indent + 1);
                this.emit('yield;', indent + 1);
                this.loadLocals(indent + 1);
            }
            this.emit('}', indent);
            break;
        }
        case 'say': {
            const message = this.expr(stmt.message, null);
            this.storeLocals(indent);
            this.emit(`rt.say(target, ${this.jsString(stmt.bubble)}, ${message});`, indent);
            break;
        }
        case 'stop':
            this.storeLocals(indent);
            if (stmt.option === 'this script') {
                this.emit('return;', indent);
            } else if (stmt.option === 'other scripts in sprite' || stmt.option === 'other scripts in stage') {
                this.emit('rt.stopOtherTargetThreads(target, thread);', indent);
            } else {
                this.emit('rt.stopAll();', indent);
                this.emit('return;', indent);
            }
            break;
        case 'wait': {
            const i = this.loopCount++;
            const duration = this.expr(stmt.duration, TYPE_NUMBER);
            this.storeLocals(indent);
            this.emit(`const wait${i} = Math.max(0, 1000 * rt.num(${duration}));`, indent);
            this.emit(`const start${i} = Date.now();`, indent);
            this.emit(`while (Date.now() - start${i} < wait${i}) {`, indent);
            this.emit('yield;', indent + 1);
            this.emit('}', indent);
            this.loadLocals(indent);
            break;
        }
        case 'waitUntil': {
            const cond = this.expr(stmt.condition, TYPE_BOOLEAN);
            this.emit(`while (!rt.bool(${cond})) {`, indent);
            this.storeLocals(indent + 1);
            this.emit('yield;', indent + 1);
            this.loadLocals(indent + 1);
            this.emit('}', indent);
            break;
        }
        case 'createClone': {
            const option = this.expr(stmt.option, null);
            this.storeLocals(indent);
            this.emit(`rt.createClone(target, ${option});`, indent);
            break;
        }
        case 'deleteClone':
            this.storeLocals(indent);
            this.emit('rt.deleteThisClone(target);', indent);
            this.emit('return;', indent);
            break;
        case 'listAdd':
            this.emit(
                `rt.addToList(rt.getList(target, ${this.jsString(stmt.listId)}, ${this.jsString(stmt.listName)}), ${this.expr(stmt.item, null)});`,
                indent
            );
            break;
        case 'listDelete':
            this.emit(
                `rt.deleteOfList(rt.getList(target, ${this.jsString(stmt.listId)}, ${this.jsString(stmt.listName)}), ${this.expr(stmt.index, null)});`,
                indent
            );
            break;
        case 'listDeleteAll':
            this.emit(
                `rt.getList(target, ${this.jsString(stmt.listId)}, ${this.jsString(stmt.listName)}).value = [];`,
                indent
            );
            break;
        case 'listInsert':
            this.emit(
                `rt.insertAtList(rt.getList(target, ${this.jsString(stmt.listId)}, ${this.jsString(stmt.listName)}), ${this.expr(stmt.index, null)}, ${this.expr(stmt.item, null)});`,
                indent
            );
            break;
        case 'listReplace':
            this.emit(
                `rt.replaceItemOfList(rt.getList(target, ${this.jsString(stmt.listId)}, ${this.jsString(stmt.listName)}), ${this.expr(stmt.index, null)}, ${this.expr(stmt.item, null)});`,
                indent
            );
            break;
        case 'call': {
            const fn = this.procNames[stmt.proccode];
            const args = stmt.args.map(arg => this.expr(arg, null)).join(', ');
            const proc = this.ir.procedures[stmt.proccode];
            if (proc && proc.warp && !this.async) {
                this.emit(`${fn}(${args});`, indent);
            } else if (proc && proc.warp) {
                this.emit(`yield* ${fn}(${args});`, indent);
            } else {
                this.storeLocals(indent);
                this.emit(`yield* ${fn}(${args});`, indent);
                this.loadLocals(indent);
            }
            break;
        }
        case 'incrCounter':
            this.emit('rt.incrCounter();', indent);
            break;
        case 'clearCounter':
            this.emit('rt.clearCounter();', indent);
            break;
        default:
            break;
        }
    }

    foldNumber (node) {
        if (!node) return null;
        if (node.kind === 'const') {
            const n = Number(node.value);
            return Number.isFinite(n) ? n : null;
        }
        if (node.kind === 'unary' && node.op === 'round') {
            const v = this.foldNumber(node.value);
            return v === null ? null : Math.round(v);
        }
        if (node.kind !== 'binary') return null;
        const left = this.foldNumber(node.left);
        const right = this.foldNumber(node.right);
        if (left === null || right === null) return null;
        switch (node.op) {
        case '+': return left + right;
        case '-': return left - right;
        case '*': return left * right;
        case '/': return right === 0 ? Infinity : left / right;
        case 'mod': {
            const modulus = right;
            let result = left % modulus;
            if (result / modulus < 0) result += modulus;
            return result;
        }
        default: return null;
        }
    }

    asNumber (node) {
        const folded = this.foldNumber(node);
        if (folded !== null) return String(folded);
        if (node && node.kind === 'const' && typeof node.value === 'number') {
            return String(node.value);
        }
        return `rt.num(${this.expr(node, TYPE_NUMBER)})`;
    }

    expr (node, hint) {
        if (!node) return hint === TYPE_BOOLEAN ? 'false' : hint === TYPE_NUMBER ? '0' : '""';
        switch (node.kind) {
        case 'const':
            return this.jsString(node.value);
        case 'var': {
            const local = node.varId ? this.varLocals[node.varId] : null;
            if (local) return local.name;
            return `rt.getVar(target, ${this.jsString(node.varId)}, ${this.jsString(node.varName)}).value`;
        }
        case 'param':
            return `(Object.prototype.hasOwnProperty.call(params, ${this.jsString(node.name)}) ? params[${this.jsString(node.name)}] : 0)`;
        case 'binary':
            if (node.op === 'mod') {
                return `rt.mod(${this.asNumber(node.left)}, ${this.asNumber(node.right)})`;
            }
            return `(${this.asNumber(node.left)} ${node.op} ${this.asNumber(node.right)})`;
        case 'unary':
            if (node.op === 'round') return `Math.round(rt.num(${this.expr(node.value, TYPE_NUMBER)}))`;
            return `rt.num(${this.expr(node.value, TYPE_NUMBER)})`;
        case 'mathop':
            return `rt.mathop(${this.jsString(node.operator)}, ${this.expr(node.value, TYPE_NUMBER)})`;
        case 'compare': {
            const cmp = `rt.compare(${this.expr(node.left, null)}, ${this.expr(node.right, null)})`;
            if (node.op === '<') return `(${cmp} < 0)`;
            if (node.op === '>') return `(${cmp} > 0)`;
            return `(${cmp} === 0)`;
        }
        case 'logic':
            // Evaluate both sides, matching the interpreter (no short-circuit).
            return `((rt.bool(${this.expr(node.left, TYPE_BOOLEAN)}) ${node.op} rt.bool(${this.expr(node.right, TYPE_BOOLEAN)})))`;
        case 'not':
            return `(!rt.bool(${this.expr(node.value, TYPE_BOOLEAN)}))`;
        case 'random':
            return `rt.random(${this.expr(node.from, TYPE_NUMBER)}, ${this.expr(node.to, TYPE_NUMBER)})`;
        case 'join':
            return `(rt.str(${this.expr(node.left, null)}) + rt.str(${this.expr(node.right, null)}))`;
        case 'letterOf':
            return `rt.letterOf(${this.expr(node.letter, TYPE_NUMBER)}, ${this.expr(node.string, null)})`;
        case 'strLength':
            return `rt.str(${this.expr(node.string, null)}).length`;
        case 'contains':
            return `rt.contains(${this.expr(node.haystack, null)}, ${this.expr(node.needle, null)})`;
        case 'listContents':
            return `rt.listContents(rt.getList(target, ${this.jsString(node.listId)}, ${this.jsString(node.listName)}))`;
        case 'listItem':
            return `rt.itemOfList(rt.getList(target, ${this.jsString(node.listId)}, ${this.jsString(node.listName)}), ${this.expr(node.index, null)})`;
        case 'listItemNum':
            return `rt.itemNumOfList(rt.getList(target, ${this.jsString(node.listId)}, ${this.jsString(node.listName)}), ${this.expr(node.item, null)})`;
        case 'listLength':
            return `rt.getList(target, ${this.jsString(node.listId)}, ${this.jsString(node.listName)}).value.length`;
        case 'listContains':
            return `rt.listContains(rt.getList(target, ${this.jsString(node.listId)}, ${this.jsString(node.listName)}), ${this.expr(node.item, null)})`;
        case 'counter':
            return `rt.getCounter()`;
        default:
            return '0';
        }
    }
}

const procsSafe = procs => procs || Object.create(null);

const generateJS = (ir, options) => {
    const gen = new JSGenerator(ir, options);
    return gen.generate();
};

module.exports = {
    generateJS,
    JSGenerator
};
