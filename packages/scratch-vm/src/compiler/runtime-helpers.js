const Cast = require('../util/cast');
const MathUtil = require('../util/math-util');
const Scratch3LooksBlocks = require('../blocks/scratch3_looks');
const Scratch3DataBlocks = require('../blocks/scratch3_data');

const LIST_LIMIT = Scratch3DataBlocks.LIST_ITEM_LIMIT;

const getVar = (target, id, name) => target.lookupOrCreateVariable(id, name);

const getList = (target, id, name) => target.lookupOrCreateList(id, name);

const num = Cast.toNumber;
const bool = Cast.toBoolean;
const str = Cast.toString;
const compare = Cast.compare;

const mathop = (operator, value) => {
    const n = num(value);
    switch (Cast.toString(operator).toLowerCase()) {
    case 'abs': return Math.abs(n);
    case 'floor': return Math.floor(n);
    case 'ceiling': return Math.ceil(n);
    case 'sqrt': return Math.sqrt(n);
    case 'sin': return parseFloat(Math.sin((Math.PI * n) / 180).toFixed(10));
    case 'cos': return parseFloat(Math.cos((Math.PI * n) / 180).toFixed(10));
    case 'tan': return MathUtil.tan(n);
    case 'asin': return (Math.asin(n) * 180) / Math.PI;
    case 'acos': return (Math.acos(n) * 180) / Math.PI;
    case 'atan': return (Math.atan(n) * 180) / Math.PI;
    case 'ln': return Math.log(n);
    case 'log': return Math.log(n) / Math.LN10;
    case 'e ^': return Math.exp(n);
    case '10 ^': return Math.pow(10, n);
    default: return 0;
    }
};

const random = (from, to) => {
    const nFrom = num(from);
    const nTo = num(to);
    const low = nFrom <= nTo ? nFrom : nTo;
    const high = nFrom <= nTo ? nTo : nFrom;
    if (low === high) return low;
    if (Cast.isInt(from) && Cast.isInt(to)) {
        return low + Math.floor(Math.random() * ((high + 1) - low));
    }
    return (Math.random() * (high - low)) + low;
};

const mod = (a, b) => {
    const n = num(a);
    const modulus = num(b);
    let result = n % modulus;
    if (result / modulus < 0) result += modulus;
    return result;
};

const letterOf = (letter, string) => {
    const index = num(letter) - 1;
    const s = str(string);
    if (index < 0 || index >= s.length) return '';
    return s.charAt(index);
};

const contains = (a, b) => str(a).toLowerCase().includes(str(b).toLowerCase());

const listContents = list => {
    const values = list.value;
    let allSingleLetters = true;
    for (let i = 0; i < values.length; i++) {
        const item = values[i];
        if (!((typeof item === 'string') && (item.length === 1))) {
            allSingleLetters = false;
            break;
        }
    }
    return allSingleLetters ? values.join('') : values.join(' ');
};

const listIndex = (index, length, acceptAll) => Cast.toListIndex(index, length, acceptAll);

const addToList = (list, item) => {
    if (list.value.length < LIST_LIMIT) {
        list.value.push(item);
        list._monitorUpToDate = false;
    }
};

const deleteOfList = (list, indexArg) => {
    const index = listIndex(indexArg, list.value.length, true);
    if (index === Cast.LIST_INVALID) return;
    if (index === Cast.LIST_ALL) {
        list.value = [];
        return;
    }
    list.value.splice(index - 1, 1);
    list._monitorUpToDate = false;
};

const insertAtList = (list, indexArg, item) => {
    const index = listIndex(indexArg, list.value.length + 1, false);
    if (index === Cast.LIST_INVALID) return;
    if (index > LIST_LIMIT) return;
    list.value.splice(index - 1, 0, item);
    if (list.value.length > LIST_LIMIT) {
        list.value.pop();
    }
    list._monitorUpToDate = false;
};

const replaceItemOfList = (list, indexArg, item) => {
    const index = listIndex(indexArg, list.value.length, false);
    if (index === Cast.LIST_INVALID) return;
    list.value[index - 1] = item;
    list._monitorUpToDate = false;
};

const itemOfList = (list, indexArg) => {
    const index = listIndex(indexArg, list.value.length, false);
    if (index === Cast.LIST_INVALID) return '';
    return list.value[index - 1];
};

const itemNumOfList = (list, item) => {
    for (let i = 0; i < list.value.length; i++) {
        if (compare(list.value[i], item) === 0) return i + 1;
    }
    return 0;
};

const listContains = (list, item) => {
    if (list.value.indexOf(item) >= 0) return true;
    for (let i = 0; i < list.value.length; i++) {
        if (compare(list.value[i], item) === 0) return true;
    }
    return false;
};

const say = (runtime, target, type, message) => {
    runtime.emit(Scratch3LooksBlocks.SAY_OR_THINK, target, type, message);
};

const createClone = (runtime, utilTarget, option) => {
    const name = str(option);
    let cloneTarget = name === '_myself_' ? utilTarget : runtime.getSpriteTargetByName(name);
    if (!cloneTarget) return;
    const newClone = cloneTarget.makeClone();
    if (newClone) {
        runtime.addTarget(newClone);
        newClone.goBehindOther(cloneTarget);
    }
};

const deleteThisClone = (runtime, target) => {
    if (target.isOriginal) return;
    runtime.disposeTarget(target);
    runtime.stopForTarget(target);
};

/**
 * Shared runtime object passed into generated functions as `rt`.
 * @param {Runtime} runtime VM runtime
 * @returns {object} helper bag
 */
const createHelpers = runtime => ({
    Cast,
    num,
    bool,
    str,
    compare,
    mathop,
    random,
    mod,
    letterOf,
    contains,
    getVar,
    getList,
    listContents,
    addToList,
    deleteOfList,
    insertAtList,
    replaceItemOfList,
    itemOfList,
    itemNumOfList,
    listContains,
    say: (target, type, message) => say(runtime, target, type, message),
    createClone: (target, option) => createClone(runtime, target, option),
    deleteThisClone: target => deleteThisClone(runtime, target),
    stopAll: () => runtime.stopAll(),
    stopOtherTargetThreads: (target, thread) => runtime.stopForTarget(target, thread),
    now: () => runtime.currentMSecs,
    stepId: () => runtime._stepId,
    requestRedraw: () => runtime.requestRedraw(),
    oncePerStep (thread) {
        const sid = runtime._stepId;
        const target = thread.target;
        const key = thread.topBlock;
        if (!target._ccTicks) target._ccTicks = Object.create(null);
        if (target._ccTicks[key] === sid) return true;
        target._ccTicks[key] = sid;
        return false;
    },
    updateCurrentMSecs: () => runtime.updateCurrentMSecs(),
    getCounter: () => runtime._primitives.control_get_counter(),
    incrCounter: () => runtime._primitives.control_incr_counter(),
    clearCounter: () => runtime._primitives.control_clear_counter(),
    LIST_ALL: Cast.LIST_ALL,
    LIST_INVALID: Cast.LIST_INVALID,
    WARP_TIME: 500
});

module.exports = {
    createHelpers
};
