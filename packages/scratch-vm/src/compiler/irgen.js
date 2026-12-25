const opcodes = require('./opcodes');

class CompileError extends Error {
    constructor (message, opcode) {
        super(message);
        this.name = 'CompileError';
        this.opcode = opcode;
    }
}

const TYPE_NUMBER = 'number';
const TYPE_STRING = 'string';
const TYPE_BOOLEAN = 'boolean';
const TYPE_UNKNOWN = 'unknown';

const fieldValue = (block, name) => {
    const field = block.fields && block.fields[name];
    return field ? field.value : null;
};

const fieldId = (block, name) => {
    const field = block.fields && block.fields[name];
    return field ? field.id : null;
};

class IRGenerator {
    /**
     * @param {Blocks} blocks Block container
     * @param {object=} opcodeTable Default is jsgen opcodes (fail-close). sken passes sken/opcodes.js.
     */
    constructor (blocks, opcodeTable) {
        this.blocks = blocks;
        this.opcodes = opcodeTable || opcodes;
        this._opaqueUnknown = this.opcodes.opaqueUnknown === true;
        this.numberVars = Object.create(null);
        this.unknownVars = Object.create(null);
        this.procedures = Object.create(null);
        this.failed = false;
        this.failReason = null;
        this.failOpcode = null;
        this._procStack = [];
    }

    opaqueCommand (opcode) {
        if (this._opaqueUnknown) return {kind: 'opaque', opcode};
        this.fail(`unsupported command ${opcode}`, opcode);
        return null;
    }

    opaqueExpr (opcode, hint) {
        if (this._opaqueUnknown) {
            return {kind: 'opaque', opcode, valueType: hint || TYPE_UNKNOWN};
        }
        this.fail(`unsupported reporter ${opcode}`, opcode);
        return {kind: 'const', value: 0, valueType: TYPE_NUMBER};
    }

    fail (reason, opcode) {
        this.failed = true;
        this.failReason = reason;
        this.failOpcode = opcode || null;
        throw new CompileError(reason, opcode);
    }

    getBlock (id) {
        if (!id) return null;
        return this.blocks.getBlock(id) || null;
    }

    inputBlock (block, name) {
        if (!block.inputs || !block.inputs[name]) return null;
        return this.getBlock(block.inputs[name].block);
    }

    branch (block, num) {
        const name = num > 1 ? `SUBSTACK${num}` : 'SUBSTACK';
        if (!block.inputs || !block.inputs[name]) return [];
        return this.stack(block.inputs[name].block);
    }

    markVarNumber (id) {
        if (!id || this.unknownVars[id]) return;
        this.numberVars[id] = true;
    }

    markVarUnknown (id) {
        if (!id) return;
        this.unknownVars[id] = true;
        delete this.numberVars[id];
    }

    isNumberVar (id) {
        return Boolean(id && this.numberVars[id] && !this.unknownVars[id]);
    }

    stack (startId) {
        const statements = [];
        let id = startId;
        while (id) {
            const block = this.getBlock(id);
            if (!block) break;
            const stmt = this.statement(block);
            if (stmt) statements.push(stmt);
            id = block.next;
        }
        return statements;
    }

    statement (block) {
        const opcode = block.opcode;
        if (this.opcodes.isHat(opcode)) {
            return null;
        }
        if (!this.opcodes.isCommand(opcode)) {
            return this.opaqueCommand(opcode);
        }
        switch (opcode) {
        case 'control_repeat':
            return {
                kind: 'repeat',
                times: this.expr(this.inputBlock(block, 'TIMES'), TYPE_NUMBER),
                body: this.branch(block, 1)
            };
        case 'control_forever':
            return {
                kind: 'forever',
                body: this.branch(block, 1)
            };
        case 'control_repeat_until':
            return {
                kind: 'repeatUntil',
                condition: this.expr(this.inputBlock(block, 'CONDITION'), TYPE_BOOLEAN),
                body: this.branch(block, 1)
            };
        case 'control_while':
            return {
                kind: 'while',
                condition: this.expr(this.inputBlock(block, 'CONDITION'), TYPE_BOOLEAN),
                body: this.branch(block, 1)
            };
        case 'control_if':
            return {
                kind: 'if',
                condition: this.expr(this.inputBlock(block, 'CONDITION'), TYPE_BOOLEAN),
                then: this.branch(block, 1),
                else: []
            };
        case 'control_if_else':
            return {
                kind: 'if',
                condition: this.expr(this.inputBlock(block, 'CONDITION'), TYPE_BOOLEAN),
                then: this.branch(block, 1),
                else: this.branch(block, 2)
            };
        case 'control_all_at_once':
            return {
                kind: 'seq',
                body: this.branch(block, 1)
            };
        case 'control_stop':
            return {
                kind: 'stop',
                option: fieldValue(block, 'STOP_OPTION') || 'all'
            };
        case 'control_wait':
            return {
                kind: 'wait',
                duration: this.expr(this.inputBlock(block, 'DURATION'), TYPE_NUMBER)
            };
        case 'control_wait_until':
            return {
                kind: 'waitUntil',
                condition: this.expr(this.inputBlock(block, 'CONDITION'), TYPE_BOOLEAN)
            };
        case 'control_create_clone_of':
            return {
                kind: 'createClone',
                option: this.cloneOption(block)
            };
        case 'control_delete_this_clone':
            return {kind: 'deleteClone'};
        case 'control_for_each': {
            const id = fieldId(block, 'VARIABLE');
            this.markVarNumber(id);
            return {
                kind: 'forEach',
                varId: id,
                varName: fieldValue(block, 'VARIABLE'),
                value: this.expr(this.inputBlock(block, 'VALUE'), TYPE_NUMBER),
                body: this.branch(block, 1)
            };
        }
        case 'control_incr_counter':
            return {kind: 'incrCounter'};
        case 'control_clear_counter':
            return {kind: 'clearCounter'};
        case 'data_setvariableto': {
            const id = fieldId(block, 'VARIABLE');
            const value = this.expr(this.inputBlock(block, 'VALUE'), TYPE_UNKNOWN);
            if (value.valueType === TYPE_NUMBER) this.markVarNumber(id);
            else this.markVarUnknown(id);
            return {
                kind: 'setVar',
                varId: id,
                varName: fieldValue(block, 'VARIABLE'),
                value
            };
        }
        case 'data_changevariableby': {
            const id = fieldId(block, 'VARIABLE');
            this.markVarNumber(id);
            return {
                kind: 'changeVar',
                varId: id,
                varName: fieldValue(block, 'VARIABLE'),
                value: this.expr(this.inputBlock(block, 'VALUE'), TYPE_NUMBER)
            };
        }
        case 'data_addtolist':
            return {
                kind: 'listAdd',
                listId: fieldId(block, 'LIST'),
                listName: fieldValue(block, 'LIST'),
                item: this.expr(this.inputBlock(block, 'ITEM'), TYPE_UNKNOWN)
            };
        case 'data_deleteoflist':
            return {
                kind: 'listDelete',
                listId: fieldId(block, 'LIST'),
                listName: fieldValue(block, 'LIST'),
                index: this.expr(this.inputBlock(block, 'INDEX'), TYPE_UNKNOWN)
            };
        case 'data_deletealloflist':
            return {
                kind: 'listDeleteAll',
                listId: fieldId(block, 'LIST'),
                listName: fieldValue(block, 'LIST')
            };
        case 'data_insertatlist':
            return {
                kind: 'listInsert',
                listId: fieldId(block, 'LIST'),
                listName: fieldValue(block, 'LIST'),
                index: this.expr(this.inputBlock(block, 'INDEX'), TYPE_UNKNOWN),
                item: this.expr(this.inputBlock(block, 'ITEM'), TYPE_UNKNOWN)
            };
        case 'data_replaceitemoflist':
            return {
                kind: 'listReplace',
                listId: fieldId(block, 'LIST'),
                listName: fieldValue(block, 'LIST'),
                index: this.expr(this.inputBlock(block, 'INDEX'), TYPE_UNKNOWN),
                item: this.expr(this.inputBlock(block, 'ITEM'), TYPE_UNKNOWN)
            };
        case 'looks_say':
            return {
                kind: 'say',
                bubble: 'say',
                message: this.expr(this.inputBlock(block, 'MESSAGE'), TYPE_STRING)
            };
        case 'looks_think':
            return {
                kind: 'say',
                bubble: 'think',
                message: this.expr(this.inputBlock(block, 'MESSAGE'), TYPE_STRING)
            };
        case 'procedures_call':
            return this.call(block);
        case 'motion_changexby':
            return {kind: 'changeX', value: this.expr(this.inputBlock(block, 'DX'), TYPE_NUMBER)};
        case 'motion_changeyby':
            return {kind: 'changeY', value: this.expr(this.inputBlock(block, 'DY'), TYPE_NUMBER)};
        case 'motion_setx':
            return {kind: 'setX', value: this.expr(this.inputBlock(block, 'X'), TYPE_NUMBER)};
        case 'motion_sety':
            return {kind: 'setY', value: this.expr(this.inputBlock(block, 'Y'), TYPE_NUMBER)};
        case 'motion_gotoxy':
            return {
                kind: 'gotoXY',
                x: this.expr(this.inputBlock(block, 'X'), TYPE_NUMBER),
                y: this.expr(this.inputBlock(block, 'Y'), TYPE_NUMBER)
            };
        case 'motion_pointindirection':
            return {kind: 'pointInDirection', direction: this.expr(this.inputBlock(block, 'DIRECTION'), TYPE_NUMBER)};
        case 'motion_turnright':
            return {kind: 'turnRight', degrees: this.expr(this.inputBlock(block, 'DEGREES'), TYPE_NUMBER)};
        case 'motion_turnleft':
            return {kind: 'turnLeft', degrees: this.expr(this.inputBlock(block, 'DEGREES'), TYPE_NUMBER)};
        case 'motion_movesteps':
            return {kind: 'moveSteps', steps: this.expr(this.inputBlock(block, 'STEPS'), TYPE_NUMBER)};
        case 'motion_setrotationstyle':
            return {kind: 'setRotationStyle', style: String(fieldValue(block, 'STYLE') || 'all around')};
        case 'motion_ifonedgebounce':
            return {kind: 'ifOnEdgeBounce'};
        case 'motion_glidesecstoxy':
            return {
                kind: 'glide',
                duration: this.expr(this.inputBlock(block, 'SECS'), TYPE_NUMBER),
                x: this.expr(this.inputBlock(block, 'X'), TYPE_NUMBER),
                y: this.expr(this.inputBlock(block, 'Y'), TYPE_NUMBER)
            };
        case 'looks_show':
            return {kind: 'show'};
        case 'looks_hide':
            return {kind: 'hide'};
        case 'looks_setsizeto':
            return {kind: 'setSize', size: this.expr(this.inputBlock(block, 'SIZE'), TYPE_NUMBER)};
        case 'looks_changesizeby':
            return {kind: 'changeSize', delta: this.expr(this.inputBlock(block, 'CHANGE'), TYPE_NUMBER)};
        case 'looks_switchcostumeto': {
            const cInput = this.inputBlock(block, 'COSTUME');
            if (cInput && cInput.fields && cInput.fields.COSTUME) {
                return {kind: 'switchCostume', costume: {kind: 'const', value: fieldValue(cInput, 'COSTUME'), valueType: TYPE_STRING}};
            }
            return {kind: 'switchCostume', costume: this.expr(cInput, TYPE_ANY)};
        }
        case 'looks_nextcostume':
            return {kind: 'nextCostume'};
        case 'looks_seteffectto':
            return {
                kind: 'setEffect',
                effect: String(fieldValue(block, 'EFFECT') || '').toLowerCase(),
                value: this.expr(this.inputBlock(block, 'VALUE'), TYPE_NUMBER)
            };
        case 'looks_changeeffectby':
            return {
                kind: 'changeEffect',
                effect: String(fieldValue(block, 'EFFECT') || '').toLowerCase(),
                value: this.expr(this.inputBlock(block, 'CHANGE'), TYPE_NUMBER)
            };
        case 'looks_cleargraphiceffects':
            return {kind: 'clearEffects'};
        case 'event_broadcast': {
            const bInput = this.inputBlock(block, 'BROADCAST_INPUT');
            const msg = bInput && bInput.fields && bInput.fields.BROADCAST_OPTION ?
                {kind: 'const', value: String(fieldValue(bInput, 'BROADCAST_OPTION') || ''), valueType: TYPE_STRING} :
                this.expr(bInput, TYPE_STRING);
            return {kind: 'broadcast', message: msg};
        }
        case 'event_broadcastandwait': {
            const bInput = this.inputBlock(block, 'BROADCAST_INPUT');
            const msg = bInput && bInput.fields && bInput.fields.BROADCAST_OPTION ?
                {kind: 'const', value: String(fieldValue(bInput, 'BROADCAST_OPTION') || ''), valueType: TYPE_STRING} :
                this.expr(bInput, TYPE_STRING);
            return {kind: 'broadcastAndWait', message: msg};
        }
        default:
            return this.opaqueCommand(opcode);
        }
        return null;
    }

    cloneOption (block) {
        const input = this.inputBlock(block, 'CLONE_OPTION');
        if (!input) return {kind: 'const', value: '_myself_', valueType: TYPE_STRING};
        if (input.opcode === 'text' || input.fields.CLONE_OPTION) {
            const value = fieldValue(input, 'CLONE_OPTION') || fieldValue(input, 'TEXT') || '_myself_';
            return {kind: 'const', value, valueType: TYPE_STRING};
        }
        return this.expr(input, TYPE_STRING);
    }

    touchingOption (block) {
        const input = this.inputBlock(block, 'TOUCHINGOBJECTMENU');
        if (!input) return {kind: 'const', value: '_edge_', valueType: TYPE_STRING};
        if (input.opcode === 'sensing_touchingobjectmenu' || input.opcode === 'text' ||
            (input.fields && input.fields.TOUCHINGOBJECTMENU)) {
            const value = fieldValue(input, 'TOUCHINGOBJECTMENU') || fieldValue(input, 'TEXT') || '_edge_';
            return {kind: 'const', value, valueType: TYPE_STRING};
        }
        return this.expr(input, TYPE_STRING);
    }

    call (block) {
        const mutation = block.mutation || {};
        const proccode = mutation.proccode;
        if (!proccode) this.fail('procedure call missing proccode', 'procedures_call');
        let argIds = [];
        if (mutation.argumentids) {
            argIds = typeof mutation.argumentids === 'string' ?
                JSON.parse(mutation.argumentids) : mutation.argumentids;
        }
        const args = argIds.map(argId => this.expr(this.inputBlock(block, argId), TYPE_UNKNOWN));
        this.ensureProcedure(proccode);
        return {
            kind: 'call',
            proccode,
            args
        };
    }

    parseMutationWarp (mutation) {
        if (!mutation) return false;
        const warp = mutation.warp;
        if (typeof warp === 'boolean') return warp;
        if (typeof warp === 'string') {
            try {
                return JSON.parse(warp);
            } catch (e) {
                return warp === 'true';
            }
        }
        return false;
    }

    ensureProcedure (proccode) {
        if (Object.prototype.hasOwnProperty.call(this.procedures, proccode)) {
            return this.procedures[proccode];
        }
        if (this._procStack.indexOf(proccode) !== -1) {
            return null;
        }
        const definitionId = this.blocks.getProcedureDefinition(proccode);
        if (!definitionId) {
            this.procedures[proccode] = {
                proccode,
                missing: true,
                warp: false,
                params: [],
                body: []
            };
            return this.procedures[proccode];
        }
        const definition = this.getBlock(definitionId);
        const prototype = this.inputBlock(definition, 'custom_block');
        const mutation = prototype && prototype.mutation ? prototype.mutation : {};
        const names = mutation.argumentnames ?
            (typeof mutation.argumentnames === 'string' ?
                JSON.parse(mutation.argumentnames) : mutation.argumentnames) : [];
        const proc = {
            proccode,
            missing: false,
            warp: this.parseMutationWarp(mutation),
            params: names,
            body: []
        };
        this.procedures[proccode] = proc;
        this._procStack.push(proccode);
        proc.body = this.stack(definition.next);
        this._procStack.pop();
        return proc;
    }

    expr (block, hint) {
        if (!block) {
            if (hint === TYPE_BOOLEAN) return {kind: 'const', value: false, valueType: TYPE_BOOLEAN};
            if (hint === TYPE_NUMBER) return {kind: 'const', value: 0, valueType: TYPE_NUMBER};
            return {kind: 'const', value: '', valueType: TYPE_STRING};
        }
        const opcode = block.opcode;
        if (!this.opcodes.isReporter(opcode) && opcode !== 'argument_reporter_string_number' &&
            opcode !== 'argument_reporter_boolean') {
            return this.opaqueExpr(opcode, hint);
        }
        switch (opcode) {
        case 'math_number':
        case 'math_integer':
        case 'math_whole_number':
        case 'math_positive_number':
        case 'math_angle': {
            const raw = fieldValue(block, 'NUM');
            const n = Number(raw);
            return {kind: 'const', value: Number.isNaN(n) ? 0 : n, valueType: TYPE_NUMBER};
        }
        case 'text':
            return {kind: 'const', value: fieldValue(block, 'TEXT'), valueType: TYPE_STRING};
        case 'argument_reporter_string_number':
        case 'argument_reporter_boolean':
            return {
                kind: 'param',
                name: fieldValue(block, 'VALUE'),
                valueType: opcode === 'argument_reporter_boolean' ? TYPE_BOOLEAN : TYPE_UNKNOWN
            };
        case 'data_variable': {
            const id = fieldId(block, 'VARIABLE');
            return {
                kind: 'var',
                varId: id,
                varName: fieldValue(block, 'VARIABLE'),
                valueType: this.isNumberVar(id) ? TYPE_NUMBER : TYPE_UNKNOWN
            };
        }
        case 'data_listcontents':
            return {
                kind: 'listContents',
                listId: fieldId(block, 'LIST'),
                listName: fieldValue(block, 'LIST'),
                valueType: TYPE_STRING
            };
        case 'data_itemoflist':
            return {
                kind: 'listItem',
                listId: fieldId(block, 'LIST'),
                listName: fieldValue(block, 'LIST'),
                index: this.expr(this.inputBlock(block, 'INDEX'), TYPE_UNKNOWN),
                valueType: TYPE_UNKNOWN
            };
        case 'data_itemnumoflist':
            return {
                kind: 'listItemNum',
                listId: fieldId(block, 'LIST'),
                listName: fieldValue(block, 'LIST'),
                item: this.expr(this.inputBlock(block, 'ITEM'), TYPE_UNKNOWN),
                valueType: TYPE_NUMBER
            };
        case 'data_lengthoflist':
            return {
                kind: 'listLength',
                listId: fieldId(block, 'LIST'),
                listName: fieldValue(block, 'LIST'),
                valueType: TYPE_NUMBER
            };
        case 'data_listcontainsitem':
            return {
                kind: 'listContains',
                listId: fieldId(block, 'LIST'),
                listName: fieldValue(block, 'LIST'),
                item: this.expr(this.inputBlock(block, 'ITEM'), TYPE_UNKNOWN),
                valueType: TYPE_BOOLEAN
            };
        case 'control_get_counter':
            return {kind: 'counter', valueType: TYPE_NUMBER};
        case 'operator_add':
        case 'operator_subtract':
        case 'operator_multiply':
        case 'operator_divide':
        case 'operator_mod':
            return this.binaryNumber(opcode, block);
        case 'operator_round':
            return {
                kind: 'unary',
                op: 'round',
                value: this.expr(this.inputBlock(block, 'NUM'), TYPE_NUMBER),
                valueType: TYPE_NUMBER
            };
        case 'operator_mathop':
            return {
                kind: 'mathop',
                operator: fieldValue(block, 'OPERATOR'),
                value: this.expr(this.inputBlock(block, 'NUM'), TYPE_NUMBER),
                valueType: TYPE_NUMBER
            };
        case 'operator_lt':
        case 'operator_equals':
        case 'operator_gt':
            return {
                kind: 'compare',
                op: opcode === 'operator_lt' ? '<' : opcode === 'operator_gt' ? '>' : '===',
                left: this.expr(this.inputBlock(block, 'OPERAND1'), TYPE_UNKNOWN),
                right: this.expr(this.inputBlock(block, 'OPERAND2'), TYPE_UNKNOWN),
                valueType: TYPE_BOOLEAN
            };
        case 'operator_and':
        case 'operator_or':
            return {
                kind: 'logic',
                op: opcode === 'operator_and' ? '&&' : '||',
                left: this.expr(this.inputBlock(block, 'OPERAND1'), TYPE_BOOLEAN),
                right: this.expr(this.inputBlock(block, 'OPERAND2'), TYPE_BOOLEAN),
                valueType: TYPE_BOOLEAN
            };
        case 'operator_not':
            return {
                kind: 'not',
                value: this.expr(this.inputBlock(block, 'OPERAND'), TYPE_BOOLEAN),
                valueType: TYPE_BOOLEAN
            };
        case 'operator_random':
            return {
                kind: 'random',
                from: this.expr(this.inputBlock(block, 'FROM'), TYPE_NUMBER),
                to: this.expr(this.inputBlock(block, 'TO'), TYPE_NUMBER),
                valueType: TYPE_NUMBER
            };
        case 'operator_join':
            return {
                kind: 'join',
                left: this.expr(this.inputBlock(block, 'STRING1'), TYPE_STRING),
                right: this.expr(this.inputBlock(block, 'STRING2'), TYPE_STRING),
                valueType: TYPE_STRING
            };
        case 'operator_letter_of':
            return {
                kind: 'letterOf',
                letter: this.expr(this.inputBlock(block, 'LETTER'), TYPE_NUMBER),
                string: this.expr(this.inputBlock(block, 'STRING'), TYPE_STRING),
                valueType: TYPE_STRING
            };
        case 'operator_length':
            return {
                kind: 'strLength',
                string: this.expr(this.inputBlock(block, 'STRING'), TYPE_STRING),
                valueType: TYPE_NUMBER
            };
        case 'operator_contains':
            return {
                kind: 'contains',
                haystack: this.expr(this.inputBlock(block, 'STRING1'), TYPE_STRING),
                needle: this.expr(this.inputBlock(block, 'STRING2'), TYPE_STRING),
                valueType: TYPE_BOOLEAN
            };
        case 'motion_xposition':
            return {kind: 'x', valueType: TYPE_NUMBER};
        case 'motion_yposition':
            return {kind: 'y', valueType: TYPE_NUMBER};
        case 'motion_direction':
            return {kind: 'direction', valueType: TYPE_NUMBER};
        case 'looks_size':
            return {kind: 'size', valueType: TYPE_NUMBER};
        case 'looks_costumenumbername':
            if (String(fieldValue(block, 'NUMBER_NAME') || 'number').toLowerCase() === 'number') {
                return {kind: 'costumeNumber', valueType: TYPE_NUMBER};
            }
            return this.opaqueExpr(opcode, hint);
        case 'sensing_touchingobject':
            return {
                kind: 'touching',
                object: this.touchingOption(block),
                valueType: TYPE_BOOLEAN
            };
        default:
            return this.opaqueExpr(opcode, hint);
        }
        return {kind: 'const', value: 0, valueType: TYPE_NUMBER};
    }

    binaryNumber (opcode, block) {
        const map = {
            operator_add: '+',
            operator_subtract: '-',
            operator_multiply: '*',
            operator_divide: '/',
            operator_mod: 'mod'
        };
        return {
            kind: 'binary',
            op: map[opcode],
            left: this.expr(this.inputBlock(block, 'NUM1'), TYPE_NUMBER),
            right: this.expr(this.inputBlock(block, 'NUM2'), TYPE_NUMBER),
            valueType: TYPE_NUMBER
        };
    }

    generateScript (topId) {
        const top = this.getBlock(topId);
        if (!top) this.fail('missing top block');
        let startId = topId;
        let hat = null;
        if (this.opcodes.isHat(top.opcode)) {
            hat = top.opcode;
            if (top.opcode === 'procedures_definition') {
                const prototype = this.inputBlock(top, 'custom_block');
                const proccode = prototype && prototype.mutation && prototype.mutation.proccode;
                if (proccode) this.ensureProcedure(proccode);
            }
            startId = top.next;
        } else if (!this.opcodes.isCommand(top.opcode) && !this.opcodes.isReporter(top.opcode)) {
            if (this._opaqueUnknown) {
                hat = top.opcode;
                startId = top.next;
            } else {
                this.fail(`unsupported top opcode ${top.opcode}`, top.opcode);
            }
        }
        const body = this.stack(startId);
        return {
            topId,
            hat,
            body,
            procedures: this.procedures,
            numberVars: this.numberVars
        };
    }
}

const generate = (blocks, topId) => {
    const gen = new IRGenerator(blocks);
    try {
        const ir = gen.generateScript(topId);
        return {success: true, ir, numberVars: gen.numberVars};
    } catch (e) {
        if (e instanceof CompileError || e.name === 'CompileError') {
            return {success: false, reason: e.message, opcode: e.opcode};
        }
        throw e;
    }
};

module.exports = {
    generate,
    IRGenerator,
    CompileError,
    TYPE_NUMBER,
    TYPE_STRING,
    TYPE_BOOLEAN,
    TYPE_UNKNOWN
};
