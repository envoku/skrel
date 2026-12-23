const Thread = require('../engine/thread');

/**
 * Run or resume a compiled thread. Never calls the per-block interpreter.
 * @param {Sequencer} sequencer Sequencer
 * @param {Thread} thread Thread with thread.compiled.fn
 */
const executeCompiled = (sequencer, thread) => {
    const runtime = sequencer.runtime;
    const helpers = runtime.getCompilerHelpers();
    thread.usedCompiler = true;
    const stepId = runtime._stepId;
    const isForever = thread.compiled && typeof thread.compiled.source === 'string' &&
        thread.compiled.source.indexOf('oncePerStep') !== -1;
    if (thread._compiledYieldStep === stepId || thread._cs === stepId ||
        (isForever && runtime._compiledForeverRan)) {
        thread.status = Thread.STATUS_YIELD_TICK;
        return;
    }
    thread._compiledYieldStep = stepId;
    if (isForever) runtime._compiledForeverRan = true;
    const fn = thread.compiled.fn;
    const out = thread.compiledGenerator || fn(thread, thread.target, helpers);
    if (out && typeof out.next === 'function') {
        thread.compiledGenerator = out;
        const result = out.next();
        if (result.done) {
            thread.status = Thread.STATUS_DONE;
            thread.stack.length = 0;
            return;
        }
        thread.status = Thread.STATUS_YIELD_TICK;
        return;
    }
    if (thread.status === Thread.STATUS_YIELD_TICK || thread._cs === stepId) {
        thread.status = Thread.STATUS_YIELD_TICK;
        return;
    }
    thread.status = Thread.STATUS_DONE;
    thread.stack.length = 0;
};

module.exports = executeCompiled;
