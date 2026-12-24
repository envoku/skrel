const irgen = require('./irgen');
const {JSGenerator} = require('./jsgen');

/**
 * Compile a script starting at `topId` into JavaScript.
 * Yielding scripts (including forever) become generators; warp-only
 * scripts become plain functions.
 * @param {Blocks} blocks Block container
 * @param {string} topId Top block id (hat or first command)
 * @returns {{success: true, source: string, fn: Function, ir: object}|{success: false, reason: string, opcode: ?string}}
 */
const compile = (blocks, topId) => {
    const generated = irgen.generate(blocks, topId);
    if (!generated.success) {
        return generated;
    }
    const gen = new JSGenerator(generated.ir, {warp: false});
    const source = gen.generate();
    let factory;
    try {
        // Generated source is trusted compiler output, not project text.
        // eslint-disable-next-line no-new-func
        factory = new Function(source);
    } catch (e) {
        return {success: false, reason: `js compile failed: ${e.message}`, opcode: null};
    }
    const fn = factory();
    return {
        success: true,
        source,
        fn,
        sync: !gen.async,
        ir: generated.ir
    };
};

module.exports = compile;
