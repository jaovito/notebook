import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { rewrapDatabase } from "../../apps/api/db/rotate-keyring";
import { ServerKeyring } from "../../apps/api/src/modules/identity/public";
import {
  collectOAuthState,
  postgresOAuthState,
} from "../../apps/api/src/modules/integrations/infrastructure/repositories/postgres/oauth-state.repository";
import { temporaryDatabase } from "../../apps/api/tests/temporary-database";

test("OAuth state persists privately, consumes once, and follows grant revocation", async () => {
  await temporaryDatabase(async (admin, app) => {
    const v1 = randomBytes(32).toString("base64");
    const v2 = randomBytes(32).toString("base64");
    const keys = new ServerKeyring({ activeKeyId: "v1", keys: { v1 } });
    const replica = postgresOAuthState(app, keys);
    const otherReplica = postgresOAuthState(app, keys);
    const grant = replica("Grant");
    const codes = replica("AuthorizationCode");
    const grantId = crypto.randomUUID();
    const code = crypto.randomUUID();
    const payload = { grantId, accountId: crypto.randomUUID() };

    await grant.upsert(grantId, { accountId: payload.accountId }, 90);
    await codes.upsert(code, payload, 30);
    expect(await otherReplica("AuthorizationCode").find(code)).toEqual(payload);

    const rows = await admin`SELECT id,grant_id,envelope FROM integrations.oauth_state`;
    expect(JSON.stringify(rows)).not.toContain(code);
    expect(JSON.stringify(rows)).not.toContain(grantId);
    expect(JSON.stringify(rows)).not.toContain(payload.accountId);

    const attempts = await Promise.allSettled([
      codes.consume(code),
      otherReplica("AuthorizationCode").consume(code),
    ]);
    expect(attempts.map(({ status }) => status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    expect(await codes.find(code)).toMatchObject({
      ...payload,
      consumed: expect.any(Number),
    });

    const rotation = new ServerKeyring({ activeKeyId: "v2", keys: { v1, v2 } });
    expect(await rewrapDatabase(admin, rotation)).toBe(2);

    const updated = postgresOAuthState(
      app,
      new ServerKeyring({ activeKeyId: "v2", indexKeyId: "v2", keys: { v2 } }),
    );
    expect(await updated("AuthorizationCode").find(code)).toMatchObject(payload);

    const refreshToken = crypto.randomUUID();
    const tokens = updated("RefreshToken");
    await tokens.upsert(refreshToken, payload, 30);
    await updated("AuthorizationCode").revokeByGrantId(grantId);
    expect(await updated("AuthorizationCode").find(code)).toBeUndefined();
    expect(await tokens.find(refreshToken)).toMatchObject(payload);

    await updated("Grant").destroy(grantId);
    expect(await tokens.find(refreshToken)).toBeUndefined();
    await expect(tokens.upsert(crypto.randomUUID(), payload, 30)).rejects.toThrow();
  });
});

test("OAuth lookups respect expiration and cleanup preserves durable models", async () => {
  await temporaryDatabase(async (admin, app) => {
    const v1 = randomBytes(32).toString("base64");
    const keys = new ServerKeyring({ activeKeyId: "v1", keys: { v1 } });
    const replica = postgresOAuthState(app, keys);
    const sessions = replica("Session");
    const codes = replica("DeviceCode");
    const clients = replica("Client");
    const uid = crypto.randomUUID();
    const userCode = crypto.randomUUID();

    await sessions.upsert("expired", { uid }, 0);
    await codes.upsert("available", { userCode }, 60);
    await clients.upsert("durable", {}, undefined);
    expect(await sessions.findByUid(uid)).toBeUndefined();
    expect(await codes.findByUserCode(userCode)).toEqual({ userCode });

    await collectOAuthState(app);
    const rows = await admin<{ model: string }[]>`
      SELECT model FROM integrations.oauth_state ORDER BY model`;
    expect(rows.map(({ model }) => model)).toEqual(["Client", "DeviceCode"]);
    expect(await clients.find("durable")).toEqual({});
  });
});
