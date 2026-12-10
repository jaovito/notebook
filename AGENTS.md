# Repository Guidelines

## Project and design

Bun workspaces contain the React/Vite PWA (`apps/web`) and Hono API (`apps/api`). Each `apps/api/src/modules/<context>/` owns its HTTP routes in `presentation/http/` and MCP tools in `presentation/mcp/`. Put `*.use-case.ts` in `application/use-cases/`, shared workflow steps in `application/services/`, repository interfaces in `application/ports/repositories/`, and PostgreSQL implementations in `infrastructure/repositories/postgres/`. The API runs durable jobs. Migrations, seeds, and operator commands live in `apps/api/db`.

Name workspaces `@notebook/<directory>`. Share HTTP schemas in `packages/api-contracts` and notebook data types in `packages/document-model`. Keep encrypted browser storage in `apps/web/src/shared/local-data`.

Consult the local product plan `Plano_Completo_Caderno_PWA.md`. Open Design defines layouts, components, and themes in `DESIGN-SYSTEM.md` and `index.html`. On João’s Mac, set `OPEN_DESIGN_DIR="$HOME/Library/Application Support/Open Design/namespaces/release-stable/data/projects/c69ddfe2-1b4f-40f0-abcb-3dc6e92d70a2"`. Run `bun run design:sync` after token changes and `bun run check:design` to verify parity. Use these CSS variables throughout the frontend.

## Develop and run

- Use Bun from `.bun-version`. Run `bun install --frozen-lockfile` and `bun run env:init` to prepare local credentials.
- Run `docker compose up -d --build --wait` for PostgreSQL, migrations, seeds, API, and web at <http://localhost:45173>. Use `docker compose down` to retain data.
- Run `bun run demo:up` for seeded sign-in at <http://127.0.0.1:45174> in Chromium. Open the printed private enrollment file. Stop with `bun run demo:down`.
- Run `bun run owner:provision` in a private terminal to enroll the owner. Store authenticator and recovery codes privately. Choose an email distinct from the fixtures `owner@example.test` and `reviewer@example.test`.
- Use `bun run dev:web` for hot reload against the running API. Use `bun run build:web` for the offline-capable build.

## Code and tests

Write project code, identifiers, comments, and new Markdown in English. Use named exports, strict TypeScript, and two-space indentation. Compose features through their public entry points in `app`. Keep shared code independent of features. Prefer executable scripts, tests, and lint checks for rules CI can enforce.

Format with `bun run lint:fix`. `bun run check` checks formatting, callback spacing, architecture, types, build, and co-located `*.unit.test.ts` tests. Install Chromium and WebKit with `bun --bun playwright install chromium webkit`. Run `bun run verify` for the complete suite, including PostgreSQL tests in `tests/integration` and Playwright journeys in `tests/e2e`. Backup drills require Docker and GnuPG.

## Delegation and review

The coordinator assigns disjoint files to the frontend, backend, QA, and security roles. Use imperative commit subjects. Describe the affected flow, link its issue or plan task, and include verification results and screenshots for visible changes. Record physical iPad and real ChatGPT results separately. [Agent profiles and examples](docs/agents/README.md)
