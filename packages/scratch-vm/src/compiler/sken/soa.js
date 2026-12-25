const INITIAL_CAPACITY = 64;
const EFFECT_COUNT = 7;
const EFFECT_NAMES = [
    'color', 'fisheye', 'whirl', 'pixelate', 'mosaic', 'brightness', 'ghost'
];
const FLAG_PAUSE_IO = 1;
const ROTATION_ALL_AROUND = 0;
const ROTATION_LEFT_RIGHT = 1;
const ROTATION_NONE = 2;

const rotationStyleToInt = style => {
    if (style === 'left-right') return ROTATION_LEFT_RIGHT;
    if (style === "don't rotate") return ROTATION_NONE;
    return ROTATION_ALL_AROUND;
};

class SkenStore {
    /**
     * SoA table for one sprite: original at row 0 plus clones.
     * @param {object} sprite Parent sprite
     */
    constructor (sprite) {
        this.sprite = sprite;
        this.capacity = INITIAL_CAPACITY;
        this.liveCount = 0;
        this.varColumns = Object.create(null);
        this.listColumns = Object.create(null);
        this.hatActive = [];
        this._droppedDrawableIds = [];
        this.layerGroup = null;
        this._alloc(this.capacity);
    }

    _alloc (cap) {
        this.x = new Float64Array(cap);
        this.y = new Float64Array(cap);
        this.direction = new Float64Array(cap);
        this.size = new Float64Array(cap);
        this.costume = new Int32Array(cap);
        this.visible = new Uint8Array(cap);
        this.rotationStyle = new Uint8Array(cap);
        this.effects = new Array(EFFECT_COUNT);
        for (let i = 0; i < EFFECT_COUNT; i++) {
            this.effects[i] = new Float64Array(cap);
        }
        this.waitRemaining = new Float64Array(cap);
        this.broadcastWait = new Int32Array(cap);
        this.glideActive = new Uint8Array(cap);
        this.glideDuration = new Float64Array(cap);
        this.glideStartX = new Float64Array(cap);
        this.glideStartY = new Float64Array(cap);
        this.glideTargetX = new Float64Array(cap);
        this.glideTargetY = new Float64Array(cap);
        this.alive = new Uint8Array(cap);
        this.flags = new Uint32Array(cap);
        this.pcBounded = new Int32Array(cap);
        this.rngSeed = new Uint32Array(cap);
        this.drawableId = new Int32Array(cap);
        this.drawableId.fill(-1);
    }

    /**
     * hatActive[hatId][row] as Uint8 columns. Bits [H][N] without packing.
     * @param {number} count Number of hats
     */
    ensureHats (count) {
        if (!this.hatActive) this.hatActive = [];
        while (this.hatActive.length < count) {
            this.hatActive.push(new Uint8Array(this.capacity));
        }
    }

    _grow () {
        const next = this.capacity * 2;
        const prev = {
            x: this.x,
            y: this.y,
            direction: this.direction,
            size: this.size,
            costume: this.costume,
            visible: this.visible,
            rotationStyle: this.rotationStyle,
            effects: this.effects,
            waitRemaining: this.waitRemaining,
            broadcastWait: this.broadcastWait,
            glideActive: this.glideActive,
            glideDuration: this.glideDuration,
            glideStartX: this.glideStartX,
            glideStartY: this.glideStartY,
            glideTargetX: this.glideTargetX,
            glideTargetY: this.glideTargetY,
            alive: this.alive,
            flags: this.flags,
            hatActive: this.hatActive,
            pcBounded: this.pcBounded,
            rngSeed: this.rngSeed,
            drawableId: this.drawableId,
            varColumns: this.varColumns
        };
        this._alloc(next);
        this.hatActive = [];
        for (let h = 0; h < prev.hatActive.length; h++) {
            const col = new Uint8Array(next);
            col.set(prev.hatActive[h]);
            this.hatActive.push(col);
        }
        this.x.set(prev.x);
        this.y.set(prev.y);
        this.direction.set(prev.direction);
        this.size.set(prev.size);
        this.costume.set(prev.costume);
        this.visible.set(prev.visible);
        this.rotationStyle.set(prev.rotationStyle);
        for (let i = 0; i < EFFECT_COUNT; i++) {
            this.effects[i].set(prev.effects[i]);
        }
        this.waitRemaining.set(prev.waitRemaining);
        this.broadcastWait.set(prev.broadcastWait);
        this.glideActive.set(prev.glideActive);
        this.glideDuration.set(prev.glideDuration);
        this.glideStartX.set(prev.glideStartX);
        this.glideStartY.set(prev.glideStartY);
        this.glideTargetX.set(prev.glideTargetX);
        this.glideTargetY.set(prev.glideTargetY);
        this.alive.set(prev.alive);
        this.flags.set(prev.flags);
        this.pcBounded.set(prev.pcBounded);
        this.rngSeed.set(prev.rngSeed);
        this.drawableId.set(prev.drawableId);
        this.varColumns = Object.create(null);
        for (const id in prev.varColumns) {
            const col = new Float64Array(next);
            col.set(prev.varColumns[id]);
            this.varColumns[id] = col;
        }
        this.capacity = next;
    }

    ensureVar (id) {
        if (!this.varColumns[id]) {
            this.varColumns[id] = new Float64Array(this.capacity);
        }
        return this.varColumns[id];
    }

    ensureNumericList (id, initialCapacity) {
        if (!this.listColumns[id]) {
            this.listColumns[id] = {
                data: new Float64Array(initialCapacity || 64),
                length: 0
            };
        }
        return this.listColumns[id];
    }

    seedFromTarget (target, row) {
        const r = row || 0;
        if (r >= this.capacity) {
            while (r >= this.capacity) this._grow();
        }
        this.x[r] = target.x;
        this.y[r] = target.y;
        this.direction[r] = target.direction;
        this.size[r] = target.size;
        this.costume[r] = target.currentCostume | 0;
        this.visible[r] = target.visible ? 1 : 0;
        this.rotationStyle[r] = rotationStyleToInt(target.rotationStyle);
        const effects = target.effects;
        if (effects) {
            for (let i = 0; i < EFFECT_COUNT; i++) {
                this.effects[i][r] = effects[EFFECT_NAMES[i]] || 0;
            }
        }
        this.alive[r] = 1;
        this.waitRemaining[r] = 0;
        this.flags[r] = 0;
        if (r === 0 && target.drawableID != null) {
            this.drawableId[0] = target.drawableID | 0;
        }
        if (this.liveCount <= r) this.liveCount = r + 1;
        return r;
    }

    _copyRow (src, dst) {
        this.x[dst] = this.x[src];
        this.y[dst] = this.y[src];
        this.direction[dst] = this.direction[src];
        this.size[dst] = this.size[src];
        this.costume[dst] = this.costume[src];
        this.visible[dst] = this.visible[src];
        this.rotationStyle[dst] = this.rotationStyle[src];
        for (let i = 0; i < EFFECT_COUNT; i++) {
            this.effects[i][dst] = this.effects[i][src];
        }
        this.waitRemaining[dst] = 0;
        this.broadcastWait[dst] = 0;
        this.glideActive[dst] = 0;
        this.glideDuration[dst] = 0;
        this.glideStartX[dst] = 0;
        this.glideStartY[dst] = 0;
        this.glideTargetX[dst] = 0;
        this.glideTargetY[dst] = 0;
        this.alive[dst] = 1;
        this.flags[dst] = 0;
        this.pcBounded[dst] = 0;
        this.rngSeed[dst] = 0;
        this.drawableId[dst] = -1;
        for (let h = 0; h < this.hatActive.length; h++) {
            this.hatActive[h][dst] = 0;
        }
        for (const id in this.varColumns) {
            this.varColumns[id][dst] = this.varColumns[id][src];
        }
    }

    _swapRows (a, b) {
        if (a === b) return;
        const swap = col => {
            const t = col[a];
            col[a] = col[b];
            col[b] = t;
        };
        swap(this.x);
        swap(this.y);
        swap(this.direction);
        swap(this.size);
        swap(this.costume);
        swap(this.visible);
        swap(this.rotationStyle);
        for (let i = 0; i < EFFECT_COUNT; i++) {
            swap(this.effects[i]);
        }
        swap(this.waitRemaining);
        swap(this.broadcastWait);
        swap(this.glideActive);
        swap(this.glideDuration);
        swap(this.glideStartX);
        swap(this.glideStartY);
        swap(this.glideTargetX);
        swap(this.glideTargetY);
        swap(this.alive);
        swap(this.flags);
        swap(this.pcBounded);
        swap(this.rngSeed);
        swap(this.drawableId);
        for (let h = 0; h < this.hatActive.length; h++) {
            swap(this.hatActive[h]);
        }
        for (const id in this.varColumns) {
            swap(this.varColumns[id]);
        }
    }

    /**
     * Append a live row copied from srcRow. Grows capacity ×2 as needed.
     * @param {number} srcRow Row to copy pose from
     * @returns {number} New row index
     */
    appendFrom (srcRow) {
        if (this.liveCount >= this.capacity) this._grow();
        const src = srcRow >= 0 && srcRow < this.liveCount ? srcRow : 0;
        const dst = this.liveCount;
        this._copyRow(src, dst);
        this.liveCount++;
        return dst;
    }

    _dropDrawable (row) {
        if (row <= 0) return;
        const id = this.drawableId[row];
        if (id >= 0) this._droppedDrawableIds.push(id);
        this.drawableId[row] = -1;
    }

    /**
     * Swap-remove one live row. Row 0 (original) is never removed.
     * @param {number} row Index to drop
     */
    removeRow (row) {
        if (row <= 0 || row >= this.liveCount) return;
        const last = this.liveCount - 1;
        if (row !== last) this._swapRows(row, last);
        this._dropDrawable(last);
        this.alive[last] = 0;
        this.liveCount--;
    }

    /**
     * Pack holes with swap-remove so SIMD can walk 0..liveCount.
     * Row 0 stays. Returns how many rows were dropped.
     * @returns {number} Removed count
     */
    compact () {
        const before = this.liveCount;
        let i = 0;
        while (i < this.liveCount) {
            if (this.alive[i] || i === 0) {
                if (i === 0) this.alive[0] = 1;
                i++;
                continue;
            }
            const last = this.liveCount - 1;
            if (i === last) {
                this._dropDrawable(last);
                this.alive[last] = 0;
                this.liveCount--;
                break;
            }
            this._swapRows(i, last);
            this._dropDrawable(last);
            this.alive[last] = 0;
            this.liveCount--;
        }
        if (this.liveCount < 1) {
            this.alive[0] = 1;
            this.liveCount = 1;
        }
        return before - this.liveCount;
    }

    /**
     * Drop clone rows; keep row 0. Re-seed pose from the original if given.
     * @param {object=} target Original rendered target
     */
    resetToOriginal (target) {
        const n = this.liveCount;
        for (let r = 1; r < n; r++) {
            this._dropDrawable(r);
            this.alive[r] = 0;
        }
        this.liveCount = 1;
        this.alive[0] = 1;
        for (let h = 0; h < this.hatActive.length; h++) {
            this.hatActive[h].fill(0);
        }
        this.pcBounded[0] = 0;
        this.waitRemaining[0] = 0;
        this.broadcastWait[0] = 0;
        this.glideActive[0] = 0;
        this.glideDuration[0] = 0;
        this.flags[0] = 0;
        this.rngSeed[0] = 0;
        if (target) this.seedFromTarget(target, 0);
    }
}

module.exports = {
    SkenStore,
    INITIAL_CAPACITY,
    EFFECT_COUNT,
    EFFECT_NAMES,
    FLAG_PAUSE_IO,
    ROTATION_ALL_AROUND,
    ROTATION_LEFT_RIGHT,
    ROTATION_NONE
};
