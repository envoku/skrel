const Thread = require('../engine/thread');

/**
 * Run or resume a compiled thread. Never calls the per-block interpreter.
 * @param {Sequencer} sequencer Sequencer
 * @param {Thread} thread Thread with thread.compiled.fn
 */
const executeCompiled = (sequencer, thread) => {
    const helpers = sequencer.runtime.getCompilerHelpers();
    thread.usedCompiler = true;
    if (thread.compiled.sync) {
        thread.compiled.fn(thread, thread.target, helpers);
        thread.status = Thread.STATUS_DONE;
        thread.stack.length = 0;
        return;
    }
    if (!thread.compiledGenerator) {
        thread.compiledGenerator = thread.compiled.fn(thread, thread.target, helpers);
    }
    const result = thread.compiledGenerator.next();
    if (result.done) {
        thread.status = Thread.STATUS_DONE;
        thread.stack.length = 0;
        return;
    }
    if (thread.status === Thread.STATUS_RUNNING) {
        thread.status = Thread.STATUS_YIELD_TICK;
    }
};

module.exports = executeCompiled;
