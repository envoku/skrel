# Contributing

Default branch is `main`. Issues and pull requests: [envoku/skrel](https://github.com/envoku/skrel).

## Setup

Node.js 24 (`.nvmrc`). Git. From the repo root:

```sh
git clone https://github.com/envoku/skrel.git
cd skrel
npm install
npm start
```

Editor: http://localhost:8601/

## Changes

1. Open an issue, or work from an existing one.
2. Branch from current `main`.
3. Keep `.sb3` opcode and project-format compatibility unless the change is explicit.
4. Conventional Commits (`feat:`, `fix:`, `docs:`, `ci:`, `refactor:`, `test:`, `chore:`). `commitlint` enforces the format. A `feat:` or `fix:` commit is what [semantic-release](Release.md) versions from.
5. Open a pull request against `main`.

## Tests

CI runs on GitHub Actions. Package tests live under `packages/*/test`. sken gates: `.github/workflows/skrel-sken.yml` (`sken_store`, `sken_tick`, `sken_wasm`, `sken_collide`). Leftover JS compiler: `.github/workflows/skrel-compiler.yml`.

Root `npm test` runs every workspace. Prefer the package or workflow that covers the change.

## Layout

| Path | What |
|------|------|
| `packages/scratch-gui` | Editor |
| `packages/scratch-vm` | Runtime; sken is `src/compiler/sken/`, spec is `docs/sken.md` |
| `packages/scratch-blocks` | Blocks |
| `packages/scratch-paint` | Paint |
| `packages/scratch-render` | Stage |
| `docs/` | Architecture and evolution |
