# sken

| Field | Value |
|------|--------|
| Author | envoku |
| Date | 2026-12-25 |
| Status | v1.1 core shipped (fused WASM module, full kernel, spatial hash, WGSL emitter/runner, PAUSE_IO stepper, live stats) |
| License | AGPL-3.0-only |
| Scope | `packages/scratch-vm`; `packages/scratch-render` SoA upload |

sken is the skrel VM: one column table per non-stage sprite, scanned every vsync.

Scratch 3 blocks / `.sb3` are syntax. Opcode names, hat shapes, clone/broadcast/wait, and parse stay. The tick is ours.

The leftover JS compiler (`compiler.md`) is for the stage and residue I/O. `compiler_500x.js` is a V8 microbench, not a sken gate.

After v1.1 the machine generalizes: opcode table as frontend, columns as schema, backends as emitters over the same bytes. [docs/evolution.md](../../../docs/evolution.md).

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

v1.1: `_tickSken` is `module.tick(dtSec)` over every table in one memory. Spawn/kill rings replace the JS enqueue during the kernel; JS grow/compact/drawables run after `tick`.

### Kernel ISA

`IRGenerator(blocks, sken/opcodes.js)` — unknown opcode → `{kind:'opaque'}`. jsgen still fail-closes on `compiler/opcodes.js`.

Hats lower to `KernelOp[]` (`lower.js`). `if` is a per-row mask. Opaque / dynamic clone names / non-local vars / strings drop that hat to threads.

**v1 kernel** (JS scan + partial wasm): `forever`, `wait`, `if`, `repeat`, `while`, `repeatUntil`, `seq`, `changeX`/`Y`, `setX`/`Y`, `gotoXY`, `setVar`/`changeVar` (sprite-local), `createClone`, `deleteClone`, `stop this script`. Exprs: `const`, `x`, `y`, `var`, `binary`, `unary`, `mathop`, `compare`, `logic`, `not`, `random` (per-row LCG), `touching` (circle, JS).

**v1.1 kernel** is the same IR, plus every numeric column already in the store, compiled to one WASM module for the whole stage. JS scan is SIMD-less fallback only. See [IR → WASM kernel](#ir--wasm-kernel).

`getSkenStats().backend` is `wasm` after any wasm kernel this process, else `js-scan`.

### Draw and collide

`RenderWebGL.updateDrawableBatch(ids, soa)` uploads pose/dir/scale/visible. Drain copies the original skin onto new clone drawables. Compact destroys dropped drawables.

Default touching: circle, radius `0.5 * costumeDiagonal * size/100` (default diagonal 100), spatial hash cell 64. `_edge_`, `_mouse_`, named sprite table. v1.1 rebuilds that hash in WASM memory inside `tick`. Pixel silhouette stays an opt-in JS query.

### Hats

`hats.js` intercepts `startHats` / `_pushThread`. Kernel hats stamp `hatActive` and skip `Thread`. Stage, stack-click, and monitors still use threads. `control_start_as_clone` stamps the new row at drain.

---

## IR → WASM kernel

Other Scratch compilers lower IR to JS. sken lowers **the whole kernel** to one WASM module that ticks every table in one `tick(dtSec)`.

jsgen stays for hats that are not kernel (strings, `ask`/`say`, monitors, stack-click, pen, audio, extensions, pixel silhouette). It is not a second numeric compiler. Per-script WASM is rejected: one module, one memory, all species.

Hand-written WASM AST → bytes (`wasmgen.js`). GHA (`.nvmrc` 24). No Binaryen. Do not compile WASM on the 7.8 GiB host.

### v1 (shipped) — too small

Per-hat module, per-sprite memory. `canEmit` is a subset: `forever` / `wait` / `if` / `seq` / x/y/`gotoxy` / local vars. Loops, clone, stop, random, math, touching stay in `tick.js`. SIMD probe fail → JS scan that hat.

That split is the conservative v1. v1.1 deletes it.

### v1.1 ABI

One instance for the project. Linear memory holds a sprite directory + every `SkenStore` (columns, `hatActive`, LCG, `pcBounded`, spawn/kill rings, circle hash). JS `sync` once per frame; `syncOut` copies dirty columns and live counts.

```
export  memory
export  tick(dtSec)       // all kernel hats, all sprites, this vsync
import  abort             // trap only
```

No other imports. Spawn, kill, broadcast, draw dirty are **rings in memory**. JS after `tick`: grow TypedArrays if a ring overflowed capacity, compact, materialize drawables, upload. Per-row host calls are forbidden; they serialize `f64x2`.

Inner loop stays `f64x2` pairs + scalar tail. Numbers f64.

`canEmit` of a kernel hat is true by construction. `tick.js` runs only when `WebAssembly.validate` of the SIMD probe fails. `hat._skenWasm` becomes the process module, not a per-hat cache.

Stage is a 1-row table. Numeric stage hats use the same `tick`.

### v1.1 emit — full kernel

Everything v1 JS scan already runs, **plus** every numeric column already in the store:

| IR | In WASM |
|----|---------|
| `repeat` / `while` / `repeatUntil` | `pcBounded`; cap `KERNEL_BUDGET_MS` / `TURBO_KERNEL_ITERS` |
| `unary`, `mathop` | f64 / polyfill in the module |
| `random` | per-row LCG column |
| `stop this script` / `other scripts in sprite` | clear `hatActive` / mask |
| `createClone` / `deleteClone` | write spawn/kill rings; bump `liveCount` in pre-grown capacity |
| `touching` (circle, edge, mouse, named sprite) | hash in the same memory, rebuilt in `tick` |
| `pointindirection`, `turn`, `movesteps`, `setrotationstyle`, bounce | `direction` / `x` / `y` |
| glide | `waitRemaining` + target x/y lerp |
| size, show/hide, effects, costume **index** | existing columns |
| costume-by-name | constant-fold at `lower`; dynamic name is not kernel |
| broadcast / `broadcastandwait` | stamp `hatActive` (same table now, mailbox for other sprites); wait is a counter column |
| numeric procedures | wasm functions; string/args-of-unknown-type drop the hat |

Packed homogeneous numeric lists are extra `Float64Array` columns, not JS arrays.

Pixel collision, mixed-type lists, `ask`/`say`, pen, audio, extensions stay threads. They do not keep numeric hats on JS scan.

### Compile grain

Rebuild the module when kernel IR changes (block edit / load). One function per kernel hat, dispatcher in `tick`. Opaque anywhere in a hat → that hat is threads (jsgen / interpreter), never a mixed WASM+JS splice.

Green flag / stop-all zeroes columns and re-seeds row 0; module stays.

### GPU

Same IR, same SoA. WGSL is another `tick` backend on the same memory layout, not a later research track. Ship CPU WASM first only because the emitter already exists; do not wait for a 10k proof to start the GPU layout.

### Gates

`sken_wasm.js`: full kernel hats, same Δ as a JS-scan oracle, including clone + circle touching on ≥1k rows. `compiler_500x.js` is leftover jsgen, not a gate.

---

## Layout

```
packages/scratch-vm/src/compiler/sken/
  opcodes.js   ir.js   lower.js   soa.js
  wasmgen.js   tick.js hats.js    facade.js
  collide.js   module.js pause_io.js wgsl.js
  wgsl_runner.js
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
                                      // live kernelNs / uploadNs / pauseIo
```

sb3 schema is unchanged. Green flag / stop-all reset columns and re-seed row 0 from the original.

---

## Tests and CI

| File | Covers |
|------|--------|
| `test/unit/sken_store.js` | SoA grow, compact, row 0, stage 1-row table, spawn-as-row, cap |
| `test/unit/sken_tick.js` | 1024-row `forever { change x }`, zero kernel threads, `wait 1` ≈ 60 frames, broadcast/lists/pause_io |
| `test/unit/sken_wasm.js` | SIMD probe, fused `WebAssembly.Module` ABI, 1024-row parity, glide/bounce/touching/stop/deleteClone, WGSL |
| `test/unit/sken_collide.js` | circle / edge / mouse, 2k hash + batch upload stub, 1024-row WASM circle hash |

Workflow: `.github/workflows/skrel-sken.yml` (tap those four after `@skrel/svg-renderer` build). jsgen stays on `skrel-compiler.yml`.

---

## v1.1 status

Shipped in v1.1:

- fused single `WebAssembly.Module` / single memory / `tick(dtSec)` (`module.js`, `env.abort` only)
- wasm `canEmit` + emitter for loops (`repeat`/`while`/`repeatUntil`), clone, stop, random, math (incl. 9th-order trig), touching (`_edge_`, `_mouse_`, spatial-hash named sprite)
- stage as 1-row table
- `pointindirection`, `turn`, `movesteps`, `setrotationstyle`, `glide`, `ifonedgebounce`
- looks columns (size, costume index + const-name fold, effects, show/hide)
- broadcast / `broadcastandwait` stamps + cross-sprite mailbox
- numeric procedures (inlined at `lower.js`, depth cap 8)
- packed homogeneous numeric lists (`Float64Array`)
- WGSL emitter (`wgsl.js`) and WebGPU runner adapter (`wgsl_runner.js`) on the same SoA layout
- `PAUSE_IO` row stepper helper (`pause_io.js`)
- live `kernelNs` / `uploadNs` / `pauseIo` in `Runtime.getSkenStats()`

Still threads or deferred:

- pixel silhouette, mixed lists, pen, audio, extensions
- `?sken=1` overlay UI
- GPU-side live device hookup in runtime (adapter exists in `wgsl_runner.js`)

---

## Open questions

1. Spawn-ring overflow: grow JS arrays mid-frame and re-enter `tick`, or cap and drop. Prefer grow + one re-enter.
2. Shared heap vs copied columns for GPU: same bytes, or a second upload. Prefer same bytes.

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
| IR → code | one WASM module, `tick(dtSec)`, all species |
| WASM grain | kernel hat = wasm function; opaque hat = threads |
| JS scan | SIMD-less fallback only |
| Clone / broadcast / touching | rings + hash in the same memory; no per-row import |
| Stage | 1-row table |
| GPU | same SoA / IR, second backend |
| Cap | global 32768 |
| `runtime.sken` | on; flag off is A/B |

---

## References

- `docs/evolution.md` — generalize / expand the kernel
- `docs/architecture.md`
- `packages/scratch-vm/docs/compiler.md`
- `packages/scratch-vm/src/compiler/sken/`
- `packages/scratch-vm/src/compiler/{opcodes,irgen,jsgen,compile,execute}.js`
- `packages/scratch-vm/src/engine/{runtime,sequencer,blocks,execute}.js`
- `packages/scratch-render/src/RenderWebGL.js` (`updateDrawableBatch`)
- `.github/workflows/skrel-sken.yml`, `.nvmrc`
