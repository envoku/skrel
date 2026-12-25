# Architecture

skrel is an npm workspaces monorepo. The editor is `@skrel/gui`. Loaded projects run in `@skrel/vm`. The stage is `@skrel/render`.

```
@skrel/gui
  @skrel/blocks     workspace + opcodes
  @skrel/vm         load .sb3, tick, clones
  @skrel/paint      costume editor
  @skrel/render     WebGL draw
    @skrel/svg-renderer
  @skrel/storage    assets
```

## Runtime (sken)

sken is the VM. Scratch 3 blocks and `.sb3` are the syntax. Opcode names, hats, clones, broadcasts, and wait stay.

Each non-stage sprite is one column table (`SkenStore`): original plus clones as rows. One WASM module for the project exports `tick(dtSec)` over every table in one linear memory. SIMD-less browsers use the JS scan in `tick.js`. Kernel hats do not allocate a `Thread`.

Stage hats, strings, `ask`/`say`, pen, audio, extensions, pixel silhouette, and other non-kernel work stay on the thread sequencer. The leftover JS compiler covers that residue: [compiler.md](../packages/scratch-vm/docs/compiler.md).

Full specification: [sken.md](../packages/scratch-vm/docs/sken.md). Code: `packages/scratch-vm/src/compiler/sken/`.

`runtime.sken` defaults on. `VirtualMachine.setSken(false)` runs the leftover JS compiler instead.

## Frame

```
Runtime._step
  edge hats
  drain spawn queue
  sken tick
  compact tables
  sequencer.stepThreads
  upload drawables
  renderer.draw
```

Clock is vsync. `dtSec = currentStepTime / 1000`. Instance clone cap with sken on is 32768.

## Project files

`.sb3` load and save keep Scratch 3 opcode and format compatibility unless a change is explicit. Block grammar stays Scratch-shaped.

## GUI

`@skrel/gui` is the React editor (webpack). Playground builds use `npm run build:dev -w @skrel/gui`. `publicPath` is empty so the same `build/` tree works on Pages and on `skrel.webide.site`.
