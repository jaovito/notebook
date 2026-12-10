import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { provisionOwner } from "../../apps/api/db/provision-owner";
import { browserAuth } from "../../apps/api/src/identity/routes";
import { createIdentity } from "../../apps/api/src/identity/service";
import {
  challengeBody,
  csrfBody,
  enrollmentBody,
  resetBody,
} from "../../apps/api/tests/identity-responses";
import { temporaryDatabase } from "../../apps/api/tests/temporary-database";
import { testFactor } from "../../apps/api/tests/test-factor";
import { ServerKeyring } from "../../packages/backend/src/modules/identity/public";

const origin = "https://notebook.test";
const ownerLogin = "private-owner@example.test";
const password = "A private continuous integration passphrase 2!";

test("private owner, durable admission, one-use factors, scoped reset and revocable sessions", async () => {
  await temporaryDatabase(async (db, client) => {
    const keys = new ServerKeyring({
      activeKeyId: "v1",
      keys: { v1: randomBytes(32).toString("base64") },
    });

    const info = { totpUri: "", recoveryCodes: [] as string[] };

    await provisionOwner(db, keys, { login: ownerLogin, password }, async (secrets) => {
      Object.assign(info, secrets);
    });
    expect(info.recoveryCodes).toHaveLength(8);
    expect(
      await provisionOwner(db, keys, { login: ownerLogin, password }, async () => {
        throw new Error("Existing owner secrets disclosed.");
      }),
    ).toBe("existing");
    await expect(
      provisionOwner(
        db,
        keys,
        { login: "second@example.test", password },
        async () => {},
      ),
    ).rejects.toThrow("already been provisioned");

    const identity = await createIdentity(client, keys);
    const auth = browserAuth(identity, keys, origin);
    const { csrfToken } = csrfBody.parse(
      await (await auth.app.request("/context")).json(),
    );
    expect(typeof csrfToken).toBe("string");
    const preauth = await auth.app.request("/context");
    const context = preauth.headers.getSetCookie()[0]?.split(";")[0] ?? "";
    const csrf = csrfBody.parse(await preauth.json()).csrfToken;
    const refresh = await auth.app.request("/context", {
      headers: { cookie: context },
    });
    expect(csrfBody.parse(await refresh.json()).csrfToken).toBe(csrf);
    const post = (url: string, data: object, extra: Record<string, string> = {}) =>
      auth.app.request(url, {
        method: "POST",
        headers: {
          Origin: origin,
          "Content-Type": "application/json",
          Cookie: context,
          "X-CSRF-Token": csrf,
          ...extra,
        },
        body: JSON.stringify(data),
      });
    expect(
      (
        await post(
          "/login",
          { login: ownerLogin, password },
          { Origin: "https://other.test" },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await post(
          "/login",
          { login: ownerLogin, password },
          { "X-CSRF-Token": "unrelated" },
        )
      ).status,
    ).toBe(403);
    const outdated = await Bun.password.hash(password, {
      algorithm: "argon2id",
      memoryCost: 8192,
      timeCost: 2,
    });
    await db`UPDATE identity.credentials SET password_phc=${outdated}`;
    const credentials = { login: ownerLogin, password };
    const start = await post("/login", credentials);
    expect(start.status).toBe(200);
    const token = challengeBody.parse(await start.json()).challenge;
    const verify = () =>
      post("/verify", { challenge: token, code: testFactor(info.totpUri) });

    const [beforeMfa] = await db<
      { password_phc: string }[]
    >`SELECT password_phc FROM identity.credentials`;
    expect(beforeMfa?.password_phc).toBe(outdated);
    const attempts = await Promise.all([verify(), verify()]);
    const [upgraded] = await db<
      { password_phc: string }[]
    >`SELECT password_phc FROM identity.credentials`;
    expect(upgraded?.password_phc).toMatch(/^\$argon2id\$v=19\$m=65536,t=3,p=1\$/);
    expect(attempts.map((x) => x.status).sort()).toEqual([200, 401]);
    const verified = attempts.find((x) => x.status === 200);
    const sessionCookie = verified?.headers.getSetCookie()[0] ?? "";
    expect(sessionCookie).toContain("HttpOnly");
    expect(sessionCookie).toContain("Secure");
    const rawCookie = sessionCookie.split(";")[0] ?? "";
    const session = await auth.app.request("/session", {
      headers: { Cookie: rawCookie },
    });
    expect(session.status).toBe(200);
    const beforeReset = await post("/login", credentials);
    const stale = challengeBody.parse(await beforeReset.json()).challenge;
    expect(
      (await post("/verify", { challenge: stale, code: testFactor(info.totpUri) }))
        .status,
    ).toBe(401);
    const rescue = () =>
      post("/recovery/verify", { login: ownerLogin, code: info.recoveryCodes[0] });

    const rescues = await Promise.all([rescue(), rescue()]);
    expect(rescues.map((x) => x.status).sort()).toEqual([200, 401]);
    const allowed = rescues.find((x) => x.status === 200);
    if (!allowed) {
      throw new Error("Recovery grant missing.");
    }
    const { resetGrant } = resetBody.parse(await allowed.json());
    const newPassword = "A new private continuous integration passphrase 2!";
    const reset = await post("/recovery/reset", { resetGrant, password: newPassword });
    expect(reset.status).toBe(200);
    expect(enrollmentBody.parse(await reset.json()).recoveryCodes).toHaveLength(8);
    expect(
      (await auth.app.request("/session", { headers: { Cookie: rawCookie } })).status,
    ).toBe(401);
    expect(
      (await post("/recovery/reset", { resetGrant, password: newPassword })).status,
    ).toBe(401);
    expect(
      (await post("/verify", { challenge: stale, code: testFactor(info.totpUri) }))
        .status,
    ).toBe(401);
    for (let i = 0; i < 5; i++) {
      expect(
        await identity.login(ownerLogin, "incorrect", `192.0.2.${i + 1}`, "test-context"),
      ).toBeUndefined();
    }
    const restarted = await createIdentity(client, keys);
    expect(
      await restarted.login(ownerLogin, newPassword, "198.51.100.1", "test-context"),
    ).toBeUndefined();
    await db`INSERT INTO identity.audit_events(occurred_at,action,subject,outcome) VALUES(now()-interval '91 days','expired','test','test')`;
    await client`SELECT identity.expire_authentication_data()`;
    const audit = await db<
      { action: string }[]
    >`SELECT action FROM identity.audit_events`;
    expect(audit.some((row) => row.action === "expired")).toBe(false);
    expect(audit.length).toBeGreaterThan(8);
    await expect(client`SELECT password_phc FROM identity.credentials`).rejects.toThrow();
  });
}, 30_000);
