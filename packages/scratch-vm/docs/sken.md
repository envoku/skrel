# sken

| Field | Value |
|------|--------|
| Author | envoku |
| Date | 2026-12-24 |
| Status | v1 shipped (PRs 1–4) |
| License | AGPL-3.0-only |
| Scope | `packages/scratch-vm`; `packages/scratch-render` SoA upload |

sken is the skrel VM: one column table per non-stage sprite, scanned every vsync.

Scratch 3 blocks / `.sb3` are syntax. Opcode names, hat shapes, clone/broadcast/wait, and parse stay. The tick is ours.

The leftover JS compiler (`compiler.md`) is for the stage and residue I/O. `compiler_500x.js` is a V8 microbench, not a sken gate.

---

## First principle

**The VM exists to run large clone populations at frame rate.**

Target: **10 000–32 768 live entities, 60 fps**, numeric update + geometric collision + upload/draw inside 16.7 ms. Bound is cache and fill rate.

`RenderedTarget` + `Thread` + generator `forever` are editor-facing. Kernel hats never allocate a `Thread`.

---

## Machine (v1)

### Table

One `SkenStore` per `Sprite` (original + clones). `sprite.clones[0]` is the original. Stage (`isStage`) has no table. Cross-sprite `create clone of A` appends a row on **A**.

Every non-stage sprite ticks through columns, including size 1.

### Store (`compiler/sken/soa.js`)

Capacity starts at 64, grow ×2. Global live cap **32 768** (`runtime.MAX_CLONES`). `setSken(false)` restores `MAX_CLONES_LEGACY` (300). Tests may set `cloneLimitOverride`.

```
x, y, direction, size          Float64Array
costume, visible, rotationStyle Int32 / Uint8
effects[7]                     Float64Array
waitRemaining                  Float64Array   // seconds
alive                          Uint8Array
flags                          Uint32Array    // FLAG_PAUSE_IO = 1
hatActive                      Uint8 [hatId][row]
pcBounded                      Int32Array     // remaining trips for repeat
drawableId                     Int32Array     // -1 until a drawable exists
var_<id>                       Float64Array   // numeric sprite-local vars
```

Row 0 is never dropped. Compact is swap-remove so scans walk `0..liveCount`. Editor pose on the original goes through `installFacade` (never `RenderedTarget.prototype`).

Kernel writes `x`/`y` then clamp ±240/±180. No per-clone `setXY` / fence / `requestTargetsUpdate`.

### Tick

Clock is vsync. `dtSec = currentStepTime / 1000`. sken ignores `compatibilityMode` 30 TPS.

```
Runtime._step
  _stepId++
  edge hats (startHats; kernel hats stamp hatActive)
  drainSpawnQueue()          // last-frame spawn; stamp start-as-clone
  _tickSken()                // per table, hats in blocks._scripts order
  _compactSkenStores()
  sequencer.stepThreads()    // stage + residue + non-kernel
  _uploadSkenDrawables()     // updateDrawableBatch
  renderer.draw()
```

`forever` = body **once per frame** (`foreverEnd` yields). Bounded `repeat` / `while` / `repeat until` share `pcBounded`; trip cap is `KERNEL_BUDGET_MS` (8) or `TURBO_KERNEL_ITERS` under `turboMode`. `turboMode` does not run extra `forever` bodies.

Spawn enqueued this frame starts next kernel pass. `wait 1` is 60 frames at 60 Hz.

### Kernel ISA

`IRGenerator(blocks, sken/opcodes.js)` — unknown opcode → `{kind:'opaque'}`. jsgen still fail-closes on `compiler/opcodes.js`.

Hats lower to `KernelOp[]` (`lower.js`). `if` is a per-row mask. `create clone` with a constant name / `_myself_` enqueues a row. Dynamic clone names and non-local vars are not kernel.

**JS scan** (`tick.js`) runs: `forever`, `wait`, `if`, `repeat`, `while`, `repeatUntil`, `seq`, `changeX`/`Y`, `setX`/`Y`, `gotoXY`, `setVar`/`changeVar` (sprite-local), `createClone`, `deleteClone`, `stop this script`. Exprs: `const`, `x`, `y`, `var`, `binary`, `unary`, `mathop`, `compare`, `logic`, `not`, `random` (per-row LCG), `touching` (circle, JS only).

**WASM** (`wasmgen.js`) when `WebAssembly.validate` of `f64.const 0; f64x2.splat` succeeds **and** `canEmit` is true: `change`/`set` X/Y, `gotoXY`, `forever`, `wait`, `if`, `seq`, `setVar`/`changeVar`; exprs `const`/`binary`/`var`/`x`/`y`/`compare`/`logic`/`not`. Export `memory` + `tick(hatId, n, dtSec)`, import `abort`. f64x2 pairs + scalar tail. Loops, clone, stop, random, unary, mathop, touching stay JS.

Hand-written WASM AST → bytes. GHA (`.nvmrc` 24). No Binaryen. Do not compile WASM on the 7.8 GiB host.

`getSkenStats().backend` is `wasm` after any wasm kernel this process, else `js-scan`.

### Draw and collide

`RenderWebGL.updateDrawableBatch(ids, soa)` uploads pose/dir/scale/visible. Drain copies the original skin onto new clone drawables. Compact destroys dropped drawables.

Default touching: circle, radius `0.5 * costumeDiagonal * size/100` (default diagonal 100), spatial hash cell 64. `_edge_`, `_mouse_`, named sprite table. Pixel silhouette stays an opt-in query.

### Hats

`hats.js` intercepts `startHats` / `_pushThread`. Kernel hats stamp `hatActive` and skip `Thread`. Stage, stack-click, and monitors still use threads. `control_start_as_clone` stamps the new row at drain.

---

## Layout

```
packages/scratch-vm/src/compiler/sken/
  opcodes.js   ir.js   lower.js   soa.js
  wasmgen.js   tick.js hats.js    facade.js
  collide.js
```

---

## API

```js
this.compilerEnabled = true;          // leftover jsgen
this.sken = true;                     // this VM; set false to A/B against jsgen
this.skenDebug = false;               // reserved
this.MAX_CLONES = 32768;
this.MAX_CLONES_LEGACY = 300;

VirtualMachine.setSken(on)
Sprite.getSkenIR()
Runtime.getSken(sprite)
Runtime.enqueueSpawn / drainSpawnQueue
RenderWebGL.updateDrawableBatch(ids, soa)
Runtime.getSkenStats()                // liveCount, backend wasm|js-scan
                                      // kernelNs / uploadNs / pauseIo are stubs (0)
```

sb3 schema is unchanged. Green flag / stop-all reset columns and re-seed row 0 from the original.

---

## Tests and CI

| File | Covers |
|------|--------|
| `test/unit/sken_store.js` | SoA grow, compact, row 0, spawn-as-row, cap |
| `test/unit/sken_tick.js` | 1024-row `forever { change x }`, zero kernel threads, `wait 1` ≈ 60 frames |
| `test/unit/sken_wasm.js` | SIMD probe, wasm `canEmit` path, same Δx |
| `test/unit/sken_collide.js` | circle / edge / mouse, 2k hash + batch upload stub |

Workflow: `.github/workflows/skrel-sken.yml` (tap those four after `@skrel/svg-renderer` build). jsgen stays on `skrel-compiler.yml`.

---

## Not in v1

These are in the opcode table or design and still opaque / unused:

- `pointindirection`, `turn`, `movesteps`, `setrotationstyle`, glide, bounce
- looks (size, costume, effects, show/hide)
- broadcast / `broadcastandwait` as kernel stamps
- procedures
- `PAUSE_IO` residue stepper (`ask`/`say`); the flag exists, no UI stepper yet
- packed lists, costume-by-name, GPU/WGSL
- live `kernelNs` / overlay (`?sken=1`)

---

## Open questions

1. Packed homogeneous lists in v1.1.
2. Costume-by-name in-kernel (constant names at analysis).
3. When to turn GPU compute on the same SoA (after CPU 10k is real).

---

## Key decisions

| Decision | Choice |
|----------|--------|
| Goal | 10k–32k @ 60fps on CPU WASM SIMD |
| Syntax | Scratch 3 blocks / sb3 parse |
| Layout | SoA is truth; objects are editor |
| Who ticks columns | every non-stage sprite |
| `forever` | 1 body/frame |
| Collision | circle; pixel is a query |
| `ask`/`say` | pause that row (flag; stepper later) |
| Numbers | f64 / `f64x2` |
| Cap | global 32768 |
| `runtime.sken` | on; flag off is A/B |

---

## References

- `packages/scratch-vm/docs/compiler.md`
- `packages/scratch-vm/src/compiler/sken/`
- `packages/scratch-vm/src/compiler/{opcodes,irgen,jsgen,compile,execute}.js`
- `packages/scratch-vm/src/engine/{runtime,sequencer,blocks,execute}.js`
- `packages/scratch-render/src/RenderWebGL.js` (`updateDrawableBatch`)
- `.github/workflows/skrel-sken.yml`, `.nvmrc`
