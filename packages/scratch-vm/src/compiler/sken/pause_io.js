/**
 * PAUSE_IO residue stepper for rows waiting on ask/say without stalling the
 * rest of the SoA table. Sets/clears FLAG_PAUSE_IO (bit 0) per row.
 */
const {FLAG_PAUSE_IO} = require('./soa');

const pauseRow = (store, row, meta) => {
    if (!store || row < 0 || row >= store.liveCount) return false;
    store.flags[row] |= FLAG_PAUSE_IO;
    if (!store._pauseQueue) store._pauseQueue = [];
    store._pauseQueue.push({row, meta: meta || null});
    return true;
};

const resumeRow = (store, row) => {
    if (!store || row < 0 || row >= store.liveCount) return false;
    store.flags[row] &= ~FLAG_PAUSE_IO;
    if (store._pauseQueue && store._pauseQueue.length) {
        store._pauseQueue = store._pauseQueue.filter(item => item.row !== row);
    }
    return true;
};

const isPaused = (store, row) => {
    if (!store || row < 0 || row >= store.liveCount) return false;
    return (store.flags[row] & FLAG_PAUSE_IO) !== 0;
};

/**
 * Step queued PAUSE_IO entries. Handler returns true when that row is done.
 * @param {object} store SkenStore
 * @param {function(number, *): boolean} handler Callback per paused row
 * @returns {number} Number of rows resumed
 */
const stepPauseQueue = (store, handler) => {
    if (!store || !store._pauseQueue || !store._pauseQueue.length || typeof handler !== 'function') {
        return 0;
    }
    const remaining = [];
    let resumed = 0;
    for (let i = 0; i < store._pauseQueue.length; i++) {
        const item = store._pauseQueue[i];
        if (item.row >= store.liveCount || !store.alive[item.row]) {
            resumed++;
            continue;
        }
        if (handler(item.row, item.meta)) {
            store.flags[item.row] &= ~FLAG_PAUSE_IO;
            resumed++;
        } else {
            remaining.push(item);
        }
    }
    store._pauseQueue = remaining;
    return resumed;
};

module.exports = {
    pauseRow,
    resumeRow,
    isPaused,
    stepPauseQueue
};
