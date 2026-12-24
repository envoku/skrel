# skrel

Fork of `scratchfoundation/scratch-editor`, rebranded as **skrel**.

Workspace rules: `/www/home_lemon/envoku/AGENTS.md` (highest priority).

- Product name: skrel
- npm scope: `@skrel/*`
- GitHub: `envoku/skrel`
- Keep AGPL-3.0-only
- Do not use Scratch trademarks as product branding
- Keep `.sb3` / Scratch 3 project compatibility unless a change is explicit
- Product VM is **sken** (`packages/scratch-vm/docs/sken.md`, `src/compiler/sken/`). `runtime.sken` defaults on. Leftover JS compiler: `docs/compiler.md`. Do not compile WASM or run full tap on this host; CI is `.github/workflows/skrel-sken.yml`.
- GitHub Pages: `.github/workflows/github-pages.yml` publishes `packages/scratch-gui/build` to https://envoku.github.io/skrel/
