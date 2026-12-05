# Project guidance

`@behindthemusictree/genre-tree-view` is a reusable, presentational React and D3
hierarchy visualization library. Consumers own data fetching, mutations and
popups; the library exposes callback props for those actions. `app-kit-ui`
consumes it for Grow and Hear.

The pnpm workspace contains the published library in `packages/genre-tree-view`
and a Vite playground in `apps/playground`. The playground's
`wheel-radial-pop-core` example uses a canonical genre-tree fixture synchronized
by the pipelines infrastructure.

Read `ARCHITECTURE.md` for renderers, layout modules and the public API. Read
`CONTRIBUTING.md` for branching, validation and releases. Branch from `main` and
open a pull request with a Conventional Commit title. `publish.yml` manages
release-please, release tags and npm Trusted Publishing.

From the repository root, `pnpm dev` starts the playground and a library watch
build; `pnpm build`, `pnpm typecheck` and `pnpm lint` cover the workspace.
`pnpm test` runs library and playground tests; `pnpm coverage` checks the library
coverage thresholds described in `CONTRIBUTING.md`. CI runs build, typecheck, lint
and coverage. See the package scripts and contributing guide for scoped commands.

A PR to `main` that changes anything beyond documentation, skills, release metadata
and the validated-phone list
waits for the required `Android / missing tiles` check: a physical replay that only
a human operator can run (`CONTRIBUTING.md` § Physical Android missing-tile
regression). Never run `pnpm android:pr`, dispatch `android-replay-publish.yml` or write that
check yourself. When your PR waits for it, state in the PR description and in
your final report that it needs an Android replay, with `pnpm android:pr <PR>`.

When reviewing changes, read `.github/skills/code-review/SKILL.md` for
repository-specific correctness checks. When changing a shared layout or tree
helper, verify each renderer that consumes it; the outline has its own rendering
path. Keep architecture documentation current when behavior or exports change.

Graphify can help navigate the code when installed and `graphify-out/` exists;
do not assume it is available in every agent environment.
