# Notebook

Notebook is an offline-capable handwriting app for iPad and Apple Pencil. You can write in a notebook, annotate a PDF, undo individual strokes, and reopen saved pages offline. Signing in enables synchronization with a self-hosted, single-owner API.

## Run locally

Install the Bun version in [`.bun-version`](.bun-version), Docker with Compose v2, and Git. From a fresh checkout, run the following commands.

```sh
bun install --frozen-lockfile
bun run env:init
docker compose up -d --build --wait
```

Open [Notebook on localhost](http://localhost:45173). Choose **Set up local vault** and keep the passphrase. A vault works without a server account. **Open practice page** opens a temporary sheet for testing input.

Compose starts PostgreSQL, applies migrations, seeds the development database, and starts the API and web app. Check readiness with `curl -fsS http://localhost:45173/api/ready`. Run `docker compose down` to stop the services and retain the database and keyring volumes.

| Task | Command |
| --- | --- |
| Start an isolated sign-in demo | `bun run demo:up` |
| Stop the demo and retain its notes | `bun run demo:down` |
| Enroll the owner for the main local stack | `bun run owner:provision` |
| Run the web app with hot reload | `docker compose stop web`, then `docker compose up -d --build --wait api` and `bun run dev:web` |
| Build the installable web app | `bun run build:web` |

The demo prints the path to a private enrollment file. For the main stack, enroll your own email in a private terminal and save the authenticator setup and recovery codes. The seeded addresses `owner@example.test` and `reviewer@example.test` are database fixtures. Owner enrollment requires a separate address. The account password, authenticator, and local vault passphrase serve different purposes.

## Use an iPad

Use the Mac and iPad on the same private Wi-Fi and serve the app over trusted HTTPS. The device guide includes the startup command, certificate fingerprint check, trust settings, and account-sync configuration. Keep the same address and port for a given vault. [Private iPad setup](docs/device-check.md)

To move from Safari to a new Home Screen installation, unlock the original vault in Safari. In **Library**, choose **Transfer vault** and save the file to Files. Open the installed app, choose **Open existing vault**, select the `.notebook-vault` file and enter the original passphrase. This transfers notes, attached PDFs and pending changes with their original IDs. Future edits sync when both installations use the same account. The separate **Encrypted vault recovery** flow restores independent copies from a `.vault` backup.

## Configuration and storage

`bun run env:init` prepares the private development environment. Keep `.env`, enrollment files, keyrings, and vault exports outside version control. Existing PostgreSQL volumes retain the credentials used at initialization. Use the same credentials when reconnecting to them.

| Setting | Purpose |
| --- | --- |
| `NOTEBOOK_DB_ADMIN_PASSWORD`, `NOTEBOOK_APP_PASSWORD` | Separate local migration and application credentials |
| `LOCAL_SEED_PASSWORD` | Password for development database fixtures |
| `DATABASE_URL`, `MIGRATION_DATABASE_URL` | PostgreSQL connections for the running API and migration commands |
| `NOTEBOOK_KEYRING_FILE` | Path to the private server keyring |
| `NOTEBOOK_WEB_ORIGIN` | Exact origin used by the browser for authenticated requests |

Notes and pending edits are encrypted in IndexedDB. The editor draws each completed stroke immediately and queues changes for local persistence. **Saved on this device** means the encrypted transaction has committed. Server synchronization reports its own status.

## Tests and continuous integration

```sh
bun run check
bun run test:integration
bun --bun playwright install chromium webkit
bun run test:e2e
```

- `bun run check` runs Biome, the statement-spacing and module-boundary checks, design-token checks, TypeScript, the production build, and unit tests.
- `bun run lint:fix` formats code and inserts missing blank lines between statement stages.
- `bun run test:integration` uses PostgreSQL. The HTTP suite exercises the API over loopback, including authentication, account isolation, session expiry, input handling and sign-in limits. Backup and restore drills require Docker and GnuPG.
- `bun run test:api` runs just the live HTTP regression suite against a disposable database.
- `bun run test:e2e` starts the stack and runs the Chromium and WebKit journeys. They cover offline saves, PDF round trips, concurrent writing and sync, and vault transfers. On Linux, install the browsers with `--with-deps`.
- `bun run verify` runs the complete sequence. GitHub Actions checks pull requests and pushes to `main`. [Verification workflow](.github/workflows/ci.yml)

## Repository layout

| Path | Responsibility |
| --- | --- |
| `apps/web` | React/Vite app, writing surface, service worker and installable assets |
| `apps/api/src` | Process entry point, configuration, database connection, health and telemetry |
| `apps/api/db` | SQL migrations, bootstrap, seeding, and operator commands |
| `apps/api/src/modules` | Identity, documents, and integrations, including their HTTP and MCP entry points |
| `packages/document-model` | Notebook format and rendering shared by the editor and server |
| `packages/api-contracts` | Browser API request and response schemas, with types inferred from Zod |
| `apps/web/src/shared/local-data` | Encrypted browser persistence, vault transfer and synchronization |
| `tests/integration`, `tests/e2e` | Database, API and browser regression suites |

### Finding code in an API module

Start in `apps/api/src/modules/<context>/`. HTTP requests enter through `presentation/http/` and MCP tools through `presentation/mcp/`. For example, the sign-in route validates the HTTP request, then calls the use case that checks the credentials and issues an MFA challenge.

| Responsibility | Example in `identity/` |
| --- | --- |
| An HTTP endpoint | [presentation/http/sign-in.routes.ts](apps/api/src/modules/identity/presentation/http/sign-in.routes.ts) |
| A caller's operation | [application/use-cases/sign-in.use-case.ts](apps/api/src/modules/identity/application/use-cases/sign-in.use-case.ts) |
| A step shared by multiple use cases | [application/services/challenge.service.ts](apps/api/src/modules/identity/application/services/challenge.service.ts) |
| Persistence contract required by the workflow | [application/ports/repositories/account.repository.ts](apps/api/src/modules/identity/application/ports/repositories/account.repository.ts) |
| PostgreSQL implementation of that contract | [infrastructure/repositories/postgres/account.repository.ts](apps/api/src/modules/identity/infrastructure/repositories/postgres/account.repository.ts) |
| Business object with an identity | [domain/entities/owner.entity.ts](apps/api/src/modules/identity/domain/entities/owner.entity.ts) |
| Internal application result | [application/dtos/session.dto.ts](apps/api/src/modules/identity/application/dtos/session.dto.ts) |

Use cases own the repository interfaces they consume. The dependency points from PostgreSQL implementations toward these interfaces. Put business rules in `domain/policies/` or with the entity or value object that owns them. Use `packages/api-contracts` for DTOs sent over HTTP. A module's `composition.ts` injects its implementations and `public.ts` exposes its API. Run `bun run check:boundaries` to verify file roles, locations and dependency direction.

## Contributing and operating

Follow the English code and naming conventions, run the relevant checks, and include the verification results in your pull request. Use the checked-in design tokens for UI changes. [Contributor guide](AGENTS.md)

For deployment, configure private database roles, a keyring, an HTTPS origin, and an edge proxy. MCP access additionally requires an OAuth provider. The release and operations guides cover environment settings, image pinning, owner enrollment, key rotation, encrypted backups, restore drills and rollback. [Release guide](docs/release.md) · [Backup and restore](docs/operations.md)
