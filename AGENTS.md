# Repository Guidelines

## Project and design

Bun workspaces contain the React/Vite PWA in `apps/web`, the Hono API in `apps/api`, and shared libraries in `packages`. Keep API use cases, repository ports, and PostgreSQL adapters together in `apps/api/src/modules/<context>`. The API process also runs durable jobs. API migrations, seed data, and operator commands belong in `apps/api/db`. Keep project packages shared by multiple apps. Web and API import wire schemas from `packages/api-contracts` and the notebook format from `packages/document-model`. Encrypted browser storage lives in `apps/web/src/shared/local-data`.

The original product plan is available locally as `Plano_Completo_Caderno_PWA.md`. Open Design defines layouts, components, and themes in `DESIGN-SYSTEM.md` and `index.html`. On the maintainer’s Mac, set `OPEN_DESIGN_DIR="$HOME/Library/Application Support/Open Design/namespaces/release-stable/data/projects/c69ddfe2-1b4f-40f0-abcb-3dc6e92d70a2"`. Run `bun run design:sync` after token changes and `bun run check:design` to verify parity. Use these CSS variables throughout the frontend.

## Develop and run

- Use the Bun version in `.bun-version`. Run `bun install --frozen-lockfile` and `bun run env:init` to prepare local credentials.
- Run `docker compose up -d --build --wait` for PostgreSQL, migrations, local seed accounts, the API, and the app at <http://localhost:45173>. Use `docker compose down` to retain data.
- Run `bun run demo:up` for an isolated, seeded sign-in at <http://127.0.0.1:45174> in Chromium. Read the private enrollment file at the printed path. Use `bun run demo:down` to stop the demo.
- Run `bun run owner:provision` in a private terminal to enroll the single sign-in owner. Save the authenticator secret and recovery codes privately. The seeded addresses `owner@example.test` and `reviewer@example.test` are database fixtures. Choose a different email for the owner.
- Use `bun run dev:web` for hot reload against the running API. Use `bun run build:web` for an offline-capable production build.

## Code and tests

Write project code, identifiers, comments, and new Markdown in English. Use named exports, strict TypeScript, and two-space indentation. Compose features through their public entry points in `app`. Keep shared code independent of features. Prefer executable scripts, tests, and lint checks for rules CI can enforce.

Run `bun run lint:fix` for Biome formatting. `bun run check` checks formatting, callback spacing, module boundaries, types, build, and co-located `*.unit.test.ts` tests. Install Chromium and WebKit with `bun --bun playwright install chromium webkit`. Run `bun run verify` for the complete suite, including PostgreSQL tests in `tests/integration` and Playwright journeys in `tests/e2e`. Backup drills require Docker and GnuPG.

## Delegation and review

The coordinator assigns disjoint files to the frontend, backend, QA, and security roles. Use imperative commit subjects. Describe the affected flow, link its issue or plan task, and include verification results and screenshots for visible changes. Record physical iPad and real ChatGPT results separately. [Agent profiles and examples](docs/agents/README.md)
