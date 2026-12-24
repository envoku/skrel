# sken

| Field | Value |
|------|--------|
| Author | envoku |
| Date | 2026-12-24 |
| Status | Draft |
| License | AGPL-3.0-only |
| Scope | `packages/scratch-vm`; `packages/scratch-render` grows a SoA upload |

sken is the skrel VM: one column table per sprite, scanned every vsync.

The JS compiler in `packages/scratch-vm/src/compiler/` already hits the V8 wall (`compiler_500x.js` ≥500× vs interpreter on warp arithmetic). That number is a scalar microbench. It is not the product.

---

## First principle

**The VM exists to run large clone populations at frame rate.**

Target: **10 000–32 768 live entities, 60 fps**, numeric update + geometric collision + upload/draw inside 16.7 ms. Bound is cache and fill rate.

The machine is one table per sprite, scanned every vsync. `RenderedTarget` + `Thread` + generator `forever` + `startHats` over `executableTargets` cannot hit that bound. Those objects are editor-facing. They are not the tick.

Scratch 3 blocks are the **syntax**. Opcode names, hat shapes, clone/broadcast/wait, sb3 parse stay. The execution model is ours: one body of `forever` per frame, packed f64 columns, geometric touching, spawn = append a row.

---

## Machine

### Table

A table is one `Sprite`: original + every clone (`sprite.clones[0]` is the original). Shared scripts, costumes, variable schema. Stage (`isStage`) stays a singleton scalar. Cross-sprite `create clone of A` appends a row on **A**.

**Every non-stage sprite has a table of size 1…N.** Size 1 still ticks through columns. There is one execution path.

### Store

Source of truth is `SkenStore` (SoA). Capacity power-of-two, start 64, grow ×2, global live cap **32 768** (`_cloneCounter`).

```
x, y, direction, size          Float64Array
costume, visible, rotationStyle Int32 / Uint8
effects[7]                     Float64Array
waitRemaining                  Float64Array   // seconds
alive                          Uint8Array
flags                          Uint32Array    // PAUSE_IO, …
hatActive                      bits [H][N]
var_<id>                       Float64Array   // numeric locals
pcBounded                      Int32Array     // bounded-loop index, one per hat
```

`liveCount` = `alive==1` rows, original included. Compact with swap-remove; SIMD walks `0..liveCount`.

Editor / monitors / drag talk to a facade on the **original** only (`installFacade`, never `RenderedTarget.prototype`). New clones are rows. Materialize a `RenderedTarget` when the editor or a residue op needs that entity.

Kernel writes `x`/`y` then clamp ±240/±180. No `setXY`, no `getFencedPositionOfDrawable`, no `requestTargetsUpdate` per clone.

### Tick (this is the clock)

Clock is vsync. `dtSec = currentStepTime / 1000`. sken ignores `compatibilityMode` 30 TPS.

```
Runtime._step
  _stepId++
  table hat index: set hatActive (O(hats), not O(clones))
  drain last-frame spawn (new rows; set start-as-clone)
  for each table, for each hat in blocks._scripts order:
      tick(hatId, liveCount, dtSec)     // WASM SIMD, else JS column scan
  residue I/O for PAUSE_IO rows / residue ops (ask, say, extensions)
  compact; uploadDrawables
  renderer.draw()
```

`forever` = invoke body **once per frame**. Bounded `repeat`/`while` run with one PC per hat: per-lane mask, trip count = max remaining among live lanes, stop together when the ~8–10 ms kernel budget is gone, resume next frame. `turboMode` raises that iteration cap (`TURBO_KERNEL_ITERS`); it does not run extra `forever` bodies.

Spawn enqueued this frame starts next frame (one kernel pass). `wait 1` is 60 frames at 60 Hz (`waitRemaining` and `dtSec` both seconds).

### Kernel ISA

One PC per hat per table. Lanes that are waiting, dead, inactive, or in I/O still execute the same ops; stores are masked.

```
tick(hatId: i32, n: i32, dtSec: f64)
memory = the columns; grow with capacity
f64 ALU + f64x2; tail lane scalar
imports: abort
```

Numbers are f64 (JS number). Feature-detect `WebAssembly.validate` with `f64x2`; if missing, JS column scan of the same `KernelOp[]`. Random is a per-row LCG.

Hand-written WASM AST → bytes. GHA (`.nvmrc` 24). No Binaryen. Do not compile WASM on the 7.8 GiB host.

### Draw and collide

`RenderWebGL.updateDrawableBatch(ids, soa)` uploads the table. Success metric: **upload+draw 10 000**. Pixel silhouette (`4e4` / `readPixels`) is an opt-in slow query, not the collision model.

Default touching: circle (costume diagonal × size%) + spatial hash. Layer ops stay CPU on the original's draw list.

---

## Front end (blocks → kernels)

`IRGenerator` takes an opcode table. `compile.js` keeps today's table so existing jsgen tests stay. sken passes `compiler/sken/opcodes.js`. Unknown opcode → `{kind:'opaque'}` (the JS path still fail-closes; sken does not).

**Export `IRGenerator`.** Today `irgen.js` only exports `generate` / `CompileError`, and `statement`/`expr` fail the whole script on off-list opcodes (~L94–95, L342–345). Particle projects never reach IR until this changes.

```
packages/scratch-vm/src/compiler/sken/
  opcodes.js   ir.js   lower.js   soa.js
  wasmgen.js   tick.js hats.js    facade.js
  collide.js
```

Hats lower to `KernelOp[]` in statement order. `if` is a mask. Procedures inline when the body is kernel-legal.

### Kernel ops (v1)

Motion: `gotoxy` `setx` `sety` `changexby` `changeyby` `pointindirection` `turnright` `turnleft` `movesteps` `setrotationstyle` `ifonedgebounce` (geometry) `glidesecstoxy`/`glideto` (set `waitRemaining` + lerp columns; no thread yield).

Looks numeric: size, costume **index**, effects, show/hide.

Data: numeric `set`/`change` on locals.

Control: `if` `if_else` `forever` `repeat` `repeat_until` `while` `wait` `create_clone_of` (`_myself_` or constant sprite name → spawn queue) `delete_this_clone` `stop this script` (clear `hatActive`) `broadcast` / `broadcastandwait` (set receiver `hatActive`; wait = until those bits clear, `forever` receivers never clear).

Sensing numeric/geometry: x/y/direction/size/costume index, timer, mouse, mousedown, `touching` `_mouse_`/`_edge_`/named sprite (circle). `operator_random`.

### Residue (I/O, not a second VM)

Residue is a **row flag** (`PAUSE_IO`) plus a small scalar stepper for ops that need the DOM or a string:

- `ask`, `say`/`think` and timed variants
- pixel touching / `sensing_of` / loudness
- lists and strings (`join`, `letter_of`) until v1.1 packed numeric lists
- pen, sound, extensions, cloud
- `create clone of` with a **runtime** name reporter
- monitors, click-in-editor

The rest of that hat, and every other row, stay in the kernel. `forever { change x; ask }` moves 10 000 rows in SIMD; the asking row is paused until the UI completes.

`jsgen` / `engine/execute.js` remain for residue ops and for the stage. They are not how clones move.

---

## Hats without Threads

Intercept `Runtime.startHats`, `RenderedTarget.initDrawable`, `Runtime._pushThread`, green flag, edge hats.

Kernel hats set `hatActive` at table level. They never allocate `Thread`. `broadcastAndWait` completes when that message's `hatActive` is all-zero (and residue I/O for that message is done).

Edge hats: evaluate the condition once per table per `_step`, then stamp live rows.

`executableTargets` keeps originals for the editor. Kernel order is hat order + row index.

---

## API

```js
this.compilerEnabled = true;          // leftover jsgen
this.sken = true;                     // this VM; set false only to A/B against jsgen
this.skenDebug = false;
this.MAX_CLONES = 32768;              // with sken
this.MAX_CLONES_LEGACY = 300;

VirtualMachine.setSken(on)
Sprite.getSkenIR()
Runtime.getSken(sprite)
RenderWebGL.updateDrawableBatch(ids, soa)
Runtime.getSkenStats()                // liveCount, kernelNs, uploadNs, pauseIo, backend wasm|js-scan
```

Tests that need a smaller world use `cloneLimitOverride`. Overlay (`skenDebug` / `?sken=1`): `spriteName  N  kernelNs  pauseIo` — copy has no punctuation.

sb3 schema is unchanged. Green flag: reset columns, seed row 0 from the original's current pose.

---

## Targets

| Metric | Bar |
|--------|-----|
| Live entities | 10 000 typical, 32 768 cap, 60 fps |
| Frame | kernel + collide + upload + draw < 16.7 ms |
| `forever { change x by vx }` | Δx = vx per frame, 10 000 rows, no `Thread` |
| `wait 1` | 60 frames at 60 Hz |
| GHA | 2 000 rows; same invariants |
| `compiler_500x.js` | still 500× for leftover jsgen; not a sken gate |

Memory: one table × 32k × ~12 f64 columns ≈ 3.1 MiB. Cap is **global**, not per table.

---

## Risks

| Risk | Handling |
|------|----------|
| I/O ops (`ask`/`say`) on all rows | `PAUSE_IO` + cap how many residue steppers run per frame (256); positions still kernel |
| Dynamic `create clone of <reporter>` | that op scalar; static names stay kernel |
| SIMD missing | JS column scan, same ISA |
| Draw list of 10k Drawables | `updateDrawableBatch`; instancing is a later render PR on the same SoA |
| Facade on `prototype` | never; original only |

---

## Open questions

1. Packed homogeneous lists in v1 or v1.1.
2. Costume-by-name in-kernel (constant names resolve at analysis; runtime strings pause that row).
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
| Broadcast / glide / bounce | kernel |
| `ask`/`say` | pause that row |
| Numbers | f64 / `f64x2` |
| Cap | global 32768 |
| `runtime.sken` | on; flag off is A/B |

---

## References

- `packages/scratch-vm/docs/compiler.md`
- `packages/scratch-vm/src/compiler/{opcodes,irgen,jsgen,compile,execute}.js`
- `packages/scratch-vm/src/engine/{runtime,sequencer,blocks,execute}.js`
- `packages/scratch-vm/src/sprites/{sprite,rendered-target}.js`
- `packages/scratch-render/src/RenderWebGL.js`
- `.github/workflows/skrel-compiler.yml`, `.nvmrc`

---

## PR plan

Build the fast path. Each PR must keep 1 body/frame and no per-clone `Thread` for kernel hats.

### PR1 — Store + spawn as rows

`soa.js`, `facade.js`. Columns, compact, cap 32768 under the flag. `create clone` appends a row. Original still a `RenderedTarget`.

### PR2 — IR + JS column tick + hat intercept

Parameterized `IRGenerator` + `opaque`. `lower.js` → `KernelOp[]`. `tick.js` JS scan. `hats.js` intercepts `startHats` / `initDrawable` / `_pushThread`. Tests: 1024 rows, `forever { change x }`, zero generators, `wait 1` = 60 frames.

### PR3 — wasmgen

`tick(hatId,n,dtSec)`, `f64x2`, validate fallback, `skrel-sken.yml`. Host does not compile WASM.

### PR4 — Collide + upload

Circle hash; `updateDrawableBatch`; GHA 2k, local-design 10k. Pixel paths stay as queries.

GPU/WGSL is a later backend on this store. No new blocks.
