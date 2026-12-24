const test = require('tap').test;

global.window = {};
global.document = {
    createElement: () => ({getContext: () => {}})
};

const RenderWebGL = require('../../src/RenderWebGL');

test('updateDrawableBatch sets pose from SoA without fencing', t => {
    const origSkin = {id: 'orig'};
    const drawable = {
        skin: origSkin,
        pos: null,
        dir: null,
        scale: null,
        vis: null,
        updatePosition (p) {
            this.pos = [p[0], p[1]];
        },
        updateDirection (d) {
            this.dir = d;
        },
        updateScale (s) {
            this.scale = [s[0], s[1]];
        },
        updateVisible (v) {
            this.vis = v;
        }
    };
    const fake = {_allDrawables: {3: drawable}};
    const ids = new Int32Array([3]);
    const soa = {
        x: new Float64Array([40]),
        y: new Float64Array([-20]),
        direction: new Float64Array([180]),
        size: new Float64Array([75]),
        visible: new Uint8Array([1]),
        costume: new Int32Array([0]),
        rotationStyle: new Uint8Array([0])
    };
    RenderWebGL.prototype.updateDrawableBatch.call(fake, ids, soa);
    t.same(drawable.pos, [40, -20]);
    t.equal(drawable.dir, 180);
    t.same(drawable.scale, [75, 75]);
    t.equal(drawable.vis, true);
    t.equal(drawable.skin, origSkin);
    t.end();
});
