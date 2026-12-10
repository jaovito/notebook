CREATE TABLE identity.owner_security (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    owner_id uuid NOT NULL UNIQUE REFERENCES identity.accounts(id),
    factor_version integer NOT NULL DEFAULT 1,
    factor_envelope jsonb NOT NULL,
    confirmed_at timestamptz,
    last_step integer NOT NULL DEFAULT -1
);

CREATE VIEW identity.owner_login AS
SELECT a.id, a.login_key, a.status, a.credential_version::text, a.auth_epoch::text,
       c.password_phc, s.factor_version, s.factor_envelope, s.last_step
FROM identity.owner_security s
JOIN identity.accounts a ON a.id = s.owner_id
JOIN identity.credentials c ON c.owner_id = s.owner_id;

CREATE TABLE identity.login_guards (
    subject text PRIMARY KEY,
    lease uuid,
    lease_until timestamptz,
    failures integer NOT NULL DEFAULT 0,
    level integer NOT NULL DEFAULT 0,
    window_start timestamptz NOT NULL DEFAULT now(),
    last_failure timestamptz,
    locked_until timestamptz
);
CREATE TABLE identity.admission (
    bucket text PRIMARY KEY,
    expires_at timestamptz NOT NULL,
    requests integer NOT NULL
);
CREATE TABLE identity.challenges (
    digest text PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES identity.accounts(id),
    credential_version bigint NOT NULL,
    auth_epoch bigint NOT NULL,
    context_digest text NOT NULL,
    purpose text NOT NULL CHECK (purpose IN ('mfa', 'reset')),
    expires_at timestamptz NOT NULL DEFAULT now() + interval '5 minutes'
);
CREATE INDEX ON identity.challenges(expires_at);

CREATE TABLE identity.sessions (
    digest text PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES identity.accounts(id),
    auth_epoch bigint NOT NULL,
    verified_at timestamptz NOT NULL DEFAULT now(),
    last_seen timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL DEFAULT now() + interval '7 days'
);

CREATE TABLE identity.recovery_codes (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES identity.accounts(id),
    set_id uuid NOT NULL,
    version integer NOT NULL,
    envelope jsonb NOT NULL,
    verifier text NOT NULL,
    key_id text NOT NULL,
    used_at timestamptz
);
CREATE TABLE identity.audit_events (
    event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    occurred_at timestamptz NOT NULL DEFAULT now(),
    action text NOT NULL,
    subject text NOT NULL,
    outcome text NOT NULL
);

CREATE FUNCTION identity.set_owner_password(target uuid, phc text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
    UPDATE identity.credentials SET password_phc = phc
    WHERE owner_id = target AND EXISTS (SELECT 1 FROM identity.owner_security WHERE owner_id = target)
$$;
REVOKE ALL ON FUNCTION identity.set_owner_password(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.set_owner_password(uuid, text) TO notebook_app;
GRANT USAGE ON SCHEMA identity TO notebook_app;
GRANT SELECT ON identity.owner_login TO notebook_app;
GRANT SELECT (id, status, credential_version, auth_epoch), UPDATE (credential_version, auth_epoch) ON identity.accounts TO notebook_app;
GRANT SELECT, UPDATE (factor_version, factor_envelope, confirmed_at, last_step) ON identity.owner_security TO notebook_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON identity.login_guards, identity.admission, identity.challenges, identity.sessions, identity.recovery_codes TO notebook_app;
GRANT INSERT ON identity.audit_events TO notebook_app;
