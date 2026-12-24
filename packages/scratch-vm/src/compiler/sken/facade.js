/**
 * Instance getters/setters on the original only. Never patch RenderedTarget.prototype.
 * @param {object} target Original rendered target
 * @param {object} store SkenStore whose row 0 this target owns
 */
const installFacade = (target, store) => {
    if (!target || !store || target._skenFacade) return;
    target._skenFacade = true;
    const define = (name, getter, setter) => {
        Object.defineProperty(target, name, {
            configurable: true,
            enumerable: true,
            get: getter,
            set: setter
        });
    };
    define('x', () => store.x[0], v => {
        store.x[0] = +v;
    });
    define('y', () => store.y[0], v => {
        store.y[0] = +v;
    });
    define('direction', () => store.direction[0], v => {
        store.direction[0] = +v;
    });
    define('size', () => store.size[0], v => {
        store.size[0] = +v;
    });
    define('visible', () => store.visible[0] !== 0, v => {
        store.visible[0] = v ? 1 : 0;
    });
    define('currentCostume', () => store.costume[0], v => {
        store.costume[0] = v | 0;
    });
};

module.exports = {
    installFacade
};
