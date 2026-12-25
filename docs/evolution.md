# Runtime evolution

sken v1.1 is a fused table kernel with a Scratch 3 frontend: one SoA per sprite, one WASM module, `tick(dtSec)` over every table. The next work is to make that kernel the general machine, then grow what it covers and how large it runs.

Spec for the current kernel: [sken.md](../packages/scratch-vm/docs/sken.md). Layout: [architecture](architecture.md).

## Machine

Three pieces:

| Piece | Role |
|-------|------|
| Frontend | Scratch 3 blocks / `.sb3`. Opcode table in `sken/opcodes.js`. |
| Schema | Column tables. A sprite is a species: scripts + costumes + one `SkenStore`. |
| Backends | Emitters over the same `KernelOp[]` and the same bytes: JS scan, WASM SIMD, WGSL. |

A numeric hat joins the kernel when every node is a column read/write, a ring write (spawn, kill, broadcast), or a hash query in that memory. Host calls, strings, and mixed types keep the whole hat on threads.

The bound on CPU WASM SIMD is cache and fill rate at 10 000–32 768 live rows, 60 fps. GPU uses the same IR and layout; scale follows VRAM bandwidth and fill rate.

## Generalize

Scratch stays the language. The kernel is a vsync scan of typed columns. Scratch opcodes are the current frontend.

- **Opcode table is data.** `isSupported` / `opaqueUnknown` decide frontend membership. A new numeric block is a new IR kind plus column (or ring) plus emit. The tick loop does not grow a per-opcode interpreter.
- **Columns are the schema.** Sprite-local numeric variables and packed homogeneous lists are already extra `Float64Array`s. Further numeric state (timers, counters, extra pose) is another column, not a field on `RenderedTarget`.
- **One module, all species.** Hats are functions. Tables are rows. Stage is already a 1-row table. Per-script WASM and per-row imports stay rejected.
- **Promotion is all-or-nothing per hat.** Opaque anywhere in a hat → threads for that hat. No mixed splice. Demotion is the same rule run after a block edit.
- **Sprite is a shell.** Row 0 is the original; later clones are rows. `RenderedTarget` and `Thread` stay editor-facing. Kernel hats never allocate a `Thread`.

Work here is lowering and schema, not a second VM.

## Expand

Coverage, population, and backends grow on that machine.

**Coverage.** Lower remaining numeric Scratch that already fits columns: more homogeneous list ops, numeric sensing, motion/looks that write existing pose and effects. Pen, audio, extensions, pixel silhouette, `ask`/`say`, and mixed lists stay on the scalar path until they have a column or ring encoding.

**Population.** Store grow ×2, global cap 32768. Spawn-ring overflow grows JS arrays and re-enters `tick` once (sken open choice). Draw stays `updateDrawableBatch`. Circle hash stays in the same memory.

**Backends.** `tick.js` is SIMD-less fallback only. `module.js` is the CPU kernel. `wgsl.js` / `wgsl_runner.js` emit and dispatch compute on the same SoA; hook that adapter into `Runtime._step` when a `GPUDevice` exists. Prefer one heap: GPU reads the same bytes the CPU kernel uses.

Each IR kind is implemented in every backend that claims the kernel, in the same change.

## Evolve

The product identity is the table kernel. The editor keeps Scratch-shaped blocks and `.sb3` readability. Semantic change rides existing opcodes.

```
v1      SoA + JS scan, partial per-hat WASM
v1.1    fused module, full numeric kernel, stage 1-row, WGSL adapter
next    frontend = opcode table; GPU tick on the same heap; more hats in-kernel
```

`setSken(false)` remains the A/B against leftover jsgen. `compilerEnabled` remains the leftover JS compiler switch. The machine is the table kernel.

## Compatibility

- Load and save `.sb3`. Block shape stays.
- Green flag / stop-all zero columns and re-seed row 0; the module stays.
- `MAX_CLONES` 32768 with sken on; 300 with sken off.
- Pixel collision, strings, and sequential story keep working on threads beside the kernel.

## Code

```
packages/scratch-vm/src/compiler/sken/
  opcodes.js   ir.js         lower.js    soa.js
  wasmgen.js   tick.js       hats.js     facade.js
  collide.js   module.js     pause_io.js
  wgsl.js      wgsl_runner.js
```

Gates stay `.github/workflows/skrel-sken.yml` (`sken_store`, `sken_tick`, `sken_wasm`, `sken_collide`). A generalization change that adds an IR kind updates lower, wasmgen, tick, and wgsl together, plus a row in `sken_wasm.js`.
