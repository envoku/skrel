# skrel

A Scratch 3–compatible block editor. Project files use the `.sb3` format. The runtime is [sken](packages/scratch-vm/docs/sken.md).

This repository is a fork of [scratchfoundation/scratch-editor](https://github.com/scratchfoundation/scratch-editor). The product name is skrel. See [TRADEMARK](TRADEMARK).

## Use

- https://skrel.webide.site/
- https://envoku.github.io/skrel/

## Run locally

Node.js 24 (see `.nvmrc`).

```sh
git clone --depth 1 --single-branch --branch main https://github.com/envoku/skrel.git
cd skrel
npm install
npm start
```

The editor is at http://localhost:8601/

## Packages

npm workspaces under `packages/`, published as `@skrel/*`:

| Package | npm | Role |
|---------|-----|------|
| `scratch-gui` | `@skrel/gui` | Editor UI |
| `scratch-vm` | `@skrel/vm` | Runtime (sken) |
| `scratch-blocks` | `@skrel/blocks` | Block workspace |
| `scratch-paint` | `@skrel/paint` | Costume editor |
| `scratch-render` | `@skrel/render` | WebGL stage |
| `scratch-svg-renderer` | `@skrel/svg-renderer` | SVG costumes |
| `scratch-storage` | `@skrel/storage` | Assets |
| `task-herder` | `@skrel/task-herder` | Task queue |
| `scratch-media-lib-scripts` | `@skrel/media-lib-scripts` | Media libraries |

`@skrel/gui-standalone` is the standalone GUI build, prepared at publish time.

## Documentation

- [Getting started](docs/getting-started.md)
- [Architecture](docs/architecture.md)
- [Evolution](docs/evolution.md)
- [sken (VM spec)](packages/scratch-vm/docs/sken.md)
- [Contributing](CONTRIBUTING.md)
- [Release](Release.md)

## License

[AGPL-3.0-only](LICENSE). Scratch names, logos, and characters are trademarks of the Scratch Foundation.
