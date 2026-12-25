/**
 * WebGPU runner adapter for wgsl.js compute shaders on the shared sken SoA layout.
 * Safely returns null / false when navigator.gpu is absent (e.g. Node or non-GPU browsers).
 */
const {emitWgsl, canEmitWgsl} = require('./wgsl');

const isWebGpuSupported = () =>
    typeof navigator !== 'undefined' && Boolean(navigator && navigator.gpu && typeof navigator.gpu.requestAdapter === 'function');

/**
 * Create a GPU compute pipeline wrapper for a kernel hat's ops.
 * @param {GPUDevice} device WebGPU device
 * @param {Array<object>} ops Lowered KernelOp[]
 * @returns {?object} Runner handle with dispatch(store, hat, dtSec)
 */
const createWgslKernel = (device, ops) => {
    if (!device || !canEmitWgsl(ops)) return null;
    const code = emitWgsl(ops);
    const shaderModule = device.createShaderModule({code});
    const pipeline = device.createComputePipeline({
        layout: 'auto',
        compute: {
            module: shaderModule,
            entryPoint: 'main'
        }
    });

    return {
        code,
        pipeline,
        /**
         * Encode and submit one compute pass over 0..store.liveCount.
         * Expects caller to supply GPUBuffer bindings matching wgsl.js @binding(0..8).
         * @param {object} bindings GPUBuffer map {params, x, y, direction, size, visible, alive, flags, hatActive}
         * @param {number} liveCount Number of active rows
         * @param {number} dtSec Step duration in seconds
         */
        dispatch (bindings, liveCount, dtSec) {
            if (!bindings || liveCount <= 0) return;
            const paramData = new ArrayBuffer(8);
            new Uint32Array(paramData, 0, 1)[0] = liveCount >>> 0;
            new Float32Array(paramData, 4, 1)[0] = dtSec;
            device.queue.writeBuffer(bindings.params, 0, paramData);

            const bindGroup = device.createBindGroup({
                layout: pipeline.getBindGroupLayout(0),
                entries: [
                    {binding: 0, resource: {buffer: bindings.params}},
                    {binding: 1, resource: {buffer: bindings.x}},
                    {binding: 2, resource: {buffer: bindings.y}},
                    {binding: 3, resource: {buffer: bindings.direction}},
                    {binding: 4, resource: {buffer: bindings.size}},
                    {binding: 5, resource: {buffer: bindings.visible}},
                    {binding: 6, resource: {buffer: bindings.alive}},
                    {binding: 7, resource: {buffer: bindings.flags}},
                    {binding: 8, resource: {buffer: bindings.hatActive}}
                ]
            });

            const encoder = device.createCommandEncoder();
            const pass = encoder.beginComputePass();
            pass.setPipeline(pipeline);
            pass.setBindGroup(0, bindGroup);
            pass.dispatchWorkgroups(Math.ceil(liveCount / 64));
            pass.end();
            device.queue.submit([encoder.finish()]);
        }
    };
};

module.exports = {
    isWebGpuSupported,
    createWgslKernel
};
