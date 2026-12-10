import { expect, test } from "bun:test";
import { grantOverview, grantRequest } from "./grants";
import { loginRequest, resetResponse, sessionResponse, verifyRequest } from "./identity";

test("sign-in requests keep their strict fields and sessions accept additive response fields", () => {
  const login = { login: "reader", password: "example" };
  expect(loginRequest.safeParse(login).success).toBe(true);
  expect(loginRequest.safeParse({ ...login, role: "reader" }).success).toBe(false);
  expect(
    verifyRequest.safeParse({ challenge: "x".repeat(43), code: "12345" }).success,
  ).toBe(false);

  const session = { ownerId: "owner", csrfToken: "token" };
  expect(sessionResponse.parse({ ...session, extra: true })).toEqual(session);
  expect(sessionResponse.safeParse({ ...session, csrfToken: 42 }).success).toBe(false);
  expect(resetResponse.safeParse({ challenge: "value", totpUri: "uri" }).success).toBe(
    true,
  );
});

test("grant creation accepts known scopes while the overview can display newer scopes", () => {
  const grant = {
    subject: "reader",
    scopes: ["notes:read"],
    notebookIds: [crypto.randomUUID()],
  };
  expect(grantRequest.safeParse(grant).success).toBe(true);
  expect(grantRequest.safeParse({ ...grant, scopes: ["future:scope"] }).success).toBe(
    false,
  );

  const overview = {
    scopes: ["future:scope"],
    notebooks: [],
    grants: [{ ...grant, id: "existing" }],
  };
  expect(grantOverview.parse(overview)).toEqual(overview);
  expect(grantOverview.safeParse({ ...overview, grants: [{}] }).success).toBe(false);
});

test("grant overview preserves the Notebook owner subject and accepts external providers", () => {
  const overview = { scopes: [], notebooks: [], grants: [] };
  const subject = crypto.randomUUID();
  expect(grantOverview.parse({ ...overview, subject }).subject).toBe(subject);
  expect(grantOverview.parse({ ...overview, subject: null }).subject).toBeNull();
  expect(grantOverview.parse(overview).subject).toBeUndefined();
});
