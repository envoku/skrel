/** Shared kernel tick limits. forever is 1 body/frame; these cap bounded loops. */
const KERNEL_BUDGET_MS = 8;
const TURBO_KERNEL_ITERS = 1000000;

const STAGE_X = 240;
const STAGE_Y = 180;

module.exports = {
    KERNEL_BUDGET_MS,
    TURBO_KERNEL_ITERS,
    STAGE_X,
    STAGE_Y
};
