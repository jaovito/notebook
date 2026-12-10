# Release and rollback

Run `bun tooling/release/smoke.ts` from the checkout. It builds both Dockerfile targets, runs the release configuration against a disposable PostgreSQL database on loopback, checks the browser shell, CSP, authentication boundary, API readiness and offline assets, then removes its containers and volumes.

## Provision the host

Use a private PostgreSQL 18 database. A cluster administrator can provision the roles once in `psql`.

```sql
CREATE ROLE notebook_migrate LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB;
CREATE ROLE notebook_app LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB;
\password notebook_migrate
\password notebook_app
CREATE DATABASE notebook OWNER notebook_migrate;
```

Set distinct random passwords at the prompts. Place the migration login URL in `MIGRATION_DATABASE_URL` in a private migration environment file. Place the application login URL in `DATABASE_URL` in a separate runtime environment file. Use TLS with certificate verification for a remote database. Set `NOTEBOOK_LISTEN_DATABASE_URL` to a direct connection using the runtime role if normal queries use a transaction pooler.

For path-filtered deployments, watch `apps/api/**` for the API and `apps/web/**` for the PWA. Both services also consume `packages/api-contracts/**`, `packages/document-model/**`, and the root manifests and lockfile.

## Deploy to Railway

Enable **Wait for CI** on the API and web services. On the API service, set **Pre-deploy Command** to `bun run db:migrate`. Railway runs it after the image builds and continues deployment only if it succeeds. The command applies pending SQL files in `apps/api/db/migrations`, verifies previous checksums, and serializes concurrent migrations in PostgreSQL.

Configure `MIGRATION_DATABASE_URL` as a sealed API service variable. Use the direct PostgreSQL connection for `notebook_migrate` with `sslmode=verify-full`. The API serves requests through its separate `DATABASE_URL`. Keep the service's existing startup setup and launch the API process with `env -u MIGRATION_DATABASE_URL bun apps/api/src/main.ts` so the API process does not inherit the migration credential.

Keep schema changes compatible with the previous API release during deployment. A migration stays applied if the new container fails to start.

## Deploy with Docker Compose

Build the `runtime` and `web` targets for the host architecture from the same verified commit. Record the registry digests and previous release manifest. Keep private environment files and key material outside the checkout. Export the following variables on the deployment host.

| Variable | Value |
| --- | --- |
| `NOTEBOOK_API_IMAGE`, `NOTEBOOK_WEB_IMAGE` | Registry references pinned with `@sha256:…` |
| `NOTEBOOK_MIGRATION_ENV_FILE`, `NOTEBOOK_RUNTIME_ENV_FILE` | Absolute paths to the two private environment files |
| `NOTEBOOK_SECRET_DIR` | Dedicated directory containing runtime `keys.json` and, when enabled, the introspection credential |
| `NOTEBOOK_WEB_ORIGIN` | Exact public HTTPS origin |
| `NOTEBOOK_PRIVATE_SUBNET`, `NOTEBOOK_WEB_PROXY_IP` | Free private IPv4 subnet and a fixed web container address within it |
| `WEB_PORT` | Loopback port for the TLS reverse proxy, default 45173 |

## Start a release

```sh
dc() { docker compose -p notebook-production -f compose.release.yaml "$@"; }
bun tooling/release/check.ts
dc pull
dc run --rm migrate
```

On first provision, create the private secret directory readable by the image's `bun` user. Give that user write access for the initial keyring command. Run these administrative commands from a private interactive terminal. Store the owner's authenticator enrollment and one-time recovery codes offline. Later releases reuse the existing keyring.

```sh
dc run --rm -v "$NOTEBOOK_SECRET_DIR:/run/notebook:rw" \
  -e NOTEBOOK_KEYRING_FILE=/run/notebook/keys.json migrate bun apps/api/db/initialize-keyring.ts
dc run --rm -v "$NOTEBOOK_SECRET_DIR:/run/notebook:ro" \
  -e NOTEBOOK_KEYRING_FILE=/run/notebook/keys.json migrate bun apps/api/db/provision-owner.ts
dc up -d --wait
```

Terminate TLS at the reverse proxy. Route the entire origin to the loopback web port, including `/mcp`, `/.well-known/oauth-protected-resource/mcp` and `/api/`. Keep the API and database private. The web service strips incoming forwarding headers. Set `NOTEBOOK_TRUSTED_EDGE_IP` only when network ACLs restrict that peer to the TLS proxy and the proxy overwrites `X-Real-IP` from the client socket. The API trusts only the configured web container address. Enforce HTTPS, HSTS and upload limits at the edge. Verify `/api/ready`, sign-in with MFA, and a private document round trip before opening traffic.

## Connect ChatGPT to Notebook

Apply the migrations using the migration role before enabling OAuth. Set `MCP_ENABLED=true` and `MCP_USE_NOTEBOOK_LOGIN=true` in the API runtime. The issuer uses the exact public `NOTEBOOK_WEB_ORIGIN`. Keep `/oauth/` and the OAuth discovery documents on the same public origin as `/mcp`. The integrated provider accepts ChatGPT's client metadata document and uses the existing Notebook account login and MFA.

1. Sign in to sync. In **Integration access**, select synced notebooks and grant the permissions you want to share. Sign out of sync and sign in again.
2. In ChatGPT, create a private MCP plugin with the public `/mcp` URL and OAuth authentication. Select ChatGPT's client metadata document when prompted.
3. Approve the connection in Notebook. Verify that the connection can read a shared notebook and that revoking the grant blocks subsequent reads.

For an external provider, leave `MCP_USE_NOTEBOOK_LOGIN` unset. Configure `MCP_ENABLED=true`, `MCP_RESOURCE` (the external HTTPS `/mcp` URL), `MCP_ISSUER`, `MCP_INTROSPECTION_URL`, `MCP_CLIENT_ID`, `MCP_INTROSPECTION_CLIENT` and `MCP_INTROSPECTION_SECRET_FILE` in the runtime environment. Use the provider's HTTPS introspection endpoint on the issuer origin. Verify that introspection supplies `auth_time`, `iat`, `exp`, audience, scopes, subject and client ID. After creating a notebook grant, start a fresh sign-in with the issuer. Mount the verifier secret under `/run/notebook/`. Confirm protected-resource metadata and an owner-authorized notebook grant before testing the actual ChatGPT connection.

## Rotate keys and recover

Take a signed, encrypted off-host backup. With the current private `NOTEBOOK_KEYRING_FILE` set on the operator machine, run `bun run keys:prepare v2 /private/staging/keys.json` using a fresh key ID and path. Install the complete prepared keyring atomically at `$NOTEBOOK_SECRET_DIR/keys.json`. Recreate the API with its read-only secret mount before rewrapping any data. Retain previous keys for recovery, backups and HMAC verification.

```sh
dc up -d --force-recreate --wait api
dc run --rm -v "$NOTEBOOK_SECRET_DIR:/run/notebook:ro" \
  -e NOTEBOOK_KEYRING_FILE=/run/notebook/keys.json migrate bun apps/api/db/rotate-keyring.ts rewrap
```

Repeat rewrap to verify zero remaining records. Repeat the restore drill with the new keyring. For an application rollback compatible with the current schema, keep the current migration history and redeploy the previous application digests using `dc up -d --no-deps --force-recreate --wait api web`. Prefer a corrective forward migration for schema changes. For an incompatible rollback, restore a pre-change snapshot into a new database and reconcile post-snapshot writes before promotion. Use the matching application version when restoring. Daily backups target at most 24 hours of data loss and a four-hour recovery. The local fixture drill measures functional recovery on a small database. Measure production-sized recovery separately. [Backup and restore](operations.md)
