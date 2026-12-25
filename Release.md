# Release

Packages in this monorepo share one version and publish to npm as `@skrel/*`.

Two workflows, both started from the Actions tab (`workflow_dispatch`):

## npm publish

[`.github/workflows/npm-publish.yml`](.github/workflows/npm-publish.yml) builds the workspaces, then `npm publish --access=public --ignore-scripts` in dependency order, including `@skrel/gui-standalone` after `scripts/prepare-standalone-gui.sh`.

This publishes the versions already in `package.json`.

## Publish (semantic-release)

[`.github/workflows/publish.yml`](.github/workflows/publish.yml) runs semantic-release, then the same npm publish path. Version and changelog come from Conventional Commits on the branch.

Branches in `release.config.mjs`:

| Branch | npm dist-tag |
|--------|----------------|
| `develop` | `latest` |
| `N.x` / `N.M.x` | matching the line |
| `release/<topic>` | `<topic>` |
| `hotfix/<topic>` | `<topic>` |

Default branch `main` is not in that list.

Commit types: `fix:` patch, `feat:` minor, `BREAKING CHANGE:` major. `chore:`, `docs:`, `ci:`, `refactor:`, `test:`, `build:` do not cut a release.

If there are no releasable commits since the last tag on that branch, the workflow stops without publishing.
