const findKernelHat = (sprite, topId) => {
    if (!sprite) return null;
    const ir = sprite.getSkenIR();
    if (!ir) return null;
    const hats = ir.hats;
    for (let i = 0; i < hats.length; i++) {
        if (hats[i].topId === topId && hats[i].kernel) return hats[i];
    }
    return null;
};

const stampHatRows = (store, hat, row) => {
    if (!store || !hat) return;
    store.ensureHats(hat.id + 1);
    hat.pc = 0;
    const col = store.hatActive[hat.id];
    if (typeof row === 'number') {
        if (row >= 0 && row < store.liveCount) col[row] = 1;
        return;
    }
    const n = store.liveCount;
    const alive = store.alive;
    for (let i = 0; i < n; i++) {
        if (alive[i]) col[i] = 1;
    }
};

const stampStartAsClone = (runtime, sprite, row) => {
    if (!runtime || !runtime.sken || !sprite) return;
    const ir = sprite.getSkenIR();
    if (!ir) return;
    const store = runtime.getSken(sprite);
    if (!store) return;
    for (let i = 0; i < ir.hats.length; i++) {
        const hat = ir.hats[i];
        if (hat.opcode === 'control_start_as_clone' && hat.kernel) {
            stampHatRows(store, hat, row);
        }
    }
};

const tryKernelHat = (runtime, target, topId) => {
    if (!runtime.sken || !target || target.isStage) return false;
    const hat = findKernelHat(target.sprite, topId);
    if (!hat) return false;
    const store = runtime.getSken(target.sprite);
    if (!store) return false;
    const row = target.isOriginal ? void 0 : target._skenRow;
    stampHatRows(store, hat, row);
    return true;
};

const shouldSkipThread = (runtime, target, topId, opts) => {
    if (!runtime.sken) return false;
    if (opts && (opts.stackClick || opts.updateMonitor)) return false;
    if (!target || target.isStage) return false;
    return Boolean(findKernelHat(target.sprite, topId));
};

module.exports = {
    findKernelHat,
    stampHatRows,
    stampStartAsClone,
    tryKernelHat,
    shouldSkipThread
};
