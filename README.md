# skrel

Block editor based on the [Scratch editor](https://github.com/scratchfoundation/scratch-editor). Not affiliated with the Scratch Foundation.

Compatible with Scratch 3 project files (`.sb3`). The product VM is sken v1.1 (SoA + single fused WASM SIMD module, spatial-hash circle collision, stage 1-row table, WGSL emitter/runner, live stats); see [`packages/scratch-vm/docs/sken.md`](packages/scratch-vm/docs/sken.md). The leftover JS compiler is in [`packages/scratch-vm/docs/compiler.md`](packages/scratch-vm/docs/compiler.md).

Editor: [https://skrel.webide.site/](https://skrel.webide.site/) (Cloudflare Workers) / [https://envoku.github.io/skrel/](https://envoku.github.io/skrel/) (GitHub Pages)

```sh
git clone --depth 1 --single-branch --branch main https://github.com/envoku/skrel.git
cd skrel
npm install
npm start
```

Packages live under `packages/` and publish as `@skrel/*` (`gui`, `vm`, `blocks`, `paint`, `render`, `storage`, `svg-renderer`).

## License

AGPL-3.0-only, same as upstream. The Scratch name, logo, and characters are trademarks of the Scratch Foundation and are not used here as product branding.
