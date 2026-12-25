# Architecture

skrel is an npm workspaces monorepo. `@skrel/gui` is the editor. `@skrel/vm` loads and ticks projects. `@skrel/render` draws the stage.

```
@skrel/gui
  @skrel/blocks     workspace + opcodes
  @skrel/vm         .sb3, sken tick, residue threads
  @skrel/paint      costume editor
  @skrel/render     WebGL draw
    @skrel/svg-renderer
  @skrel/storage    assets
```

The VM specification is [sken.md](../packages/scratch-vm/docs/sken.md). Next work on the machine: [evolution](evolution.md).

## Layers

```
.sb3 / Scratch 3 blocks     syntax (frozen shape)
IR  KernelOp[]              language-agnostic hat body
SoA SkenStore columns       truth for pose, flags, numeric state
tick(dtSec)                 one pass per vsync, every table
backend                    JS scan | WASM SIMD | WGSL
```

Scratch opcode names, hat shapes, clones, broadcasts, and wait stay. The editor edits blocks. The kernel scans columns.

## Syntax

Project files are Scratch 3 `.sb3`. Opcode and format compatibility stay unless a change is explicit. Block grammar stays Scratch-shaped. New behaviour is lowered behind existing blocks.

Unknown opcodes become `{kind:'opaque'}` in sken IR (`compiler/sken/opcodes.js`, `opaqueUnknown`). The leftover JS compiler fail-closes on `compiler/opcodes.js`.

## Data

One `SkenStore` per sprite (original + clones). `sprite.clones[0]` is row 0. Stage is a 1-row table. Cross-sprite `create clone of A` appends a row on A.

Capacity starts at 64, grow ×2. Global live cap 32768 (`runtime.MAX_CLONES`). Compact is swap-remove over `0..liveCount`. Row 0 is never dropped. Editor pose on the original goes through `installFacade`.

Columns (v1.1):

```
x, y, direction, size          Float64Array
costume, visible, rotationStyle Int32 / Uint8
effects[7]                     Float64Array
waitRemaining                  Float64Array   seconds
alive                          Uint8Array
flags                          Uint32Array    FLAG_PAUSE_IO = 1
hatActive                      Uint8 [hatId][row]
pcBounded                      Int32Array
drawableId                     Int32Array     -1 until a drawable exists
var_<id>                       Float64Array   sprite-local numeric
packed numeric lists           Float64Array
```

Kernel writes `x`/`y` then clamp ±240/±180. Numbers are f64. Inner WASM loop is `f64x2` pairs plus a scalar tail.

## Compile

```
blocks
  → IRGenerator(blocks, sken/opcodes.js)
  → lower.js  KernelOp[]
  → module.js compileFusedModule   WASM  tick(dtSec)
  → tick.js                        JS scan if SIMD probe fails
  → wgsl.js / wgsl_runner.js       same SoA, compute shader
```

Hats with any opaque node, dynamic clone names, non-local variables, or strings run on threads for that whole hat. A hat is kernel or threads, never a WASM+JS splice.

Rebuild the fused module when kernel IR changes (block edit or load). One WASM function per kernel hat; `tick` dispatches all of them. Import is `env.abort` only. Spawn, kill, broadcast, and draw-dirty are rings in linear memory. JS after `tick` grows, compacts, and materializes drawables.

`runtime.sken` defaults on. `VirtualMachine.setSken(false)` runs leftover jsgen instead ([compiler.md](../packages/scratch-vm/docs/compiler.md)).

## Frame

Clock is vsync. `dtSec = currentStepTime / 1000`. sken ignores compatibility-mode 30 TPS.

```
Runtime._step
  _stepId++
  edge hats (startHats; kernel hats stamp hatActive)
  drainSpawnQueue()
  _tickSken()              module.tick(dtSec) or JS scan
  _compactSkenStores()
  sequencer.stepThreads()  residue + non-kernel
  _uploadSkenDrawables()   updateDrawableBatch
  renderer.draw()
```

`forever` runs its body once per frame. Bounded `repeat` / `while` / `repeat until` share `pcBounded`; trip cap is `KERNEL_BUDGET_MS` (8) or `TURBO_KERNEL_ITERS` under `turboMode`. `wait 1` is 60 frames at 60 Hz. Spawn enqueued this frame starts next kernel pass.

Kernel hats stamp `hatActive` and do not allocate a `Thread`. Stage stack-click, monitors, and opaque hats still use threads.

`Runtime.getSkenStats()` reports `liveCount`, `backend` (`wasm` or `js-scan`), `kernelNs`, `uploadNs`, `pauseIo`.

## Collision and draw

Default touching is a circle: radius `0.5 * costumeDiagonal * size/100` (default diagonal 100), spatial hash cell 64, targets `_edge_`, `_mouse_`, named sprite tables. v1.1 rebuilds that hash inside WASM `tick`. Pixel silhouette is an opt-in JS query.

`RenderWebGL.updateDrawableBatch(ids, soa)` uploads pose, direction, scale, visible. Drain copies the original skin onto new clone drawables. Compact destroys dropped drawables.

## Residue

Threads (interpreter or leftover jsgen) run:

- strings and mixed-type lists
- `ask` / `say` (`FLAG_PAUSE_IO` on that row)
- pen, audio, extensions
- pixel silhouette
- hats the kernel cannot emit

jsgen is that residue path. It is not a second numeric compiler.

## GUI

`@skrel/gui` is the React editor (webpack). Playground builds use `npm run build:dev -w @skrel/gui`. Playground `publicPath` is `''` so the same `build/` tree works on GitHub Pages and on `skrel.webide.site`.
