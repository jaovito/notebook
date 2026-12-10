import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { apiLayoutViolation, checkAdditionalApiLayout } from "./api-layout";

const modulePath = "apps/api/src/modules/identity/";

function invalid(paths: string[], prefix = modulePath) {
  return paths.filter((path) => apiLayoutViolation(`${prefix}${path}`));
}

test("recognizes use cases, services, data contracts, domain types and their unit tests", () => {
  const paths = [
    "public.ts",
    "composition.ts",
    "application/use-cases/revoke-session.use-case.ts",
    "application/use-cases/revoke-session.use-case.unit.test.ts",
    "application/services/issue-session.service.ts",
    "application/dtos/registration.dto.ts",
    "application/ports/account-crypto.port.ts",
    "application/ports/repositories/session.repository.ts",
    "domain/entities/owner.entity.ts",
    "domain/value-objects/recovery-code.value-object.ts",
    "domain/policies/attempt-limit.policy.ts",
    "domain/services/retention.service.ts",
    "domain/errors/authorization.error.ts",
  ];
  expect(invalid(paths)).toEqual([]);
});

test("requires the matching directory and role suffix for application and domain files", () => {
  const paths = [
    "index.ts",
    "repos.ts",
    "application/issue-session.use-case.ts",
    "application/usecases/issue-session.use-case.ts",
    "application/use-cases/issue-session.ts",
    "application/use-cases/issue-session.usecase.ts",
    "application/use-cases/issueSession.use-case.ts",
    "application/use-cases/issue-session.use-case.js",
    "application/use-cases/issue-session.use-case.test.ts",
    "application/use-cases/tests/issue-session.use-case.unit.test.ts",
    "application/services/issue-session.use-case.ts",
    "application/services/account.repository.ts",
    "application/repositories/account.repository.ts",
    "application/ports/session.repository.ts",
    "application/ports/repositories/account.service.ts",
    "application/ports/repositories/account.service.repository.ts",
    "application/ports/repositories/account.repository.port.ts",
    "domain/dtos/sign-in.dto.ts",
    "domain/entities/owner.dto.ts",
    "domain/policies/attempt_limit.policy.ts",
    "domain/models/owner.entity.ts",
    "domain/services/account.policy.unit.test.ts",
  ];
  expect(invalid(paths)).toEqual(paths);
});

test("distinguishes concrete repositories from other infrastructure capabilities", () => {
  const valid = [
    "infrastructure/repositories/postgres/owner.repository.ts",
    "infrastructure/repositories/memory/challenge.repository.unit.test.ts",
    "infrastructure/crypto/keyring.adapter.ts",
    "infrastructure/crypto/revision.codec.ts",
    "infrastructure/crypto/hash-slots.limiter.unit.test.ts",
    "infrastructure/pdf/page-preview.renderer.ts",
    "infrastructure/pdf/annotation.mapper.ts",
    "infrastructure/jobs/preview-queue.settings.ts",
    "infrastructure/jobs/export.worker.ts",
    "infrastructure/jobs/export.job.ts",
  ];

  const misplaced = [
    "adapters/owner.repository.ts",
    "infrastructure/owner.repository.ts",
    "infrastructure/crypto/owner.repository.ts",
    "infrastructure/repositories/owner.repository.ts",
    "infrastructure/repositories/Postgres/owner.repository.ts",
    "infrastructure/repositories/ports/owner.repository.ts",
    "infrastructure/repositories/postgres/account/owner.repository.ts",
    "infrastructure/repositories/postgres/owner.service.ts",
    "infrastructure/repositories/postgres/owner.adapter.ts",
    "infrastructure/repositories/postgres/Owner.repository.unit.test.ts",
    "infrastructure/services/session.adapter.ts",
    "infrastructure/crypto/keyring.service.ts",
    "infrastructure/crypto/keyring.ts",
    "infrastructure/jobs/export.job.test.ts",
    "infrastructure/crypto/export.worker.ts",
  ];
  expect(invalid(valid)).toEqual([]);
  expect(invalid(misplaced)).toEqual(misplaced);
});

test("requires protocol-specific filenames and co-located tests for input adapters", () => {
  const valid = [
    "presentation/http/sign-in.routes.ts",
    "presentation/http/document.router.ts",
    "presentation/http/browser.context.unit.test.ts",
    "presentation/http/browser.cookies.ts",
    "presentation/mcp/notebook.server.ts",
    "presentation/mcp/export.tools.ts",
    "presentation/mcp/token.auth.ts",
    "presentation/mcp/tool.result.ts",
    "presentation/mcp/notebook.resource.ts",
  ];

  const misplaced = [
    "presentation/sign-in.routes.ts",
    "presentation/grpc/read.routes.ts",
    "presentation/http/server.ts",
    "presentation/http/SignIn.routes.ts",
    "presentation/mcp/tool.routes.ts",
    "presentation/http/export.tools.ts",
    "presentation/http/auth/sign-in.routes.ts",
    "presentation/http/owner.repository.ts",
    "infrastructure/http/sign-in.routes.ts",
  ];

  expect(invalid(valid)).toEqual([]);
  expect(invalid(misplaced)).toEqual(misplaced);
});

test("keeps process-wide directories at the API root and puts every context under modules", () => {
  const prefix = "apps/api/src/";
  const valid = [
    "composition/private-api.ts",
    "runtime/database.ts",
    "config/api-settings.ts",
    "config/settings.ts",
    "config/environment.unit.test.ts",
    "health.ts",
  ];

  const misplaced = [
    "identity/http/sign-in.ts",
    "documents/routes.ts",
    "integrations/composition.ts",
    "integrations/mcp/notebook-writes.ts",
    "billing/summary.ts",
    "billing/http/invoice.routes.ts",
    "config/http/sign-in.ts",
    "runtime/invoice.routes.ts",
    "modules/account.repository.ts",
    "modules/Account/public.ts",
    "modules/domain/public.ts",
    "identity/use-cases/issue-session.ts",
    "identity/useCases/issue-session.ts",
    "repositories/account.ts",
    "runtime/postgres/account.repository.unit.test.ts",
    "identity/http/session.service.ts",
    "identity/http/session-service.ts",
    "identity/http/sessionService.ts",
    "integrations/mcp/export.worker.ts",
  ];
  expect(invalid(valid, prefix)).toEqual([]);
  expect(invalid(misplaced, prefix)).toEqual(misplaced);
  expect(apiLayoutViolation("apps/api/db/migrations/accounts.ts")).toBeUndefined();
  expect(apiLayoutViolation("apps/web/src/shared/vault.service.ts")).toBeUndefined();
  expect(apiLayoutViolation("packages/api-contracts/src/account.dto.ts")).toBeUndefined();
});

test("reports misplaced implementation files outside src without traversing dependencies or output", () => {
  const root = mkdtempSync(join(tmpdir(), "notebook-api-layout-"));
  const misplaced = [
    "apps/api/identity/account.repository.ts",
    "apps/api/session.service.ts",
  ];

  const valid = [
    "apps/api/package.config.ts",
    "apps/api/db/provision-owner.ts",
    "apps/api/tests/test-factor.ts",
    "apps/api/node_modules/vendor/owner.repository.ts",
    "apps/api/identity/dist/copied.service.js",
    "apps/api/identity/generated/owner.repository.ts",
    "apps/api/.cache/owner.repository.ts",
    "apps/api/coverage/owner.repository.ts",
    "apps/web/account.repository.ts",
  ];

  try {
    for (const file of [...misplaced, ...valid]) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), "");
    }
    const errors = checkAdditionalApiLayout(root, new Set());
    expect(errors.map((issue) => issue.split(":")[0])).toEqual(misplaced);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("requires a co-located implementation of the same name and role for a module unit test", () => {
  const root = mkdtempSync(join(tmpdir(), "notebook-api-layout-"));
  const folder = `${modulePath}application/use-cases/`;
  const orphan = `${folder}revoke-session.use-case.unit.test.ts`;
  const files = new Set([
    orphan,
    `${folder}sign-in.use-case.ts`,
    `${folder}sign-in.use-case.unit.test.ts`,
    `${modulePath}application/services/revoke-session.service.ts`,
    `${modulePath}application/services/revoke-session.service.unit.test.ts`,
    "apps/api/src/modules/documents/application/use-cases/revoke-session.use-case.ts",
    "apps/api/src/config/environment.unit.test.ts",
  ]);

  try {
    const errors = checkAdditionalApiLayout(root, files);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(orphan);
    expect(errors[0]).toContain(`${folder}revoke-session.use-case.ts`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
