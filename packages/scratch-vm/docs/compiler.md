# JS compiler

Leftover path for the stage and residue I/O. The product VM is [sken.md](sken.md): Scratch blocks as syntax, SoA + WASM SIMD as the tick.

Kernel hats compile to one stage WASM `tick` ([sken.md](sken.md)). This JS path is residue only: non-kernel hats (strings, `ask`/`say`, monitors, stack-click, pen, audio, pixel collision). Do not emit per-script WASM here.

Supported top-level scripts still compile to JavaScript. The per-block interpreter in `execute.js` stays as the fallback and the semantic oracle.

`runtime.compilerEnabled` defaults to `true`. Set it `false` to force the interpreter. `runtime.sken` defaults to `true`; `setSken(false)` A/Bs this JS path against sken.

## Pipeline

1. `opcodes.js` — hats, commands, and reporters the compiler accepts.
2. `irgen.js` — walk the block graph into IR (stacks, branches, procedures, number-var marks). Default table fail-closes. `IRGenerator(blocks, opcodeTable)` with `opaqueUnknown` is the sken entry.
3. `jsgen.js` — emit a `function` or `function*`.
4. `compile.js` — `new Function` of that source. Output is compiler-generated, not project text.
5. `Blocks.getCompiledScript(topId)` caches success and failure. `_pushThread` attaches `thread.compiled` when the result succeeded.
6. `compiler/execute.js` runs or resumes the compiled function. It never calls interpreter `execute.js`.
7. `runtime-helpers.js` — Scratch number/string/boolean coercion, variables, lists, looks SAY.

An opcode outside the supported set fails compile for that script. The thread stays on the interpreter.

## Codegen rules

- Hats are skipped; the function body starts at the first command after the hat.
- Warp loops with a proven numeric bound become a real JS `for` / `while` with no `yield`, so V8 can JIT them.
- `forever` always compiles as a generator: `while (true) { body; yield; }`. A prefix before `forever` runs only on the first `.next()`.
- Non-warp `repeat` / `repeat until` / `while` yield once per iteration.
- One generator turn per `Runtime._step`, latched on `thread._compiledYieldStep`. Two forever scripts in one step each get a turn.

## Tests

- `test/unit/compiler_semantics.js` — interpreter vs compiled on hats, stacks, if/repeat/forever/repeat-until, warp, coercion, variables, lists, procedures, clones without sensing. Forever cases drive real `runtime._step` and assert equal `n`.
- `test/unit/compiler_500x.js` — one warp arithmetic/control workload; asserts compiled ops/s is at least 500× interpreter and that the compiled run did not enter `execute.js`. Not a sken gate.

GitHub Actions workflow: `.github/workflows/skrel-compiler.yml`. sken tests: `.github/workflows/skrel-sken.yml`.
