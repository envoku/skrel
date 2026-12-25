# Getting started

## Hosted editor

- https://skrel.webide.site/ (Cloudflare Workers, `wrangler.toml` route)
- https://envoku.github.io/skrel/ (GitHub Pages)

Both publish `packages/scratch-gui/build` from `main` (`github-pages.yml`, `cloudflare-worker.yml`).

## Local editor

Requires [Node.js](https://nodejs.org/) 24, matching `.nvmrc`.

```sh
git clone --depth 1 --single-branch --branch main https://github.com/envoku/skrel.git
cd skrel
npm install
npm start
```

`npm start` runs webpack-dev-server for `@skrel/gui` on port 8601 (`PORT` overrides). Open http://localhost:8601/

The GUI loads the other workspaces from this clone (`@skrel/vm`, `@skrel/blocks`, `@skrel/render`, and the rest).

## Build the playground

Same command the Pages and Workers workflows use:

```sh
npm run build -w @skrel/task-herder
npm run build -w @skrel/storage
npm run build -w @skrel/blocks
NODE_ENV=production npm run build:dev -w @skrel/gui
```

Output: `packages/scratch-gui/build`.

Root `npm run build` is production builds for every workspace, including GUI dist and standalone.

## npm packages

Install individual packages from the public `@skrel` scope, for example:

```sh
npm install @skrel/vm
```

Workspace versions live in each `package.json`. Publishing is documented in [Release](../Release.md).
