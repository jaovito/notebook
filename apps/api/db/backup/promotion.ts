import type { SQL } from "bun";
import { rotateTimeline } from "../../src/modules/documents/public";
import type { ServerKeyring } from "../../src/modules/identity/public";
import { enrollment, insertCodes } from "../../src/modules/identity/public";

export async function prepareRestoredAccess(
  database: SQL,
  keys: ServerKeyring,
  save: (output: object) => Promise<void>,
) {
  await database.begin(async (tx) => {
    await rotateTimeline(tx);
    await tx`UPDATE identity.accounts SET auth_epoch=auth_epoch+1`;
    await tx`DELETE FROM identity.sessions`;
    await tx`DELETE FROM identity.challenges`;
    await tx`DELETE FROM integrations.oauth_state`;
    await tx`UPDATE integrations.grants SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL`;
    await tx`DELETE FROM identity.recovery_codes`;
    await tx`UPDATE identity.login_guards SET lease=NULL,lease_until=NULL WHERE lease IS NOT NULL`;
    await tx`UPDATE infra.preview_jobs SET state=CASE WHEN attempts>=8 THEN 'dead' ELSE 'ready' END,run_at=clock_timestamp(),lease_token=NULL,lease_until=NULL WHERE state='running'`;
    const [owner] = await tx<
      { owner_id: string; login_key: string; factor_version: number }[]
    >`
      SELECT s.owner_id,a.login_key,s.factor_version FROM identity.owner_security s JOIN identity.accounts a ON s.owner_id=a.id FOR UPDATE
    `;
    if (!owner) {
      await save({ owner: null });
      return;
    }
    const version = owner.factor_version + 1;
    const bundle = enrollment(keys, owner.owner_id, owner.login_key, version);
    await tx`UPDATE identity.owner_security SET factor_envelope=${JSON.stringify(bundle.factor)}::text::jsonb,
      factor_version=${version},confirmed_at=NULL,last_step=-1 WHERE owner_id=${owner.owner_id}`;
    await insertCodes(tx, owner.owner_id, bundle);
    await tx`INSERT INTO identity.audit_events(action,subject,outcome) VALUES ('restore_promotion',${owner.owner_id},'credentials_rotated')`;
    await save({
      owner: owner.owner_id,
      totpUri: bundle.uri,
      recoveryCodes: bundle.codes.map((row) => row.display),
    });
  });
}
