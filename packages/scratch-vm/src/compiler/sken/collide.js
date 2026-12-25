const {STAGE_X, STAGE_Y} = require('./ir');

/** Costume size unknown: treat diagonal as 100 until a skin exists. */
const DEFAULT_DIAGONAL = 100;
/** ~2 * typical radius (size 100, diagonal 100 → r=50), or 64. */
const CELL = 64;

let hashStamp = 1;

const beginFrame = () => {
    hashStamp++;
};

const costumeDiagonal = (store, row) => {
    const costumes = store.sprite && store.sprite.costumes;
    if (costumes && costumes.length) {
        const c = costumes[store.costume[row] | 0] || costumes[0];
        if (c && c.size && c.size[0] > 0 && c.size[1] > 0) {
            return Math.hypot(c.size[0], c.size[1]);
        }
    }
    return DEFAULT_DIAGONAL;
};

const radius = (store, row) => 0.5 * costumeDiagonal(store, row) * (store.size[row] / 100);

const cellKey = (cx, cy) => ((cx + 4096) * 8192) + (cy + 4096);

const rebuildHash = store => {
    const n = store.liveCount;
    const buckets = Object.create(null);
    let maxR = 0;
    for (let i = 0; i < n; i++) {
        if (!store.alive[i] || !store.visible[i]) continue;
        const r = radius(store, i);
        if (r > maxR) maxR = r;
        const k = cellKey(Math.floor(store.x[i] / CELL), Math.floor(store.y[i] / CELL));
        let b = buckets[k];
        if (!b) {
            b = [];
            buckets[k] = b;
        }
        b.push(i);
    }
    store._hashBuckets = buckets;
    store._hashMaxR = maxR;
    store._hashStamp = hashStamp;
};

const ensureHash = store => {
    if (!store) return;
    if (store._hashStamp !== hashStamp || !store._hashBuckets) rebuildHash(store);
};

const circlesHit = (a, i, b, j) => {
    const r = radius(a, i) + radius(b, j);
    const dx = a.x[i] - b.x[j];
    const dy = a.y[i] - b.y[j];
    return (dx * dx) + (dy * dy) <= r * r;
};

const touchingSprite = (store, row, other) => {
    if (!other) return false;
    ensureHash(other);
    const r = radius(store, row);
    const range = Math.ceil((r + (other._hashMaxR || 0)) / CELL) || 1;
    const x = store.x[row];
    const y = store.y[row];
    const cx0 = Math.floor(x / CELL);
    const cy0 = Math.floor(y / CELL);
    const buckets = other._hashBuckets;
    const same = other === store;
    for (let dy = -range; dy <= range; dy++) {
        for (let dx = -range; dx <= range; dx++) {
            const b = buckets[cellKey(cx0 + dx, cy0 + dy)];
            if (!b) continue;
            for (let k = 0; k < b.length; k++) {
                const j = b[k];
                if (same && j === row) continue;
                if (circlesHit(store, row, other, j)) return true;
            }
        }
    }
    return false;
};

const touchingEdge = (store, row) => {
    const r = radius(store, row);
    const ax = store.x[row] < 0 ? -store.x[row] : store.x[row];
    const ay = store.y[row] < 0 ? -store.y[row] : store.y[row];
    return ax + r > STAGE_X || ay + r > STAGE_Y;
};

const mouseXY = src => {
    if (!src) return {x: 0, y: 0};
    if (typeof src.mouseX === 'number' || typeof src.mouseY === 'number') {
        return {x: +src.mouseX || 0, y: +src.mouseY || 0};
    }
    const m = src.ioDevices && src.ioDevices.mouse;
    if (!m) return {x: 0, y: 0};
    return {x: +m.getScratchX() || 0, y: +m.getScratchY() || 0};
};

const touchingMouse = (store, row, mouseOrRuntime) => {
    const m = mouseXY(mouseOrRuntime);
    const r = radius(store, row);
    const dx = store.x[row] - m.x;
    const dy = store.y[row] - m.y;
    return (dx * dx) + (dy * dy) <= r * r;
};

const resolveStore = (runtime, kind, selfStore) => {
    if (!kind || kind === '_mouse_' || kind === '_edge_') return null;
    if (selfStore && selfStore.sprite && selfStore.sprite.name === kind) return selfStore;
    if (!runtime || typeof runtime.getSpriteTargetByName !== 'function') return null;
    const target = runtime.getSpriteTargetByName(kind);
    if (!target || !target.sprite || typeof runtime.getSken !== 'function') return null;
    return runtime.getSken(target.sprite);
};

/**
 * Circle touching: _edge_, _mouse_, or any live row of otherStore.
 * @param {object} store Query table
 * @param {number} row Query row
 * @param {string} kind _mouse_ / _edge_ / sprite name
 * @param {object=} otherStore Other sprite table
 * @param {object=} mouseOrRuntime Mouse coords or Runtime
 * @returns {boolean}
 */
const touching = (store, row, kind, otherStore, mouseOrRuntime) => {
    if (!store || row < 0 || row >= store.liveCount) return false;
    if (!store.alive[row] || !store.visible[row]) return false;
    if (kind === '_edge_') return touchingEdge(store, row);
    if (kind === '_mouse_') return touchingMouse(store, row, mouseOrRuntime);
    return touchingSprite(store, row, otherStore);
};

module.exports = {
    CELL,
    DEFAULT_DIAGONAL,
    costumeDiagonal,
    mouseXY,
    beginFrame,
    rebuildHash,
    radius,
    touching,
    resolveStore
};
